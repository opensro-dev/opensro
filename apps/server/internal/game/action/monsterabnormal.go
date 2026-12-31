/*
===========================================================================

monsterabnormal.go - abnormal states on monsters

Resolve caster authority, advance periodic effects, and publish committed damage
and rewards. Loot uses the shared scene publisher so its later lifecycle remains
addressable to every session that received the spawn.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/paramkeeper"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
==================
monsterAbnormalContext

monsterAbnormalContext resolves what MonsterState cannot own for the
abnormal engine: casters (by durable name, as the native object lookup does by GID),
per-actor probability streams and parameters that include self effects.
==================
*/
type monsterAbnormalContext struct{ rt *Runtime }

/*
================
monsterActionReach

Use the attacker's live keeper for both pursuit and final hit admission.
Monster skills author their reach; player equipment cannot contribute to it.
================
*/
func (rt *Runtime) monsterActionReach(instance monster.Instance, skill enterworld.SkillRow) simulation.ActionReach {
	cut := (monsterAbnormalContext{rt}).Param(instance, 0xb7)
	return reducedActionReach(float32(skill.ActionRange), cut)
}

/*
================
caster

Resolve a player source by durable name, then reject a stale runtime GID.
================
*/
func (c monsterAbnormalContext) caster(division string, gid uint32, name string) *enterworld.Character {
	if name == "" {
		return nil
	}
	character := c.rt.findCharacter(division, name)
	if character == nil || gid != 0 && enterworld.ObjectIDForCharacter(character) != gid {
		return nil
	}
	return character
}

/*
================
SourceExists

Abnormal effects can retain either a player caster or a live monster source.
================
*/
func (c monsterAbnormalContext) SourceExists(division string, gid uint32, name string) bool {
	if character := c.caster(division, gid, name); character != nil {
		return true
	}
	if name == "" && gid != 0 {
		return c.rt.captureAbnormalSourceLife(division, gid).exists
	}
	return false
}

/*
================
SourceDead

Read source life state from its authority before assigning periodic damage credit.
================
*/
func (c monsterAbnormalContext) SourceDead(division string, gid uint32, name string) bool {
	if character := c.caster(division, gid, name); character != nil {
		// Only the life fact is weighed, so read it as a value under
		// the read door instead of detaching the whole record (#1943);
		// the snapshot's nil case is the nil character excluded above.
		alive, _, _ := c.rt.characterLifeState(division, character)
		return !alive
	}
	if name == "" && gid != 0 {
		return c.rt.captureAbnormalSourceLife(division, gid).dead
	}
	return false
}

/*
================
Roll

Use the actor-owned probability stream so status checks share combat ordering.
================
*/
func (c monsterAbnormalContext) Roll(division string, owner, key uint32, chance int32) bool {
	if chance <= 0 {
		return false
	}
	proc, err := c.rt.effectOutcome(criticalActor{division: division, monster: owner}, key, uint32(chance))
	return err == nil && proc
}

/*
================
Param

Param reads the monster's keeper value through the same projection combat
uses (RefObjChar base, self effects, abnormal writes).
================
*/
func (c monsterAbnormalContext) Param(instance monster.Instance, id uint16) float32 {
	if id >= 5 && id <= 12 {
		stats, err := combat.MonsterInstanceStats(instance)
		if err != nil {
			return 0
		}
		return float32([...]float64{stats.PhysicalDefense, stats.MagicalDefense, stats.ParryRate, stats.MagicalParry,
			stats.EvasionRate, stats.BlockRate, stats.HitRate, stats.CriticalRate}[id-5])
	}
	var base float32
	switch {
	case id == 0x17:
		return float32(instance.WalkSpeed())
	case id == 0x18:
		return float32(instance.RunSpeed())
	case id == actionSpeedParameter:
		return float32(instance.ActionSpeed())
	case id >= 0x1b && id <= 0x20:
		// The reference loader already converts authored columns to keeper
		// order. Swapping again gives burn the shock resistance and vice versa.
		base = float32(instance.Ref.ElementResist[id-abnormalElementResistBase])
	}
	if instance.Abnormal == nil {
		return base
	}
	definition, ok := paramkeeper.NativeDefinition(id)
	if !ok {
		definition.Maximum = 9999999
	}
	value, err := instance.Abnormal.Evaluate(id, definition, base)
	if err != nil {
		return base
	}
	return value
}

