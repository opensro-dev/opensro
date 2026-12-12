/*
===========================================================================

hired_lead_hirer_test.go - a leading hired Trader comes to a hirer who is
out of range

#6114 (BR-261207-2019-37D4, "he is just lazy"): the hirer waited outside
Hotan's west gate while the Trader stood at the Hotan shop, each waiting
for the other.

===========================================================================
*/

package caravanai

import (
	"context"
	"testing"

	"opensro.online/server/internal/domain"
)

// replayHirerSpot is where the hirer waited in the report: outside Hotan's
// west gate, about 370m from the shop.
var replayHirerSpot = Waypoint{RegionID: 23685, X: 1720, Z: 1470}

/*
================
TestHiredLeadComesToAHirerOutOfRange
================
*/
func TestHiredLeadComesToAHirerOutOfRange(t *testing.T) {
	hotan := TownWaypoint(TownHotan)
	players := map[string]*hirePlayer{"Boss": {at: hotan, job: domain.JobTrader, online: true}}
	paid := map[string]int64{}
	rt := hireRuntime(t, players, &paid)
	rt.hooks.Move = func(_ string, from, to Waypoint, distance float32) (Waypoint, bool) {
		region, x, z, arrived := StepWaypoint(from.RegionID, from.X, from.Z, to, distance)
		return Waypoint{RegionID: region, X: x, Z: z}, arrived
	}
	rt.mu.Lock()
	yun := rt.findAgentLocked("division", "[AI]Trader_Yun")
	if yun == nil {
		rt.mu.Unlock()
		t.Fatal("no [AI]Trader_Yun in the roster")
	}
	yun.place(hotan, 0)
	rt.mu.Unlock()
	if reply := rt.HireAgent("division", "Boss", domain.JobTrader, "[AI]Trader_Yun", 1000); reply == "" {
		t.Fatal("hire refused")
	}
	players["Boss"].at = replayHirerSpot
	gap := func() float64 {
		rt.mu.Lock()
		defer rt.mu.Unlock()
		return WaypointDistance(position(yun), replayHirerSpot)
	}
	start := gap()
	now := int64(2000)
	for range 50 {
		rt.StepAgent(context.Background(), "division", "[AI]Trader_Yun", nil, now)
		now += 100
	}
	if gap() >= start {
		t.Fatalf("the Trader stood still %.0fm from its hirer (was %.0fm)", gap()/UnitsPerMeter, start/UnitsPerMeter)
	}
}
