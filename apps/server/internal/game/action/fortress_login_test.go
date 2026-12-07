/*
===========================================================================

fortress_login_test.go - a login inside a siege world during its war

Natively the enter-game step places a PC whose saved world is a siege
world, while the war runs, at the town-recall position, which there is
the siege revival answer by side (fortress_revival.go). Outside the war
the saved spot stands.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/union"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	testLoginHolderGuild int64  = 77
	testLoginAllyGuild   int64  = 88
	testJanganRevival    uint16 = 17735 // GATE_JA_REVIVAL_GATE's region
	testLoginStep               = 40.0  // how far the saved spot lies from the entry gate
)

/*
================
relogin

Logs c out of session 1 and in again as session 2; returns the world
and live pose it entered at.
================
*/
func relogin(t *testing.T, rt *Runtime, c *enterworld.Character, now int64) (instance.ID, simulation.Spawn) {
	t.Helper()
	rt.ForgetCharacterSession(testDivision, c.Name, 1)
	if err := rt.AdmitCharacterSession(testDivision, c.Name, 2); err != nil {
		t.Fatal(err)
	}
	return instance.ID(domain.CharacterWorldInstance(c)), rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, now)
}

/*
================
janganLoginFixture

A character logged in inside the Jangan fortress world, whose fortress
testLoginHolderGuild holds.
================
*/
func janganLoginFixture(t *testing.T) (*Runtime, *enterworld.Character, *fakeClock) {
	t.Helper()
	rt, c, clock := fortressFixtureWithClock(t, testFieldFortGate)
	rt.PushCharacterFrames, rt.PushDivisionPeerFrames = nil, nil
	enterFortress(t, rt, c)
	for _, record := range rt.Fortresses.Records(testDivision) {
		if record.CodeName == "FORTRESS_JANGAN" {
			rt.Fortresses.Capture(testDivision, record.ID, testLoginHolderGuild, 0)
		}
	}
	rt.RevivalRoll = func() (uint32, error) { return 0, nil }
	// Off the gate the entry landed on, which is also the ally's answer.
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) {
		w.Spawn.X += testLoginStep
		w.MoveSegment = nil
	})
	return rt, c, clock
}

/*
================
TestSiegeWorldLoginOutsideTheWarKeepsTheSavedSpot
================
*/
func TestSiegeWorldLoginOutsideTheWarKeepsTheSavedSpot(t *testing.T) {
	rt, c, clock := janganLoginFixture(t)
	saved := rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, clock.NowMs())
	world, pose := relogin(t, rt, c, clock.NowMs())
	if world.Definition() != 2 || pose != saved {
		t.Fatalf("login outside the war entered %08x at %+v, want Jangan at %+v", uint32(world), pose, saved)
	}
}

/*
================
TestSiegeWorldLoginDuringTheWarPlacesBySide

The holder's guild enters at the revival gate, an ally at a fortress gate
inside, a guildless PC at a field gate outside.
================
*/
func TestSiegeWorldLoginDuringTheWarPlacesBySide(t *testing.T) {
	cases := []struct {
		name  string
		guild int64
		check func(instance.ID, simulation.Spawn) bool
	}{
		{"holder", testLoginHolderGuild, func(w instance.ID, s simulation.Spawn) bool {
			return w == instance.Pack(2, portalWorldLayer) && s.RegionID == testJanganRevival
		}},
		{"ally", testLoginAllyGuild, func(w instance.ID, s simulation.Spawn) bool {
			return w == instance.Pack(2, portalWorldLayer) && s.RegionID != testJanganRevival
		}},
		{"guildless", 0, func(w instance.ID, _ simulation.Spawn) bool { return w == instance.Pack(1, portalWorldLayer) }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rt, c, clock := janganLoginFixture(t)
			rt.Unions = union.New()
			if _, err := rt.Unions.Join(testDivision, testLoginHolderGuild, testLoginAllyGuild); err != nil {
				t.Fatal(err)
			}
			if tc.guild != 0 {
				guild := tc.guild
				c.GuildID = &guild
			}
			want, ok := rt.fortressRevival(testDivision, c)
			if ok {
				t.Fatal("a fortress placement outside the war")
			}
			rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
			if want, ok = rt.fortressRevival(testDivision, c); !ok {
				t.Fatal("no fortress placement during the war")
			}
			world, pose := relogin(t, rt, c, clock.NowMs())
			if !tc.check(world, pose) || world != want.world || pose.RegionID != want.spawn.RegionID || pose.X != want.spawn.X {
				t.Fatalf("the %s logged in to %08x at %+v, want %08x at %+v", tc.name, uint32(world), pose, uint32(want.world), want.spawn)
			}
			if lease, ok := rt.EntryPopulationLease(testDivision, c.Name); !ok || lease.ID != world {
				t.Fatalf("the membership stayed in %+v", lease)
			}
		})
	}
}

