/*
===========================================================================

battlearena_e2e_guide_test.go - the official guide's Battle Arena rules

The rules battlearena_guide.go ports for #3910 (the v1.150 client has
no arena); the rig is battlearena_e2e_test.go's and
battlearena_flag_test.go's: the arrival's 6.0 s grace, a time-out after
which no attack lands, no attack-safe camp at the gates,
the refused vehicle summon with no arena test on the mount request, and
no flag for the untouchable.

===========================================================================
*/
package action

import (
	"encoding/binary"
	"reflect"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestBattleArenaE2EArrivalIsUntouchableForSixSeconds

A fighter's scene going live in the arena world is body mode 2 for the
revival's 6.0 s, then restored; the same scene at home grants nothing.
================
*/
func TestBattleArenaE2EArrivalIsUntouchableForSixSeconds(t *testing.T) {
	e, _, sides := arenaE2ERunningMatch(t)
	fighter := sides[0][0]
	e.rt.startBattleArenaArrivalGrace(testDivision, fighter)
	if fighter.NativeBodyStatus != untouchableBodyStatus {
		t.Fatalf("the arrival left body mode %d, want untouchable", fighter.NativeBodyStatus)
	}
	e.rt.advanceBodyRestores(e.clock.NowMs() + reviveUntouchableMs - 1)
	if fighter.NativeBodyStatus != untouchableBodyStatus {
		t.Fatal("the grace ended before 6.0 s")
	}
	e.rt.advanceBodyRestores(e.clock.NowMs() + reviveUntouchableMs)
	if fighter.NativeBodyStatus != 0 {
		t.Fatalf("the grace did not end at 6.0 s (body mode %d)", fighter.NativeBodyStatus)
	}

	e.tick(battlearena.PlayMs)
	e.closeMatches()
	e.rt.tickInstanceWorlds(e.clock.NowMs())
	e.rt.advanceBodyRestores(e.clock.NowMs() + battlearena.EvacuateAfterMs)
	e.rt.startBattleArenaArrivalGrace(testDivision, fighter)
	if fighter.NativeBodyStatus != 0 {
		t.Fatal("a scene at home was granted the arena's grace")
	}
}

/*
================
TestBattleArenaE2ETimeOutEndsTheFight

The verdict changes no body mode and the sides stay enemies until the
close, but the arena attack check refuses every attack from the verdict
on (0x3006, the manager's ended flag): the guide's "untouchable for
everyone" in the fifteen seconds before the evacuation. The close ends
the enmity.
================
*/
func TestBattleArenaE2ETimeOutEndsTheFight(t *testing.T) {
	e, match, sides := arenaE2ERunningMatch(t)
	red, blue := sides[0][0], sides[1][0]
	middle := arenaE2EMiddle(match)
	arenaStandAt(e.rt, red, middle)
	arenaStandAt(e.rt, blue, middle)

	e.tick(battlearena.PlayMs)
	for _, fighters := range sides {
		for _, c := range fighters {
			if c.NativeBodyStatus != 0 {
				t.Fatalf("%s is body mode %d after the time-out, want unchanged", c.Name, c.NativeBodyStatus)
			}
		}
	}
	if code := e.rt.playerAttackTargetRefusal(testDivision, red, blue, e.clock.NowMs()); code != battleArenaOutOfPlayRefusal {
		t.Fatalf("an attack after the verdict answered %#x, want %#x", code, battleArenaOutOfPlayRefusal)
	}
	if !e.rt.battleArenaHostile(testDivision, red, blue) {
		t.Fatal("the sides stopped being enemies at the verdict")
	}
	e.clock.Advance(time.Duration(battlearena.EvacuateAfterMs) * time.Millisecond)
	if e.rt.battleArenaHostile(testDivision, red, blue) {
		t.Fatal("the sides are still enemies at the close")
	}
}

/*
================
TestBattleArenaE2EGateCampIsNoSafeZone

An enemy standing at their gate can be attacked and is acquired by an
area, as one in the open is: the arena has no attack-safe camp.
================
*/
func TestBattleArenaE2EGateCampIsNoSafeZone(t *testing.T) {
	e, match, sides := arenaE2ERunningMatch(t)
	red, blue := sides[0][0], sides[1][0]
	// Play starts strictly after the begin instant (battleArenaOutOfPlay),
	// and the arena relation reads the runtime's clock.
	e.clock.Advance(time.Millisecond)
	now := e.clock.NowMs()
	arenaStandAt(e.rt, red, arenaE2EMiddle(match))
	arenaStandAt(e.rt, blue, battleArenaGateSpawn(match.world, 1))
	if code := e.rt.playerAttackTargetRefusal(testDivision, red, blue, now); code != 0 {
		t.Fatalf("an attack on an enemy at their gate was refused %#x", code)
	}
	if !e.rt.hostilePlayerRelation(testDivision, red, blue) {
		t.Fatal("the area selector skipped an enemy at their gate")
	}
	if code := e.rt.playerAttackTargetRefusal(testDivision, blue, red, now); code != 0 {
		t.Fatalf("an attack out of the gate was refused %#x", code)
	}
}

/*
================
arenaE2EMiddle

The point halfway between the match's two gates.
================
*/
func arenaE2EMiddle(match *battleArenaMatch) simulation.Spawn {
	redGate, blueGate := battleArenaGateSpawn(match.world, 0), battleArenaGateSpawn(match.world, 1)
	return simulation.Spawn{RegionID: redGate.RegionID, X: (redGate.X + blueGate.X) / 2, Y: redGate.Y, Z: (redGate.Z + blueGate.Z) / 2}
}

/*
================
TestBattleArenaE2EMountRequestHasNoArenaTest

The mount request in the arena world reaches the vehicle lookup (no
vehicle: unknown actor), as it does at home.
================
*/
func TestBattleArenaE2EMountRequestHasNoArenaTest(t *testing.T) {
	e, _, sides := arenaE2ERunningMatch(t)
	mount := make([]byte, 5)
	mount[0] = 1
	binary.LittleEndian.PutUint32(mount[1:], 0x1234)
	got := e.rt.HandleCosRide(testDivision, sides[0][0], mount)
	if !reflect.DeepEqual(got.Frames, cosRideFailure(cosRideUnknownActor).Frames) {
		t.Fatalf("the arena mount answered %v, want the unknown-actor refusal", got.Frames)
	}
}

/*
================
TestBattleArenaVehicleSummonIsRefused

A riding horse summon used in a Battle Arena world is refused 0x1879
(low byte 0x79), alone and with nothing spent; the same use at home
summons the horse.
================
*/
func TestBattleArenaVehicleSummonIsRefused(t *testing.T) {
	t.Setenv(battlearena.Env, "on")
	if err := instance.RegisterPortOnly(instance.BattleArenaDefinitions()); err != nil {
		t.Fatal(err)
	}
	world, ok := battlearena.WorldFor(battlearena.RuleScore, battlearena.SizeSmall)
	if !ok {
		t.Fatal("no Score arena world")
	}
	c := testCharacter()
	source := testCosSource(testItems())
	source.characters["COS_T_DHORSE3"].TidWord = 0x9c6 // 1/2/3/1, a riding horse
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
		Slot: 22, RefObjID: 3905, Codename: "ITEM_COS_T_DHORSE3", TypeFlags: wire.PackTypeFlags(3, 3, 3, 2), StackCount: 1,
	})
	rt, _ := newTestRuntime(c, source)
	rt.BindPetSession(testDivision, c, 1)
	use := []byte{22, 0xec, 0x11}

	packed := uint32(instance.Pack(instance.DefinitionID(world.ID), 1))
	c.World = &domain.CharacterWorld{PackedInstance: &packed}
	assertItemUseRefusedUnchanged(t, rt, c, use, errCodeArenaVehicleSummon)

	c.World.PackedInstance = nil
	rt.HandleItemUse(testDivision, c, use)
	if c.ActiveCOS == nil || !c.ActiveCOS.Summoned {
		t.Fatal("the horse summon at home was refused")
	}
}

