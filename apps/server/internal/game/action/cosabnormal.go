/*
===========================================================================

cosabnormal.go - abnormal-state blocks of pets (COS)

The division owns each pet's working block. Source facts are captured before
the owner's character transaction so status callbacks cannot reenter the
authority store while its write lock is held.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/domain"
	"strings"
	"sync"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/internal/vitals"
	"opensro.online/server/internal/game/item/wire"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
cosAbnormalEntry

Natively the COS block at +0x34C is cured independently of its owner's statuses.
================
*/
type cosAbnormalEntry struct {
	division string
	name     string
	gid      uint32
	block    *abnormal.Block
}

/*
================
cosAbnormalStore

Keep immutable pet blocks separate from the character's player block.
================
*/
type cosAbnormalStore struct {
	mu     sync.Mutex
	blocks map[cosAbnormalKey]cosAbnormalEntry
}

/*
================
cosAbnormalKey

The map identity of one summoned pet: the division and owner name
case-folded, with the summoned object's gid, so a replacement pet
inherits no status. A comparable triple, not a built string - the
judged pet tick weighs this identity twice a tick and it never
changes for a summoned pet's life (#2033).
================
*/
type cosAbnormalKey struct {
	division, name string
	gid            uint32
}

/*
================
cosAbnormalKeyFor

Fold one raw (division, name, gid) triple into its map identity.
================
*/
func cosAbnormalKeyFor(division, name string, gid uint32) cosAbnormalKey {
	return cosAbnormalKey{division: strings.ToLower(division), name: strings.ToLower(name), gid: gid}
}

/*
================
cosAbnormal

Return the committed immutable block for one summoned pet.
================
*/
func (rt *Runtime) cosAbnormal(division, name string, gid uint32) *abnormal.Block {
	return rt.cosAbnormalKeyed(cosAbnormalKeyFor(division, name, gid))
}

/*
================
cosAbnormalKeyed

Return the committed immutable block for one folded pet identity.
================
*/
func (rt *Runtime) cosAbnormalKeyed(key cosAbnormalKey) *abnormal.Block {
	rt.cosAbnormals.mu.Lock()
	defer rt.cosAbnormals.mu.Unlock()
	return rt.cosAbnormals.blocks[key].block
}

/*
================
storeCosAbnormal

Copy on publication so a later callback cannot mutate a committed block.
================
*/
func (rt *Runtime) storeCosAbnormal(division, name string, gid uint32, block *abnormal.Block) {
	rt.cosAbnormals.mu.Lock()
	defer rt.cosAbnormals.mu.Unlock()
	key := cosAbnormalKeyFor(division, name, gid)
	if block == nil || (block.Mask == 0 && !block.Active()) {
		delete(rt.cosAbnormals.blocks, key)
		return
	}
	if rt.cosAbnormals.blocks == nil {
		rt.cosAbnormals.blocks = map[cosAbnormalKey]cosAbnormalEntry{}
	}
	copied := *block
	rt.cosAbnormals.blocks[key] = cosAbnormalEntry{division: division, name: name, gid: gid, block: &copied}
}

/*
================
cosAbnormalCandidates

Release the block registry before entering any character transaction.
================
*/
func (rt *Runtime) cosAbnormalCandidates() []cosAbnormalEntry {
	rt.cosAbnormals.mu.Lock()
	defer rt.cosAbnormals.mu.Unlock()
	out := make([]cosAbnormalEntry, 0, len(rt.cosAbnormals.blocks))
	for _, entry := range rt.cosAbnormals.blocks {
		out = append(out, entry)
	}
	return out
}

