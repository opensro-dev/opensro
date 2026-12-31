/*
===========================================================================

heldreward.go - match rewards that wait for room in the bag

Port-only, custom (owner 2026-12-25). A Styria Clash result, the Capture
the Flag cards and trophies and a fortress war's item pay whole or not at
all, once, when the match ends. A bag without room, or an open stall or
trade, used to lose them silently, and a daily limit counted them all the
same. Such a reward now waits on the character's record
(domain/character_heldreward.go), and the tick pays it once the bag has
room.

The Battle Arena's coins are not held: the original server loses them on
a full bag and says so (battleArenaPay).

===========================================================================
*/
package action

import (
	"errors"
	"fmt"
	"slices"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
)

// heldRewardRetryMs is how often the tick looks for rewards that now fit.
const heldRewardRetryMs = 1_000

// What a player reads when a match reward does not arrive at once; %s is the
// activity. Every outcome says something, so no reward goes missing unseen.
const (
	heldRewardFullText    = "Your bag has no room for your %s reward. Free some slots and it will arrive."
	heldRewardBusyText    = "Your %s reward will arrive once your stall or trade is closed and your bag has room."
	heldRewardTooManyText = "Too many rewards already wait for room in your bag: this %s reward is lost."
	heldRewardDayDoneText = "You already earned today's limit of the %s reward. It resets at 04:00 UTC."
	heldRewardUnsavedText = "Your %s reward could not be saved and is lost. Please report it."
)

// errGrantInventoryBusy refuses a grant while a stall or exchange owns the bag.
var errGrantInventoryBusy = errors.New("inventory is locked by a stall or exchange")

/*
================
matchReward

What a match pays one player. source is the grant's origin in the item
history, label names the activity to the player.
================
*/
type matchReward struct {
	grants        []inventory.ItemAmount
	source, label string
	limit         earnLimit
}

/*
================
grantOrHoldReward

Pays a match reward now, or keeps it until the bag has room. A daily limit
counts it in the same commit, and only once: a kept reward is counted when
it is kept. Called with no lane held; the try and the keeping share one
hold of the division lock.
================
*/
func (rt *Runtime) grantOrHoldReward(division, name string, reward matchReward) {
	unlock := rt.lockDivision(division)
	defer unlock()
	c := rt.findCharacter(division, name)
	if c == nil {
		log.WithField("character", name).WithField("source", reward.source).Warn("match reward: the character is gone")
		return
	}
	rt.grantOrHoldLocked(division, c, reward)
}

/*
================
grantOrHoldLocked

grantOrHoldReward for a character already found under the division lock.
================
*/
func (rt *Runtime) grantOrHoldLocked(division string, c *enterworld.Character, reward matchReward) {
	entry := log.WithField("character", c.Name).WithField("source", reward.source)
	payments, count, finish := rt.withinDay(c, reward.limit)
	if finish != nil {
		defer finish()
	}
	if payments == 0 {
		entry.Infof("match reward: withheld, the day's %d are paid", reward.limit.perDay)
		rt.tellMatchReward(division, c.Name, heldRewardDayDoneText, reward.label)
		return
	}
	grants := slices.Repeat(reward.grants, payments)
	err := rt.grantItemsLocked(division, c, grants, reward.source, count)
	if err == nil {
		return
	}
	entry = entry.WithError(err)
	if !rewardCanWait(err) {
		entry.Warn("match reward: the grant failed")
		return
	}
	text := rt.holdReward(c, heldRewardOf(grants, reward.source), count, err, entry)
	rt.tellMatchReward(division, c.Name, text, reward.label)
}

/*
================
tellMatchReward

One of the texts above as a private chat notice.
================
*/
func (rt *Runtime) tellMatchReward(division, name, text, label string) {
	if rt.PushCharacterFrames == nil {
		return
	}
	notice := chat.EncodeChatNotice(fmt.Sprintf(text, label))
	rt.PushCharacterFrames(division, name, []wire.Frame{{Opcode: chat.OpChatBroadcast, Payload: notice}})
}

