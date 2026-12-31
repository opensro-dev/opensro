/*
===========================================================================

skillrelations.go - player relations used by targeted skill admission

Reference target bytes select object kinds; they do not grant permission to
attack a player. The ordinary-world permission and relation predicates share
equipment, party and criminal-state authorities with the other action owners.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	playerCombatMinimumLevel = 20
	playerCombatMaxPenalty   = 200000
	playerCombatMaxDailyPK   = 15
	freeBattleAllOpponents   = 5
	// The native companion refusal for an attack on the owner's free-battle team.
	companionTeamRefused uint16 = 0x3020
	freeBattleGroupField        = "itemParam2_2a0"
)

/*
================
playerRelationEquipment

Slot eight holds either a job suit or a free-battle cape. Resolve the item
reference rather than trusting the inventory row's serialized type flags.
================
*/
func (rt *Runtime) playerRelationEquipment(c *enterworld.Character) (job, cape uint8) {
	ref, _, ok := (combat.ReqiEquipment{C: c, Items: rt.deps.ItemReferences()}).Item(domain.JobSuitSlot)
	if !ok || ref.TypeIDs[0] != 3 || ref.TypeIDs[1] != 1 || ref.TypeIDs[2] != 7 {
		return 0, 0
	}
	if ref.TypeIDs[3] >= 1 && ref.TypeIDs[3] <= 3 {
		return uint8(ref.TypeIDs[3]), 0
	}
	if ref.TypeIDs[3] == 5 {
		group := ref.NativeFields.Get(freeBattleGroupField)
		if group >= 1 && group <= freeBattleAllOpponents {
			return 0, uint8(group)
		}
	}
	return 0, 0
}

/*
================
hostilePlayerEquipment

Either equipment relation: opposing capes or opposing jobs.
================
*/
func (rt *Runtime) hostilePlayerEquipment(caster, target *enterworld.Character) bool {
	return rt.hostilePlayerCapes(caster, target) || rt.hostilePlayerJobs(caster, target)
}

/*
================
hostilePlayerCapes

Natively different capes fight, while cape
five also fights itself.
================
*/
func (rt *Runtime) hostilePlayerCapes(caster, target *enterworld.Character) bool {
	_, aCape := rt.playerRelationEquipment(caster)
	_, bCape := rt.playerRelationEquipment(target)
	return aCape != 0 && bCape != 0 && (aCape != bCape || aCape == freeBattleAllOpponents)
}

/*
================
inFreeBattle

Natively the player is in free battle when it wears a free-battle cape, group
1..5 (+0x21EC).
================
*/
func (rt *Runtime) inFreeBattle(c *enterworld.Character) bool {
	if c == nil {
		return false
	}
	_, cape := rt.playerRelationEquipment(c)
	return cape >= 1 && cape <= freeBattleAllOpponents
}

/*
================
companionTeamRefusal

Natively a companion never
strikes a player on its owner's free-battle team. With the owner in free
battle (groups 1..5) and its group not the
everyone-opposes group 5, a target in the same group is refused 0x3020
before the owner's own target check (vtable +0x628) is consulted, so guild
war, jobs or aggression cannot open a team-mate to the owner's pet.
================
*/
func (rt *Runtime) companionTeamRefusal(owner, target *enterworld.Character) uint16 {
	_, ownerCape := rt.playerRelationEquipment(owner)
	_, targetCape := rt.playerRelationEquipment(target)
	if ownerCape >= 1 && ownerCape < freeBattleAllOpponents && ownerCape == targetCape {
		return companionTeamRefused
	}
	return 0
}

/*
================
hostilePlayerJobs

Natively thieves oppose traders and hunters;
traders and hunters are allies. Capes take precedence when both wear one.
================
*/
func (rt *Runtime) hostilePlayerJobs(caster, target *enterworld.Character) bool {
	aJob, aCape := rt.playerRelationEquipment(caster)
	bJob, bCape := rt.playerRelationEquipment(target)
	if aCape != 0 && bCape != 0 {
		return false
	}
	return aJob != 0 && bJob != 0 && aJob != bJob && (aJob == 2 || bJob == 2)
}

