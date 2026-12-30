/*
===========================================================================

moderation_wiring_test.go - a muted player is told how long the mute runs

===========================================================================
*/
package main

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
	"time"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/moderation"
)

const muteTestDivision = "DIV"

/*
================
quietHub

A restriction hub with nobody connected.
================
*/
type quietHub struct{}

func (quietHub) SetCharacterRestriction(string, string, uint8, [8]uint16) bool { return true }
func (quietHub) ClearCharacterRestriction(string, string, uint8) bool          { return true }

/*
================
TestMutedPlayerReadsTheTimeLeft

One status line when the mute starts and one at every login while it runs,
to the muted character alone. Nothing once it is lifted or over, and nothing
on a shard without a book.
================
*/
func TestMutedPlayerReadsTheTimeLeft(t *testing.T) {
	now := time.Date(2026, 12, 30, 10, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	write := func(path string, payload []byte) error { return os.WriteFile(path, payload, 0o600) }
	book, err := moderation.OpenBook(filepath.Join(t.TempDir(), moderation.MuteFileName), quietHub{}, clock, write)
	if err != nil {
		t.Fatal(err)
	}
	var pushed []wire.Frame
	game := &gameplayPlane{items: &action.Runtime{Now: clock}}
	game.items.PushCharacterFrames = func(division, name string, frames []wire.Frame) {
		if division != muteTestDivision || name != "Loud" {
			t.Errorf("told %s/%s of another player's mute", division, name)
		}
		pushed = append(pushed, frames...)
	}
	login := func(division, name string) []wire.Frame {
		var sent []wire.Frame
		game.muteWorldBound(func(opcode uint16, payload []byte) error {
			sent = append(sent, wire.Frame{Opcode: opcode, Payload: payload})
			return nil
		}, division, &enterworld.Character{Name: name})
		return sent
	}
	expect := func(when string, frames []wire.Frame, line string) {
		t.Helper()
		want := wire.StatusNotificationFrame(line)
		if len(frames) != 1 || frames[0].Opcode != want.Opcode || !bytes.Equal(frames[0].Payload, want.Payload) {
			t.Fatalf("%s: %+v, want the status line %q", when, frames, line)
		}
	}
	if len(login(muteTestDivision, "Loud")) != 0 {
		t.Fatal("a line without a mute book")
	}

	game.wireMutes(book)
	if _, err := book.Mute(moderation.Mute{Division: muteTestDivision, Character: "Loud", Operator: "staff", Clause: "C1",
		Reason: "insults in all chat"}, 72*time.Hour); err != nil {
		t.Fatal(err)
	}
	expect("mute", pushed, "You are muted for another 72 h 0 min (conduct rule C1).")
	now = now.Add(23*time.Hour + 4*time.Minute)
	expect("login", login(muteTestDivision, "Loud"), "You are muted for another 48 h 56 min (conduct rule C1).")
	if len(login(muteTestDivision, "Quiet")) != 0 || len(login("elsewhere", "Loud")) != 0 {
		t.Fatal("another character read the mute")
	}
	now = now.Add(72 * time.Hour)
	if len(login(muteTestDivision, "Loud")) != 0 || len(pushed) != 1 {
		t.Fatal("a line after the mute ended")
	}
}