/*
================
cosAbnormalOwner

Adapt a pet's working block without reading the authority store from callbacks.
================
*/
type cosAbnormalOwner struct {
	pet           *enterworld.CharacterCOS
	rt            *Runtime
	division      string
	c             *enterworld.Character
	block         *abnormal.Block
	now           int64
	sources       map[uint32]abnormalSourceState
	changed       bool
	fatal         bool
	gearHPPercent float64
	aliveBefore   bool
	died          bool
	// winnerName is the player who killed the pet ("" for a monster
	// or companion killer), stamped by applyCOSHitInDoor for a fatal
	// hit and by Hit for a fatal periodic hit, so the death
	// settlement can name the dealer on its cargo log line (cosdeath.go).
	winnerName string
	// winnerAccount is that player's account ("" with winnerName): the
	// scattered cargo is stamped lost to it, for job honor (jobhonor.go).
	winnerAccount string
	// winnerCape is the fatal dealer's free-battle group (0 for a
	// monster dealer): the kill credit's relation gate on a transport's
	// cargo reads it at settlement (cosdeath.go). A companion dealer
	// answers with its owner's group.
	winnerCape                         uint8
	ref                                *enterworld.CharacterRef
	hpChanged, mpChanged, speedChanged bool
	private                            []wire.Frame
	public                             []wire.Frame
	hits                               []abnormalHit
	detonations                        []abnormal.Slot
}

/*
================
newCosAbnormalOwner

Copy the active pet's block; source facts are admitted before the write lock.
================
*/
func (rt *Runtime) newCosAbnormalOwner(division string, c *enterworld.Character, now int64) *cosAbnormalOwner {
	var pet *enterworld.CharacterCOS
	if c != nil {
		pet = c.ActiveCOS
	}
	return rt.newCosAbnormalOwnerForPet(division, c, pet, now)
}

/*
================
newCosAbnormalOwnerForPet

The authority transaction supplies the selected canonical companion. Source
snapshots and write callbacks therefore never change a sister companion.
================
*/
func (rt *Runtime) newCosAbnormalOwnerForPet(division string, c *enterworld.Character, pet *enterworld.CharacterCOS, now int64) *cosAbnormalOwner {
	o := &cosAbnormalOwner{rt: rt, division: division, c: c, pet: pet, now: now, block: &abnormal.Block{}}
	if c == nil || pet == nil {
		return o
	}
	o.aliveBefore = pet.CurrentHP > 0
	if ref, bonus, valid := rt.cosReferenceWithGear(pet, c); valid {
		o.ref = ref
		o.gearHPPercent = bonus
	}
	if current := rt.cosAbnormal(division, c.Name, pet.GID); current != nil {
		copied := *current
		o.block = &copied
	}
	return o
}

/*
================
commit

Retire dead pets' statuses before publishing their replacement snapshot.
================
*/
func (o *cosAbnormalOwner) commit() {
	if o.c == nil || o.pet == nil {
		return
	}
	if o.ref != nil && o.ref.TidWord>>11 == domain.PickupPetBand {
		// Inference: pickup immunity also retires old periodic-effect blocks;
		// rental expiration is owned by TickCompanionSatiety, never combat.
		o.rt.storeCosAbnormal(o.division, o.c.Name, o.pet.GID, nil)
		return
	}
	if o.fatal || o.pet.CurrentHP == 0 {
		pet := o.pet
		pet.ResolveStacks = 0
		pet.ArcaneMagicPercent = 0
		if o.aliveBefore && !o.died {
			o.died = true
			o.rt.cancelCompanionCasts(o.division, o.c, pet.GID)
			o.StopMove()
			// The port's persisted summon flag must agree with native LIFE=2
			// (set on death), or the revival item rejects the dead pet.
			pet.StateFlags &^= 1
			// The native COS death (for pets and summoned COS alike) releases the
			// dead COS from its owner at once
			// (release, record removal and retire, 0x30C9):
			// the corpse leaves the world and the record stays on its item.
			pet.Summoned = false
			pet.StateFlags &^= cosStateSummoned
			o.private = append(o.private, companionItemStateFrames(o.c, pet)...)
			if pet.Mounted {
				// The corpse and its cargo stay where the rider was, not
				// at the vehicle's stale parked pose ("Trader goods").
				o.rt.unmountCompanion(o.division, o.c, pet, o.now)
				o.public = append(o.public, wire.Frame{Opcode: wire.OpCosRideState,
					Payload: wire.EncodeCosRideState(enterworld.ObjectIDForCharacter(o.c), false, pet.GID)})
				o.public = append(o.public, o.rt.refreshMovementEffects(o.division, o.c, o.now)...)
			}
			if o.rt.AttackPetExpansion && o.ref != nil && o.ref.TidWord>>11 == attackPetBand && pet.BroodStage == 0 {
				group := domain.CombatPetDeathCooldownGroup
				until := max(itemCooldownUntil(o.c, nil, group), o.now+combatPetDeathLockMs)
				armItemCooldown(o.c, nil, group, until)
				o.private = append(o.private, combatPetRecoveryFrame(until-o.now))
			}
			o.rt.settleCompanionDeath(o)
		}
		o.changed = o.block.ClearAll(o) || o.changed
		o.fatal = true
	}
	o.rt.storeCosAbnormal(o.division, o.c.Name, o.pet.GID, o.block)
}

