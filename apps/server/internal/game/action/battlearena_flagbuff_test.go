/*
===========================================================================

battlearena_flagbuff_test.go - the Flag carrier's buff: engaged on a
take, cancelled on a placement, a failed engage undoes the take

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
)

// arenaFlagBuffID is the later client's SKILL_BATTLE_ARENA_FLAG_GET_01.
const arenaFlagBuffID uint32 = 31201

/*
================
arenaFlagBuffRow

The carrier buff as the skill table parses the later client's row:
group 921, a handler-3 buff of bbuf and dura 60000 alone, any weapon
(columns 50/51 are 255). group 0 gives a row the effect owner refuses
to install.
================
*/
func arenaFlagBuffRow(group uint32) enterworld.SkillRow {
	row := enterworld.SkillRow{
		ID: arenaFlagBuffID, Codename: battleArenaFlagBuffCodename, Group: group, Level: 1,
		ActionHandler: 3, EffectDurationMs: uint32(battlearena.FlagCarryMs), EffectDurationPresent: true,
		ReplacementPinned: true, BuffSecondary: true, RequiredWeaponKinds: [2]uint8{0xff, 0xff},
	}
	row.Replacement.Activity, row.Replacement.Category = 1, 3
	row.Replacement.Group, row.Replacement.Rank = group, 1
	row.Replacement.BasicCode = "SKILL_BATTLE_ARENA_FLAG_GET"
	return row
}

/*
================
arenaFlagHoldsBuff
================
*/
func arenaFlagHoldsBuff(rt *Runtime, c *enterworld.Character) bool {
	for _, effect := range rt.effects.Snapshot(testDivision, c.Name) {
		if effect.SkillID == arenaFlagBuffID {
			return true
		}
	}
	return false
}

/*
================
TestArenaFlagTakeEngagesTheCarrierBuff

A finished pole take engages SKILL_BATTLE_ARENA_FLAG_GET_01 on the
taker for sixty seconds and reveals a stealthed taker (body mode 6 to
0); the carrier's placement cancels the buff by its id.
================
*/
func TestArenaFlagTakeEngagesTheCarrierBuff(t *testing.T) {
	rt, clock, match, red, _ := arenaFlagRedBlue(t)
	rt.deps.(*enterworld.Deps).Skills = codenameSkills{staticSkillSource{arenaFlagBuffID: arenaFlagBuffRow(921)}}
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	redPole := arenaPoleIndex(t, match, battlearena.PoleOwnerRed)
	red.NativeBodyStatus = battleArenaFlagRevealStealth

	arenaStandAt(rt, red, arenaPoleSpawn(match, white))
	arenaFlagTick(rt, clock, 1)
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	arenaRuleFiring(rt, clock, match)
	if !match.flag.Carrying(red.ID) {
		t.Fatal("the take made no carrier")
	}
	if !arenaFlagHoldsBuff(rt, red) {
		t.Fatal("the carrier holds no SKILL_BATTLE_ARENA_FLAG_GET_01")
	}
	for _, effect := range rt.effects.Snapshot(testDivision, red.Name) {
		if effect.SkillID == arenaFlagBuffID && effect.ExpiresAtMs-effect.StartedAtMs != battlearena.FlagCarryMs {
			t.Fatalf("the buff runs %d ms, want the row's 60000", effect.ExpiresAtMs-effect.StartedAtMs)
		}
	}
	if red.NativeBodyStatus != 0 {
		t.Fatalf("the stealthed taker kept body mode %d, want 0", red.NativeBodyStatus)
	}

	arenaStandAt(rt, red, arenaPoleSpawn(match, redPole))
	arenaFlagTick(rt, clock, 1)
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, redPole))
	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	arenaRuleFiring(rt, clock, match)
	if match.flag.Carrying(red.ID) || !match.flag.Poles[redPole].Flying {
		t.Fatal("the placement did not finish")
	}
	if arenaFlagHoldsBuff(rt, red) {
		t.Fatal("the placement left the carrier buff on the placer")
	}
}