/*
================
RetiresSkill

Reference data is immutable and can be read under the monster transaction.
Self effects are installed instances, not the pending current cast; that
cast is withdrawn by the action owner's cancellation publication.
================
*/
func (c monsterAbnormalContext) RetiresSkill(skillID uint32, all bool) bool {
	if c.rt.deps.SkillData() == nil {
		return false
	}
	row, exists := c.rt.deps.SkillData().SkillByID(skillID)
	return exists && row.RetiresForAbnormal(all, false)
}

/*
================
abnormalRandom

abnormalRandom is the caster's own random stream (keyed by the caster) and the
process rand() the time bomb draws.
================
*/
type abnormalRandom struct {
	rt    *Runtime
	actor criticalActor
	err   error
}

/*
================
Chance

Remember the first random-source error while evaluating one abnormal application.
================
*/
func (r *abnormalRandom) Chance(key uint32, chance int32) bool {
	if chance <= 0 || r.err != nil {
		return false
	}
	proc, err := r.rt.effectOutcome(r.actor, key, uint32(chance))
	if err != nil {
		r.err = err
	}
	return proc
}

/*
================
Rand

Provide the native fifteen-bit random draw used by time-bomb damage.
================
*/
func (r *abnormalRandom) Rand() int32 {
	if r.err != nil {
		return 0
	}
	value, err := r.rt.CombatRoll()
	if err != nil {
		r.err = err
		return 0
	}
	return int32(value & 0x7fff)
}

/*
================
rollPlayerOnMonster

rollPlayerOnMonster ports the native abnormal roll for a player's hit on a monster target.
Confusion eligibility belongs to target admission; the roll does
not discard a successful roll by monster type or grade.
================
*/
func (rt *Runtime) rollPlayerOnMonster(division string, c *enterworld.Character, params *abnormal.SkillParams, target monster.Instance) ([]abnormal.Record, error) {
	if params == nil || !params.Present() {
		return nil, nil
	}
	ctx := monsterAbnormalContext{rt}
	stats, _, err := rt.playerCombatStats(division, c)
	if err != nil {
		return nil, err
	}
	values := stats.SkillParameters
	in := abnormal.RollInput{
		Params:      params,
		TargetLevel: target.Ref.Level,
		TargetBonus: ctx.Param(target, 0xa9),
		CasterLevel: stats.Level,
		// The native skill modifier lookup: the caster's learned setv dictionary.
		CasterModifier: func(key uint32) (uint32, bool) {
			slot, known := enterworld.SkillParameterFromKey(key)
			if !known {
				return 0, false
			}
			return values[slot], values[slot] != 0
		},
		SourceGID:  enterworld.ObjectIDForCharacter(c),
		TargetGID:  target.Gid,
		SourceName: c.Name,
	}
	for i := range in.TargetResist {
		in.TargetResist[i] = float32(target.Ref.ElementResist[i])
	}
	random := &abnormalRandom{rt: rt, actor: criticalActor{division: division, character: c.Name}}
	records := abnormal.Roll(in, random)
	return records, random.err
}

/*
==================
monsterAbnormalFrames

monsterAbnormalFrames publishes the consequences of a committed impact or
update: withdrawn casts (570), the B2F5 stop, the 376F speed pair
and the vitals mask (dirty bit 0x100).
==================
*/
func (rt *Runtime) monsterAbnormalFrames(division string, instance monster.Instance, effects simulation.MonsterAbnormalEffects) []wire.Frame {
	var frames []wire.Frame
	if effects.CancelActions {
		frames = append(frames, rt.interruptMonsterCast(division, instance.Gid)...)
	}
	if len(effects.EndedSkills) != 0 {
		payload, err := (wire.EndedEffectInstances{InstanceTokens: effects.EndedSkills}).Encode()
		if err != nil {
			panic(err)
		}
		frames = append(frames, wire.Frame{Opcode: wire.OpEndedEffectInstances, Payload: payload})
	}
	if effects.Halted != nil {
		frames = append(frames, wire.Frame{Opcode: 0xB2F5, Payload: simulation.MonsterCorrectionPayload(instance.Gid, *effects.Halted)})
	}
	if effects.SpeedChanged {
		frames = append(frames, wire.Frame{Opcode: 0x376F, Payload: simulation.MonsterSpeedPayload(instance)},
			wire.ActionSpeedFrame(instance.Gid, float32(instance.ActionSpeed())))
	}
	if effects.MaskChanged {
		frames = append(frames, wire.Frame{Opcode: simulation.OpVitalsUpdate, Payload: simulation.MonsterAbnormalPayload(instance)})
	}
	return frames
}

