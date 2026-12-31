/*
===========================================================================

beta_rebuild_entry_test.go - private messages at login, including reconnects

===========================================================================
*/
package main

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
)

/*
================
TestRebuildEntry
================
*/
func TestRebuildEntry(t *testing.T) {
	const division = "shard"
	g := gameplayPlane{divisionID: division, deps: &enterworld.Deps{}}
	g.wireRebuildEntry(nil)
	if g.deps.EntryEventFrames != nil {
		t.Fatal("disabled rebuild installed entry hook")
	}
	g.deps.EntryEventFrames = func(string, *enterworld.Character) []enterworld.Packet {
		return []enterworld.Packet{{NativeOpcode: 1}}
	}
	g.wireRebuildEntry(map[int64]store.RebuildReceipt{1: {}, 2: {WaitingForSlot: true}})
	chinaLevel, euLevel := int64(90), int64(82)
	ch := &domain.Character{ID: 1, ModelCodename: "CHAR_CH_MAN_ADVENTURER", Level: &chinaLevel}
	eu := &domain.Character{ID: 2, ModelCodename: "CHAR_EU_W_TRADE", Level: &euLevel}
	if g.deps.SceneReentryFrames != nil {
		t.Fatal("teleport notice")
	}
	check := func(shard string, c *domain.Character, want ...wire.Frame) {
		t.Helper()
		packets := g.deps.EntryEventFrames(shard, c)
		if len(packets) != len(want)+1 || packets[0].NativeOpcode != 1 {
			t.Fatalf("entry seeds changed or wrong count: %d", len(packets))
		}
		for i, w := range want {
			got := packets[i+1]
			if got.NativeOpcode != w.Opcode || !bytes.Equal(got.Payload, w.Payload) {
				t.Fatalf("wrong notice %d: %v", i, got)
			}
		}
	}
	check(division, nil)
	check(division, &domain.Character{ID: 3})
	check("other", ch)
	china := wire.NotificationFrame("Mastery reset: all spent SP refunded. Your mastery limit is 330.")
	europe := wire.NotificationFrame("Mastery reset: all spent SP refunded. Your mastery limit is 164.")
	guide := wire.GuideNotificationFrame(progression.RebuildProtection)
	waiting := wire.GuideNotificationFrame(rebuildWaiting)
	check(division, ch, china, guide)
	check(division, ch, china, guide)
	check(division, eu, europe, guide, waiting)
	if !g.trainingLocked(division, ch) || g.trainingLocked("other", ch) || g.trainingLocked(division, &domain.Character{ID: 3}) {
		t.Fatal("wrong protection scope")
	}
	g.confirmTraining(division, ch)
	if g.trainingLocked(division, ch) {
		t.Fatal("confirmed rebuild still locked")
	}
	check(division, ch, china, guide)
	if !g.trainingLocked(division, ch) {
		t.Fatal("an unused confirmation survived login")
	}
	ch.Masteries = []domain.CharacterMastery{{Level: 0}, {Level: 1}}
	eu.Masteries = ch.Masteries
	if g.trainingLocked(division, eu) {
		t.Fatal("trained character was locked")
	}
	check(division, ch)
	check(division, eu, waiting)
}