/*
================
TestSiegeWorldLoginPlacesTheAttackerAtItsCamp
================
*/
func TestSiegeWorldLoginPlacesTheAttackerAtItsCamp(t *testing.T) {
	rt, c, _, jangan, clock := siegeManualFixture(t)
	joinSiegeGuild(rt, c, testAttackerGuild, fortressRoleCommander)
	standBy(rt, c, 300)
	if out := useManual(rt, c, testCampSlot, jangan, testCampZone); itemUseRefused(out) {
		t.Fatalf("the camp manual was refused: %+v", out.Frames)
	}
	camp, _ := rt.guildCamp(testDivision, jangan, testAttackerGuild)
	standBy(rt, c, 900)
	world, pose := relogin(t, rt, c, clock.NowMs())
	from := simulation.Spawn{RegionID: camp.Spawn.RegionID, X: camp.Spawn.X, Z: camp.Spawn.Z}
	if world != instance.Pack(2, portalWorldLayer) || !onCampRing(from, pose) {
		t.Fatalf("the attacker logged in to %08x at %+v, want 250 units from its camp %+v", uint32(world), pose, camp.Spawn)
	}
}

/*
================
TestSiegeWorldLoginReplacingALiveSessionPlacesBySide

A lobby login can arrive while the character's previous session is still
admitted (the link-dead window). Natively the enter-game step always enters
the PC its lobby entry built, so the new login is placed by side as well;
the same session admitted again (a socket resume) keeps its spot.
================
*/
func TestSiegeWorldLoginReplacingALiveSessionPlacesBySide(t *testing.T) {
	rt, c, clock := janganLoginFixture(t)
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	key := simulation.WorldKey(testDivision, c.Name)
	saved := rt.liveSpawn(key, c, clock.NowMs())
	if err := rt.AdmitCharacterSession(testDivision, c.Name, 1); err != nil {
		t.Fatal(err)
	}
	if world, pose := instance.ID(domain.CharacterWorldInstance(c)), rt.liveSpawn(key, c, clock.NowMs()); world.Definition() != 2 || pose != saved {
		t.Fatalf("a resumed session moved to %08x at %+v", uint32(world), pose)
	}
	want, ok := rt.fortressRevival(testDivision, c)
	if !ok {
		t.Fatal("no fortress placement during the war")
	}
	if err := rt.AdmitCharacterSession(testDivision, c.Name, 2); err != nil {
		t.Fatal(err)
	}
	world, pose := instance.ID(domain.CharacterWorldInstance(c)), rt.liveSpawn(key, c, clock.NowMs())
	if world != want.world || world != instance.Pack(1, portalWorldLayer) || pose.RegionID != want.spawn.RegionID || pose.X != want.spawn.X {
		t.Fatalf("the replacing login entered %08x at %+v, want %08x at %+v", uint32(world), pose, uint32(want.world), want.spawn)
	}
	if lease, ok := rt.EntryPopulationLease(testDivision, c.Name); !ok || lease.ID != world {
		t.Fatalf("the membership stayed in %+v", lease)
	}
}
