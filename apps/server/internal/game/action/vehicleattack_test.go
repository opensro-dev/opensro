/*
===========================================================================

vehicleattack_test.go - a ridden vehicle that owns an attack fights on order

The Dark Lizard's and the Behemoth's scrolls promise an attack from the
saddle. The vehicle strikes under its own GID, walks to a target out of
reach through its movement owner, and the monster's anger goes to the
rider. A vehicle without an attack stays harmless.

===========================================================================
*/

package action

import (
	"encoding/binary"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// vehicleFightHP outlives every strike of a test that wants the target alive.
	vehicleFightHP = 1_000_000
	// vehicleFarX puts the rider out of the attack's reach of the fixture's
	// monster (x 963), in the same region.
	vehicleFarX = 700.0
	// vehicleFightSteps bounds a fight in 100 ms ticks.
	vehicleFightSteps = 100
	// vehicleStallSteps outlasts the approach watchdog.
	vehicleStallSteps = 200
	// vehicleTimingSteps is ten seconds of fighting.
	vehicleTimingSteps = 100
	// lizardAttack and behemothAttack are the shipped attack skills.
	lizardAttack   = 22927
	behemothAttack = 22928
)

/*
================
rideVehicle

The combat fixture's owner in the saddle of a transport whose one authored
action is the fixture's attack (skill 2).
================
*/
func rideVehicle(t *testing.T, monsterHP uint32) (*Runtime, *fakeClock, *enterworld.Character, monster.Instance) {
	t.Helper()
	rt, clock, c, m := newPetCombatRuntime(t, monsterHP, cosBandTransport)
	c.ActiveCOS.Mounted = true
	return rt, clock, c, m
}

/*
================
vehicleFighting
================
*/
func vehicleFighting(rt *Runtime, c *enterworld.Character) bool {
	state := rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID)
	return state != nil && state.combat != nil
}

/*
================
standFar

Moves the rider's world to vehicleFarX.
================
*/
func standFar(rt *Runtime, c *enterworld.Character) {
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name),
		func() simulation.WorldState { return simulation.SeedWorldState(c) },
		func(world *simulation.WorldState) { world.Spawn.X = vehicleFarX })
}

/*
================
vehicleCasts

How many casts the frames show under gid.
================
*/
func vehicleCasts(frames []simulation.Frame, gid uint32) int {
	casts := 0
	for _, frame := range frames {
		if frame.Opcode == wire.OpSkillCastResult && len(frame.Payload) >= 10 && frame.Payload[0] == 1 &&
			binary.LittleEndian.Uint32(frame.Payload[6:]) == gid {
			casts++
		}
	}
	return casts
}

/*
================
obstacleNotices

How often the frames tell the rider that the target cannot be reached.
================
*/
func obstacleNotices(frames []simulation.Frame) int {
	told := 0
	for _, frame := range frames {
		if frame.Opcode == wire.OpCosCommandResult {
			told++
		}
	}
	return told
}

/*
================
TestRiddenVehicleKillsTheOrderedMonsterForItsRider
================
*/
func TestRiddenVehicleKillsTheOrderedMonsterForItsRider(t *testing.T) {
	rt, clock, c, m := rideVehicle(t, 100)
	credited := 0
	rt.UpdateExperience = func(*enterworld.Character, int64, int64, uint32) ([]wire.Frame, bool) {
		credited++
		return nil, true
	}
	if result := rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, m.Gid)); result.DiagnosticRefusal != "" {
		t.Fatalf("the order was refused: %s", result.DiagnosticRefusal)
	}
	frames := tickPetCombat(t, rt, clock, vehicleFightSteps, func() bool {
		live, ok := rt.Monsters.Get(testDivision, m.Gid)
		return !ok || live.CurrentHP == 0
	})
	if vehicleCasts(frames, c.ActiveCOS.GID) == 0 || vehicleCasts(frames, enterworld.ObjectIDForCharacter(c)) != 0 {
		t.Fatal("the vehicle, and never its rider, must be seen attacking")
	}
	if credited != 1 {
		t.Fatalf("the kill was credited %d times, want once", credited)
	}
	if !c.ActiveCOS.Mounted || vehicleFighting(rt, c) {
		t.Fatal("the rider stays in the saddle and the fight ends with its target")
	}
}