/*
================
Alive

A missing or depleted pet cannot admit a new status.
================
*/
func (o *cosAbnormalOwner) Alive() bool {
	return o.c != nil && o.pet != nil && o.pet.CurrentHP > 0 &&
		(o.ref == nil || o.ref.TidWord>>11 != domain.PickupPetBand)
}

/*
================
IsPlayer

Pet statuses do not use the player's private snapshot channel.
================
*/
func (o *cosAbnormalOwner) IsPlayer() bool { return false }

/*
================
IsMonster

A summoned pet must not dispatch monster AI callbacks.
================
*/
func (o *cosAbnormalOwner) IsMonster() bool { return false }

/*
================
CurrentHP

Expose the pet's vitals, never its owning character's HP.
================
*/
func (o *cosAbnormalOwner) CurrentHP() uint32 {
	if !o.Alive() {
		return 0
	}
	return o.pet.CurrentHP
}

/*
================
MaxHP

Read the effective authored maximum, including status modifiers.
================
*/
func (o *cosAbnormalOwner) MaxHP() uint32 {
	return uint32(o.Param(abnormalMaxHPParam))
}

/*
================
MaxMP

Read the effective authored maximum, not the pet's depleted current gauge.
================
*/
func (o *cosAbnormalOwner) MaxMP() uint32 {
	return uint32(o.Param(abnormalMaxMPParam))
}

/*
================
Param

Evaluate the pet's own RefObjChar keeper and independent abnormal writes.
================
*/
func (o *cosAbnormalOwner) Param(id uint16) float32 {
	return cosParameter(o.ref, o.pet, o.block, id)
}

/*
================
SourceExists

Use values admitted before the authority write, including absent sources.
================
*/
func (o *cosAbnormalOwner) SourceExists(gid uint32) bool {
	return o.sources[gid].exists
}

/*
================
SourceDead

Read the admitted life state without acquiring another store lock.
================
*/
func (o *cosAbnormalOwner) SourceDead(gid uint32) bool {
	return o.sources[gid].dead
}

/*
================
Roll

Pet effects use the owner's deterministic effect stream.
================
*/
func (o *cosAbnormalOwner) Roll(key uint32, chance int32) bool {
	if chance <= 0 || o.c == nil {
		return false
	}
	proc, err := o.rt.effectOutcome(criticalActor{division: o.division, character: o.c.Name}, key, uint32(chance))
	return err == nil && proc
}

/*
================
Now

All callbacks share the admitted simulation timestamp.
================
*/
func (o *cosAbnormalOwner) Now() int64 { return o.now }

