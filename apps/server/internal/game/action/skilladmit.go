/*
===========================================================================

skilladmit.go - may this caster use this skill right now?

The reference server's skill prerequisite and cost check. Every skill kind goes through
here, each native call site with its own phase mask.

Native context kind 0x20 (an indirect skill) skips the caster gates; callers that model
BeginIndirectSkill pass admitContext.Indirect. The character standing-wall slot +0xC0C
(skill manager +0x1DC) refuses tele, tel2 and tel3 while it is live and is modelled by
wallStanding.

Masks 0x02 and 0x20 are applied by the action owners, not here.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
==================
admitMask

The phase argument of the native check:

	0x37    the auto-command step         command accepted
	0x17    the skill-cast auto command   cast begins
	0x91    the skill-cast auto command   release
	0xFFFF  every skill action's check    execution

==================
*/
type admitMask uint16

const (
	admitCooldown       admitMask = 0x01 // -> 0x3005
	admitReplace        admitMask = 0x02 // -> 0x300C
	admitEquipment      admitMask = 0x04 // the equipment requirements
	admitTargets        admitMask = 0x08 // the target validation
	admitResources      admitMask = 0x10 // HP 0x3013, MP 0x3004
	admitAmmo           admitMask = 0x20 // -> 0x300E, cnsm +0x2A0
	admitRange          admitMask = 0x40 // a clear line to each target
	admitActionRecovery admitMask = 0x80 // the common action-recovery timer

	admitCommand   admitMask = 0x37
	admitExecution admitMask = 0xffff
)

/*
==================
admitTarget

The action target as the native check reads it: its motion state
for reqc bit 0, its position (object +0x7C) for the phase 0x40
line, and for a player the record the native target validation
checks. A player target reports motion 8 while a knockdown holds it
(playerTargetMotion).
==================
*/
type admitTarget struct {
	downedRefusal bool
	motion        uint8
	at            simulation.Spawn
	player        *enterworld.Character
}

/*
===============================================================================

ADMISSION

===============================================================================
*/

// cooldownGraceMs is how early a skill press may arrive and still cast: one
// that reaches the server within this of the skill becoming ready waits in
// the command queue until it is ready, instead of being refused with 0x3005.
// A deliberate deviation from retail, which refuses it: the browser client
// fires queued presses on its estimate of the server's clock (one delivery
// ahead of the cooldown's end), and the estimate's error must never become a
// refusal the player sees.
const cooldownGraceMs = 150

/*
==================
skillActionRecoveryApplies

The native cooldown check tests the common action-recovery timer only for an unchained skill
with a cooldown and an authored action (activity 2).
==================
*/
func skillActionRecoveryApplies(skill enterworld.SkillRow) bool {
	return skill.CoolTimeMs != 0 && skill.ActionKind == 2 && skill.ActionDurationMs > 0 && skill.ChainNext == 0
}

/*
==================
skillReadyAtMs

When c may next cast skill as far as time is concerned: the later of its
cooldown entry and the action-recovery timer, where each applies.
==================
*/
func skillReadyAtMs(c *enterworld.Character, skill enterworld.SkillRow) int64 {
	ready := skillCooldownDeadline(c, skill)
	if skillActionRecoveryApplies(skill) {
		ready = max(ready, c.SkillActionRecoveryUntilMs)
	}
	return ready
}

/*
==================
skillAdmission

The checks this port owns, in native address order; the first failure is
the refusal the client sees. target is nil when the action has none. A
prepared cast is not refused by the cooldown its own preparation installed.

Returns 0 to admit.
==================
*/
func (rt *Runtime) skillAdmission(division string, c *enterworld.Character, skill enterworld.SkillRow, now int64, target *admitTarget, prepared *pendingProjectileCast, mask admitMask) uint16 {
	return rt.contextSkillAdmission(division, c, skill, now, target, prepared, mask, admitContext{})
}

/*
================
admitContext

The extra action-context fields read by the native check beyond the selected target.
================
*/
type admitContext struct {
	// Indirect is context kind 0x20 (BeginIndirectSkill: an item's skill).
	// Natively the frozen/asleep/stunned gates are skipped for it.
	Indirect bool
	// TransformRef is +0x20, the RefObj msch word 1 reads.
	TransformRef uint32
	// FortressRole is the caster's guild fortress role, read before the
	// caller opened a character door (RoleRead). Inside a door the guild
	// read would take the store lock the door already holds, and the
	// store's RWMutex is not re-entrant: r204n's GameWorld hung on it
	// (tick stalls 2026-11-27 09:06 and 09:08). A caller outside every
	// door leaves RoleRead false and admission reads the role itself.
	FortressRole uint8
	RoleRead     bool
}