/*
================
hostilePlayerRelation

The area enemy selector does not acquire neutral bystanders merely because
a deliberate primary attack could enter the PK branch. The native relation predicate checks criminal
state only after both players meet the normal-world level floor.
================
*/
func (rt *Runtime) hostilePlayerRelation(division string, caster, target *enterworld.Character) bool {
	if caster == nil || target == nil || caster.ID == target.ID {
		return false
	}
	if enemy, _, arena := rt.styriaRelation(division, caster, target, 0); arena {
		return enemy
	}
	// A begun Battle Arena match's world has its own relation, the side
	// test alone, ahead of parties, capes, jobs and PK state
	// (battlearena_attack.go).
	if hostile, arena := rt.battleArenaRelation(division, caster, target); arena {
		return hostile
	}
	// A ranked duel's fighters answer to the duel alone: opponents
	// during a round, nobody else (pvpduel_relation.go).
	if relation := rt.pvpDuelRelationOf(caster, target); relation != pvpDuelUnrelated {
		return relation == pvpDuelEnemies
	}
	if rt.sharePartyObject(division, caster, target) {
		return false
	}
	// The flag war's event-world hostility precedes the normal-world
	// relation contexts (flagwar_match.go): inside the arena, opposite
	// teams are enemies regardless of capes, jobs or PK state. Party
	// protection above still precedes it (port default: the native
	// party-inside-arena case is unpinned).
	if enemy, arena := rt.flagWarRelation(division, caster, target); arena {
		return enemy
	}
	aJob, aCape := rt.playerRelationEquipment(caster)
	bJob, bCape := rt.playerRelationEquipment(target)
	if aCape != 0 && bCape != 0 || aJob != 0 && bJob != 0 {
		return rt.hostilePlayerEquipment(caster, target)
	}
	if rt.guildsAtWar(division, caster, target) {
		return true
	}
	if caster.Level == nil || target.Level == nil || *caster.Level < playerCombatMinimumLevel || *target.Level < playerCombatMinimumLevel {
		return false
	}
	return caster.PVPState() != 0 || target.PVPState() != 0
}

/*
================
playerSkillRelationAllowed

Natively the common relation and each actor's highest relation are compared.
Friendly skills cannot cross incompatible job/cape contexts; hostile skills
cannot attack allies inside the same non-PK context.
================
*/
func (rt *Runtime) playerSkillRelationAllowed(division string, caster, target *enterworld.Character, hostile bool) bool {
	if enemy, ally, arena := rt.styriaRelation(division, caster, target, 0); arena {
		return hostile && enemy || !hostile && ally
	}
	// In a begun Battle Arena match an enemy takes hostile skills only
	// and anyone else friendly ones only (battlearena_attack.go).
	if enemy, arena := rt.battleArenaRelation(division, caster, target); arena {
		return enemy == hostile
	}
	// A ranked duel: hostile skills between opponents, friendly ones
	// between teammates, nothing across the duel's edge.
	switch rt.pvpDuelRelationOf(caster, target) {
	case pvpDuelEnemies:
		return hostile
	case pvpDuelAllies:
		return !hostile
	case pvpDuelSealed:
		return false
	}
	if rt.hostilePlayerRelation(division, caster, target) {
		return hostile
	}
	aJob, aCape := rt.playerRelationEquipment(caster)
	bJob, bCape := rt.playerRelationEquipment(target)
	if aCape != 0 && bCape != 0 || aJob != 0 && bJob != 0 {
		return !hostile
	}
	if (aCape != 0) != (bCape != 0) || (aJob != 0) != (bJob != 0) {
		return hostile
	}
	return true
}

// The native attack validation's control flags (arg3). A direct attack passes none; an
// area selection passes them through the native hostile-target check:
// 3 for a player caster, 1 for any other (a pet).
const (
	// playerAttackIndirect refuses a neutral target the caster is not
	// already fighting (not in its aggression map).
	playerAttackIndirect uint8 = 1
	// playerAttackSparesAggressor refuses an aggressor target (state 1)
	// to a white caster (state 0).
	playerAttackSparesAggressor uint8 = 2
	// playerAttackArea and petAttackArea are the native hostile-target check's two modes.
	playerAttackArea = playerAttackIndirect | playerAttackSparesAggressor
	petAttackArea    = playerAttackIndirect
	// playerAttackFlagRefused stands for the native attack validation's flag returns, which
	// refuse without writing a code.
	playerAttackFlagRefused uint16 = 0x3006
)