/*
================
ParamsChanged

Clamp gauges when a status changes a maximum; defer speed publication until
all callbacks commit. A COS never emits the player's private stat packet.
================
*/
func (o *cosAbnormalOwner) ParamsChanged(speed bool) {
	o.speedChanged = o.speedChanged || speed
	if !o.Alive() || o.ref == nil {
		return
	}
	pet := o.pet
	hp, mp := min(pet.CurrentHP, o.MaxHP()), min(pet.CurrentMP, o.MaxMP())
	o.hpChanged = o.hpChanged || hp != pet.CurrentHP
	o.mpChanged = o.mpChanged || mp != pet.CurrentMP
	pet.CurrentHP, pet.CurrentMP = hp, mp
}

/*
================
SetMotion

Pet status publication has no independent motion carrier in this adapter.
================
*/
func (o *cosAbnormalOwner) SetMotion(uint8, uint8, float32) {}

/*
================
CancelActions

Natively the summoned mover stops before its pending command is canceled.
================
*/
func (o *cosAbnormalOwner) CancelActions(bool) { o.StopMove() }

/*
================
StopMove

Collection COS own a follower segment; a mounted transport shares its rider's
movement owner. Both paths settle once and collect the native correction.
================
*/
func (o *cosAbnormalOwner) StopMove() {
	o.public = append(o.public, o.rt.stopCompanionMovement(o.division, o.c, o.pet, o.now)...)
}

/*
================
AIEvent

Monster-only status events do not apply to COS owners.
================
*/
func (o *cosAbnormalOwner) AIEvent(uint8, uint8, uint32) {}

/*
================
Hit

Commit periodic damage to the COS, never its owner. The block's callback owns
poison's nonlethal rule; lethal burn/bleeding use the common pet death commit.
================
*/
func (o *cosAbnormalOwner) Hit(source uint32, credited bool, damage uint32, reason uint8, _ abnormal.Status) {
	if !o.Alive() || damage == 0 {
		return
	}
	pet := o.pet
	if credited && source == pet.GID {
		return
	}
	// The reference server enters the rider's battle state for credited periodic hits too.
	// A vanished/uncredited source is passed as null and skips that branch.
	if credited && enterworld.CharacterAlive(o.c) {
		o.public = append(o.public, o.rt.enterBattleState(o.division, o.c, o.now)...)
	}
	if o.sources[source].killer.monster != nil && o.rt.petShieldRecipientAllowed(o.division, o.c) {
		damage = o.rt.absorbPetShield(o.division, pet.GID, damage, o.now)
	}
	pet.CurrentHP -= vitals.HitDebit(pet.CurrentHP, damage)
	o.hits = append(o.hits, abnormalHit{source: source, credited: credited, damage: damage, reason: reason})
	o.hpChanged = true
	o.fatal = pet.CurrentHP == 0
	if o.fatal && credited {
		// The periodic kill credits its source like any hit: stamp the
		// fatal dealer from the facts captured before the write (a
		// companion source already answers with its owner there), so
		// the death settlement gates a transport's cargo on the burn
		// dealer's relation too, not only a strike's (cosdeath.go).
		if dealer := o.sources[source].killer.player; dealer != nil {
			o.winnerName = dealer.Name
			o.winnerAccount = honorAccount(dealer)
			_, o.winnerCape = o.rt.playerRelationEquipment(dealer)
		}
	}
}

/*
================
ConsumeResources

The resource-debit carrier preserves one HP and saturates MP at zero.
================
*/
func (o *cosAbnormalOwner) ConsumeResources(hp, mp int32, _ uint8) {
	if !o.Alive() {
		return
	}
	pet := o.pet
	if hp > 0 {
		pet.CurrentHP = uint32(max(int64(pet.CurrentHP)-int64(hp), 1))
		o.hpChanged = true
	}
	if mp > 0 {
		pet.CurrentMP = uint32(max(int64(pet.CurrentMP)-int64(mp), 0))
		o.mpChanged = true
	}
}