/*
================
sookDecisionHolds

Port-only, not native (#3189): while a Survival Arena chest decision is
open (paused, no countdown yet) no skill starts, so nothing is prepared on
a frozen stage clock. The countdown that follows allows self buffs. Every
skill entry asks this one owner: the instant self-effect path admits
outside contextSkillAdmission and used to skip it (#3368).
================
*/
func (rt *Runtime) sookDecisionHolds(division string, c *enterworld.Character) bool {
	run := rt.sookRun(division, c)
	return run != nil && run.program.PausedAt != 0 && run.program.ResumeAt == 0
}

/*
================
contextSkillAdmission

Preserve native prerequisite order across direct and item-owned skill paths.
================
*/
func (rt *Runtime) contextSkillAdmission(division string, c *enterworld.Character, skill enterworld.SkillRow, now int64, target *admitTarget, prepared *pendingProjectileCast, mask admitMask, context admitContext) uint16 {
	if aboardShip(c) {
		return 0x3009
	}
	if rt.sookDecisionHolds(division, c) {
		return 0x3005
	}
	// A Battle Arena flag carrier is not gated here: the reference
	// server's admission never reads the carrier buff nor sends the
	// skill error 0x3048 the later client names
	// UIIT_MGS_ARENA_FLAG_OWNER_CANT_USE_SKILL (#3910).
	// INFERENCE (#3433): a player keeping a stall, visiting one or trading
	// casts nothing, so a teleport (Ghost Walk, a dash) cannot carry it out
	// of the stall or the exchange. 0x3009 is the client's silent refusal.
	// An item's own skill keeps the item-use door's rule instead (refused
	// at a stall, allowed in an exchange).
	if !context.Indirect && rt.stallBusy(division, c.Name) {
		return 0x3009
	}
	// Natively frozen, asleep or stunned refuses, unless the skill has nmf.
	// The codename exemptions (MOB_RM_SEALSTONE, MSKILL_SD_SETH_ATTACK10)
	// are monster-only.
	// The stone curse is a standing record of its own, which nmf does not name.
	if !context.Indirect && (rt.stoneCursed(division, c.Name) || !skill.CastGate.Nmf && rt.casterDisabled(division, c)) {
		return 0x3009
	}

	// Natively rpkt refuses while the skill manager holds an rpkt buff (+0x1F8).
	if skill.CastGate.Rpkt && rt.casterHasRpktBuff(division, c) {
		return 0x3009
	}

	// Natively qest wants a clear area around the caster.
	if skill.CastGate.Qest {
		if code := rt.qestRefusal(division, c, skill.CastGate.Efr3Radius, now); code != 0 {
			return code
		}
	}

	// Natively a planted trap at its link group's live cap refuses the
	// cast; the oldest trap is not ended to make room.
	if skill.CombatTrap.Pinned {
		if code := rt.trapCountRefusal(division, c, skill); code != 0 {
			return code
		}
	}

	// The native msch gate.
	if skill.CastGate.MschPresent {
		if code := rt.mschRefusal(division, c, skill.CastGate.MschMode, context.TransformRef, now); code != 0 {
			return code
		}
	}

	// Natively berserk blocks hiding unless the row is a trap; stealth and
	// invisibility (words 1 and 2) are refused in battle.
	if skill.CastGate.HideGatePresent {
		if !skill.CastGate.TrapPresent && c.NativeBodyStatus == 1 {
			return 0x3031
		}
		mode := skill.CastGate.HideGateMode
		if (mode == 1 || mode == 2) && inBattleState(c, now) {
			return 0x3028
		}
	}

	// Natively reqc bit 2 keeps the skill for a caster at or below 30 % HP;
	// the product is taken as a float.
	if skill.Reqc.LowHP && rt.casterAboveLowHP(division, c) {
		return 0x3036
	}

	// Natively reqc bit 0x10 needs command flag 0x10, which the command step sets when
	// the command is issued in body mode 6 (stealth).
	issued := c.NativeBodyStatus == 6
	if prepared != nil {
		issued = prepared.stealthStrike
	}
	if skill.Reqc.Flag16 && !issued {
		return 0x3034
	}

	// Natively reqc bit 5 needs skill-manager selector bit 0.
	if skill.Reqc.Dance && !rt.danceSelectorActive(division, c) {
		return 0x3032
	}

	// Natively rooted (+0xD34 bit 0x80) refuses tele or tel3.
	teleports := skill.CastGate.Tele || skill.CastGate.Tel3
	if teleports && rt.casterRooted(division, c) {
		return 0x3009
	}
	// A live standing wall (+0xC0C) refuses tele, tel2 and tel3.
	if (skill.CastGate.Tele || skill.CastGate.Tel2 || skill.CastGate.Tel3) && rt.wallStanding(division, c.Name) {
		return 0x3009
	}

	if mask&admitCooldown != 0 && prepared == nil && skillCoolingDown(c, skill, now) {
		return 0x3005
	}
	if mask&(admitCooldown|admitActionRecovery) == admitCooldown|admitActionRecovery && prepared == nil &&
		skillActionRecoveryApplies(skill) && now < c.SkillActionRecoveryUntilMs {
		return 0x3005
	}

	// Natively ao or pw refuse while seated (motion 4), behind a wall (motion 0x11,
	// set by the skill engage), in a posture change (motion 0x12), knocked down
	// (motion 8), in the 0xF motion or riding (state+0xE 1).
	needsFooting := skill.CastGate.Ao || skill.CastGate.Pw
	riding := c.MountedCOS() != nil
	if needsFooting && (riding || rt.casterOffFooting(division, c, now)) {
		return 0x3009
	}

	if mask&admitEquipment != 0 {
		role := context.FortressRole
		if !context.RoleRead {
			role = rt.guildFortressRole(division, c)
		}
		if code := skillEquipmentRefusal(c, rt.statCatalogs().Items, skill, role); code != 0 {
			return code
		}
	}

	// The native target validation: the player target's own checks, a
	// downed target only for a down attack, then reqc bit 0, which wants
	// a knocked-down target (motion 8).
	if mask&admitTargets != 0 && target != nil {
		if skill.Targets.PlayerOnly && target.player == nil {
			return 0x3006
		}
		if forced := rt.effects.ForcedTarget(division, c.Name, now); forced != 0 {
			// Natively context+28 is compared for every targeted action, including
			// support skills. A monster cannot be the source of this program.
			if target.player == nil || enterworld.ObjectIDForCharacter(target.player) != forced {
				return 0x3006
			}
		}
		if target.player != nil {
			if code := rt.playerSkillTarget(division, c, target.player, skill, now); code != 0 {
				return code
			}
		}
		if downedTargetRefused(skill, target.motion) {
			target.downedRefusal = true
			return 0x3006
		}
		if skill.Reqc.KnockedDown && target.motion != motionKnockedDown {
			return 0x3006
		}
	}

	// Unparsed consumption has no cost to compare; its action owner refuses
	// that row itself.
	if mask&admitResources != 0 && skill.Consumption.Pinned {
		if _, code := rt.offensiveResourceCost(division, c, skill); code != 0 {
			return code
		}
	}

	// Natively a blocked line (region manager vfunc +0x78) refuses 0x3010.
	// Distance never does; the command actor walked into reach already.
	if mask&admitRange != 0 && target != nil && rt.LineOfSight != nil {
		from, owner := rt.liveNav(simulation.WorldKey(division, c.Name), c, now)
		if !rt.LineOfSight(from, owner, target.at) {
			return 0x3010
		}
	}

	return 0
}