/*
================
advanceMonsterAbnormals

advanceMonsterAbnormals runs the native abnormal update for every monster with an active block:
expiry, damage-over-time ticks, time-bomb detonation and mask publication.
================
*/
func (rt *Runtime) advanceMonsterAbnormals(nowMs int64) []simulation.DivisionFrames {
	if rt.Monsters == nil {
		return nil
	}
	var out []simulation.DivisionFrames
	// One reward roster per division serves the whole pass: the roster
	// is a division snapshot (membership, poses, parties), and building
	// it per monster was the abnormal pass's largest allocation (#2029).
	rosters := make(map[string]*rewardRoster)
	for _, candidate := range rt.Monsters.AbnormalCandidates(nowMs) {
		out = append(out, rt.advanceMonsterAbnormalInPass(candidate.DivisionID, candidate.Gid, nowMs, rosters)...)
	}
	return out
}

/*
================
passRoster

The settling roster for one abnormal candidate. Within a pass the
first candidate of a division builds the roster and later candidates
copy it, so the snapshot freezes at the pass's first abnormal - a
window of one tick. The per-monster verdict (companionKill) is
written to the copy only, never to the shared snapshot. A nil cache
(a lone advance outside a pass) always builds fresh.

monsterRewardRoster ignores its actor argument today; if that ever
changes, this sharing must go.
================
*/
func (rt *Runtime) passRoster(cache map[string]*rewardRoster, division string, character *enterworld.Character, nowMs int64) rewardRoster {
	if cache != nil {
		if shared, ok := cache[division]; ok {
			return *shared
		}
	}
	built := rt.monsterRewardRoster(division, character, nowMs)
	if cache != nil {
		cache[division] = &built
	}
	return built
}

/*
================
advanceMonsterAbnormal

Commit periodic damage and rewards together, then publish the resulting life, loot and status changes.
A lone advance outside a pass always builds its own reward roster.
================
*/
func (rt *Runtime) advanceMonsterAbnormal(division string, gid uint32, nowMs int64) []simulation.DivisionFrames {
	return rt.advanceMonsterAbnormalInPass(division, gid, nowMs, nil)
}

/*
================
abnormalFatalHitOwner

The player the reference server's monster-death event names for a death
in this update: the attacker of the tick that emptied the HP. A status
tick lands through the victim's own hit processing with the record's
source looked up by id as the attacker (or none for a source gone from
the world, or a dead source's non-lethal tick), and that processing
raises the death event with it; a pet's or COS's attacker becomes its
owner on the way. Hits stop at the death (monsterAbnormalOwner.Hit), so
on a fatal update the fatal tick is the last one. Used for the Battle
Arena's kill credit only; the rewards keep the roster's owner above.
================
*/
func abnormalFatalHitOwner(ctx monsterAbnormalContext, division string, hits []simulation.MonsterAbnormalHit) *enterworld.Character {
	if len(hits) == 0 {
		return nil
	}
	fatal := hits[len(hits)-1]
	if !fatal.Credited {
		return nil
	}
	return ctx.rewardOwner(division, fatal.SourceGID, fatal.SourceName)
}

/*
================
burnKillDoor

The door of a status update that can kill: the reward owner and every
source its ticks credit, who may hold no damage row yet.
================
*/
func burnKillDoor(owner *enterworld.Character, plan simulation.MonsterAbnormalPlan) killDoor {
	door := killDoor{held: []*enterworld.Character{owner}, targets: []uint32{plan.GID}}
	for _, hit := range plan.Effects.Hits {
		if hit.Credited {
			door.credits = append(door.credits, hit.CreditGID)
		}
	}
	return door
}