/*
================
monsterTargetRefusal

The attack-target validation's monster branch. Body modes come first,
as for a player target (playerAttackRefusal): a monster in body modes
2 through 4 (the Pandora box stands untouchable, mode 2) refuses with
0x3020. Then a job bandit refuses its own side: a thief bandit may be
struck only by a trader or a hunter, a hunter bandit only by a thief,
and a player outside job mode (no suit answers state 4) by neither,
with the generic 0x3006 the validation answers. A Battle Arena world
runs the arena's check instead (battlearena_attack.go).

A ranked duel's spectator strikes no monster, as no player: the basic
attack, skills, area victims and a companion's strike through its owner
all ask here (port-only, custom: SRO_PVP_QUEUE, pvpduel_watch.go). The
watch's move already dropped any attack or cast the spectator had
running (relocateCharacter), and leaving the watch lifts this again.
================
*/
func (rt *Runtime) monsterTargetRefusal(division string, attacker *enterworld.Character, target monster.Instance, now int64) uint16 {
	if rt.pvpDuelWatching(attacker) {
		return pvpDuelSealedRefusal
	}
	// A Battle Arena world answers with its own check alone
	// (battlearena_attack.go).
	if code, arena := rt.battleArenaMonsterRefusal(division, attacker, attacker.NativeBodyStatus, target, now); arena {
		return code
	}
	if monsterBodyProtected(target) {
		return 0x3020
	}
	// Port-only, custom (SRO_SERVER_MISSIONS): an Enraged unique walking
	// home refuses as an untouchable body does (simulation/enraged_leash.go).
	if target.Ref.EnragedOf != 0 && rt.Monsters.EnragedReturning(division, target.Gid) {
		return 0x3020
	}
	// A siege object answers with its own check, war or peace
	// (siege_object_attack.go), before the job bandit test.
	if code := rt.siegeObjectRefusal(division, attacker, target, now); code != 0 {
		return code
	}
	job, _ := rt.playerRelationEquipment(attacker)
	if job == 0 {
		job = enterworld.NoJobClass
	}
	if target.JobAttackerRefused(job) {
		return 0x3006
	}
	return 0
}

/*
================
monsterBodyProtected

Whether a direct attack on a monster answers the native 0x3020 refusal: a
protected body mode (2 through 4, as for a player target) or inert scenery
(a Magic POP summon flower). This is the attack refusal alone: the victim
scans and the damage doors exclude inert scenery, never a body mode, so a
Pandora box stays a candidate and still takes its scripted damage.
================
*/
func monsterBodyProtected(target monster.Instance) bool {
	return target.InertScenery ||
		target.BodyStatus >= mercenaryBodyProtectedFirst && target.BodyStatus <= mercenaryBodyProtectedLast
}

/*
================
playerAttackTargetRefusal

The native attack validation, with the zero control flags of a direct attack. Both region records
must permit battle. Party protection precedes cape/job and ordinary PK rules.
================
*/
func (rt *Runtime) playerAttackTargetRefusal(division string, caster, target *enterworld.Character, now int64) uint16 {
	return rt.playerAttackRefusal(division, caster, target, now, 0)
}

/*
================
playerAttackRefusal

The native attack validation with its control flags. An area strike passes playerAttackArea (a pet
petAttackArea): a white caster's area spares an aggressor, and a
neutral target the caster is not fighting is refused before the PK limits
natively. Without them, every area aimed at a monster struck the white
players standing in it, made the caster a PK and, because each strike renews
the client's twenty-second no-Alt window on that player, kept that player
open to attack indefinitely.

Body modes are judged before the relation chain, as in the reference
server's attackable check: an untouchable attacker (body mode 2) may not
attack, and a target in body modes 2 through 4 (the untouchable grace, a
GM's invincible or invisible mode) refuses with 0x3020. The COS lanes
judge the same band in cosTargetRefusal and petAttackBodyAllowed.
================
*/
func (rt *Runtime) playerAttackRefusal(division string, caster, target *enterworld.Character, now int64, flags uint8) uint16 {
	if aboardShip(caster) || aboardShip(target) || caster.ID == target.ID {
		return 0x3006
	}
	// A Battle Arena world answers with its own check alone: play, body
	// modes and sides, none of the chain below (battlearena_attack.go).
	if code, arena := rt.battleArenaAttackRefusal(division, caster, caster.NativeBodyStatus, target, target.NativeBodyStatus, now); arena {
		return code
	}
	if caster.NativeBodyStatus == untouchableBodyStatus ||
		target.NativeBodyStatus >= mercenaryBodyProtectedFirst && target.NativeBodyStatus <= mercenaryBodyProtectedLast {
		return 0x3020
	}
	// A ranked duel answers for its fighters ahead of regions, parties,
	// capes and PK limits (pvpduel_relation.go): basic attacks and
	// companion strikes never pass the skill relation.
	if code, duel := rt.pvpDuelAttackRefusal(caster, target); duel {
		return code
	}
	for _, actor := range []*enterworld.Character{caster, target} {
		at := rt.liveSpawn(simulation.WorldKey(division, actor.Name), actor, now)
		allowed, known := worldgeom.RegionPlayerCombat(at.RegionID)
		if !known {
			return 0x3009
		}
		if !allowed {
			return 0x3018
		}
	}
	if rt.sharePartyObject(division, caster, target) {
		return 0x3022
	}
	// The fortress war's ally refusal (siege_object_attack.go) precedes
	// every admitting relation; an area spares an ally silently instead,
	// through the neutral answers below.
	if flags&playerAttackIndirect == 0 {
		if code := rt.fortressAllyRefusal(division, caster, target); code != 0 {
			return code
		}
	}
	if enemy, arena := rt.flagWarRelation(division, caster, target); arena {
		if !enemy {
			return 0x3006
		}
		return 0
	}
	var aggressionWeight uint32
	for _, weight := range target.Aggressions {
		aggressionWeight += weight
	}
	if aggressionWeight == 1 {
		return 0x3009
	}
	if rt.hostilePlayerCapes(caster, target) {
		return 0
	}
	if code := rt.protectedCaravanRefusal(caster, target); code != 0 {
		return code
	}
	if rt.guildsAtWar(division, caster, target) {
		return 0
	}
	// Natively opposing jobs are admitted at once: the suit's job byte is written when
	// it is worn (the job state channel), before its +0x2178
	// activation runs out. The native 0x3019 refusal sits behind a second
	// hostile-job test that sees the same answer, so it is never
	// sent; the activation only holds the suit on (jobStripRefusal, 0x47).
	if rt.hostilePlayerJobs(caster, target) {
		return 0
	}
	if flags&playerAttackSparesAggressor != 0 && caster.PVPState() == 0 && target.PVPState() == 1 {
		return playerAttackFlagRefused
	}
	// The native enemy test of the attacker's world comes next and admits
	// at once, before the aggression map, the level floors and the PK limits.
	if rt.attackWorldEnemy(division, caster, target) {
		return 0
	}
	if caster.Aggressions[enterworld.ObjectIDForCharacter(target)] != 0 {
		return 0
	}
	// Anything that is not an enemy is neutral, which an area refuses.
	if flags&playerAttackIndirect != 0 {
		return playerAttackFlagRefused
	}
	if caster.Level == nil || *caster.Level < playerCombatMinimumLevel {
		return 0x3016
	}
	if target.Level == nil || *target.Level < playerCombatMinimumLevel {
		return 0x3017
	}
	if caster.PK != nil {
		if caster.PK.Penalty >= playerCombatMaxPenalty {
			return 0x3015
		}
		if caster.PK.DailyCount >= playerCombatMaxDailyPK {
			return 0x3014
		}
	}
	return 0
}