/*
================
Detonate

The native detonation keeps authored explosion damage for the packet even on overkill.
================
*/
func (o *cosAbnormalOwner) Detonate(slot abnormal.Slot) {
	o.detonations = append(o.detonations, slot)
	o.Hit(slot.SourceGID, true, slot.Damage1C, abnormalBombReason, abnormal.TimeBomb)
}

/*
================
cosAbnormalPublication

Publish the pet's shared abnormal mask without a player-only private snapshot.
================
*/
func (rt *Runtime) cosAbnormalPublication(gid uint32, o *cosAbnormalOwner) []wire.Frame {
	if o == nil || o.c == nil || o.pet == nil {
		return nil
	}
	// The state snapshot (server 30D2, v1.150 0x36C7) is sent natively only when
	// vfunc +1C reports a player; the client applies 0x36C7 to the local
	// player (client 77C110). A COS publishes its mask through the shared vitals
	// channel (dirty bit 0x100 -> 33A6) alone.
	frames := append([]wire.Frame(nil), o.public...)
	if o.hpChanged || o.mpChanged {
		pet := o.pet
		frames = append(frames, wire.Frame{Opcode: simulation.OpVitalsUpdate,
			Payload: simulation.VitalsRefreshWithSourcePayload(gid, simulation.VitalsSourceFlags(abnormalStatusVitalsSource),
				simulation.Vitals{CurrentHP: pet.CurrentHP, CurrentMP: pet.CurrentMP})})
	}
	for _, slot := range o.detonations {
		frames = append(frames, timeBombFrame(gid, slot.Damage1C, o.fatal))
	}
	if o.speedChanged {
		frames = append(frames, rt.refreshCosAbnormalSpeed(o)...)
		frames = append(frames, wire.ActionSpeedFrame(gid, o.Param(actionSpeedParameter)))
	}
	if o.died {
		first := len(frames)
		life := beginFatalLifePublication(gid)
		baseline, dead := life.publishDeathBaseline(), life.publishDead()
		frames = append(frames, wire.Frame{Opcode: baseline.opcode, Payload: baseline.payload},
			wire.Frame{Opcode: dead.opcode, Payload: dead.payload})
		// The release follows the death: the actor's transient work
		// retires and the released COS leaves every view.
		frames = append(frames, rt.retireCosRuntime(o.division, o.c, gid)...)
		frames = append(frames, wire.Frame{Opcode: wire.OpObjectDespawn, Payload: wire.ObjectDespawn{Gid: gid}.Encode(),
			Scope: []domain.ObjectScopeChange{{GID: gid}}})
		// Owners and escorts can hold the victim without seeing its killer.
		framesObservedBy(gid, o.c.Name, frames[first:])
	}
	if o.changed {
		block := rt.cosAbnormal(o.division, o.c.Name, gid)
		frames = append(frames, wire.Frame{Opcode: simulation.OpVitalsUpdate, Payload: abnormalVitalsPayload(gid, block)})
	}
	return frames
}

/*
================
characterByCosGID

Resolve a currently summoned pet to its owning character before mutation.

The gid to owner index (cosownerindex.go) answers first, and its hit
is verified against the owner's own records before it is trusted: a
gid the index cannot vouch for falls back to the division walk,
which then notes what it found. The walk was the whole cost of this
question (#2138) and stays only as the authority behind the index,
so a missed maintenance door costs one walk, never a wrong owner. A
walk that finds nobody is remembered until the next pet is noted
(cosOwnerIndex.noteMiss), so a gid that is no pet costs one walk, not
one per tick.
================
*/
func (rt *Runtime) characterByCosGID(division string, gid uint32) *enterworld.Character {
	if gid == 0 || rt.deps == nil {
		return nil
	}
	if owner := rt.cosOwners.owner(division, gid); owner != nil {
		if owner.CompanionByGID(gid) != nil {
			return owner
		}
		// The index vouched for a pet the owner no longer holds:
		// forget the stale entry and let the walk answer.
		rt.cosOwners.forget(division, gid)
	}
	if rt.cosOwners.missed(division, gid) {
		return nil
	}
	for _, character := range rt.deps.CharactersForDivision(division) {
		if character != nil && character.CompanionByGID(gid) != nil {
			rt.cosOwners.note(division, gid, character)
			return character
		}
	}
	rt.cosOwners.noteMiss(division, gid)
	return nil
}

