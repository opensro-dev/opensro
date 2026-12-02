package main

/*
===========================================================================

boot_phases_test.go - admission carries the boot to ready (#3186)

There is no full-process boot harness in this package (see
wtpublic_test.go); the seams carry the proof instead. This one
constructs the bare application the way newGameWorldApplication does -
transport, gate, shard - and walks admit() with no population to fill:
the boot must land on ready with the filling phase closed behind it.
A second one gives it a population and no ticker: the fill that runs
before the first tick must leave admission nothing to wait for.
===========================================================================
*/

import (
	"context"
	"testing"
	"time"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/platform/readiness"
	"opensro.online/server/internal/transport"
)

const (
	// The fill fixture: nests that need several one-second visits each.
	bootFillFixtureNests    = 4
	bootFillFixturePerNest  = 3
	bootFillFixtureRegion   = 257
	bootFillFixtureSpacing  = 40
	bootFillFixtureRefObjID = 1
	bootFillFixtureShard    = "boot-fill-test"
	// The fixture kind: a monster's type word (the simulation's own settle
	// fixture uses the same one) and any hit points above zero.
	bootFillFixtureTidWord = 0x00C6
	bootFillFixtureMaxHP   = 100
	// Loopback, any free port.
	bootTestLoopback = "127.0.0.1:0"
)

/*
================
bootTestTransport

A transport server on loopback ports of the kernel's choosing, as the
bare application of these tests needs one.
================
*/
func bootTestTransport(t *testing.T) *transport.Server {
	t.Helper()
	ts, err := transport.NewServer(transport.Config{
		WTAddr:  bootTestLoopback,
		WSAddr:  bootTestLoopback,
		CertDir: t.TempDir(),
	})
	if err != nil {
		t.Fatal(err)
	}
	return ts
}

/*
================
TestAdmitClosesBootAtReady

admit() on an empty population settles at once: the phase becomes
ready, and the recorded phases show the filling step's duration.
================
*/
func TestAdmitClosesBootAtReady(t *testing.T) {
	ts := bootTestTransport(t)
	application := &gameWorldApplication{
		transport: ts,
		readiness: readiness.NewGate(),
		shardID:   "boot-phase-test",
	}
	if err := application.admit(context.Background()); err != nil {
		t.Fatal(err)
	}
	status := ts.BootStatus()
	if status.Phase != transport.BootPhaseReady {
		t.Fatalf("phase after admit = %q, want %q", status.Phase, transport.BootPhaseReady)
	}
	var filling *transport.BootPhaseTiming
	for i := range status.Phases {
		if status.Phases[i].Name == transport.BootPhaseFilling {
			filling = &status.Phases[i]
		}
	}
	if filling == nil {
		t.Fatalf("closed phases = %+v, want the filling phase recorded", status.Phases)
	}
}

/*
================
bootFillFixtureWorld

A world of respawning nests, each placing one monster per visit.
================
*/
func bootFillFixtureWorld() *simulation.MonsterState {
	nests := make([]monster.NestRow, 0, bootFillFixtureNests)
	for i := 0; i < bootFillFixtureNests; i++ {
		nests = append(nests, monster.NestRow{
			SpawnPoint: monster.SpawnPoint{
				RefObjID: bootFillFixtureRefObjID, RegionID: bootFillFixtureRegion,
				X: float64(i * bootFillFixtureSpacing), Z: bootFillFixtureSpacing,
			},
			MaxCount: bootFillFixturePerNest, PolicyPinned: true, Respawn: true,
		})
	}
	state := simulation.NewMonsterState(monster.TemplateFromParts(
		map[uint32]monster.MonsterRef{bootFillFixtureRefObjID: {
			TidWord: bootFillFixtureTidWord, RefObjID: bootFillFixtureRefObjID, Name: "Nest", MaxHP: bootFillFixtureMaxHP,
		}},
		nests,
	))
	state.StartDivision(bootFillFixtureShard)
	return state
}

/*
================
TestTheBootFillLeavesAdmissionNothingToWaitFor

No ticker runs here, so nothing but fillBeforeTicking advances the
world: after it the population is settled and full, and admit() opens
at its first look.
================
*/
func TestTheBootFillLeavesAdmissionNothingToWaitFor(t *testing.T) {
	ts := bootTestTransport(t)
	application := &gameWorldApplication{
		transport:  ts,
		readiness:  readiness.NewGate(),
		shardID:    bootFillFixtureShard,
		population: bootFillFixtureWorld(),
	}
	if application.population.PopulationSettled(bootFillFixtureShard) {
		t.Fatal("the fixture world is settled before any pass; the test would prove nothing")
	}
	application.fillBeforeTicking(time.Now())
	if !application.population.PopulationSettled(bootFillFixtureShard) {
		t.Fatal("the world is not settled after the boot fill; admission would wait for the ticker")
	}
	resident := len(application.population.InstancesInRegions(bootFillFixtureShard, []uint16{bootFillFixtureRegion}))
	if want := bootFillFixtureNests * bootFillFixturePerNest; resident != want {
		t.Fatalf("the boot fill left %d monsters, want every nest full (%d)", resident, want)
	}
	if err := application.admit(context.Background()); err != nil {
		t.Fatal(err)
	}
	if phase := ts.BootStatus().Phase; phase != transport.BootPhaseReady {
		t.Fatalf("phase after admit = %q, want %q", phase, transport.BootPhaseReady)
	}
}
