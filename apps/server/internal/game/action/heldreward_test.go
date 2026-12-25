/*
===========================================================================

heldreward_test.go - match rewards that wait for room in the bag

Port-only, custom (heldreward.go): a refused reward is kept, arrives whole
and once when the bag has room, and says so to its player.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	heldTestFiller    = "ITEM_TEST_FILLER"
	heldTestFillerRef = 901
	heldTestCards     = 2
)

/*
================
heldTestRig

A runtime with one player whose bag is full of single items, and the
notices that reach the player.
================
*/
func heldTestRig(t *testing.T) (*Runtime, *enterworld.Character, *int) {
	t.Helper()
	c := instanceWorldTestCharacter(1, "Winner")
	items := withEarnedCard(testItems())
	items[heldTestFiller] = &enterworld.ItemRef{RefObjID: heldTestFillerRef, Codename: heldTestFiller, TypeIDs: [4]int64{3, 3, 14, 1}}
	c.MissionInventory = nil
	for slot := int(inventory.EquipmentSlotEnd); slot < int(inventory.BagEnd(c)); slot++ {
		c.MissionInventory = append(c.MissionInventory, domain.InventoryRow{Slot: int64(slot), RefObjID: heldTestFillerRef,
			Codename: heldTestFiller, StackCount: 1})
	}
	rt, _ := newTestRuntime(c, items)
	notices := 0
	rt.PushCharacterFrames = func(_, _ string, frames []wire.Frame) {
		for _, frame := range frames {
			if frame.Opcode == chat.OpChatBroadcast {
				notices++
			}
		}
	}
	rt.OnlineSessions = func() []simulation.SessionView {
		return []simulation.SessionView{{DivisionID: testDivision, CharacterID: c.ID}}
	}
	return rt, c, &notices
}

/*
================
heldTestWaiting

How many rewards wait on the character's record.
================
*/
func heldTestWaiting(c *enterworld.Character) int {
	if c.HeldRewards == nil {
		return 0
	}
	return len(*c.HeldRewards)
}

/*
================
heldTestReward

Two bound cards, which take a bag slot each.
================
*/
func heldTestReward() []inventory.ItemAmount {
	card := inventory.ItemAmount{Codename: gacha.CardCodename, Count: 1, CharacterBound: true}
	return []inventory.ItemAmount{card, card}
}

/*
================
heldTestFree

Empties the first n bag slots; paid cards are listed last.
================
*/
func heldTestFree(c *enterworld.Character, n int) {
	c.MissionInventory = c.MissionInventory[n:]
}

/*
================
TestRewardWaitsForBagRoom

A full bag keeps the reward and tells the player once. One free slot is
too few for two cards; the second slot pays both, and no later tick pays
again.
================
*/
func TestRewardWaitsForBagRoom(t *testing.T) {
	rt, c, notices := heldTestRig(t)
	rt.grantOrHoldReward(testDivision, c.Name, heldTestReward(), "test", "Test")
	nowMs := int64(0)
	for _, step := range []struct {
		free int
		want int64
	}{{0, 0}, {1, 0}, {0, 0}, {1, heldTestCards}, {0, heldTestCards}, {3, heldTestCards}} {
		heldTestFree(c, step.free)
		nowMs += heldRewardRetryMs
		rt.advanceHeldRewards(nowMs)
		if got, bound := earnedCards(c); got != step.want || !bound {
			t.Fatalf("at %d ms: %d cards (bound %v), want %d", nowMs, got, bound, step.want)
		}
	}
	if *notices != 1 || heldTestWaiting(c) != 0 {
		t.Fatalf("%d notices and %d waiting, want 1 and 0", *notices, heldTestWaiting(c))
	}
}

/*
================
TestRewardSeesRoomMadeBeforeTheFirstLook

Slots freed between the refusal and the first look still count.
================
*/
func TestRewardSeesRoomMadeBeforeTheFirstLook(t *testing.T) {
	rt, c, _ := heldTestRig(t)
	rt.grantOrHoldReward(testDivision, c.Name, heldTestReward(), "test", "Test")
	heldTestFree(c, heldTestCards)
	rt.advanceHeldRewards(heldRewardRetryMs)
	if got, _ := earnedCards(c); got != heldTestCards {
		t.Fatalf("%d cards, want %d", got, heldTestCards)
	}
}