/*
===============================================================================

EQUIPMENT

===============================================================================
*/

/*
==================
skillEquipmentRefusal

The native equipment requirement check. With reqi pairs only
reqiRefusal decides. Without them the weapon kinds (+0xC7 / +0xC8) are
compared with the primary weapon's TID4, bare hand counting as 1, and
0xFF / 0xFF admits anything.
==================
*/
func skillEquipmentRefusal(c *enterworld.Character, items enterworld.ItemRefSource, skill enterworld.SkillRow, fortressRole uint8) uint16 {
	if skill.Reqi.Present {
		return combat.ReqiRefusal(c, items, skill.Reqi)
	}
	kinds := skill.RequiredWeaponKinds
	if kinds == [2]uint8{0xff, 0xff} {
		return 0
	}

	eq := combat.ReqiEquipment{C: c, Items: items}
	tid4 := uint8(eq.WeaponTID(6) >> 11 & 0x1f)
	if tid4 == 0 {
		tid4 = 1
	}

	var code uint16
	switch {
	case tid4 != kinds[0] && tid4 != kinds[1]:
		code = 0x300d
	case tid4 == fortressWeaponKind:
		// The fortress siege check runs at every cast: the worn
		// weapon's role mask (Param5, itemdata column 126) must share
		// a bit with the caster's fortress-guild role. Without a guild
		// or member record the role reads 0 and shares nothing, so a
		// guild-less or role-less caster is refused like a mismatched one.
		ref, _, worn := eq.Item(6)
		if !worn || ref == nil || fortressRole&uint8(ref.FortressRoleMask) == 0 {
			code = 0x3047
		}
	}

	// Natively a broken main weapon is 0x300F whatever the kind said.
	if !eq.SlotUsable(6) {
		return 0x300f
	}
	return code
}

