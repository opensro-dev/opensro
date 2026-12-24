/*
===========================================================================
flagwar_bots_test.go - Roster and admission tests
===========================================================================
*/
package action

import (
	"fmt"
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

type flagWarTestRoster struct {
	source enterworld.StaticCharacterSource
}

/*
================
RegisterFlagWarActors
================
*/
func (r flagWarTestRoster) RegisterFlagWarActors(d string, actors []*enterworld.Character) error {
	r.source[d] = append(r.source[d], actors...)
	return nil
}

/*
================
UnregisterFlagWarActors
================
*/
func (r flagWarTestRoster) UnregisterFlagWarActors(d string, actors []*enterworld.Character) {
	r.source[d] = r.source[d][:len(r.source[d])-len(actors)]
}

/*
================
TestFlagWarHumanDraftBeforeFill
================
*/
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
			rt.FlagWar.AI = true
			rt.FlagWar.MinPlayers = 1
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
				if !strings.Contains(p.registrant.Name, "-") {
					t.Fatal("bot has player-legal name")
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

/*
================
TestFlagWarCarrierClearsTunnelBeforeTurning
================
*/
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

type unavailableFlagWarRoster struct{ flagWarTestRoster }

/*
================
RegisterFlagWarActors
================
*/
func (unavailableFlagWarRoster) RegisterFlagWarActors(string, []*enterworld.Character) error {
	return fmt.Errorf("identity collision")
}

/*
================
TestFlagWarOptionalFill
================
*/
func TestFlagWarOptionalFill(t *testing.T) {
	for _, mode := range []string{"off", "collision", "id-collision", "late-id-collision", "on"} {
		players := []*enterworld.Character{flagWarPlayer(11, "CTF_Blue08", 100), flagWarPlayer(12, "Bob", 100), flagWarPlayer(13, "Carol", 100), flagWarPlayer(14, "Dave", 100)}
		if mode == "id-collision" {
			players[0].ID = flagWarActorBase + 4
		}
		if mode == "late-id-collision" {
			players[0].ID = flagWarActorBase + 15
		}
		rig := newFlagWarMatchRuntime(t, players...)
		rt := rig.rt
		roster := flagWarTestRoster{rt.deps.(*enterworld.Deps).Characters.(enterworld.StaticCharacterSource)}
		rt.FlagWarActors = roster
		rt.FlagWar.AI = mode != "off"
		if mode == "collision" {
			rt.FlagWarActors = unavailableFlagWarRoster{roster}
		}
		m := rig.startMatch(t, players...)
		for i, player := range players {
			seat := m.participants[player.ID]
			if seat == nil || seat.bot != nil || seat.team != i%2 || seat.registrant.Name != player.Name || m.order[i] != player.ID {
				t.Fatalf("%s lost human %s", mode, player.Name)
			}
		}
		want := 4
		if mode == "on" {
			want = 16
		}
		if len(m.order) != want || len(m.participants) != want || len(m.bots) != want-4 || m.enteredCount() != 4 {
			t.Fatalf("%s: wrong roster", mode)
		}
	}
}

/*
================
TestFlagWarOptIns
================
*/
func TestFlagWarOptIns(t *testing.T) {
	for _, value := range []string{"off", "on"} {
		for _, key := range []string{EnvFlagWarAI, EnvFlagWarKillTrophies, EnvFlagWarResultCards, EnvFlagWarTrophyExchange} {
			t.Setenv(key, value)
		}
		t.Setenv(EnvFlagWarMinPlayers, "")
		settings, err := FlagWarSettingsFromEnv()
		on := value == "on"
		if err != nil || settings.MinPlayers != 4 || settings.AI != on || settings.KillTrophies != on || settings.ResultCards != on || settings.TrophyExchange != on {
			t.Fatal(value, settings, err)
		}
		t.Setenv(EnvFlagWarMinPlayers, "1")
		if _, err := FlagWarSettingsFromEnv(); (err == nil) != on {
			t.Fatal("single human requires AI", err)
		}
	}
}

/*
================
TestFlagWarShortFillFailureCancels
================
*/
func TestFlagWarShortFillFailureCancels(t *testing.T) {
	for _, n := range []int{1, 2, 3} {
		players := []*enterworld.Character{flagWarPlayer(11, "Alice", 100), flagWarPlayer(12, "Bob", 100), flagWarPlayer(13, "Carol", 100)}[:n]
		rig := newFlagWarMatchRuntime(t, players...)
		rt := rig.rt
		rt.FlagWar.AI = true
		rt.FlagWar.MinPlayers = 1
		rt.FlagWarActors = unavailableFlagWarRoster{flagWarTestRoster{rt.deps.(*enterworld.Deps).Characters.(enterworld.StaticCharacterSource)}}
		var rows []FlagWarRegistrant
		for _, c := range players {
			rows = append(rows, FlagWarRegistrant{Division: testDivision, CharacterID: c.ID, Name: c.Name, Gid: enterworld.ObjectIDForCharacter(c)})
		}
		out := rt.startFlagWarMatch(rows)
		if rt.flagWarMatchFor(testDivision) != nil || len(out) != n {
			t.Fatalf("%d humans: expected cancellation for every arrival", n)
		}
		for _, batch := range out {
			if len(batch.Frames) != 1 || string(batch.Frames[0].Payload) != string(wire.EncodeFlagWarEventSubtype(wire.FlagWarGameCancel)) {
				t.Fatalf("missing cancel: %+v", batch)
			}
		}
	}
}

/*
================
TestFlagWarExchangeWinnerContribution
================
*/
func TestFlagWarExchangeWinnerContribution(t *testing.T) {
	for _, exchange := range []bool{false, true} {
		players := []*enterworld.Character{flagWarPlayer(11, "Alice", 100), flagWarPlayer(12, "Bob", 100), flagWarPlayer(13, "Carol", 100), flagWarPlayer(14, "Dave", 100)}
		rig := newFlagWarMatchRuntime(t, players...)
		rig.rt.FlagWar.TrophyExchange = exchange
		m := rig.startMatch(t, players...)
		m.poles[1] = true
		m.honor.creditLocked(players[0].ID)
		rig.rt.flagWarEndMatch(m, m.endsMs)
		want := 2
		if exchange {
			want = 1
		}
		if len(m.pendingMints) != want || m.pendingMints[0] != "Alice" {
			t.Fatalf("exchange=%v: %v", exchange, m.pendingMints)
		}
	}
}
