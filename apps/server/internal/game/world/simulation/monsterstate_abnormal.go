/*
===========================================================================

monsterstate_abnormal.go - monster abnormal plans and payloads

===========================================================================
*/

package simulation

import (
	"sort"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
)

/*
==================
MonsterAbnormalContext

MonsterAbnormalContext supplies what MonsterState cannot own: caster
resolution (finding the caster object and its life state), the actor's
seeded random stream and parameter reads that include self effects
(combat stats).
==================
*/
type MonsterAbnormalContext interface {
	SourceExists(division string, gid uint32, name string) bool
	SourceDead(division string, gid uint32, name string) bool
	SourceCreditGID(division string, gid uint32, name string) uint32
	Roll(division string, owner, key uint32, chance int32) bool
	Param(instance monster.Instance, id uint16) float32
	RetiresSkill(skillID uint32, all bool) bool
}

// SetAbnormalContext installs the runtime context before damage traffic.
/*
================
SetAbnormalContext
================
*/
func (s *MonsterState) SetAbnormalContext(ctx MonsterAbnormalContext) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.abnormalContext = ctx
}

// MonsterAbnormalHit is one vfunc 4FC damage request from a status tick
// (reason 2) or a time-bomb detonation (reason 1).
/*
================
MonsterAbnormalHit
================
*/
type MonsterAbnormalHit struct {
	Applied    uint32 // HP removed by this tick, excluding overkill.
	SavageRend bool
	Status     abnormal.Status
	SourceGID  uint32
	CreditGID  uint32
	SourceName string
	Credited   bool
	Damage     uint32
	Reason     uint8
}

// MonsterAbnormalEffects are the outward consequences of one block
// transaction; MonsterState has already committed the state they describe.
/*
================
MonsterAbnormalEffects
================
*/
type MonsterAbnormalEffects struct {
	// MaskChanged asks the caller to publish the vitals mask (the native dirty bit).
	MaskChanged bool
	// CancelActions is vfunc 570: pending monster casts are withdrawn.
	CancelActions bool
	EndedSkills   []uint32
	// Halted is the live pose of a StopMove (B2F5 settle).
	Halted *monster.Pose
	// SpeedChanged publishes the effective movement pair (376F).
	SpeedChanged bool
	Hits         []MonsterAbnormalHit
	Detonations  []abnormal.Slot
}

// Merge folds another transaction's consequences into e.
/*
================
Merge
================
*/
func (e *MonsterAbnormalEffects) Merge(other MonsterAbnormalEffects) {
	e.MaskChanged = e.MaskChanged || other.MaskChanged
	e.CancelActions = e.CancelActions || other.CancelActions
	e.EndedSkills = append(e.EndedSkills, other.EndedSkills...)
	e.SpeedChanged = e.SpeedChanged || other.SpeedChanged
	if other.Halted != nil {
		e.Halted = other.Halted
	}
	e.Hits = append(e.Hits, other.Hits...)
	e.Detonations = append(e.Detonations, other.Detonations...)
}

// applyAbnormalLocked runs the damage consequences on a surviving monster:
// retire the status-specific hit consequences, then apply the hit's statuses.
/*
================
applyAbnormalLocked
================
*/
func (s *MonsterState) applyAbnormalLocked(input monsterAbnormalInput, hit abnormal.HitContext, records []abnormal.Record) MonsterAbnormalEffects {
	instance, state, now := input.instance, input.state, input.now
	if instance.Ref.EventActor && !input.scripted {
		// Job war (jobwar_actor.go): the scripted Behemoth takes no status:
		// a stun, a knockdown or a slow would stall its route walk. Only
		// the run's own load stun (StunJobWar) reaches it.
		records = nil
	}
	if s.enragedUntouchableLocked(instance.Gid) {
		// An Enraged unique walking home takes no status (enraged_leash.go).
		records = nil
	}
	if instance.Ref.TreasureChest != monster.TreasureNone {
		// Treasure Rush (treasure.go): a chest takes no status, so no
		// damage over time, stun or slow ever reaches it.
		records = nil
	}
	if instance.CurrentHP == 0 || !hit.Magical && !hit.Attack && len(records) == 0 {
		return MonsterAbnormalEffects{}
	}
	// With no existing block and no incoming status, BreakOnHit has
	// nothing to clear. Keep the active index in sync without a scratch block.
	if instance.Abnormal == nil && len(records) == 0 {
		state.trackAbnormal(instance.Gid, nil)
		return MonsterAbnormalEffects{}
	}
	o := newMonsterAbnormalOwner(input)
	before := o.block.Mask
	if o.block.BreakOnHit(o, hit) {
		o.fx.MaskChanged = true
	}
	for _, r := range records {
		o.names[r.SourceGID] = r.SourceName
		if o.block.Apply(o, r, now) {
			o.fx.MaskChanged = true
		}
	}
	o.fx.MaskChanged = o.fx.MaskChanged || before != o.block.Mask
	o.finish()
	state.queueAIEvents(instance.Gid, o.ai)
	state.trackAbnormal(instance.Gid, instance.Abnormal)
	return o.fx
}