/*
================
holdReward

Keeps a refused reward on the record and answers what to tell the player:
why it waits, or why it is lost (a full list, or a store that refused).
================
*/
func (rt *Runtime) holdReward(c *enterworld.Character, reward domain.HeldReward, count func(), refusal error, entry *log.Entry) string {
	listed := false
	saved := rt.deps.Update(c, "hold-reward", func() bool {
		if listed = c.HoldReward(reward); listed {
			count()
		}
		return listed
	})
	switch {
	case saved && errors.Is(refusal, errGrantInventoryBusy):
		return heldRewardBusyText
	case saved:
		return heldRewardFullText
	case c.HeldRewards != nil && len(*c.HeldRewards) >= domain.MaxHeldRewards && !listed:
		entry.Warn("match reward: lost, too many already wait")
		return heldRewardTooManyText
	}
	entry.Error("match reward: lost, the store refused to keep it")
	return heldRewardUnsavedText
}

/*
================
rewardCanWait

Whether time can cure a refusal: a full bag, a stall or an exchange.
================
*/
func rewardCanWait(err error) bool {
	var fault *inventory.Fault
	return errors.Is(err, errGrantInventoryBusy) || errors.As(err, &fault) && fault.Code == wire.ErrCodeStorageFull
}

/*
================
heldRewardOf

The reward as the character's record keeps it.
================
*/
func heldRewardOf(grants []inventory.ItemAmount, source string) domain.HeldReward {
	reward := domain.HeldReward{Source: source}
	for _, grant := range grants {
		reward.Items = append(reward.Items, domain.HeldRewardItem{Codename: grant.Codename, Count: grant.Count, CharacterBound: grant.CharacterBound})
	}
	return reward
}

/*
================
heldRewardGrants

The kept reward as the grant planner takes it.
================
*/
func heldRewardGrants(reward domain.HeldReward) []inventory.ItemAmount {
	grants := make([]inventory.ItemAmount, 0, len(reward.Items))
	for _, item := range reward.Items {
		grants = append(grants, inventory.ItemAmount{Codename: item.Codename, Count: item.Count, CharacterBound: item.CharacterBound})
	}
	return grants
}

/*
================
advanceHeldRewards

The tick step: once a second, each character in the world is asked for a
reward that now fits. One who is away keeps theirs until the next entry.
================
*/
func (rt *Runtime) advanceHeldRewards(nowMs int64) {
	if rt.OnlineSessions == nil || nowMs < rt.heldRewardsDueMs {
		return
	}
	rt.heldRewardsDueMs = nowMs + heldRewardRetryMs
	for _, view := range rt.OnlineSessions() {
		rt.payHeldReward(view.DivisionID, view.CharacterID)
	}
}

/*
================
payHeldReward

Pays the character's oldest reward that fits, at most one a call. The
commit that grants the items removes the reward, so it pays only once.
================
*/
func (rt *Runtime) payHeldReward(division string, characterID int64) {
	unlock := rt.lockDivision(division)
	defer unlock()
	c := rt.findCharacterByID(division, characterID)
	if c == nil || c.HeldRewards == nil {
		return
	}
	index := rt.fittingHeldReward(c)
	if index < 0 {
		return
	}
	reward := (*c.HeldRewards)[index]
	err := rt.grantItemsLocked(division, c, heldRewardGrants(reward), reward.Source, func() { c.DropHeldReward(index) })
	if err != nil && !rewardCanWait(err) {
		log.WithError(err).WithField("character", c.Name).WithField("source", reward.Source).Warn("match reward: the kept grant failed")
	}
}

/*
================
fittingHeldReward

The oldest waiting reward with a free place for every stack, or -1. The
places are counted on the record, not planned on a copy, so a player who
leaves the bag full costs one pass over its rows a second.
================
*/
func (rt *Runtime) fittingHeldReward(c *enterworld.Character) int {
	first, end := int64(inventory.EquipmentSlotEnd), int64(inventory.BagEnd(c))
	free := int(end - first)
	for i := range c.MissionInventory {
		if slot := c.MissionInventory[i].Slot; slot >= first && slot < end {
			free--
		}
	}
	if free <= 0 {
		return -1
	}
	for i, reward := range *c.HeldRewards {
		if places, sized := rt.grantPlaces(heldRewardGrants(reward)); sized && places <= free {
			return i
		}
	}
	return -1
}

/*
================
grantPlaces

The fresh stacks a whole grant takes; false when an item cannot be sized.
================
*/
func (rt *Runtime) grantPlaces(grants []inventory.ItemAmount) (int, bool) {
	places := 0
	for _, grant := range grants {
		stacks, sized := rt.grantStacks(grant)
		if !sized {
			return 0, false
		}
		places += stacks
	}
	return places, true
}
