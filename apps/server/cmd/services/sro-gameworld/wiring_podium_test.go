/*
===========================================================================

wiring_podium_test.go - the leaderboard titles' feed and tick hook

The feed's reply contract, and the hook as newMissionTicker installs it:
composed before the ticker exists, it must still reach the sessions of
the ticker that runs it.

===========================================================================
*/
package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/title"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestPodiumFeedContract

Invalid replies must not turn into a new list of award recipients.
================
*/
func TestPodiumFeedContract(t *testing.T) {
	for _, tc := range []struct {
		body string
		ok   bool
	}{
		{"[]", true}, {`["A","B","C"]`, true}, {"null", false}, {`["A","B","C","D"]`, false},
		{"[] junk", false}, {"[]" + strings.Repeat(" ", feedLimit), false},
	} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(tc.body)) }))
		_, err := readBugPodium(t.Context(), server.URL)
		server.Close()
		if (err == nil) != tc.ok {
			t.Fatalf("feed accepted=%v expected=%v", err == nil, tc.ok)
		}
	}
}

/*
================
leaderboardTitlesHook

The ticker's leaderboard titles hook, or nil when none is installed.
================
*/
func leaderboardTitlesHook(ticker *simulation.Ticker) *simulation.NamedTickHook {
	for i := range ticker.Hooks {
		if ticker.Hooks[i].Name == "leaderboard-titles" {
			return &ticker.Hooks[i]
		}
	}
	return nil
}

/*
================
TestLeaderboardTitlesHookReachesTheRunningTicker

newMissionTicker composes its hooks before the ticker exists: the
titles hook must read the ticker that runs it, not the nil it saw while
composed. A podium place then reaches its holder's session.
================
*/
func TestLeaderboardTitlesHookReachesTheRunningTicker(t *testing.T) {
	t.Setenv(podiumFlag, "on")
	game, _, character := betaWiringFixture()
	ticker := game.newMissionTicker(&action.PeerReferenceCatalog{})
	hook := leaderboardTitlesHook(ticker)
	if hook == nil {
		t.Fatal("leaderboard titles hook missing with the switch on")
	}
	places := title.Awards{}
	places.Add(character.ID, title.Gear, 1)
	title.Publish(&title.Snapshot{Places: places})
	t.Cleanup(func() { title.Publish(nil) })
	source := &betaWiringSource{}
	source.set(simulation.SessionSnapshot{SessionID: "1:1", DivisionID: betaWiringDivision, CharacterID: character.ID})
	push := &betaWiringPusher{deliveries: make(chan betaWiringDelivery, 4)}
	ticker.Source, ticker.Push = source, push
	hook.Hook(1)
	select {
	case got := <-push.deliveries:
		if got.session != "1:1" || len(got.frames) != 1 || got.frames[0].Opcode != title.OpPeerTitle {
			t.Fatalf("the hook sent %+v, want the holder's title", got)
		}
	default:
		t.Fatal("the podium place never reached its holder's session")
	}
}