/*
================
trackAbnormal
================
*/
func (state *divisionMonsterState) trackAbnormal(gid uint32, block *abnormal.Block) {
	if block == nil {
		delete(state.abnormalActive, gid)
		return
	}
	if state.abnormalActive == nil {
		state.abnormalActive = make(map[uint32]struct{})
	}
	state.abnormalActive[gid] = struct{}{}
}

/*
================
MonsterAbnormalCandidate

One monster with an active block, by key. The abnormal pass re-reads the
live instance itself (PlanAbnormalUpdate), so the list carries no copy:
a whole monster.Instance is 2304 bytes, and copying one per candidate
every tick was 92% of the live GameWorld's allocation (#4587: 8.7 MB a
tick at about 1,900 candidates, a GC cycle every 10 s).
================
*/
type MonsterAbnormalCandidate struct {
	DivisionID string
	Gid        uint32
}

/*
================
AbnormalCandidates

The monsters whose blocks the retail server's abnormal tick changes at
now. Between two pulses a living monster's block has nothing due (the
player pass asks the same, abnormal.Block.UpdateDue), and planning those
ticks anyway copied the block of every afflicted monster each tick: 5.6%
of all the live GameWorld allocated (2026-12-30). A block without a mask
is listed, so that the update can take it away.
================
*/
func (s *MonsterState) AbnormalCandidates(now int64) []MonsterAbnormalCandidate {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []MonsterAbnormalCandidate
	for _, key := range s.populationKeys() {
		division, state := key.division, s.populationForLease(key.division, key.lease)
		for gid := range state.abnormalActive {
			instance, ok := state.instances.lookup(gid)
			if !ok || instance.Abnormal == nil {
				delete(state.abnormalActive, gid)
				continue
			}
			if instance.CurrentHP > 0 && instance.Abnormal.Mask != 0 && !instance.Abnormal.UpdateDue(now) {
				continue
			}
			out = append(out, MonsterAbnormalCandidate{division, gid})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].DivisionID != out[j].DivisionID {
			return out[i].DivisionID < out[j].DivisionID
		}
		return out[i].Gid < out[j].Gid
	})
	return out
}

// MonsterAbnormalPlan is a dry-run of the abnormal tick on a detached copy. Commit
// applies it only while the live block and HP are still the planned inputs.
/*
================
MonsterAbnormalPlan
================
*/
type MonsterAbnormalPlan struct {
	Division string
	GID      uint32
	before   *abnormal.Block
	beforeHP uint32
	after    monster.Instance
	Effects  MonsterAbnormalEffects
	ai       []monsterAIEvent
}

// PlanAbnormalUpdate evaluates the update without committing anything.
/*
================
PlanAbnormalUpdate
================
*/
func (s *MonsterState) PlanAbnormalUpdate(division string, gid uint32, now int64) (MonsterAbnormalPlan, bool) {
	before, ok := s.Get(division, gid)
	if !ok || before.Abnormal == nil {
		return MonsterAbnormalPlan{}, false
	}
	var records []abnormal.Record
	for _, slot := range before.Abnormal.Slots {
		if slot.Active {
			records = append(records, abnormal.Record{SourceGID: slot.SourceGID, SourceName: slot.SourceName})
		}
	}
	sources := s.PrepareAbnormalSources(division, records)
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(division, gid)
	instance, ok := state.instances.lookup(gid)
	// Resolving source facts released the population door. Reject an
	// intervening hit or status replacement before evaluating its callbacks.
	if !ok || instance.Abnormal != before.Abnormal || instance.CurrentHP != before.CurrentHP {
		return MonsterAbnormalPlan{}, false
	}
	plan := MonsterAbnormalPlan{Division: division, GID: gid, before: instance.Abnormal, beforeHP: instance.CurrentHP}
	copyInstance := instance
	// The dry run must not mutate the live mover; StopMove is a start-only
	// callback, so updates never reach it. It gets no job war switches
	// either (the debit is nil-safe: floor only): the commit debits the
	// Behemoth and records its group hit once (jobwar_actor.go).
	o := newMonsterAbnormalOwner(monsterAbnormalInput{division: division, jobWar: nil, ctx: s.abnormalContext, state: state, ground: s.ground, instance: &copyInstance, now: now, sources: sources})
	if instance.CurrentHP == 0 {
		o.block.ClearAll(o)
		o.fx.MaskChanged = true
	} else if result := o.block.Update(o, now); result.Changed {
		o.fx.MaskChanged = true
	}
	o.finish()
	plan.after, plan.Effects, plan.ai = copyInstance, o.fx, o.ai
	return plan, true
}