/*
================
TestMonsterTurnsOnTheRiderOfTheVehicleThatHitIt

A ridden vehicle is no target of its own. Anger left on it would let a
rider kill monsters that never fight back.
================
*/
func TestMonsterTurnsOnTheRiderOfTheVehicleThatHitIt(t *testing.T) {
	rt, clock, c, m := rideVehicle(t, vehicleFightHP)
	rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, m.Gid))
	tickPetCombat(t, rt, clock, vehicleFightSteps, func() bool {
		live, _ := rt.Monsters.Get(testDivision, m.Gid)
		return live.CurrentHP < vehicleFightHP
	})
	live, _ := rt.Monsters.Get(testDivision, m.Gid)
	if got := live.Opponents[0].GID; got != enterworld.ObjectIDForCharacter(c) {
		t.Fatalf("the monster is angry at %d, want the rider %d", got, enterworld.ObjectIDForCharacter(c))
	}
}

/*
================
TestRiddenVehicleWalksToATargetOutOfReach
================
*/
func TestRiddenVehicleWalksToATargetOutOfReach(t *testing.T) {
	rt, clock, c, m := rideVehicle(t, vehicleFightHP)
	standFar(rt, c)
	moves := 0
	rt.MoveCOS = func(_ string, rider *enterworld.Character, gid uint32, payload []byte) []wire.Frame {
		if gid != c.ActiveCOS.GID {
			t.Fatalf("moved %d, want the vehicle", gid)
		}
		moves++
		request, fault := simulation.DecodeClientMovementRequest(payload)
		if fault != nil {
			t.Fatal(fault)
		}
		rt.Worlds.Update(simulation.WorldKey(testDivision, rider.Name),
			func() simulation.WorldState { return simulation.SeedWorldState(rider) },
			func(world *simulation.WorldState) { world.Spawn.X, world.Spawn.Z = request.X, request.Z })
		return nil
	}
	rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, m.Gid))
	tickPetCombat(t, rt, clock, vehicleFightSteps, func() bool {
		live, _ := rt.Monsters.Get(testDivision, m.Gid)
		return live.CurrentHP < vehicleFightHP
	})
	if moves != 1 {
		t.Fatalf("the vehicle took %d legs, want one to the edge of its reach", moves)
	}
}

/*
================
TestRiddenVehicleGivesUpBehindAWall
================
*/
func TestRiddenVehicleGivesUpBehindAWall(t *testing.T) {
	rt, clock, c, m := rideVehicle(t, vehicleFightHP)
	standFar(rt, c)
	rt.MoveCOS = func(string, *enterworld.Character, uint32, []byte) []wire.Frame { return nil }
	rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, m.Gid))
	frames := tickPetCombat(t, rt, clock, vehicleStallSteps, func() bool { return !vehicleFighting(rt, c) })
	if told := obstacleNotices(frames); told != 1 {
		t.Fatalf("the rider was told %d times that the target cannot be reached, want once", told)
	}
}

/*
================
TestTheRiderEndsTheVehiclesFight

A move of the rider's own and stepping off both leave the fight.
================
*/
func TestTheRiderEndsTheVehiclesFight(t *testing.T) {
	for name, leave := range map[string]func(*Runtime, *enterworld.Character){
		"steers away": steerVehicle,
		"steps off": func(rt *Runtime, c *enterworld.Character) {
			rt.unmountCompanion(testDivision, c, c.ActiveCOS, rt.Now().UnixMilli())
		},
	} {
		t.Run(name, func(t *testing.T) {
			rt, clock, c, m := rideVehicle(t, vehicleFightHP)
			rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, m.Gid))
			if !vehicleFighting(rt, c) {
				t.Fatal("the order started no fight")
			}
			leave(rt, c)
			if vehicleFighting(rt, c) {
				t.Fatal("the vehicle kept fighting")
			}
			clock.now = clock.now.Add(time.Second)
			rt.TickHook()(clock.NowMs())
			if live, _ := rt.Monsters.Get(testDivision, m.Gid); live.CurrentHP != vehicleFightHP {
				t.Fatal("the vehicle struck after its fight ended")
			}
		})
	}
}