/*
================
TestRewardWaitsForTheNextEntry

A character who is not in the world keeps the reward until the return,
under whatever name.
================
*/
func TestRewardWaitsForTheNextEntry(t *testing.T) {
	rt, c, _ := heldTestRig(t)
	rt.grantOrHoldReward(testDivision, c.Name, heldTestReward(), "test", "Test")
	heldTestFree(c, heldTestCards)
	online := rt.OnlineSessions
	rt.OnlineSessions = func() []simulation.SessionView { return nil }
	rt.advanceHeldRewards(heldRewardRetryMs)
	if got, _ := earnedCards(c); got != 0 || heldTestWaiting(c) != 1 {
		t.Fatalf("%d cards and %d waiting while away", got, heldTestWaiting(c))
	}
	rt.OnlineSessions, c.Name = online, "Renamed"
	rt.advanceHeldRewards(2 * heldRewardRetryMs)
	if got, _ := earnedCards(c); got != heldTestCards || heldTestWaiting(c) != 0 {
		t.Fatalf("%d cards and %d waiting after the return, want %d and 0", got, heldTestWaiting(c), heldTestCards)
	}
}

/*
================
refusingDeps

A store that refuses every commit.
================
*/
type refusingDeps struct{ Dependencies }

func (refusingDeps) Update(*enterworld.Character, string, func() bool) bool { return false }

/*
================
TestRefusedCommitKeepsTheReward

The grant and the removal are one commit: when the store refuses it, no
item arrives and the reward still waits.
================
*/
func TestRefusedCommitKeepsTheReward(t *testing.T) {
	rt, c, _ := heldTestRig(t)
	rt.grantOrHoldReward(testDivision, c.Name, heldTestReward(), "test", "Test")
	heldTestFree(c, heldTestCards)
	commit := rt.deps
	rt.deps = refusingDeps{commit}
	rt.advanceHeldRewards(heldRewardRetryMs)
	if got, _ := earnedCards(c); got != 0 || heldTestWaiting(c) != 1 {
		t.Fatalf("%d cards and %d waiting after a refused commit", got, heldTestWaiting(c))
	}
	rt.deps = commit
	rt.advanceHeldRewards(2 * heldRewardRetryMs)
	if got, _ := earnedCards(c); got != heldTestCards || heldTestWaiting(c) != 0 {
		t.Fatalf("%d cards and %d waiting after the commit, want %d and 0", got, heldTestWaiting(c), heldTestCards)
	}
}

/*
================
TestWaitingRewardsArriveOneByOne

The list is bounded, each look pays one reward that fits, and a reward
too large for the free places does not block a smaller one behind it.
================
*/
func TestWaitingRewardsArriveOneByOne(t *testing.T) {
	rt, c, notices := heldTestRig(t)
	rt.grantOrHoldReward(testDivision, c.Name, heldTestReward(), "test", "Test")
	for range domain.MaxHeldRewards {
		rt.grantOrHoldReward(testDivision, c.Name, heldTestReward()[:1], "test", "Test")
	}
	if heldTestWaiting(c) != domain.MaxHeldRewards || *notices != domain.MaxHeldRewards+1 {
		t.Fatalf("%d waiting and %d notices, want %d and one more", heldTestWaiting(c), *notices, domain.MaxHeldRewards)
	}
	heldTestFree(c, 1)
	rt.advanceHeldRewards(heldRewardRetryMs)
	rt.advanceHeldRewards(2 * heldRewardRetryMs)
	first := (*c.HeldRewards)[0]
	if got, _ := earnedCards(c); got != 1 || heldTestWaiting(c) != domain.MaxHeldRewards-1 || len(first.Items) != heldTestCards {
		t.Fatalf("%d cards, %d waiting, first %+v: want one small reward paid", got, heldTestWaiting(c), first)
	}
}

/*
================
TestRewardWaitsForAStallToClose

An open stall owns the bag: the reward waits without a full-bag notice.
================
*/
func TestRewardWaitsForAStallToClose(t *testing.T) {
	rt, c, notices := heldTestRig(t)
	heldTestFree(c, heldTestCards)
	if err := rt.Stalls.Open(testDivision, c.Name, "wares", 0); err != nil {
		t.Fatal(err)
	}
	rt.grantOrHoldReward(testDivision, c.Name, heldTestReward(), "test", "Test")
	rt.advanceHeldRewards(heldRewardRetryMs)
	if got, _ := earnedCards(c); got != 0 || *notices != 0 {
		t.Fatalf("%d cards and %d notices behind an open stall", got, *notices)
	}
	rt.Stalls.Close(testDivision, c.Name)
	rt.advanceHeldRewards(2 * heldRewardRetryMs)
	if got, _ := earnedCards(c); got != heldTestCards {
		t.Fatalf("%d cards after the stall closed, want %d", got, heldTestCards)
	}
}

/*
================
TestUnpayableRewardIsNotKept

An item the data lacks can never fit, so it does not wait.
================
*/
func TestUnpayableRewardIsNotKept(t *testing.T) {
	rt, c, notices := heldTestRig(t)
	rt.grantOrHoldReward(testDivision, c.Name, []inventory.ItemAmount{{Codename: "ITEM_MISSING", Count: 1}}, "test", "Test")
	if heldTestWaiting(c) != 0 || *notices != 0 {
		t.Fatalf("%d waiting and %d notices for an unknown item", heldTestWaiting(c), *notices)
	}
}