/*
================
advanceCosAbnormals

Tick a detached candidate list so registry and authority locks never nest.
================
*/
func (rt *Runtime) advanceCosAbnormals(now int64) []simulation.DivisionFrames {
	var out []simulation.DivisionFrames
	seen := map[cosAbnormalKey]bool{}
	for _, entry := range rt.cosAbnormalCandidates() {
		seen[cosAbnormalKeyFor(entry.division, entry.name, entry.gid)] = true
		out = append(out, rt.advanceOneCosAbnormal(entry, now)...)
	}
	// A pet can hold effect words (coswords.go) without any block.
	for _, entry := range rt.cosWordCandidates() {
		if seen[cosAbnormalKeyFor(entry.division, entry.name, entry.gid)] {
			continue
		}
		out = append(out, rt.advanceOneCosAbnormal(entry, now)...)
	}
	return out
}

/*
================
advanceOneCosAbnormal

Admit source facts before the character write, then publish the committed mask.
================
*/
func (rt *Runtime) advanceOneCosAbnormal(entry cosAbnormalEntry, now int64) []simulation.DivisionFrames {
	unlock := rt.lockDivision(entry.division)
	defer unlock()
	c := rt.findCharacter(entry.division, entry.name)
	if run := rt.sookRun(entry.division, c); run != nil && run.program.PausedAt != 0 {
		return nil
	}
	if c == nil || c.CompanionByGID(entry.gid) == nil {
		// The pet is gone (dismissed or never summoned under this GID):
		// its effect words leave with it, silently - no view holds it.
		rt.storeCosAbnormal(entry.division, entry.name, entry.gid, nil)
		rt.clearCosWords(entry.division, entry.name, entry.gid, now)
		return nil
	}
	owner := rt.newCosAbnormalOwnerForPet(entry.division, c, c.CompanionByGID(entry.gid), now)
	// The full capture, not the life facts: a fatal periodic hit stamps
	// its dealer from sources[].killer (cosabnormal.go Hit), as a player
	// victim's fatal status hit does.
	owner.sources = rt.captureAbnormalSources(entry.division, owner.block, nil)
	var retired []uint32
	committed := rt.deps.UpdateDeferred(c, "cos-abnormal", func() bool {
		if owner.pet.CurrentHP == 0 {
			owner.changed = owner.block.ClearAll(owner)
			owner.fatal = true
			// A dead pet holds no effect word; the tokens retire on the
			// wire with the death publication below (coswords.go).
			retired = rt.clearCosWords(entry.division, entry.name, entry.gid, now)
		} else if result := owner.block.Update(owner, now); result.Changed {
			owner.changed = true
		}
		owner.commit()
		return owner.changed || owner.hpChanged || owner.mpChanged || owner.speedChanged || len(owner.public) != 0
	})
	if owner.pet.CurrentHP != 0 {
		if expired := rt.expireCosWords(entry.division, entry.name, entry.gid, now); len(expired) != 0 {
			retired = append(retired, expired...)
			committed = true
		}
	}
	if !committed && len(retired) == 0 {
		return nil
	}
	frames := rt.cosAbnormalPublication(entry.gid, owner)
	if len(retired) != 0 {
		// The pet's effect words ended (expiry or death): retire their
		// instances on the wire as the monster's ended instances retire.
		ended, err := (wire.EndedEffectInstances{InstanceTokens: retired}).Encode()
		if err != nil {
			panic(err)
		}
		frames = append(frames, wire.Frame{Opcode: wire.OpEndedEffectInstances, Payload: ended})
	}
	publication := playerAbnormalFrames{
		sourceGID:   entry.gid,
		exceptActor: true,
		actor:       append(append([]wire.Frame(nil), frames...), owner.private...),
		public:      frames,
	}
	// Natively COS hits go to the NPC/character hit owner. A player
	// source receives its private echo; the pet's rider is not the victim PC.
	for _, hit := range owner.hits {
		if !hit.credited || hit.reason != abnormalDamageOverTimeReason {
			continue
		}
		if source := rt.findCharacterByGid(entry.division, hit.source); source != nil {
			publication.sources = append(publication.sources, privateFrames{
				source.ID, []wire.Frame{abnormalDamageFrame(entry.gid, hit.damage)},
			})
		}
	}
	return playerAbnormalDivisionFrames(entry.division, c.ID, publication)
}