/*
================
attackWorldEnemy

The native attack validation asks the attacker's world controller whether
the target is an enemy. A fortress (siege) world answers with the fortress
rule (worldPlayerEnemy): an aggressor or murderer, else any player outside
the attacker's guild and union while the fortress war runs, with no level
floor. Every other world answers with the normal combat enemy test: both
players at level 20 and the target an aggressor or murderer.
================
*/
func (rt *Runtime) attackWorldEnemy(division string, caster, target *enterworld.Character) bool {
	if world, found := enterworld.WorldDefinition(caster); found && world.Siege() {
		return rt.worldPlayerEnemy(division, caster, target)
	}
	return caster.Level != nil && *caster.Level >= playerCombatMinimumLevel &&
		target.Level != nil && *target.Level >= playerCombatMinimumLevel && target.PVPState() != 0
}

/*
================
protectedCaravanRefusal

The reference server's protected trade attack check, between the cape and the
guild-war relations of the native attack validation: a dressed thief may not attack a dressed
trader whose transport carries a level-1 caravan (0x3024
CANT_ATTACK_CARAVAN_LEVEL1), and that trader may not attack a thief
(0x3006).

INFERENCE: v1.188 also requires the trader's opt-in trade-safety state
(its trade-safety state, published on 0x34D5 from
TRADE_SAFETY_NUM). The v1.150 client has no 0x34D5 handler, so that
mode did not exist; it keeps the 0x3024 text, so the level-1 caravan
protection itself is read as always on.
================
*/
func (rt *Runtime) protectedCaravanRefusal(caster, target *enterworld.Character) uint16 {
	casterJob, _ := rt.playerRelationEquipment(caster)
	targetJob, _ := rt.playerRelationEquipment(target)
	switch {
	case casterJob == domain.JobThief && targetJob == domain.JobTrader && rt.levelOneCaravan(target):
		return 0x3024
	case casterJob == domain.JobTrader && targetJob == domain.JobThief && rt.levelOneCaravan(caster):
		return 0x3006
	}
	return 0
}

/*
================
levelOneCaravan

A summoned transport carrying trade goods (vtable +0x2E8)
whose cargo is difficulty tier 1 or below
(the native trade difficulty tier).
================
*/
func (rt *Runtime) levelOneCaravan(c *enterworld.Character) bool {
	tier, _ := rt.caravanTier(c)
	return vehicleCarriesGoods(rt, c) && tier <= 1
}