/*
==================
wearsJobSuit

The native job suit test on equip slot 8 (vfunc +0x578): TID 3/1/7 with
TID4 1..3, the trader, thief and hunter suits. A broken suit still counts.
==================
*/
func wearsJobSuit(c *enterworld.Character, items enterworld.ItemRefSource) bool {
	ref, _, ok := combat.ReqiEquipment{C: c, Items: items}.Item(8)
	if !ok {
		return false
	}
	tid := ref.TypeFlags()
	tid4 := tid >> 11
	return tid&2 == 0 && tid&0x1c == 0xc && tid&0x60 == 0x20 && tid&0x780 == 0x380 &&
		tid4 >= 1 && tid4 <= 3
}

/*
===============================================================================

CASTER STATE

===============================================================================
*/

/*
================
casterDisabled

The native check tests freeze, sleep and stun before ordinary skill admission.
The stone curse refuses with the same 0x3009 through the manager's
standing stone record; the port carries the curse as abnormal slot 12,
so petrify tests here beside the mask bits.
================
*/
func (rt *Runtime) casterDisabled(division string, c *enterworld.Character) bool {
	block := rt.playerAbnormal(division, c.Name)
	disabling := abnormal.Freeze.Bit() | abnormal.Sleep.Bit() | abnormal.Stun.Bit() | abnormal.Petrify.Bit()
	return block != nil && block.Mask&disabling != 0
}

/*
================
casterRooted

The native check tests the root bit independently of incapacitation.
================
*/
func (rt *Runtime) casterRooted(division string, c *enterworld.Character) bool {
	block := rt.playerAbnormal(division, c.Name)
	return block != nil && block.Mask&abnormal.Root.Bit() != 0
}

/*
================
casterAboveLowHP

The native check compares current HP against maximum HP times the widened float 0.3f.
================
*/
func (rt *Runtime) casterAboveLowHP(division string, c *enterworld.Character) bool {
	maxHP, _, currentHP, _ := rt.playerKeeperVitals(division, c)
	return float64(maxHP)*float64(float32(0.3)) < float64(currentHP)
}

/*
================
casterSitting

The native check reads sitting from the current world motion owner.
================
*/
func (rt *Runtime) casterSitting(division string, c *enterworld.Character) bool {
	if rt.Worlds == nil {
		return false
	}
	world := rt.Worlds.Snapshot(simulation.WorldKey(division, c.Name), func() simulation.WorldState {
		return simulation.SeedWorldState(c)
	})
	return world.Sitting
}

/*
================
casterOffFooting

The caster motions the native ao and pw gate refuses. The port keeps the
knockdown (motion 8) and the standing wall (0x11) with their own owners, so
another motion on the world plane cannot hide them here.
================
*/
func (rt *Runtime) casterOffFooting(division string, c *enterworld.Character, now int64) bool {
	if rt.PlayerKnockedDown(division, c.Name, now) || rt.wallStanding(division, c.Name) {
		return true
	}
	switch rt.playerMotionState(division, c, now) {
	case simulation.MotionSitting, simulation.MotionPostureNow, simulation.MotionRestricted:
		return true
	}
	return false
}

/*
================
playerMotionState

The player's native motion byte (state+0x2): the
world plane's moving, seated, posture-change and abnormal hold, then the
standing wall (0x11, set by the skill engage), which the skill owner keeps.
================
*/
func (rt *Runtime) playerMotionState(division string, c *enterworld.Character, nowMs int64) uint8 {
	if rt.Worlds == nil {
		return simulation.MotionNone
	}
	world := rt.liveWorld(simulation.WorldKey(division, c.Name), c, nowMs)
	if state := world.MotionStateAt(nowMs); state != simulation.MotionNone {
		return state
	}
	if rt.wallStanding(division, c.Name) {
		return simulation.MotionWall
	}
	return simulation.MotionNone
}

/*
==================
casterHasRpktBuff

The skill manager's +0x1F8, which the native buff modifier pass
sets while an installed buff's row carries rpkt.
==================
*/
func (rt *Runtime) casterHasRpktBuff(division string, c *enterworld.Character) bool {
	skills := rt.deps.SkillData()
	if skills == nil {
		return false
	}
	for _, effect := range rt.effects.Snapshot(division, c.Name) {
		if row, ok := skills.SkillByID(effect.SkillID); ok && row.CastGate.Rpkt {
			return true
		}
	}
	return false
}

