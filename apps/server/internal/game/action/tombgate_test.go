/*
===========================================================================

tombgate_test.go - the Sarin gate admits only in its window, and says so

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// tombGateTestStart is the morning window's native start, 10:59:12.
var tombGateTestStart = time.Date(2026, 11, 23, 10, 59, 12, 0, time.UTC)

/*
================
TestTombGateAdmitsOnlyInsideItsWindow

The shipped catalogue's Sarin gate row names the snake gate building.
The gate catalogue's first city gate, renamed the Sarin gate: an hour
before the morning window a trip through it is refused and costs
nothing; five minutes into the window the same trip enters. Another
gate is never refused by the schedule.
================
*/
func TestTombGateAdmitsOnlyInsideItsWindow(t *testing.T) {
	t.Setenv(EnvSarinExtended, "off")
	clientdata.RequireGameData(t)
	rt, c, clock, _ := returnFixture(t, 30000)
	rt.NpcSpawn.Enabled, rt.NpcSpawn.AtPlayer = true, true
	rt.NpcRoster = []simulation.NpcDef{{ObjectID: 252094, RefObjID: 2094, Codename: "STORE_CH", Teleport: &simulation.TeleportGateBounds{Radius: 10, Height: 25, FortressID: 1}}}
	if err := rt.ConfigurePortals(gamedatatest.TextdataDir(t)); err != nil {
		t.Fatal(err)
	}
	rt.ConfigureTombGate(true)
	rt.tombGate.loc = time.UTC
	// The shipped catalogue's Sarin gate row is the one the schedule names.
	var gate portalDestination
	for _, d := range rt.portals.destinations {
		if d.code == tombGateSource {
			gate = d
		}
	}
	if gate.ref != tombGateBuildingRef {
		t.Fatalf("teleport row %q names building %d, want the snake gate %d", tombGateSource, gate.ref, tombGateBuildingRef)
	}
	source := rt.portals.destinations[1]
	source.code = tombGateSource
	rt.portals.destinations[1] = source
	travel := func() OpResult {
		rt.HandleObjectSelect(testDivision, c, wire.NewWriter(4).U32(252094).Payload())
		return rt.HandlePortal(testDivision, c, wire.NewWriter(9).U32(252094).U8(2).U32(2).Payload())
	}
	entered := func(out OpResult) bool {
		return len(out.Frames) > 0 && out.Frames[0].Opcode == enterworld.OpcodeResetClient
	}
	clock.now = tombGateTestStart.Add(-time.Hour)
	gold := *c.Gold
	if out := travel(); entered(out) || *c.Gold != gold || len(out.Frames) != 2 {
		t.Fatalf("the shut gate let a traveller through: %+v", out)
	}
	clock.now = tombGateTestStart.Add(5 * time.Minute)
	if out := travel(); !entered(out) {
		t.Fatalf("the open gate refused: %+v", out)
	}
	rt.ConfigureTombGate(false)
	if rt.tombGateShut(tombGateSource) {
		t.Fatal("with the tomb off the schedule still shuts the gate")
	}
}

/*
================
TestExtendedSarinWindows
================
*/
func TestExtendedSarinWindows(t *testing.T) {
	t.Setenv(EnvSarinExtended, "on")
	rt := &Runtime{}
	rt.ConfigureTombGate(true)
	g := rt.tombGate
	for _, hour := range []int{5, 11, 17, 23} {
		start := time.Date(2026, 12, 17, hour, 0, 0, 0, time.UTC)
		if g.tombGateOpenAt(start.Add(-1)) || !g.tombGateOpenAt(start) || g.tombGateOpenAt(start.Add(20*time.Minute)) {
			t.Fatalf("incorrect window at %v", start)
		}
		if id, ok := g.tombGateOpeningAt(start.Add(19 * time.Minute)); !ok || id != start.UnixMilli() {
			t.Fatalf("changed instance within opening at %v", start)
		}
	}
}

/*
================
TestTombGateAnnouncesEachEdgeOnce

Every division hears 0x3058 kind 0x10 when the window opens and 0x11
when it closes, once per edge. A boot outside the window says nothing;
a boot inside it announces the opening, as the native executor starts
a current job.
================
*/
func TestTombGateAnnouncesEachEdgeOnce(t *testing.T) {
	t.Setenv(EnvSarinExtended, "off")
	c := instanceWorldTestCharacter(41, "Delver")
	rt, clock := newInstanceWorldRuntime(t, c)
	admitInstanceWorldCharacter(t, rt, c, 1, instanceWorldTestStart)
	rt.ConfigureTombGate(true)
	rt.tombGate.loc = time.UTC
	tick := func(at time.Duration) []byte {
		clock.now = tombGateTestStart.Add(at)
		var kinds []byte
		for _, out := range rt.advanceTombGate(clock.now.UnixMilli()) {
			for _, frame := range out.Frames {
				if frame.Opcode == opEventNotice {
					kinds = append(kinds, frame.Payload[0])
				}
			}
		}
		return kinds
	}
	steps := []struct {
		at   time.Duration
		want []byte
	}{
		{-time.Minute, nil},                                        // 10:58:12 boots shut: silence
		{0, []byte{tombGateKindOpened}},                            // 10:59:12 opens
		{5 * time.Minute, nil},                                     // still open
		{10*time.Minute + time.Second, []byte{tombGateKindClosed}}, // 11:09:13 closed
		{time.Hour, nil},                                           // 11:59:12 still shut
		{3 * time.Hour, []byte{tombGateKindOpened}},                // 13:59:12 opens again
	}
	for _, step := range steps {
		if got := tick(step.at); string(got) != string(step.want) {
			t.Fatalf("at +%v: kinds %x, want %x", step.at, got, step.want)
		}
	}
	rt.ConfigureTombGate(true)
	rt.tombGate.loc = time.UTC
	if got := tick(3*time.Hour + 3*time.Minute); string(got) != string([]byte{tombGateKindOpened}) {
		t.Fatalf("a boot inside the window announced %x", got)
	}
}