/*
================
TestBattleArenaVehicleSummonRefusalOrder

The reference server tests the arena world right after the stealth and
invisible modes: in a Battle Arena world a fighter in battle or with a
vehicle already out hears 0x1879, not the battle notice or the second
vehicle's 0x185C, and a stealthed one still hears 0x187A first.
================
*/
func TestBattleArenaVehicleSummonRefusalOrder(t *testing.T) {
	t.Setenv(battlearena.Env, "on")
	if err := instance.RegisterPortOnly(instance.BattleArenaDefinitions()); err != nil {
		t.Fatal(err)
	}
	world, ok := battlearena.WorldFor(battlearena.RuleScore, battlearena.SizeSmall)
	if !ok {
		t.Fatal("no Score arena world")
	}
	c := testCharacter()
	source := testCosSource(testItems())
	source.characters["COS_T_DHORSE3"].TidWord = 0x9c6 // 1/2/3/1, a riding horse
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
		Slot: 22, RefObjID: 3905, Codename: "ITEM_COS_T_DHORSE3", TypeFlags: wire.PackTypeFlags(3, 3, 3, 2), StackCount: 1,
	})
	rt, _ := newTestRuntime(c, source)
	rt.BindPetSession(testDivision, c, 1)
	use := []byte{22, 0xec, 0x11}
	packed := uint32(instance.Pack(instance.DefinitionID(world.ID), 1))
	c.World = &domain.CharacterWorld{PackedInstance: &packed}

	c.BattleUntilMs = rt.Now().UnixMilli() + 60_000
	assertItemUseRefusedUnchanged(t, rt, c, use, errCodeArenaVehicleSummon)
	c.BattleUntilMs = 0

	c.ActiveCOS = &domain.CharacterCOS{GID: 0x7001, Summoned: true}
	assertItemUseRefusedUnchanged(t, rt, c, use, errCodeArenaVehicleSummon)
	c.ActiveCOS = nil

	c.NativeBodyStatus = 6
	assertItemUseRefusedUnchanged(t, rt, c, use, cosSummonPosture)
}

/*
================
TestArenaFlagUntouchableTakesNothing

An untouchable fighter at the centre pole starts no take; touchable
again, the same touch begins one.
================
*/
func TestArenaFlagUntouchableTakesNothing(t *testing.T) {
	fighters := arenaFighters(4, 40)
	rt, clock, _ := newArenaRuntime(t, fighters...)
	rt.battleArenaClosed(battlearena.Slot{Mode: battlearena.ModeRandom, RuleMask: battlearena.MaskFlag}, arenaFlagBucket(fighters))
	match := onlyArenaMatch(t, rt)
	var red *enterworld.Character
	for _, c := range fighters {
		if match.participants[c.ID].side == 0 {
			red = c
			break
		}
	}
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	arenaFlagTick(rt, clock, battlearena.StartCountdownMs)
	arenaStandAt(rt, red, arenaPoleSpawn(match, white))
	arenaFlagTick(rt, clock, 1)

	red.NativeBodyStatus = untouchableBodyStatus
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	if _, acting := match.flag.Action(white); acting {
		t.Fatal("an untouchable fighter began a take")
	}
	red.NativeBodyStatus = 0
	rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, rt, match, white))
	if _, acting := match.flag.Action(white); !acting {
		t.Fatal("a touchable fighter's take did not begin")
	}
}
