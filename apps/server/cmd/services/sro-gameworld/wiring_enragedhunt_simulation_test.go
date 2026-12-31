/*
===========================================================================

wiring_enragedhunt_simulation_test.go - the Enraged rewards over many events

The owner's statistical check (Phase 4 review, 2026-12-22): the shipped
file's rules answer enragedSimEvents full events (four uniques each, three
ranked parties per unique) through the adapter's own draws, and every
average lands on its exact value: the Moon and Sun of each rank, and each
bonus entry's chance to be among a rank's picks (weighted draws without
replacement, enumerated exactly). Run with -v to read the table.

===========================================================================
*/
package main

import (
	"encoding/json"
	"fmt"
	"math"
	"math/rand/v2"
	"strings"
	"testing"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/servermission/enragedhunt"
	"opensro.online/server/internal/game/servermission/rewarddraw"
)

const (
	// enragedSimEvents is the simulated events, enragedSimUniques the
	// uniques each fields.
	enragedSimEvents  = 25_000
	enragedSimUniques = 4
	// enragedSimTolerance bounds a simulated mean's distance to its exact
	// value (over 100,000 uniques a proportion's deviation is under
	// 0.0016, so this is past six of them).
	enragedSimTolerance = 0.01
)

/*
================
enragedSimTally

What the simulated deaths paid, by rank: seals, and the uniques whose
picks held each bonus entry (by entry name: its codename or its pool).
================
*/
type enragedSimTally struct {
	sun, moon  []int
	twoSuns    int
	entries    []map[string]int
	modelEntry map[string]string
}

/*
================
TestEnragedRewardDistribution
================
*/
func TestEnragedRewardDistribution(t *testing.T) {
	rules := shippedEnragedRewards(t)
	ranks := len(rules.BonusDraws)
	tally := enragedSimTally{sun: make([]int, ranks), moon: make([]int, ranks), entries: make([]map[string]int, ranks),
		modelEntry: map[string]string{}}
	for rank := range tally.entries {
		tally.entries[rank] = map[string]int{}
	}
	for _, entry := range rules.BonusLoot {
		for _, model := range entry.Models(rules.Pools) {
			tally.modelEntry[model] = entry.Name()
		}
	}
	world := &enragedWorld{placed: map[enragedKey]uint32{}, random: rand.New(rand.NewPCG(2026, 1222)).IntN}
	uniques := enragedSimEvents * enragedSimUniques
	for gid := range uint32(uniques) {
		world.remember(rewardsTestDivision, gid+1, rules)
		tally.add(world.killed(action.EnragedKill{Division: rewardsTestDivision, Gid: gid + 1}))
	}
	tally.check(t, rules, uniques)
}

/*
================
shippedEnragedRewards

The default file's Enraged rewards, resolved as a spawn carries them.
================
*/
func shippedEnragedRewards(t *testing.T) *enragedhunt.Rewards {
	t.Helper()
	var config struct {
		Events []servermission.EventDef `json:"events"`
	}
	if err := json.Unmarshal(readMissionFile(t, servermission.DefaultFile), &config); err != nil {
		t.Fatal(err)
	}
	for _, def := range config.Events {
		if def.Kind != enragedhunt.Kind {
			continue
		}
		var params enragedhunt.Params
		if err := json.Unmarshal(def.Params, &params); err != nil {
			t.Fatal(err)
		}
		return params.Rewards.Resolve()
	}
	t.Fatal("the default file has no Enraged hunt")
	return nil
}

/*
================
enragedSimTally.add
================
*/
func (s *enragedSimTally) add(answer action.EnragedRewards) {
	for rank, seals := range answer.Seals {
		s.sun[rank] += seals.Sun
		s.moon[rank] += seals.Moon
		if rank == 0 && seals.Sun == 2 {
			s.twoSuns++
		}
	}
	for rank, picks := range answer.Bonus {
		for _, pick := range picks {
			s.entries[rank][s.modelEntry[pick.Codename]]++
		}
	}
}

/*
================
enragedSimTally.check

Every mean against its exact value; the table to the log.
================
*/
func (s *enragedSimTally) check(t *testing.T, rules *enragedhunt.Rewards, uniques int) {
	t.Helper()
	var table strings.Builder
	fmt.Fprintf(&table, "%d events, %d uniques, 3 ranked parties each\n", enragedSimEvents, uniques)
	perEvent := float64(enragedSimUniques)
	for rank, seals := range rules.Seals {
		sun, moon := float64(s.sun[rank])/float64(uniques), float64(s.moon[rank])/float64(uniques)
		wantSun, wantMoon := expectedSeals(seals.Sun), expectedSeals(seals.Moon)
		fmt.Fprintf(&table, "rank %d: Sun %.4f (exact %.4f, %.2f per event), Moon %.4f (exact %.4f, %.2f per event)\n",
			rank+1, sun, wantSun, sun*perEvent, moon, wantMoon, moon*perEvent)
		if math.Abs(sun-wantSun) > enragedSimTolerance || math.Abs(moon-wantMoon) > enragedSimTolerance {
			t.Errorf("rank %d: Sun %.4f Moon %.4f, want %.4f and %.4f", rank+1, sun, moon, wantSun, wantMoon)
		}
	}
	fmt.Fprintf(&table, "rank 1: a second Sun in %.2f %% of kills\n", 100*float64(s.twoSuns)/float64(uniques))
	for rank, draws := range rules.BonusDraws {
		exact := inclusionChances(rules.BonusLoot, draws)
		for i, entry := range rules.BonusLoot {
			got := float64(s.entries[rank][entry.Name()]) / float64(uniques)
			fmt.Fprintf(&table, "rank %d bonus: %-42s %6.2f %% (exact %6.2f %%)\n", rank+1, entry.Name(), 100*got, 100*exact[i])
			if math.Abs(got-exact[i]) > enragedSimTolerance {
				t.Errorf("rank %d: %s in %.4f of picks, want %.4f", rank+1, entry.Name(), got, exact[i])
			}
		}
	}
	t.Log("\n" + table.String())
}

/*
================
expectedSeals

A tier's exact mean: its guarantee plus every chance.
================
*/
func expectedSeals(draw enragedhunt.SealDraw) float64 {
	mean := float64(draw.Guaranteed)
	for _, chance := range draw.ChancesPPM {
		mean += float64(chance) / enragedChanceDomain
	}
	return mean
}

/*
================
inclusionChances

Each entry's exact chance to be among draws weighted picks without
replacement: every ordered sequence of distinct entries, enumerated.
================
*/
func inclusionChances(table []rewarddraw.Entry, draws int) []float64 {
	out := make([]float64, len(table))
	used := make([]bool, len(table))
	var walk func(depth int, p, free float64)
	walk = func(depth int, p, free float64) {
		if depth == draws {
			for i, u := range used {
				if u {
					out[i] += p
				}
			}
			return
		}
		for i, entry := range table {
			if used[i] {
				continue
			}
			used[i] = true
			walk(depth+1, p*float64(entry.Weight)/free, free-float64(entry.Weight))
			used[i] = false
		}
	}
	total := 0.0
	for _, entry := range table {
		total += float64(entry.Weight)
	}
	walk(0, 1, total)
	return out
}
