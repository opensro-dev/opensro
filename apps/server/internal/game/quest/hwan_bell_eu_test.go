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
	euBellHint  = "Track quest on map. Stand under 10 m from X 7225, Y 262. Distance 10.0 m."
)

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
	if !strings.Contains(bellPickupHint, "Pet kills") || !strings.Contains(bellPickupHint, "Soul Shell") {
		t.Fatal("the bell must explain pet last hits and name the ground item")
	}
	if len(frames) != 1 || !bytes.Equal(frames[0].Payload, wire.GuideNotificationFrame(bellPickupHint).Payload) {
		t.Fatal("successful bell use must explain the ground pickup")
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
