/*
===========================================================================

heldreward_test.go - match rewards that wait for room in the bag

Port-only, custom (heldreward.go): a refused reward is kept, arrives whole
and once when the bag has room, and says so to its player.

===========================================================================
*/
package action

import (
	"encoding/binary"
	"fmt"
	"slices"
	"testing"
	"unicode/utf16"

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
func heldTestRig(t *testing.T) (*Runtime, *enterworld.Character, *[]string) {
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
	var notices []string
	rt.PushCharacterFrames = func(_, _ string, frames []wire.Frame) {
		for _, frame := range frames {
			if frame.Opcode == chat.OpChatBroadcast {
				notices = append(notices, heldTestText(t, frame.Payload))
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
heldTestText

A notice's text: {u8 type, u16 length, UTF-16LE text}.
================
*/
func heldTestText(t *testing.T, payload []byte) string {
	t.Helper()
	const header = 3
	units := make([]uint16, (len(payload)-header)/2)
	for i := range units {
		units[i] = binary.LittleEndian.Uint16(payload[header+2*i:])
	}
	return string(utf16.Decode(units))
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
	rt.grantOrHoldReward(testDivision, c.Name, matchReward{grants: heldTestReward(), source: "test", label: "Test"})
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
	if len(*notices) != 1 || heldTestWaiting(c) != 0 {
		t.Fatalf("%d notices and %d waiting, want 1 and 0", len(*notices), heldTestWaiting(c))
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
	rt.grantOrHoldReward(testDivision, c.Name, matchReward{grants: heldTestReward(), source: "test", label: "Test"})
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
	rt.grantOrHoldReward(testDivision, c.Name, matchReward{grants: heldTestReward(), source: "test", label: "Test"})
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
	rt.grantOrHoldReward(testDivision, c.Name, matchReward{grants: heldTestReward(), source: "test", label: "Test"})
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
	rt.grantOrHoldReward(testDivision, c.Name, matchReward{grants: heldTestReward(), source: "test", label: "Test"})
	for range domain.MaxHeldRewards {
		rt.grantOrHoldReward(testDivision, c.Name, matchReward{grants: heldTestReward()[:1], source: "test", label: "Test"})
	}
	if heldTestWaiting(c) != domain.MaxHeldRewards || len(*notices) != domain.MaxHeldRewards+1 {
		t.Fatalf("%d waiting and %d notices, want %d and one more", heldTestWaiting(c), len(*notices), domain.MaxHeldRewards)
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
TestRewardBehindAStallSaysSo

An open stall owns the bag: the reward waits, one notice says so, and a bag
still full after the stall keeps it until there is room.
================
*/
func TestRewardBehindAStallSaysSo(t *testing.T) {
	rt, c, notices := heldTestRig(t)
	if err := rt.Stalls.Open(testDivision, c.Name, "wares", 0); err != nil {
		t.Fatal(err)
	}
	rt.grantOrHoldReward(testDivision, c.Name, matchReward{grants: heldTestReward(), source: "test", label: "Test"})
	rt.advanceHeldRewards(heldRewardRetryMs)
	rt.Stalls.Close(testDivision, c.Name)
	rt.advanceHeldRewards(2 * heldRewardRetryMs)
	if got, _ := earnedCards(c); got != 0 || heldTestWaiting(c) != 1 {
		t.Fatalf("%d cards and %d waiting with a full bag", got, heldTestWaiting(c))
	}
	heldTestFree(c, heldTestCards)
	rt.advanceHeldRewards(3 * heldRewardRetryMs)
	if got, _ := earnedCards(c); got != heldTestCards {
		t.Fatalf("%d cards after the stall closed, want %d", got, heldTestCards)
	}
	if want := []string{fmt.Sprintf(heldRewardBusyText, "Test")}; !slices.Equal(*notices, want) {
		t.Fatalf("notices %q, want %q", *notices, want)
	}
}

/*
================
TestALostRewardAlwaysSaysSo

A full list behind an open stall, and a store that refuses the save, both
lose the reward: the player reads which.
================
*/
func TestALostRewardAlwaysSaysSo(t *testing.T) {
	rt, c, notices := heldTestRig(t)
	for range domain.MaxHeldRewards {
		c.HoldReward(heldRewardOf(heldTestReward(), "test"))
	}
	if err := rt.Stalls.Open(testDivision, c.Name, "wares", 0); err != nil {
		t.Fatal(err)
	}
	rt.grantOrHoldReward(testDivision, c.Name, matchReward{grants: heldTestReward(), source: "test", label: "Test"})
	rt.Stalls.Close(testDivision, c.Name)
	c.HeldRewards = nil
	rt.deps = refusingDeps{rt.deps}
	if err := rt.Stalls.Open(testDivision, c.Name, "wares", 0); err != nil {
		t.Fatal(err)
	}
	rt.grantOrHoldReward(testDivision, c.Name, matchReward{grants: heldTestReward(), source: "test", label: "Test"})
	want := []string{fmt.Sprintf(heldRewardTooManyText, "Test"), fmt.Sprintf(heldRewardUnsavedText, "Test")}
	if !slices.Equal(*notices, want) {
		t.Fatalf("notices %q, want %q", *notices, want)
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
	rt.grantOrHoldReward(testDivision, c.Name, matchReward{grants: []inventory.ItemAmount{{Codename: "ITEM_MISSING", Count: 1}}, source: "test", label: "Test"})
	if heldTestWaiting(c) != 0 || len(*notices) != 0 {
		t.Fatalf("%d waiting and %d notices for an unknown item", heldTestWaiting(c), len(*notices))
	}
}

/*
================
TestTrophyWaitsForBagRoom

A Capture the Flag winner with a full bag gets the trophy once a slot is
free, and is told so.
================
*/
func TestTrophyWaitsForBagRoom(t *testing.T) {
	rt, c, notices := heldTestRig(t)
	rt.deps.ItemReferences().(staticItemSource)[flagWarTrophyCodename] = flagWarMatchTestItems()[flagWarTrophyCodename]
	rt.flagWarGrantTrophy(testDivision, c.Name, earnLimit{})
	if flagWarTrophies(c) != 0 || heldTestWaiting(c) != 1 || len(*notices) != 1 {
		t.Fatalf("full bag: %d trophies, %d waiting, notices %q", flagWarTrophies(c), heldTestWaiting(c), *notices)
	}
	heldTestFree(c, 1)
	rt.advanceHeldRewards(heldRewardRetryMs)
	if flagWarTrophies(c) != 1 || heldTestWaiting(c) != 0 {
		t.Fatalf("free slot: %d trophies, %d waiting", flagWarTrophies(c), heldTestWaiting(c))
	}
}