/*
==================
qestRefusal

The native qest gate collects everything within five times the efr kind-3 word around
the caster and refuses on the first object that stands too close:

	skill object (vfunc +0xC0) nearer than the word    0x3037
	monster (vfunc +0x28) nearer than five times it    0x3038

Distances are three-dimensional; the product is taken in 32 bits. Both
object families must be in the caster's current population lifetime.
==================
*/
func (rt *Runtime) qestRefusal(division string, c *enterworld.Character, radius uint32, now int64) uint16 {
	from := rt.liveSpawn(simulation.WorldKey(division, c.Name), c, now)
	lease, admitted := rt.EntryPopulationLease(division, c.Name)
	for _, object := range rt.SkillObjects.Snapshot() {
		if !admitted || object.Division != division || object.Population != lease {
			continue
		}
		at := simulation.Spawn{RegionID: object.Spawn.Region, X: float64(object.Spawn.X),
			Y: float64(object.Spawn.Y), Z: float64(object.Spawn.Z)}
		if worldgeom.SamePlane(from.RegionID, at.RegionID) &&
			distance3D(from, at) < float64(radius) {
			return 0x3037
		}
	}
	if rt.Monsters == nil {
		return 0
	}
	limit := float64(radius * 5)
	var candidates []monster.Instance
	if admitted {
		candidates = rt.Monsters.CombatCandidatesInPopulation(division, lease, from, limit, now, true)
	} else {
		// The caster is not admitted to a live population (a fixture, or a
		// session on its way out): the caster's own persisted world bounds
		// the chain, never the default world.
		candidates = rt.Monsters.CombatCandidatesInWorld(division, instance.ID(domain.CharacterWorldInstance(c)), from, limit, now, true)
	}
	for _, candidate := range candidates {
		mover, ok := rt.Monsters.Mover(division, candidate.Gid)
		if !ok {
			continue
		}
		pose := mover.LivePoseAt(now, nil)
		at := simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z}
		if distance3D(from, at) < limit {
			return 0x3038
		}
	}
	return 0
}

/*
==================
trapCountRefusal

The native outgoing-linked-effects walk counts the caster's live objects
in the incoming skill's link group and refuses at the authored cap
(the lnks third word): 0x3029, or 0x3037 when the row carries both the
qest (+0x49C) and trap (+0x4A0) words. The count is the planter's own
traps in this division: another division's traps never count, and no
live trap is retired to admit the new cast.
==================
*/
func (rt *Runtime) trapCountRefusal(division string, c *enterworld.Character, skill enterworld.SkillRow) uint16 {
	trap := skill.CombatTrap
	owner := enterworld.ObjectIDForCharacter(c)
	live := 0
	for _, object := range rt.SkillObjects.Snapshot() {
		if object.Division == division && object.OwnerGID == owner && object.Program.Combat && object.Program.LinkGroup == trap.LinkGroup {
			live++
		}
	}
	if uint32(live) < trap.MaxLive {
		return 0
	}
	if skill.CastGate.Qest && skill.CastGate.TrapPresent {
		return 0x3037
	}
	return 0x3029
}

/*
==================
mschRefusal

The native msch gate. Body mode 1 (berserk) refuses every word with 0x3031, then:

	word 1  transformRefusal: the RefObj the context carries
	word 2  no job suit in slot 8 and no horse or fellow (0x3039)

Only a monster mask's indirect cast carries a RefObj; a pressed skill has
none, so word 1 refuses it with 0x3006.

Port-only, not native: word 7 (the Muhan change) gets word 1's check. The
v1.188 gate checks word 1 alone and gives word 7 no body change; here it
does change the body (transformWord), so the guards that keep that body
change sound come with it (#3349, inference). Buff replacement stays
native: only word 1 is exempt there.
==================
*/
func (rt *Runtime) mschRefusal(division string, c *enterworld.Character, mode, transformRef uint32, now int64) uint16 {
	if c.NativeBodyStatus == 1 {
		return 0x3031
	}
	switch mode {
	case 1, mschMuhanChange:
		return rt.transformRefusal(division, c, transformRef, now)
	case 2:
		riding := c.MountedCOS() != nil
		if riding || wearsJobSuit(c, rt.statCatalogs().Items) {
			return 0x3039
		}
	}
	return 0
}

/*
================
reqiRefusal

Delegate the native reqi walk to the shared equipment contract.
================
*/
func reqiRefusal(c *enterworld.Character, items enterworld.ItemRefSource, req enterworld.SkillReqi) uint16 {
	return combat.ReqiRefusal(c, items, req)
}
