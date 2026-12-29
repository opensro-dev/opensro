/*
===========================================================================

hwan_bell_eu_test.go - exercise the European cemetery quest with shipped data

===========================================================================
*/
package quest

import (
	"bytes"
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	euBellQuest = "QNO_EU_HWAN_1_3_1"
	euBellLevel = 95
	bellTestRef = 23354
	euBellHint  = "Track quest on map. Stand under 10 m from X 7225, Y 262. Distance 10.0 m."
)

/*
================
TestBellHintsFitGuideNotice

Check all cemetery copy even in builds without the level 95 quests.
================
*/
func TestBellHintsFitGuideNotice(t *testing.T) {
	for _, text := range []string{bellKillHint, bellBagFull, bellSpawnFailure} {
		if len(wire.GuideNotificationFrame(text).Payload) != len(wire.NotificationFrame(text).Payload) {
			t.Fatal("bell hint truncated")
		}
	}
}

/*
================
TestHwanShellDirectGrant

Exercise both personal kill paths without relying on a level 95 data import.
================
*/
func TestHwanShellDirectGrant(t *testing.T) {
	for _, race := range hwanRaces {
		code := hwanQuest(race, 1, "3_1")
		rt, c := captureFixture(captureRule{quest: code, item: hwanShell})
		*c.Level = euBellLevel
		fillBag(c)
		before := len(c.MissionInventory)
		frames := rt.NoteKillChains(c, hwanGhost)
		if len(frames) != 1 || !bytes.Equal(frames[0].Payload, wire.GuideNotificationFrame(bellBagFull).Payload) || len(c.MissionInventory) != before || hwanItemCount(c, hwanShell) != 0 {
			t.Fatalf("%s: full bag lost an item or missed the refusal", code)
		}
		c.MissionInventory[0].Codename = hwanPurifiedBell
		c.MissionInventory[0].RefObjID = bellTestRef
		c.MissionInventory[0].StackCount = 1
		assertShellGrant(t, rt, c)
		rt, c = captureFixture(captureRule{quest: code, item: hwanShell})
		*c.Level = euBellLevel
		assertShellGrant(t, rt, c)
		c.ActiveQuests, c.MissionInventory = nil, nil
		if len(rt.NoteKillChains(c, hwanGhost)) != 0 || hwanItemCount(c, hwanShell) != 0 {
			t.Fatal("gave proof without an active quest")
		}
	}
}

/*
================
assertShellGrant

Check personal credit once, with or without a replacement bell.
================
*/
func assertShellGrant(t *testing.T, rt *Runtime, c *enterworld.Character) {
	t.Helper()
	if frames, changed := rt.KillUpdater()(c, hwanGhost, 0); !changed || len(frames) == 0 || hwanItemCount(c, hwanShell) != 1 || hwanItemCount(c, hwanPurifiedBell) != 0 {
		t.Fatal("eligible kill must leave one shell and no bell")
	}
	if frames := rt.NoteKillChains(c, hwanGhost); len(frames) != 0 || hwanItemCount(c, hwanShell) != 1 {
		t.Fatal("duplicate shell grant")
	}
}

/*
================
TestEuropeanSoulRingingBell
================
*/
func TestEuropeanSoulRingingBell(t *testing.T) {
	rt, defs := shippedHwanRuntime(t)
	c := hwanCharacter("CHAR_EU_MAN_NOBLE", euBellLevel)
	for _, id := range []string{"QNO_EU_HWAN_1_1", "QNO_EU_HWAN_1_2", "QNO_EU_HWAN_1_3"} {
		def, ok := defs.ByCodename(id)
		if !ok {
			t.Fatal(id)
		}
		c.CompletedQuestIds = append(c.CompletedQuestIds, def.RefID)
	}
	if _, err := rt.StartQuest(c, euBellQuest); err != nil {
		t.Fatal(err)
	}
	edge := hwanBellPoint()
	edge.X += hwanBellRadius
	frames, used := rt.BeginItemUse(c, hwanPurifiedBell, edge, 0)
	if used || len(frames) != 2 || !bytes.Equal(frames[1].Payload, wire.GuideNotificationFrame(euBellHint).Payload) {
		t.Fatalf("expected precise edge refusal, got %v", frames)
	}
	edge.X--
	frames, used = rt.BeginItemUse(c, hwanPurifiedBell, edge, 0)
	if used || len(frames) != 1 || hwanItemCount(c, hwanPurifiedBell) != 1 {
		t.Fatal("failed spawn must explain the failure and leave the bell")
	}
	rt.SpawnQuestMonster = func(_ *enterworld.Character, request simulation.QuestMonsterSpawn) bool {
		return request.Codename == hwanGhost
	}
	if frames, used = rt.BeginItemUse(c, hwanPurifiedBell, edge, 0); !used {
		t.Fatal("valid EU quest refused inside the boundary")
	}
	if !strings.Contains(bellKillHint, "your pet") || !strings.Contains(bellKillHint, "in your bag") {
		t.Fatal("the bell must explain pet last hits and the direct grant")
	}
	if len(frames) != 1 || !bytes.Equal(frames[0].Payload, wire.GuideNotificationFrame(bellKillHint).Payload) {
		t.Fatal("successful bell use must explain the kill")
	}
	if !PetKillCounts(hwanGhost) || PetKillCounts(hwanYeoha[0]) {
		t.Fatal("a pet must be able to end the ghost for its owner, and no other quest monster")
	}
	if frames := rt.NoteKillChains(c, hwanGhost); len(frames) == 0 || hwanItemCount(c, hwanShell) != 1 || hwanItemCount(c, hwanPurifiedBell) != 0 {
		t.Fatal("EU personal kill must exchange any replacement bell for the shell")
	}
}

/*
================
TestHwanDigHintMatchesNegativeHUDCoordinate
================
*/
func TestHwanDigHintMatchesNegativeHUDCoordinate(t *testing.T) {
	const hint = "Track quest on map. Stand under 30 m from X -6937, Y 1751. Distance 30.0 m."
	edge := hwanDigPoint()
	edge.X -= hwanDigRadius
	got := hwanLocationHint(edge, hwanDigPoint(), hwanDigRadius)
	if !bytes.Equal(got.Payload, wire.GuideNotificationFrame(hint).Payload) {
		t.Fatal("negative coordinates must truncate local offsets before adding the sector")
	}
}
