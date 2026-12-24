package action

import (
	"fmt"
	"opensro.online/server/internal/game/enterworld"
	"testing"
)

type flagWarTestRoster struct {
	source enterworld.StaticCharacterSource
}

func (r flagWarTestRoster) RegisterFlagWarActors(d string, actors []*enterworld.Character) error {
	r.source[d] = append(r.source[d], actors...)
	return nil
}
func (r flagWarTestRoster) UnregisterFlagWarActors(d string, actors []*enterworld.Character) {
	r.source[d] = r.source[d][:len(r.source[d])-len(actors)]
}

func TestFlagWarHumanDraftBeforeFill(t *testing.T) {
	for _, count := range []int{1, 2, 3, 7, 8, 15, 16} {
		t.Run(fmt.Sprint(count), func(t *testing.T) {
			players := make([]*enterworld.Character, count)
			for i := range players {
				players[i] = flagWarPlayer(int64(11+i), fmt.Sprintf("User%d", i), 80)
			}
			rig := newFlagWarMatchRuntime(t, players...)
			rt := rig.rt
			source := rt.deps.(*enterworld.Deps).Characters.(enterworld.StaticCharacterSource)
			rt.FlagWarActors = flagWarTestRoster{source}
			m := rig.startMatch(t, players...)
			if len(m.order) != 16 || len(m.bots) != 16-count {
				t.Fatalf("roster %v bots %d", m.order, len(m.bots))
			}
			var sides, humans [2]int
			for i, id := range m.order {
				p := m.participants[id]
				sides[p.team]++
				if i < count {
					if id != players[i].ID || p.bot != nil {
						t.Fatal("human displaced")
					}
					humans[p.team]++
					continue
				}
				if p.bot == nil || !p.entered || p.bot.look.RefObjID == 0 {
					t.Fatal("missing AI")
				}
				if rt.FlagWarTeammate(testDivision, players[0].Name, p.registrant.Name) != (p.team == 0) {
					t.Fatal("invite permission", p.registrant.Name)
				}
				if _, ok := rt.EntryPopulationLease(testDivision, p.registrant.Name); !ok {
					t.Fatal("unseated bot")
				}
			}
			if sides != [2]int{8, 8} || humans != [2]int{(count + 1) / 2, count / 2} {
				t.Fatalf("sides %v humans %v", sides, humans)
			}
			if len(rt.FlagWarCombatants(testDivision)) != 16-count {
				t.Fatal("missing combatants")
			}
			rt.advanceFlagWarMatches(m.startMs + 18000)
			rt.advanceFlagWarMatches(m.endsMs)
			rt.advanceFlagWarMatches(m.endsMs + flagWarCloseAfterEndMs + 1)
			if len(source[testDivision]) != count || rt.flagWarMatchFor(testDivision) != nil {
				t.Fatal("match roster leaked")
			}
		})
	}
}

func TestFlagWarCarrierClearsTunnelBeforeTurning(t *testing.T) {
	m := &flagWarMatch{}
	for side, x := range []float64{1300, 620} {
		m.keyTaken[side].Store(true)
		home := flagWarGoal{at: flagWarPoleSpawns[side+1], touch: flagWarObjectGID(side + 1)}
		for _, z := range []float64{-340, -230, -140, -100, -50} {
			step := m.corridor(flagWarPoint(x, z), home, 0)
			if step.at.X != x || step.at.Z <= 0 || step.touch != 0 {
				t.Fatalf("side %d cut across wall at %f: %+v", side, z, step)
			}
		}
		if m.corridor(flagWarPoint(x, 20), home, 0) != home {
			t.Fatal("did not approach home pole")
		}
	}
}
