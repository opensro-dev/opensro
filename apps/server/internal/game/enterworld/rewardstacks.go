/*
===========================================================================

rewardstacks.go - Jewel Boxes stack to 250 and winter gifts to 50

Port-only, tuning (owner, 2026-12-11). The winter event's gift tables
(progression/christmas_loot.go, christmas_weekly.go, sook_christmas.go)
hand out several consumables the v1.150 itemdata stacks only 10 high:
the speed, hit, evasion and agility scrolls, the HP and MP 500 scrolls,
the Monster Summon Scroll, the Pandora's Box, the fireworks and the
reinforce luck potion. Every gift took a new bag slot after ten. With
SRO_CHRISTMAS_REWARD_STACKS on, each stackable reward row below
rewardStackCap is raised to it once at load, before any owner reads a
cap, the same way SRO_STACK_SIZES raises its groups (stacksizes.go): the
native cap moves to NativeMaxStack and the published references carry the
new cap, so the browser agrees. Rows that do not stack (avatars, flags,
the Spirit stone) and rows already at or above the cap keep theirs. Off is
native.

===========================================================================
*/
package enterworld

import (
	"fmt"
	"os"
	"strings"

	"opensro.online/server/internal/game/item/wire"
)

// EnvChristmasRewardStacks turns the seasonal stack caps on ("on", "1", "true").
const EnvChristmasRewardStacks = "SRO_CHRISTMAS_REWARD_STACKS"

// rewardStackCap is the cap the rewards take: the stack of the event's
// balloons, candies and ride summons.
const rewardStackCap = 50

// JewelBoxStackCap applies only to the exchange token, never to the gifts.
const JewelBoxStackCap = 250

/*
================
ChristmasRewardStacksFromEnv
================
*/
func ChristmasRewardStacksFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvChristmasRewardStacks))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
ApplyRewardStacks

Raise the Jewel Box token and the named stackable gifts before any owner
reads a cap. Missing rows are skipped so older trees remain usable.
Returns the number of changed rows.
================
*/
func (t *TextdataItems) ApplyRewardStacks(codenames []string) (int, error) {
	t.once.Do(t.load)
	if t.archive != nil {
		return 0, fmt.Errorf("%s: item references are already archived", EnvChristmasRewardStacks)
	}
	t.ownRows()
	raised := 0
	if raiseSeasonalStack(t.byCodename[wire.JewelBoxCodename], JewelBoxStackCap) {
		raised++
	}
	for _, codename := range codenames {
		if raiseSeasonalStack(t.byCodename[codename], rewardStackCap) {
			raised++
		}
	}
	return raised, nil
}

/*
================
raiseSeasonalStack

Keep the first native cap when another stack policy already raised this row.
================
*/
func raiseSeasonalStack(ref *ItemRef, limit float64) bool {
	if ref == nil {
		return false
	}
	current := ref.NativeFields.Get("maxStack")
	if current <= 1 || current >= limit {
		return false
	}
	if ref.NativeMaxStack == 0 {
		ref.NativeMaxStack = uint16(current)
	}
	ref.NativeFields = ref.NativeFields.With("maxStack", limit)
	return true
}

/*
================
StackLike

Gives the named rows the stack cap model has now, keeping their native cap
aside. Rows that already stack as high, and missing rows, stay as they are.
================
*/
func (t *TextdataItems) StackLike(model string, codenames ...string) error {
	t.once.Do(t.load)
	if t.archive != nil {
		return fmt.Errorf("stack caps of %v: item references are already archived", codenames)
	}
	t.ownRows()
	like := t.byCodename[model]
	if like == nil {
		return nil
	}
	limit := like.NativeFields.Get("maxStack")
	for _, codename := range codenames {
		ref := t.byCodename[codename]
		if ref == nil || ref.NativeFields.Get("maxStack") >= limit {
			continue
		}
		if ref.NativeMaxStack == 0 {
			ref.NativeMaxStack = uint16(max(ref.NativeFields.Get("maxStack"), 1))
		}
		ref.NativeFields = ref.NativeFields.With("maxStack", limit)
	}
	return nil
}