/*
================
TestVehicleWithoutAnAttackStrikesNothing

Horses and camels own no attack; an unridden vehicle takes no order.
================
*/
func TestVehicleWithoutAnAttackStrikesNothing(t *testing.T) {
	rt, _, c, m := rideVehicle(t, vehicleFightHP)
	ref, _ := rt.cosReference(c.ActiveCOS, c)
	ref.Parameters.DefaultSkillIDs = [10]uint32{}
	rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, m.Gid))
	if vehicleFighting(rt, c) {
		t.Fatal("a vehicle without an attack entered a fight")
	}
	rt, _, c, m = rideVehicle(t, vehicleFightHP)
	c.ActiveCOS.Mounted = false
	rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, m.Gid))
	if vehicleFighting(rt, c) {
		t.Fatal("a parked vehicle entered a fight")
	}
}

/*
================
steerVehicle
================
*/
func steerVehicle(rt *Runtime, c *enterworld.Character) {
	rt.SteerCOS = func(string, *enterworld.Character, uint32, uint16) ([]wire.Frame, []wire.Frame) { return nil, nil }
	rt.HandleCosCommand(testDivision, c, wire.NewWriter(7).U32(c.ActiveCOS.GID).U8(wire.CosCommandSteerTag).U16(1).Payload())
}

/*
================
vehicleHits

How often the vehicle hits its target in vehicleTimingSteps, with interrupt run
and the attack ordered again after every hit.
================
*/
func vehicleHits(t *testing.T, skillID uint32, interrupt func(*Runtime, *enterworld.Character)) int {
	t.Helper()
	row, ok := shippedSkills(t).SkillByID(skillID)
	if !ok {
		t.Fatalf("missing skill %d", skillID)
	}
	rt, clock, c, m := rideVehicle(t, vehicleFightHP)
	skills := rt.deps.SkillData().(staticSkillSource)
	skills[skillID] = row
	ref, _ := rt.cosReference(c.ActiveCOS, c)
	ref.Parameters.DefaultSkillIDs[0] = skillID
	order := petAttackOrder(c.ActiveCOS.GID, m.Gid)
	rt.HandleCosCommand(testDivision, c, order)
	hits, hp := 0, uint32(vehicleFightHP)
	for range vehicleTimingSteps {
		tickPetCombat(t, rt, clock, 1, func() bool { return true })
		live, _ := rt.Monsters.Get(testDivision, m.Gid)
		if live.CurrentHP == hp {
			continue
		}
		hits, hp = hits+1, live.CurrentHP
		interrupt(rt, c)
		rt.HandleCosCommand(testDivision, c, order)
	}
	return hits
}

/*
================
TestVehicleWaitOutlivesItsFight

Leaving the fight and ordering it again after every hit wins no extra hit,
whichever way the rider leaves it.
================
*/
func TestVehicleWaitOutlivesItsFight(t *testing.T) {
	interrupts := map[string]func(*Runtime, *enterworld.Character){
		"steer": steerVehicle,
		"stop": func(rt *Runtime, c *enterworld.Character) {
			rt.StopCOS = func(string, *enterworld.Character, uint32, uint16) ([]wire.Frame, []wire.Frame) { return nil, nil }
			rt.HandleCosCommand(testDivision, c, wire.NewWriter(7).U32(c.ActiveCOS.GID).U8(wire.CosCommandStopTag).U16(1).Payload())
		},
		"target switch": func(rt *Runtime, c *enterworld.Character) {
			// The fight stands on another target when the next order comes.
			rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID).combat.target++
		},
		"remount": func(rt *Runtime, c *enterworld.Character) {
			now := rt.Now().UnixMilli()
			rt.unmountCompanion(testDivision, c, c.ActiveCOS, now)
			rt.mountCompanion(testDivision, c, c.ActiveCOS, now)
		},
	}
	for vehicle, skillID := range map[string]uint32{"lizard": lizardAttack, "behemoth": behemothAttack} {
		steady := vehicleHits(t, skillID, func(*Runtime, *enterworld.Character) {})
		if steady == 0 {
			t.Fatalf("the %s never hit", vehicle)
		}
		for name, interrupt := range interrupts {
			t.Run(vehicle+" "+name, func(t *testing.T) {
				if hits := vehicleHits(t, skillID, interrupt); hits != steady {
					t.Fatalf("%d hits, want the steady fight's %d", hits, steady)
				}
			})
		}
	}
}