/*
================
advanceMonsterAbnormalInPass

advanceMonsterAbnormal within a pass: rosters carries the pass's
per-division reward rosters (nil outside a pass).
================
*/
func (rt *Runtime) advanceMonsterAbnormalInPass(division string, gid uint32, nowMs int64, rosters map[string]*rewardRoster) []simulation.DivisionFrames {
	unlock := rt.lockDivision(division)
	defer unlock()
	plan, ok := rt.Monsters.PlanAbnormalUpdate(division, gid, nowMs)
	if !ok {
		return nil
	}
	ctx := monsterAbnormalContext{rt}
	// The first credited hit's caster owns the reward roster, as the burn
	// and bleeding owners did; uncredited ticks settle without a killer.
	var character *enterworld.Character
	companion := false
	for _, hit := range plan.Effects.Hits {
		if hit.Credited {
			if character = ctx.rewardOwner(division, hit.SourceGID, hit.SourceName); character != nil {
				companion = ctx.caster(division, hit.SourceGID, hit.SourceName) == nil
				break
			}
		}
	}
	// Only a death reads the roster or changes a character: a tick that
	// cannot kill opens no character door (kill_door.go).
	canKill := plan.CanKill()
	roster := rewardRoster{division: division}
	if canKill {
		roster = rt.passRoster(rosters, division, character, nowMs)
		roster.characters = rt.killDoorCharacters(roster, burnKillDoor(character, plan))
	}
	// A pet's or COS's burn credits its owner's rewards but no quest kill.
	roster.companionKill = companion
	roster.arenaKiller, roster.arenaKillerSet = abnormalFatalHitOwner(ctx, division, plan.Effects.Hits), true
	var impact simulation.MonsterDamageResult
	var settlement monsterSettlement
	commit := func() bool {
		var ok bool
		impact, ok = rt.Monsters.CommitAbnormalUpdate(plan, nowMs)
		if !ok {
			return false
		}
		if impact.Fatal {
			pose := monster.Pose{}
			if mover, found := rt.Monsters.Mover(division, gid); found {
				pose = mover.LivePoseAt(nowMs, nil)
			}
			settlement = rt.settleStrikeFatal(division, character, roster, canKill, impact, pose, nowMs)
		}
		return true
	}
	var committed bool
	if len(roster.characters) == 0 {
		committed = commit()
	} else {
		committed = rt.deps.UpdateManyDeferred(roster.characters, "monster-abnormal", commit)
	}
	if !committed {
		return nil
	}
	if hits := plan.Effects.Hits; impact.Fatal && len(hits) > 0 {
		last := hits[len(hits)-1]
		if last.SavageRend && last.Credited {
			owner := ctx.rewardOwner(division, last.SourceGID, last.SourceName)
			if owner != nil {
				if step, ok := rt.wolfCompanion(division, owner, last.SourceGID, nowMs); ok {
					rt.grantRendKillShield(step, last.Applied)
				}
			}
		}
	}
	// The pass's door has closed: a sharing kill's deferred fan-out
	// runs now, before the settlement is published (#4883).
	rt.settleQuestKillShares(division, &settlement)
	rt.trackAchievementKills(division, &settlement)
	rt.payNasrunUniqueHonor(character, &settlement, nowMs)
	var public []wire.Frame
	var private []privateFrames
	send := func(id int64, frames ...wire.Frame) {
		for i := range private {
			if private[i].id == id {
				private[i].frames = append(private[i].frames, frames...)
				return
			}
		}
		private = append(private, privateFrames{id, frames})
	}
	for _, hit := range plan.Effects.Hits {
		// The reference server emits 3058 privately to the credited source; v1.150's
		// client handler is 3128 -> 74FE80 (gid, raw damage). The detonation has its
		// own public presentation below.
		if source := ctx.rewardOwner(division, hit.SourceGID, hit.SourceName); source != nil && hit.Credited && hit.Reason == abnormalDamageOverTimeReason {
			send(source.ID, abnormalDamageFrame(gid, hit.Damage))
		}
	}
	for _, slot := range plan.Effects.Detonations {
		public = append(public, timeBombFrame(gid, slot.Damage1C, impact.Fatal))
	}
	// The HP these ticks took reaches the monster's holders with the
	// tick's other changes (monstervitals.go), never a public frame.
	var recipients []RecipientFrames
	if impact.Fatal {
		public = append(public, monsterLifeDeadFrame(gid))
		public = append(public, rt.groundReferences(settlement.drops)...)
		for _, drop := range settlement.drops {
			public = append(public, wire.DropBroadcastFrames(drop.SpawnRow(true))...)
		}
		rt.announceSealDrops(division, impact.Instance.Ref.Name, settlement.drops, nowMs)
		public = append(public, settlement.public...)
		if character != nil {
			send(character.ID, wire.ProgressionPrivateFrames(settlement.actorFrames)...)
		}
		recipients = settlement.others
		public = append(public, wire.Frame{Opcode: simulation.OpVitalsUpdate, Payload: simulation.MonsterAbnormalPayload(impact.Instance)})
		rt.queueMonsterDefeat(division, gid, nowMs+monsterDeathPresentationRetention.Milliseconds())
	} else {
		public = append(public, rt.monsterAbnormalFrames(division, impact.Instance, plan.Effects)...)
	}
	var out []simulation.DivisionFrames
	if len(public) > 0 {
		batch := simulation.DivisionFrames{DivisionID: division, SourceGID: gid}
		for _, f := range public {
			batch.Frames = append(batch.Frames, simulation.Frame{Opcode: f.Opcode, Payload: f.Payload, Current: f.Current, OnceKey: f.OnceKey, Scope: f.Scope})
		}
		out = append(out, batch)
	}
	for _, p := range private {
		batch := simulation.DivisionFrames{DivisionID: division, OnlyCharacterID: p.id}
		for _, f := range p.frames {
			batch.Frames = append(batch.Frames, simulation.Frame{Opcode: f.Opcode, Payload: f.Payload, Current: f.Current, OnceKey: f.OnceKey, Scope: f.Scope})
		}
		out = append(out, batch)
	}
	return append(out, recipientDivisionFrames(division, recipients)...)
}