/*
==================
monsterHitSummonedCOS

monsterHitSummonedCOS applies a monster skill impact to the substituted
COS (PC+0x1CD8). The independent COS reference, keeper and movement
owner supply admission; the rider's equipment cannot shield or weaken a pet.
==================
*/
func (rt *Runtime) monsterHitSummonedCOS(divisionID string, instance monster.Instance, recipient monsterCastRecipient, skillID uint32, nowMs int64, release *pendingMonsterCast) (result simulation.MonsterAttackResult) {
	owner := recipient.character
	pet := owner.CompanionByGID(recipient.gid)
	if pet == nil || !pet.Summoned || pet.CurrentHP == 0 || skillID == 0 {
		return result
	}
	skill, ok := rt.deps.SkillData().SkillByID(skillID)
	actionLifecycleMs, actionLifecyclePinned := skill.ActionLifecycleMs()
	attackShape := ok && skill.CombatPinned && skill.Attack.Present && skill.TargetRequired
	timed := actionLifecyclePinned && actionLifecycleMs != 0
	ranged := skill.ActionRangePinned && skill.ActionRange > 0
	// A self effect chosen while the monster fights a pet lands on the monster.
	selfEffect := ok && skill.MonsterSelfEffect.Pinned
	if !selfEffect && (!attackShape || !timed || !ranged) {
		return result
	}
	snapshot := rt.characterSnapshot(divisionID, owner)
	if snapshot == nil || snapshot.CompanionByGID(pet.GID) == nil || snapshot.DeletePending {
		return result
	}
	if _, sameWorld := rt.characterMonster(divisionID, snapshot, instance.Gid); !sameWorld {
		return result
	}
	result.TargetAlive = true
	ref, validRef := rt.cosReference(snapshot.CompanionByGID(pet.GID), snapshot)
	// The native hostility body-status check refuses a grab pet first: its
	// target's slot 0x43C is the pick-pet test.
	if !validRef || ref.TidWord>>11 == domain.PickupPetBand {
		return result
	}
	// A Battle Arena world's check, the COS's own body mode the target's
	// (battlearena_attack.go).
	if rt.battleArenaMonsterAttackRefused(divisionID, instance, snapshot, snapshot.CompanionByGID(pet.GID).NativeBodyStatus, nowMs) {
		result.Refusal = simulation.MonsterAttackCommandRejected
		return result
	}
	mover, exists := rt.Monsters.Mover(divisionID, instance.Gid)
	if !exists {
		return result
	}
	monsterPose := mover.LivePoseAt(nowMs, nil)
	petPose := rt.companionLiveSpawn(divisionID, snapshot, snapshot.CompanionByGID(recipient.gid), nowMs)
	spacing := simulation.CombatSpacing{ActorBodyRadius: simulation.BodyRadius(instance.BodyRadius()),
		TargetBodyRadius: simulation.BodyRadius(ref.Parameters.BodyRadius), ActionReach: rt.monsterActionReach(instance, skill), Spatial: true}
	if !spacing.Valid() || !worldgeom.SamePlane(monsterPose.RegionID, petPose.RegionID) {
		return result
	}
	if release == nil && !spacing.Contains(simulation.Spawn{RegionID: monsterPose.RegionID, X: monsterPose.X, Y: monsterPose.Y, Z: monsterPose.Z}, petPose) {
		result.Refusal = simulation.MonsterAttackApproachRequired
		return result
	}
	if selfEffect {
		return rt.beginMonsterSelfEffect(divisionID, instance, monsterCastRecipient{snapshot, pet.GID}, skill, nowMs)
	}
	if release == nil && rt.monsterLineBlocked(mover, petPose, nowMs) {
		result.Refusal = simulation.MonsterAttackCommandRejected
		return result
	}
	attacker, err := combat.MonsterInstanceStats(instance)
	if err != nil {
		return result
	}
	if release == nil && skill.ActionCastingTimeMs > 0 {
		return rt.prepareMonsterCast(divisionID, instance, monsterCastRecipient{snapshot, pet.GID}, skill, nowMs)
	}
	in := monsterStrikeInput{division: divisionID, instance: instance, skill: skill, attacker: attacker, from: monsterPose, percent: fullAreaPercent, now: nowMs}
	outcome := rt.monsterStrikeCOS(in, owner, pet, ref, petPose)
	if !outcome.committed {
		return result
	}
	return rt.publishMonsterStrikes(monsterPublication{strike: in, release: release}, outcome.strike)
}

