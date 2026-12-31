// hire_reconnect_test.go - paid escorts across full world-session loss.
package caravanai

import (
	"context"
	"testing"

	"opensro.online/server/internal/domain"
)

func TestHireLogoutRecovery(t *testing.T) {
	const owner, hunter, trader = "Boss", "[AI]Hunter_Kwan", "[AI]Trader_Jin"
	for _, tc := range []struct {
		name string
		away int64
		job  uint8
		want int
	}{
		{"within grace", HireLeaderMissingMs - 1, domain.JobTrader, 2},
		{"at deadline", HireLeaderMissingMs, domain.JobTrader, 0},
		{"incompatible suit", 1000, domain.JobThief, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := &hirePlayer{at: TownWaypoint(TownJangan), job: domain.JobTrader, online: true}
			paid := map[string]int64{}
			rt := hireRuntime(t, map[string]*hirePlayer{owner: p}, &paid)
			agents := []string{hunter, trader}
			for _, name := range agents {
				rt.HireAgent("division", owner, p.job, name, 1000)
			}
			rt.SetPartyOrder("division", owner, []string{owner, hunter, trader}, 1200)
			if rt.HoldHireOnLogout("division", "Other", hunter) || rt.HoldHireOnLogout("other", owner, hunter) {
				t.Fatal("wrong owner or division claimed escort")
			}
			for _, name := range agents {
				if !rt.HoldHireOnLogout("division", owner, name) {
					t.Fatalf("no hold for %s", name)
				}
			}
			fee := paid[owner]
			joins := map[string]int{}
			rt.hooks.OnContractFormed = func(_, player, agent string) {
				if player != owner {
					t.Errorf("wrong owner %q", player)
				}
				joins[agent]++
			}
			step := func(now int64) {
				rt.SetPartyOrder("division", owner, nil, now)
				for _, agent := range agents {
					rt.StepAgent(context.Background(), "division", agent, nil, now)
				}
			}
			p.online = false
			step(2000)
			p.online, p.job = true, tc.job
			step(2000 + tc.away)
			step(2200 + tc.away)
			if len(joins) != tc.want || joins[hunter] > 1 || joins[trader] > 1 {
				t.Fatalf("unexpected rejoin attempts %v", joins)
			}
			if tc.want != 0 && paid[owner] != fee {
				t.Fatal("hire charged or refunded on reconnect")
			}
		})
	}
}