/*
================
privateFrames

Keep each character's progression packets separate from the public monster update.
================
*/
type privateFrames struct {
	id     int64
	frames []wire.Frame
}

/*
================
timeBombFrame

timeBombFrame is the native detonation broadcast (research B0BC), v1.150
B3C6 type 4 (client 7756D0): flags (80 fatal), victim gid, u16 damage.
================
*/
func timeBombFrame(gid, damage uint32, fatal bool) wire.Frame {
	flags := uint8(0)
	if fatal {
		flags = 0x80
	}
	return wire.Frame{Opcode: 0xB3C6, Payload: wire.NewWriter(8).U8(4).U8(flags).U32(gid).U16(uint16(damage)).Payload()}
}

/*
==================
monsterImpactAbnormalFrames

monsterImpactAbnormalFrames follows committed impacts on a survivor:
withdrawn casts, the stop, the speed pair and, when its status changed,
the status frame (flags 4). Its HP rides no public frame: the reference
server broadcasts a monster's status alone and sends its HP only to the
players that hold it, once per tick (monstervitals.go). Lanes whose own
result frame carries no status answer (a hawk strike, a pulse or a
returned hit, a Temptation fight) publish through here too (#3680).
==================
*/
func (rt *Runtime) monsterImpactAbnormalFrames(division string, gid uint32, impacts []simulation.MonsterDamageResult) []wire.Frame {
	var effects simulation.MonsterAbnormalEffects
	for _, impact := range impacts {
		effects.Merge(impact.Abnormal)
	}
	instance, ok := rt.Monsters.Get(division, gid)
	if !ok || instance.CurrentHP == 0 {
		return nil
	}
	return rt.monsterAbnormalFrames(division, instance, effects)
}

/*
================
rollMonsterImpactStatus

The native abnormal roll uses a creature's level without the player's learned setv modifiers.
The source is the companion, independently of the owner's reward credit.
================
*/
func (rt *Runtime) rollMonsterImpactStatus(caster monsterImpactCaster, params *abnormal.SkillParams, target monster.Instance) ([]abnormal.Record, error) {
	if caster.character != nil {
		return rt.rollPlayerOnMonster(caster.division, caster.character, params, target)
	}
	if params == nil || !params.Present() {
		return nil, nil
	}
	ctx := monsterAbnormalContext{rt}
	in := abnormal.RollInput{Params: params, TargetLevel: target.Ref.Level,
		TargetBonus: ctx.Param(target, 0xa9), CasterLevel: caster.level,
		SourceGID: caster.actor.monster, TargetGID: target.Gid}
	for i := range in.TargetResist {
		in.TargetResist[i] = float32(target.Ref.ElementResist[i])
	}
	random := &abnormalRandom{rt: rt, actor: caster.actor}
	records := abnormal.Roll(in, random)
	return records, random.err
}

/*
================
rewardOwner

A companion's periodic damage retains the companion as source while the
owner receives experience and loot, as for a direct COS kill.
================
*/
func (c monsterAbnormalContext) rewardOwner(division string, gid uint32, name string) *enterworld.Character {
	if player := c.caster(division, gid, name); player != nil {
		return player
	}
	if name == "" {
		return c.rt.characterByCosGID(division, gid)
	}
	return nil
}

/*
================
SourceCreditGID

Capture COS owner credit before entering the population damage transaction.
The status record and hostility ledger continue to name the actual source.
================
*/
func (c monsterAbnormalContext) SourceCreditGID(division string, gid uint32, name string) uint32 {
	if owner := c.rewardOwner(division, gid, name); owner != nil {
		return enterworld.ObjectIDForCharacter(owner)
	}
	return gid
}