/*
================
rollMonsterOnCOS

Roll the monster's authored status rows against the pet identity and level.
================
*/
func (rt *Runtime) rollMonsterOnCOS(input cosAbnormalRoll) ([]abnormal.Record, error) {
	if input.params == nil || !input.params.Present() || input.target.ref == nil {
		return nil, nil
	}
	pet := input.target.pet
	in := abnormal.RollInput{
		Params:      input.params,
		TargetLevel: cosEffectiveLevel(input.target.ref, pet),
		CasterLevel: input.caster.Ref.Level,
		SourceGID:   input.caster.Gid,
		TargetGID:   pet.GID,
		TargetBonus: input.target.Param(abnormalDiseaseBonusParam),
		// The native status roll asks the COS band: attack COS (band 1) are status-immune.
		TargetImmune: input.target.ref.TidWord&0x7fe == 0x1c6 && input.target.ref.TidWord>>11 == 1,
	}
	for index := range in.TargetResist {
		in.TargetResist[index] = input.target.Param(abnormalElementResistBase + uint16(index))
		in.TargetFlat[index] = input.target.Param(abnormalFlatResistanceBase + uint16(index))
	}
	random := &abnormalRandom{rt: rt, actor: criticalActor{division: input.division, monster: input.caster.Gid}}
	return abnormal.Roll(in, random), random.err
}

/*
================
cosAbnormalRoll

Detached caster and authoritative target inputs for the shared native roll.
================
*/
type cosAbnormalRoll struct {
	division string
	caster   monster.Instance
	params   *abnormal.SkillParams
	target   *cosAbnormalOwner
}

/*
================
ridingCOS

The COS a hostile single-target skill aimed at this player strikes instead.
The reference server's cast initiation retargets such a skill, from any
caster but the skill system's AutoMob, when the target PC is mounted
(the mounted test, slot 0x540) on a vehicle, riding horse or attack
COS (slots 0x30/0x34/0x38): the ride (PC+0x1D18) takes the hit. The swap
happens once, at cast admission; a cast already admitted on the rider keeps
its target. Zero when the player is not riding a live COS.
================
*/
func ridingCOS(c *enterworld.Character) uint32 {
	ride := c.MountedCOS()
	if ride == nil || !ride.Summoned || ride.CurrentHP == 0 {
		return 0
	}
	return ride.GID
}
