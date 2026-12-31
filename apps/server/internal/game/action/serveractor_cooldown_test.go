package action

import (
	"opensro.online/server/internal/game/enterworld"
	"testing"
)

func TestSupplyWaiting(t *testing.T) {
	c := new(enterworld.Character)
	c.ItemCureCooldowns[1], c.ItemUseCooldowns[0], c.PetPotionCooldowns[0] = 700, 800, 900
	for _, tc := range []struct{ tier, sub, until int64 }{{2, 6, 700}, {1, 1, 800}, {1, 4, 900}} {
		ref := &enterworld.ItemRef{TypeIDs: [4]int64{3, 3, tc.tier, tc.sub}}
		if !supplyWaiting(c, ref, tc.until-1) || supplyWaiting(c, ref, tc.until) {
			t.Fatalf("cooldown %v", tc)
		}
	}
}
