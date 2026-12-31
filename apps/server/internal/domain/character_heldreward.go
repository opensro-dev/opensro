/*
===========================================================================

character_heldreward.go - match rewards a character's bag had no room for

Port-only, custom (owner 2026-12-25, schema 105). A match reward that does
not fit waits on its character's record, so it survives a logout, a new
name and a server restart, and the commit that pays it also removes it.
game/action/heldreward.go decides when one is kept and paid.

===========================================================================
*/
package domain

// MaxHeldRewards bounds the rewards one record carries: weeks of play with a
// bag that never has room.
const MaxHeldRewards = 64

/*
================
HeldRewardItem

One item amount of a reward that waits.
================
*/
type HeldRewardItem struct {
	Codename       string `json:"codename"`
	Count          uint32 `json:"count"`
	CharacterBound bool   `json:"characterBound,omitempty"`
}

/*
================
HeldReward

One match's reward, paid whole. Source names the grant's origin, as the
item history records it.
================
*/
type HeldReward struct {
	Source string           `json:"source"`
	Items  []HeldRewardItem `json:"items"`
}

/*
================
HeldRewards

A character's waiting rewards, oldest first. A change replaces the list
and never edits it in place: a staged copy may still read the old one.
================
*/
type HeldRewards []HeldReward

/*
================
Character.HoldReward

Adds a reward to the waiting list; false when the list is full.
================
*/
func (c *Character) HoldReward(reward HeldReward) bool {
	var held HeldRewards
	if c.HeldRewards != nil {
		held = *c.HeldRewards
	}
	if len(held) >= MaxHeldRewards {
		return false
	}
	next := append(HeldRewards(cloneSlice([]HeldReward(held))), reward)
	c.HeldRewards = &next
	return true
}

/*
================
Character.DropHeldReward

Removes the reward at index; an empty list leaves the record.
================
*/
func (c *Character) DropHeldReward(index int) {
	held := *c.HeldRewards
	if len(held) == 1 {
		c.HeldRewards = nil
		return
	}
	next := make(HeldRewards, 0, len(held)-1)
	next = append(append(next, held[:index]...), held[index+1:]...)
	c.HeldRewards = &next
}

/*
================
cloneHeldRewards
================
*/
func cloneHeldRewards(source *HeldRewards) *HeldRewards {
	if source == nil {
		return nil
	}
	held := HeldRewards(cloneSlice([]HeldReward(*source)))
	for i := range held {
		held[i].Items = cloneSlice(held[i].Items)
	}
	return &held
}
