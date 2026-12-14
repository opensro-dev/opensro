// Waiting at the shop must not consume path work or stall the next run.
package caravanai

import (
	"testing"

	"opensro.online/server/internal/domain"
)

const hotanTrader = "[AI]Trader_Yun"

func TestTownStandIdleAndDispatch(t *testing.T) {
	home := TownWaypoint(TownHotan)
	stands := make([]Waypoint, RosterTraders+RosterHunters)
	for i := range stands {
		stands[i] = offsetPoint(home, float64(80+i), 0)
	}
	moves := 0
	rt := NewRuntime(Config{Enabled: true, TownStands: map[TownID][]Waypoint{TownHotan: stands}}, nil, nil, WorldHooks{
		Move: func(_ string, from, to Waypoint, distance float32) (Waypoint, bool) {
			moves++
			region, x, z, arrived := StepWaypoint(from.RegionID, from.X, from.Z, to, distance)
			return Waypoint{RegionID: region, X: x, Z: z}, arrived
		},
	})
	defer rt.Close()
	rt.EnsureDivisionRoster("division")
	rt.mu.Lock()
	defer rt.mu.Unlock()
	u := rt.findAgentLocked("division", hotanTrader)
	spot, ok := rt.townStandLocked(u, TownHotan)
	if !ok || WaypointDistance(position(u), spot) > 0 {
		t.Fatal("trader was not staged")
	}
	next := Decision{Action: ActionContinueRoute}
	for now := int64(100); now <= 600000; now += 100 {
		rt.applyDecisionLocked(u, next, false, false, false, now)
	}
	if moves != 0 || u.Walking {
		t.Fatalf("parked trader requested %d moves", moves)
	}
	u.place(home, 600000)
	u.State = StateRecruiting
	for i := int64(1); i <= 100; i++ {
		rt.applyDecisionLocked(u, next, false, false, false, 600000+i*100)
	}
	if moves == 0 || u.Walking || WaypointDistance(position(u), spot) > TownStopRadius {
		t.Fatal("returning trader failed to settle")
	}
	rt.dispatchTraderLocked(u, RunLight, nil, 611000)
	for i := int64(1); i <= 20; i++ {
		rt.applyDecisionLocked(u, next, false, false, false, 611000+i*100)
	}
	if u.State != StateTraveling || WaypointDistance(position(u), spot) <= TownStopRadius {
		t.Fatal("trader did not leave the stand")
	}
}

func TestTownStandAllowsHire(t *testing.T) {
	home := TownWaypoint(TownHotan)
	players := map[string]*hirePlayer{"Boss": {at: home, job: domain.JobTrader, online: true}}
	paid := make(map[string]int64)
	rt := hireRuntime(t, players, &paid)
	spot := offsetPoint(home, 110, 0)
	rt.mu.Lock()
	rt.cfg.TownStands = map[TownID][]Waypoint{TownHotan: {spot}}
	yun := rt.findAgentLocked("division", hotanTrader)
	yun.place(spot, 0)
	rt.mu.Unlock()
	if rt.HireAgent("division", "Boss", domain.JobTrader, hotanTrader, 1000) == "" || yun.HiredBy != "Boss" {
		t.Fatal("trader could not be hired from stand")
	}
}
