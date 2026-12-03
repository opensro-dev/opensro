/*
===========================================================================

gate_blocking_integration_test.go - the wired doorway rule on real geometry

The rule is built by Runtime.GateRule, the one constructor both production
wiring points call. The gate is opened through the pulley entry point
(fortressGatePulley) and passes after the native death path. A player's
finite ground step runs through the world store's StepFor seam, and a
monster plan through the gated planner seam, on the shipped Jangan doorway.

===========================================================================
*/
package action

import (
	"math"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	janganGateRegion = 17479
	janganGateZoneID = 88
	gateTestPulley   = 19566
)

/*
================
janganGateRuntime

A player admitted into the Jangan fortress world and a gate structure on
the Jangan gate zone there, through the production portal configuration
(the shipped gateZones table and pulley links). The character is moved
into INS_FORT_JA, whose population holds the gate.
================
*/
func janganGateRuntime(t *testing.T) (*Runtime, *movement.WaterValidator, instance.Lease, *enterworld.Character, *fakeClock) {
	t.Helper()
	refs := map[uint32]monster.MonsterRef{
		19560: {RefObjID: 19560, MaxHP: 2000, ScaleDenom: 100, Structure: true, TypeID4: 3},
	}
	nests := []monster.NestRow{{
		WorldCode: "INS_FORT_JA", PolicyPinned: true, MaxCount: 1, EventStructID: janganGateZoneID,
		SpawnPoint: monster.SpawnPoint{RefObjID: 19560, RegionID: 0x62aa, X: 100, Y: 20, Z: 100},
	}}
	rt, c, clock := fortressFixtureWithPopulation(t, testFieldFortGate, monster.TemplateFromParts(refs, nests))
	enterFortress(t, rt, c)
	rt.Monsters.AdvancePopulation(clock.NowMs() + monster.NestHiveTickMs)
	lease, admitted := rt.EntryPopulationLease(testDivision, c.Name)
	if !admitted {
		t.Fatal("character admission lease missing")
	}
	if uint32(lease.ID) != uint32(instance.Pack(2, 1)) {
		t.Fatalf("character lease %08x is not the Jangan fortress world", uint32(lease.ID))
	}
	water := movement.NewAuthorityValidator(gamedatatest.Paths(t).WorldAuthorityDir)
	return rt, water, lease, c, clock
}

/*
================
janganFortressID
================
*/
func janganFortressID(t *testing.T, rt *Runtime) uint32 {
	t.Helper()
	for _, record := range rt.Fortresses.Records(testDivision) {
		if record.CodeName == "FORTRESS_JANGAN" {
			return record.ID
		}
	}
	t.Fatal("Jangan fortress record missing")
	return 0
}

