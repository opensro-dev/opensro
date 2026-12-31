/*
===========================================================================

wiring_fireworks_test.go - SRO_FIREWORKS on the GameWorld

===========================================================================
*/
package main

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/fireworks"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/world/simulation"
)

const testFireworksNow int64 = 1_798_800_000_000 // 2027-01-01 UTC

/*
================
TestFireworksOff

Unset and off wire nothing; a value that is no day stops the boot.
================
*/
func TestFireworksOff(t *testing.T) {
	for _, value := range []string{"", "off", " OFF "} {
		t.Setenv(envFireworks, value)
		shows, err := openFireworks("d")
		if shows != nil || err != nil || len(fireworkHooks(shows)) != 0 {
			t.Fatalf("%q opened the shows (%v)", value, err)
		}
		game := &gameplayPlane{items: &action.Runtime{}, deps: &enterworld.Deps{}, chat: &chat.Runtime{}, fireworks: shows}
		game.wireFireworks()
		if game.chat.Fireworks != nil || game.deps.EntryEventFrames != nil || game.deps.SceneReentryFrames != nil {
			t.Fatalf("%q wired the shows", value)
		}
	}
	t.Setenv(envFireworks, "on")
	if _, err := openFireworks("d"); err == nil {
		t.Fatal("a value without a last day was accepted")
	}
}

/*
================
TestFireworksReachTheDivision

A started show leaves once on the next tick, and every later entry and
re-entered scene of the division hears it with the time it has burned.
================
*/
func TestFireworksReachTheDivision(t *testing.T) {
	t.Setenv(envFireworks, "2027-01-03")
	shows, err := openFireworks("d")
	if err != nil {
		t.Fatal(err)
	}
	now := time.UnixMilli(testFireworksNow)
	game := &gameplayPlane{items: &action.Runtime{Now: func() time.Time { return now }}, deps: &enterworld.Deps{},
		chat: &chat.Runtime{}, fireworks: shows}
	game.wireFireworks()
	tick := fireworkHooks(shows)[0].Hook
	if len(tick(testFireworksNow)) != 0 || len(game.deps.EntryEventFrames("d", nil)) != 0 {
		t.Fatal("frames without a show")
	}
	shows.start(fireworks.Request{Account: "a", Name: "Ann", NowMs: testFireworksNow, At: simulation.Spawn{RegionID: 25000}})
	out := tick(testFireworksNow)
	if len(out) != 1 || out[0].DivisionID != "d" || len(out[0].Frames) != 1 || out[0].Frames[0].Opcode != fireworks.OpShow {
		t.Fatalf("the start sent %+v", out)
	}
	if len(tick(testFireworksNow)) != 0 {
		t.Fatal("the start was sent twice")
	}
	now = now.Add(2 * time.Second)
	entry, reentry := game.deps.EntryEventFrames("d", nil), game.deps.SceneReentryFrames("d", nil)
	const elapsedLow = 22
	if len(entry) != 1 || len(reentry) != 1 || entry[0].Payload[elapsedLow] != 2000&0xff || entry[0].Payload[elapsedLow+1] != 2000>>8 {
		t.Fatalf("entry %+v, reentry %+v", entry, reentry)
	}
	if len(game.deps.EntryEventFrames("elsewhere", nil)) != 0 {
		t.Fatal("another division heard the show")
	}
}

/*
================
TestFireworksKeepTheJobAlias

The frame goes to the whole division: a player dressed in a job suit is
named by the alias, never by the character behind it.
================
*/
func TestFireworksKeepTheJobAlias(t *testing.T) {
	t.Setenv(envFireworks, "2027-01-03")
	shows, err := openFireworks("d")
	if err != nil {
		t.Fatal(err)
	}
	const traderSuit = 0x3ac | 1<<11
	trader := &enterworld.Character{ID: 1, Name: "Behindthesuit",
		Job:              domain.CharacterJob{Type: domain.JobTrader, Grade: 1, Alias: "Merchant"},
		MissionInventory: []domain.InventoryRow{{Slot: enterworld.JobSuitSlot, TypeFlags: traderSuit}}}
	game := &gameplayPlane{items: &action.Runtime{Worlds: simulation.NewWorldStore(), Now: func() time.Time { return time.UnixMilli(testFireworksNow) }},
		deps: &enterworld.Deps{}, chat: &chat.Runtime{}, fireworks: shows}
	game.wireFireworks()
	game.chat.Fireworks("d", trader)
	out := fireworkHooks(shows)[0].Hook(testFireworksNow)
	if len(out) != 1 {
		t.Fatal("the show did not start")
	}
	payload := out[0].Frames[0].Payload
	if !bytes.Contains(payload, []byte("Merchant")) || bytes.Contains(payload, []byte(trader.Name)) {
		t.Fatalf("the frame names %q", payload)
	}
}
