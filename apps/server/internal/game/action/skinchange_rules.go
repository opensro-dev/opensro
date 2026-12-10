/*
===========================================================================

skinchange_rules.go - the skin change scroll's wave 1 rules

Port-only, custom (wave 1 "Earn, Don't Buy", slice 5, decisions 7-9).
With SRO_SKIN_CHANGE_RULES on, around the native scroll (skinchange.go):

  - Cooldown: 30 days between changes of sex, per character
    (Character.SexChangedUnix). A change inside it is refused with a
    chat notice naming the day it opens. A change of face, height or
    build within the same sex neither starts nor checks it.
  - Starter copy: the bound scroll every new character receives
    (enterworld/starterskinscroll.go) works up to level 40, skips the
    cooldown, and leaves the bag at the level-up to 41.
  - Counter: each sex change made with an earned scroll counts
    (Character.SexChanges), for the Honor Shop's rising price: 150
    honor, then 300, then 450 for every later scroll (decision 8;
    skinScrollHonorPrice). An earned scroll still held counts as a
    change to come, so buying ahead does not keep the first price.
  - Guild line: every sex change tells the character's guild
    "<name> changed form", so nobody hides who they are.

Which scroll is the starter copy: bound scrolls never leave their
character and do not stack, so they are interchangeable; while the
character holds a starter copy (StarterSkinScrolls), a bound scroll
used up to level 40 is the starter copy, and above 40 it is the starter
copy only when no other bound one is held.

Off, the default, is the native scroll.

===========================================================================
*/

package action

import (
	"fmt"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
)

const (
	// skinCooldownSeconds is the 30 days between changes of sex.
	skinCooldownSeconds = 30 * 24 * 60 * 60
	// skinChangesCeiling holds the change count in its byte; the Honor
	// Shop price stops rising long before it.
	skinChangesCeiling = 255
	// skinHonorPriceSteps caps the Honor Shop scroll's rising honor at
	// three times its first price (150 / 300 / 450).
	skinHonorPriceSteps = 3
	// skinStarterMaxLevel is the last level the starter copy works at.
	skinStarterMaxLevel = 40
	// skinNoticeSender names the private notice lines.
	skinNoticeSender = "System"
	// skinStarterNotice refuses the starter copy above its level.
	skinStarterNotice = "This scroll can only be used up to level 40."
	// skinCooldownNotice names the day the cooldown opens, in
	// skinCooldownDateLayout (the spec's "9 January 2027").
	skinCooldownNotice     = "You can change your character's sex again on %s."
	skinCooldownDateLayout = "2 January 2006"
	// skinGuildSender and skinGuildLine are the guild's line.
	skinGuildSender = "Guild"
	skinGuildLine   = "%s changed form"
)

/*
================
SkinChangeRulesFromEnv
================
*/
func SkinChangeRulesFromEnv() bool {
	return enterworld.SkinChangeRulesEnabled()
}

/*
================
starterSkinScroll

Whether the scroll row in use counts as the starter copy (see the
header).
================
*/
func starterSkinScroll(c *enterworld.Character, row enterworld.InventoryRow) bool {
	if !row.CharacterBound || c.StarterSkinScrolls == 0 {
		return false
	}
	if rewardLevel(c) <= skinStarterMaxLevel {
		return true
	}
	return boundSkinScrolls(c) <= int64(c.StarterSkinScrolls)
}

/*
================
boundSkinScrolls
================
*/
func boundSkinScrolls(c *enterworld.Character) int64 {
	held := int64(0)
	for _, row := range c.MissionInventory {
		if row.CharacterBound && row.Codename == enterworld.SkinChangeScrollCodename {
			held += row.StackCount
		}
	}
	return held
}

/*
================
skinChangeRefusal

The rules' refusal of one use, or nil: the starter copy above level 40,
or a change of sex inside the cooldown.
================
*/
func (rt *Runtime) skinChangeRefusal(c *enterworld.Character, row enterworld.InventoryRow, sexChange bool, nowUnix int64) *OpResult {
	if !rt.SkinChangeRules {
		return nil
	}
	if starterSkinScroll(c, row) {
		if rewardLevel(c) > skinStarterMaxLevel {
			return skinNoticeRefusal(skinStarterNotice)
		}
		return nil
	}
	opens := int64(c.SexChangedUnix) + skinCooldownSeconds
	if !sexChange || c.SexChangedUnix == 0 || nowUnix >= opens {
		return nil
	}
	return skinNoticeRefusal(fmt.Sprintf(skinCooldownNotice, time.Unix(opens, 0).UTC().Format(skinCooldownDateLayout)))
}

