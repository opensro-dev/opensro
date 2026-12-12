/*
===========================================================================

rewardstacks.go - the winter event's rewards stack 50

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
)

// EnvChristmasRewardStacks turns the 50-high reward stacks on ("on", "1", "true").
const EnvChristmasRewardStacks = "SRO_CHRISTMAS_REWARD_STACKS"

// rewardStackCap is the cap the rewards take: the stack of the event's
// balloons, candies and ride summons.
const rewardStackCap = 50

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

Raises the named rows that stack (cap above 1) but below rewardStackCap to
it, before any owner reads a cap. A codename the tree lacks is skipped: a
build without the later-client rows keeps the rest. Returns how many rows
changed.
================
*/
func (t *TextdataItems) ApplyRewardStacks(codenames []string) (int, error) {
	t.once.Do(t.load)
	if t.archive != nil {
		return 0, fmt.Errorf("%s: item references are already archived", EnvChristmasRewardStacks)
	}
	t.ownRows()
	raised := 0
	for _, codename := range codenames {
		ref := t.byCodename[codename]
		if ref == nil {
			continue
		}
		current := ref.NativeFields.Get("maxStack")
		if current <= 1 || current >= rewardStackCap {
			continue
		}
		// A row SRO_STACK_SIZES already raised keeps its first native cap.
		if ref.NativeMaxStack == 0 {
			ref.NativeMaxStack = uint16(current)
		}
		ref.NativeFields = ref.NativeFields.With("maxStack", rewardStackCap)
		raised++
	}
	return raised, nil
}