/*
================
TestArenaFlagTakeFailsWhenItsBuffFails

The reference server's take returns before it records the carrier when
the buff's engage fails: a dropped flag's take leaves the flag lying and
tells no one, and a pole's take leaves the pole empty with no carrier.
================
*/
func TestArenaFlagTakeFailsWhenItsBuffFails(t *testing.T) {
	rt, clock, match, _, blue, ground := arenaFlagDroppedAt(t, func(match *battleArenaMatch) simulation.Spawn {
		return arenaPoleSpawn(match, arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral))
	})
	rt.deps.(*enterworld.Deps).Skills = codenameSkills{staticSkillSource{arenaFlagBuffID: arenaFlagBuffRow(0)}}
	arenaStandAt(rt, blue, arenaPoleSpawn(match, arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)))
	arenaFlagTick(rt, clock, 1)
	var heard []wire.Frame
	rt.PushCharacterFrames = func(_, _ string, frames []wire.Frame) { heard = append(heard, frames...) }
	rt.battleArenaFlagSelect(testDivision, blue, ground)
	if match.flag.Carrying(blue.ID) || !match.flag.Grounds[0].Live {
		t.Fatal("a take whose buff failed took the dropped flag")
	}
	for _, frame := range heard {
		if frame.Opcode == wire.OpBattleArenaNotice && len(frame.Payload) > 1 &&
			(frame.Payload[1] == wire.BattleArenaFlagTakenOurs || frame.Payload[1] == wire.BattleArenaFlagTakenTheirs) {
			t.Fatal("a take whose buff failed was announced")
		}
	}

	rt, clock, match, red, _ := arenaFlagRedBlue(t)
	rt.deps.(*enterworld.Deps).Skills = codenameSkills{staticSkillSource{arenaFlagBuffID: arenaFlagBuffRow(0)}}
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	arenaStandAt(rt, red, arenaPoleSpawn(match, white))
	arenaFlagTick(rt, clock, 1)
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	arenaRuleFiring(rt, clock, match)
	if match.flag.Carrying(red.ID) {
		t.Fatal("a pole take whose buff failed made a carrier")
	}
	if match.flag.Poles[white].Flying {
		t.Fatal("the pole kept its flag: the reference server changes its shape whatever the take found")
	}
}

/*
================
TestArenaFlagTakeRunsTheSkillAdmission

The reference server engages the carrier buff as an indirect skill, so
the whole skill admission runs on the taker (every check but the
frozen, asleep and stunned gate): a row the taker cannot cast, here one
that wants a weapon kind they do not hold, fails the engage. The taker
hears the admission's refusal (0x300D) and the take makes no carrier.
================
*/
func TestArenaFlagTakeRunsTheSkillAdmission(t *testing.T) {
	rt, clock, match, red, _ := arenaFlagRedBlue(t)
	row := arenaFlagBuffRow(921)
	row.RequiredWeaponKinds = [2]uint8{0x02, 0x02}
	rt.deps.(*enterworld.Deps).Skills = codenameSkills{staticSkillSource{arenaFlagBuffID: row}}
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	arenaStandAt(rt, red, arenaPoleSpawn(match, white))
	arenaFlagTick(rt, clock, 1)
	var heard []wire.Frame
	rt.PushCharacterFrames = func(_, name string, frames []wire.Frame) {
		if name == red.Name {
			heard = append(heard, frames...)
		}
	}
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	arenaFlagTick(rt, clock, battlearena.FlagActionMs)
	arenaRuleFiring(rt, clock, match)
	if match.flag.Carrying(red.ID) || arenaFlagHoldsBuff(rt, red) {
		t.Fatal("a take whose buff the taker cannot cast made a carrier")
	}
	refused := false
	for _, frame := range heard {
		if frame.Opcode == wire.OpSkillCastResult && len(frame.Payload) == 2 && frame.Payload[0] == 2 && frame.Payload[1] == 0x0d {
			refused = true
		}
	}
	if !refused {
		t.Fatal("the taker did not hear the admission's 0x300D")
	}
}