/*
================
skinNoticeRefusal
================
*/
func skinNoticeRefusal(notice string) *OpResult {
	refusal := itemUseFailure(wire.ErrCodeInvalidRequest)
	refusal.Frames = append(refusal.Frames, wire.PrivateLineFrame(skinNoticeSender, notice))
	refusal.DiagnosticRefusal = "item-use: " + notice
	return &refusal
}

/*
================
noteSkinChange

Records an admitted use inside the item use's door, and queues the guild
line for after it closes (the guild read takes the store's lock).
================
*/
func (rt *Runtime) noteSkinChange(division string, c *enterworld.Character, row enterworld.InventoryRow, sexChange bool, nowUnix int64, after *func()) {
	if !rt.SkinChangeRules {
		return
	}
	if starterSkinScroll(c, row) {
		c.StarterSkinScrolls--
	} else if sexChange {
		c.SexChangedUnix = uint32(nowUnix)
		c.SexChanges += boolByte(c.SexChanges < skinChangesCeiling)
	}
	if !sexChange || after == nil {
		return
	}
	name := c.Name
	previous := *after
	*after = func() {
		if previous != nil {
			previous()
		}
		rt.tellGuildChangedForm(division, c, name)
	}
}

/*
================
tellGuildChangedForm

The guild line to every member of the character's guild, itself
included; a character in no guild tells nobody.
================
*/
func (rt *Runtime) tellGuildChangedForm(division string, c *enterworld.Character, name string) {
	store := rt.guildStore()
	if store == nil || c.GuildID == nil || *c.GuildID == 0 {
		return
	}
	_, members, ok := store.Guild(division, *c.GuildID)
	if !ok {
		return
	}
	line := wire.Frame{Opcode: chat.OpChatBroadcast,
		Payload: chat.EncodeChatBroadcastNamed(chat.ChatTypeGuild, skinGuildSender, fmt.Sprintf(skinGuildLine, name))}
	rt.pushGuildMembers(division, *c.GuildID, members, 0, []wire.Frame{line})
}

/*
================
RetireStarterSkinScroll

The level-up hook (progression.Runtime.LevelsGained): past level 40 the
starter copy leaves the bag, with the ordinary removal receipts. Runs
inside the level-up's door; a bag the planner refuses keeps the copy,
which the use refuses above level 40 anyway.
================
*/
func (rt *Runtime) RetireStarterSkinScroll(c *enterworld.Character) []wire.Frame {
	if !rt.SkinChangeRules || c.StarterSkinScrolls == 0 || rewardLevel(c) <= skinStarterMaxLevel {
		return nil
	}
	slot, ok := boundSkinScrollSlot(c)
	if !ok {
		c.StarterSkinScrolls = 0
		return nil
	}
	before := invItemsFromBag(c)
	inv := inventory.New(before, inventory.BagEnd(c))
	if _, fault := inv.DropQuantity(slot, 1); fault != nil {
		return nil
	}
	rows, frames, err := rt.planInventoryItemsGrant(c, before, inv, nil, nil)
	if err != nil {
		return nil
	}
	c.MissionInventory = rows
	c.StarterSkinScrolls--
	return frames
}

/*
================
boundSkinScrollSlot

The bag slot of the first bound skin scroll.
================
*/
func boundSkinScrollSlot(c *enterworld.Character) (uint8, bool) {
	for _, row := range c.MissionInventory {
		if row.CharacterBound && row.Codename == enterworld.SkinChangeScrollCodename && row.Slot >= int64(inventory.EquipmentSlotEnd) {
			return uint8(row.Slot), true
		}
	}
	return 0, false
}

/*
================
boolByte

1 for true, so a capped counter steps without another branch.
================
*/
func boolByte(b bool) uint8 {
	if b {
		return 1
	}
	return 0
}

/*
================
skinScrollHonorPrice

One offer's honor price for this buyer: the bound skin change scroll
(the Honor Shop's) costs its price times the buyer's next change, its
changes so far plus the earned scrolls it still holds, at most three;
every other offer pays its own price. Off, the native shop never lists
the scroll, so the rule needs no switch of its own.
================
*/
func skinScrollHonorPrice(c *enterworld.Character, offer commerce.Offer) uint64 {
	if offer.Ref == nil || offer.Ref.Codename != enterworld.SkinChangeScrollCodename || !offer.CharacterBound {
		return offer.HonorPrice
	}
	earnedHeld := max(boundSkinScrolls(c)-int64(c.StarterSkinScrolls), 0)
	step := min(int64(c.SexChanges)+earnedHeld+1, skinHonorPriceSteps)
	return offer.HonorPrice * uint64(step)
}