/*
================
TestGateWiringStopsPlayersAndMonsterPlans

The pulley opens the gate, a player ground step and a monster plan pass;
a killed gate passes too. While shut, both stop at the doorway. The rule
is the value Runtime.GateRule returns, exactly what wiring_gameplay.go and
wiring_runtime.go install.
================
*/
func TestGateWiringStopsPlayersAndMonsterPlans(t *testing.T) {
	rt, water, lease, c, clock := janganGateRuntime(t)
	gate, standing := rt.Monsters.StructureByZone(testDivision, lease, janganGateZoneID)
	if !standing {
		t.Fatal("the Jangan gate did not spawn")
	}
	rule := rt.GateRule(testDivision)

	mv := movement.NewRuntime(nil, simulation.NewWorldStore())
	// The runtime's own clock drives ground binding; the fixture clock must
	// be it before EnableGroundWalk captures Now, or binding uses real time
	// and the snapshot never advances the step.
	mv.Now = clock.Now
	mv.Validator = water
	mv.Nav = water
	mv.ClientClip = &movement.ClientClip{Mode: movement.ClipApply, Validator: water}
	mv.GateRule = rule
	mv.EnableGroundWalk()

	from := simulation.Spawn{RegionID: janganGateRegion, X: 961.65, Y: 0, Z: 1900}
	to := simulation.Spawn{RegionID: janganGateRegion, X: 961.65, Y: 0, Z: 1910}
	key := simulation.WorldKey(testDivision, c.Name)
	seed := func() simulation.WorldState { return simulation.SeedWorldState(c) }
	// Update binds the ground segment at the clock's now; advancing the
	// clock and snapshotting runs the configured StepFor (the real
	// per-step entry point). SnapshotAt would cap at the wall clock, so
	// the clock itself moves.
	groundStep := func() simulation.Spawn {
		now := clock.NowMs()
		mv.Worlds.Update(key, seed, func(w *simulation.WorldState) {
			w.Spawn = to
			w.Run = 100
			w.MoveSegment = w.TravelSegment(from, to, simulation.RunMode, now)
		})
		clock.Advance(500 * time.Millisecond)
		pose := mv.Worlds.Snapshot(key, seed).PersistedSpawn()
		mv.Worlds.Forget(key)
		return pose
	}
	monsterPlan := func() monster.Pose {
		monsterRule := rule
		monsterRule.Mover = simulation.GateMover{World: lease.ID}
		path := water.PlanMonsterPathFromGated(
			monster.Pose{RegionID: janganGateRegion, X: 961.65, Y: 0, Z: 1900},
			simulation.NavOwner{},
			monster.Pose{RegionID: janganGateRegion, X: 961.65, Y: 0, Z: 1910},
			monsterRule,
		)
		if path == nil {
			t.Fatal("monster plan has no geometry")
		}
		return path.Rest()
	}

	// Measure the doorway boundary once from the shut gate: the clip stops
	// at the first event edge the character crosses, and the shut ground
	// step must land within a narrow band of it.
	measureRule := rule
	measureRule.Mover = simulation.GateMover{Character: c.Name}
	measured := water.ClipMovementPathFromGated(from, simulation.NavOwner{}, to, measureRule)
	if measured.Outcome != movement.ClipBlocked {
		t.Fatalf("shut gate measured no doorway: %s at %+v", measured.Outcome, measured.Rest)
	}
	boundary := measured.Rest

	if pose := groundStep(); pose.RegionID != from.RegionID || math.Abs(pose.Z-boundary.Z) > 1.5 ||
		pose.Z <= from.Z+1 || pose.Z >= to.Z {
		// The shut gate must stop the step at the doorway: the walker
		// advances out of the start and stands within 1.5 units of the
		// measured boundary. A no-op pose (still at from) fails here too.
		t.Fatalf("shut gate ground step ended at %+v, boundary %+v", pose, boundary)
	}
	if rest := monsterPlan(); rest.RegionID == to.RegionID && rest.Z == to.Z {
		t.Fatalf("shut gate let the monster plan through: %+v", rest)
	}

	// The pulley is the production entry point; it writes the state word
	// (2) the rule reads. Its role door answers the guild's commander.
	if out := rt.fortressGatePulley(testDivision, gateMember(rt, c, domain.GuildFortressRoleCommander), simulation.NpcDef{RefObjID: gateTestPulley},
		siege.Interaction{Action: siege.ActionGate, Fortress: janganFortressID(t, rt), Value16: 2}); len(out.Frames) == 0 {
		t.Fatal("the pulley refused to open the gate")
	}
	if pose := groundStep(); pose.RegionID != to.RegionID || pose.Z != to.Z || pose.Z <= boundary.Z+1.5 {
		t.Fatalf("open gate stopped the ground step at %+v (boundary %+v)", pose, boundary)
	}
	if rest := monsterPlan(); rest.RegionID != to.RegionID || rest.Z != to.Z {
		t.Fatalf("open gate stopped the monster plan at %+v", rest)
	}

	// The native death path: a fatal hit and its settlement leave the
	// destroyed word (3), which is non-zero and passes.
	if hit, ok := rt.Monsters.ApplyDamage(testDivision, gate.Gid, gate.CurrentHP); !ok || !hit.Fatal {
		t.Fatal("the gate took no fatal hit")
	}
	if _, settled := rt.Monsters.MarkStructureDestroyed(testDivision, gate.Gid); !settled {
		t.Fatal("the gate death did not settle")
	}
	if pose := groundStep(); pose.RegionID != to.RegionID || pose.Z != to.Z {
		t.Fatalf("destroyed gate stopped the ground step at %+v", pose)
	}
	if rest := monsterPlan(); rest.RegionID != to.RegionID || rest.Z != to.Z {
		t.Fatalf("destroyed gate stopped the monster plan at %+v", rest)
	}
}