/*
==================
CommitAbnormalUpdate

CommitAbnormalUpdate publishes a planned update: HP debits with their
contribution records (credited hits only), corpse settlement at zero HP,
the new block and motion hold.
==================
*/
func (s *MonsterState) CommitAbnormalUpdate(plan MonsterAbnormalPlan, now int64) (MonsterDamageResult, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(plan.Division, plan.GID)
	instance, ok := state.instances.lookup(plan.GID)
	if !ok || instance.Abnormal != plan.before || instance.CurrentHP != plan.beforeHP {
		return MonsterDamageResult{}, false
	}
	before := instance.CurrentHP
	next := instance
	next.Abnormal, next.Motion = plan.after.Abnormal, plan.after.Motion
	var applied uint32
	hits := plan.Effects.Hits
	if s.enragedUntouchableLocked(plan.GID) {
		// An Enraged unique walking home takes no tick either: a bleed
		// laid before the walk runs on, harmless (enraged_leash.go, F41).
		hits = nil
	}
	for _, hit := range hits {
		if next.CurrentHP == 0 {
			break
		}
		credit := uint32(0)
		if hit.Credited {
			credit = hit.CreditGID
		}
		state.recordContribution(plan.GID, credit, hit.Damage)
		debit := min(next.CurrentHP, hit.Damage)
		if next.Ref.EventActor {
			debit = s.jobWar.debit(jobWarDebit{kind: "periodic", gid: plan.GID, credit: credit, hp: next.CurrentHP, maxHP: next.EffectiveMaxHP(), damage: hit.Damage, nowMs: now}) // job war: jobwar_actor.go
		}
		next = finishSummonAction(next, now)
		next.CurrentHP -= debit
		next.DamageSinceSummon += debit
		applied += debit
		s.recordEnragedHitLocked(plan.Division, plan.GID, credit, debit, now)
	}
	if before > 0 && next.CurrentHP == 0 {
		state.settleCorpseLocked(&next, now, s.ground)
		s.noteEnragedDeathLocked(next.Gid, now)
	}
	state.instances.set(plan.GID, next)
	if next.CurrentHP != before || (next.Ref.EventActor && len(hits) > 0) {
		s.noteVitalsLocked(plan.Division, plan.GID, VitalsSourceStatusDamage)
	}
	if plan.Effects.MaskChanged {
		s.noteVitalsLocked(plan.Division, plan.GID, VitalsSourceStatus)
	}
	state.trackAbnormal(plan.GID, next.Abnormal)
	state.queueAIEvents(plan.GID, plan.ai)
	result := MonsterDamageResult{Population: state.lease, Instance: next, BeforeHP: before, CurrentHP: next.CurrentHP, Applied: applied, Fatal: before > 0 && next.CurrentHP == 0}
	if result.Fatal {
		result.Contributions = state.contributionSnapshot(plan.GID)
		result.EnragedLedger = s.enragedLedgerLocked(plan.GID)
	}
	return result, true
}

/*
==================
MonsterAbnormalPayload

MonsterAbnormalPayload is the v1.150 vitals frame body for the mask:
33A6 {gid, source 0x100, flags 4, mask, grade bytes in ascending bit
order over 017FCFC0}.
==================
*/
func MonsterAbnormalPayload(instance monster.Instance) []byte {
	w := wire.NewWriter(12).U32(instance.Gid).U16(uint16(VitalsSourceStatus)).U8(4)
	writeMonsterStatus(w, instance)
	return w.Payload()
}

// MonsterSpeedPayload is 376F (research 30D0): the effective movement pair.
/*
================
MonsterSpeedPayload
================
*/
func MonsterSpeedPayload(instance monster.Instance) []byte {
	return wire.NewWriter(12).U32(instance.Gid).F32(float32(instance.WalkSpeed())).F32(float32(instance.RunSpeed())).Payload()
}

// ForgetAbnormalSource detaches a departing caster from every block in the
// division: later ticks run uncredited, and nobody is cured.
/*
================
ForgetAbnormalSource
================
*/
func (s *MonsterState) ForgetAbnormalSource(division string, gid uint32, name string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, key := range s.populationKeys() {
		if key.division != division {
			continue
		}
		state := s.populationForLease(key.division, key.lease)
		for monsterGID := range state.abnormalActive {
			instance, ok := state.instances.lookup(monsterGID)
			if !ok || instance.Abnormal == nil {
				continue
			}
			block := *instance.Abnormal
			if block.ForgetSource(gid, name) {
				instance.Abnormal = &block
				state.instances.set(monsterGID, instance)
			}
		}
	}
}

// MonsterCorrectionPayload is the B2F5 settle a StopMove publishes.
/*
================
MonsterCorrectionPayload
================
*/
func MonsterCorrectionPayload(gid uint32, pose monster.Pose) []byte {
	return correctionFrame(gid, pose).Payload
}