/*
================
TestSteeringDuringTheWindupCostsTheHit

The pending hit never lands, and the wait it started still runs: the next
order hits no sooner than a finished attack would have allowed.
================
*/
func TestSteeringDuringTheWindupCostsTheHit(t *testing.T) {
	row, ok := shippedSkills(t).SkillByID(lizardAttack)
	if !ok {
		t.Fatal("missing the lizard's attack")
	}
	rt, clock, c, m := rideVehicle(t, vehicleFightHP)
	rt.deps.SkillData().(staticSkillSource)[lizardAttack] = row
	ref, _ := rt.cosReference(c.ActiveCOS, c)
	ref.Parameters.DefaultSkillIDs[0] = lizardAttack
	order := petAttackOrder(c.ActiveCOS.GID, m.Gid)
	rt.HandleCosCommand(testDivision, c, order)
	state := rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID)
	tickPetCombat(t, rt, clock, 1, func() bool { return state.combat.castToken != 0 })
	started := clock.NowMs()
	steerVehicle(rt, c)
	rt.HandleCosCommand(testDivision, c, order)
	tickPetCombat(t, rt, clock, vehicleFightSteps, func() bool {
		live, _ := rt.Monsters.Get(testDivision, m.Gid)
		return live.CurrentHP < vehicleFightHP
	})
	if waited := clock.NowMs() - started; waited < int64(row.CoolTimeMs)+int64(row.ActionCastingTimeMs) {
		t.Fatalf("the next hit landed after %d ms, inside the wait of the interrupted attack", waited)
	}
}

/*
================
TestVehicleNeverStrikesThroughAWall

In reach but out of sight: the vehicle starts no attack and tells its rider
why. An attack begun in clear sight still lands.
================
*/
func TestVehicleNeverStrikesThroughAWall(t *testing.T) {
	rt, clock, c, m := rideVehicle(t, vehicleFightHP)
	rt.LineOfSight = func(simulation.Spawn, simulation.NavOwner, simulation.Spawn) bool { return false }
	rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, m.Gid))
	frames := tickPetCombat(t, rt, clock, vehicleStallSteps, func() bool { return !vehicleFighting(rt, c) })
	if live, _ := rt.Monsters.Get(testDivision, m.Gid); live.CurrentHP != vehicleFightHP || vehicleCasts(frames, c.ActiveCOS.GID) != 0 {
		t.Fatal("the vehicle attacked through a wall")
	}
	if told := obstacleNotices(frames); told != 1 {
		t.Fatalf("the rider was told %d times about the wall, want once", told)
	}

	row, ok := shippedSkills(t).SkillByID(lizardAttack)
	if !ok {
		t.Fatal("missing the lizard's attack")
	}
	rt, clock, c, m = rideVehicle(t, vehicleFightHP)
	rt.deps.SkillData().(staticSkillSource)[lizardAttack] = row
	ref, _ := rt.cosReference(c.ActiveCOS, c)
	ref.Parameters.DefaultSkillIDs[0] = lizardAttack
	rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, m.Gid))
	state := rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID)
	tickPetCombat(t, rt, clock, 1, func() bool { return state.combat.castToken != 0 })
	rt.LineOfSight = func(simulation.Spawn, simulation.NavOwner, simulation.Spawn) bool { return false }
	tickPetCombat(t, rt, clock, vehicleFightSteps, func() bool {
		live, _ := rt.Monsters.Get(testDivision, m.Gid)
		return live.CurrentHP < vehicleFightHP
	})
}
