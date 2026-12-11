/*
===========================================================================

monsterdrops.go - native personal quest loot admission

Fatal hits plan ground loot; only pickup changes inventory objectives. A
material quest may drop a tool rather than its final collection item, so the
drop contract owns its item identity and held-item cap independently.

===========================================================================
*/
package quest

import (
	"fmt"
	"math"
	"slices"
	"sort"
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
)

/*
================
MonsterDropRule

An empty ItemCodename retains the ordinary collected-item drop contract.
================
*/
type MonsterDropRule struct {
	ItemCodename     string
	MonsterCodenames []string
	AnyMonster       bool
	ChancePercent    float32
	// Optional rates aligned with MonsterCodenames; exclusive with the shared
	// rate. Lua stores each species' probability as float32 (the
	// server's Lua collection-mission setter).
	SpeciesChancePercent []float32
	// MonsterGrades, when set, is aligned with MonsterCodenames: a kill counts
	// only when the monster's grade (rarity & 15, the server's base grade
	// read) matches. Gather missions set it with +0x10D and list the
	// grades at +0x111 (the server's gather-mission kill check).
	MonsterGrades  []uint8
	MinPlayerLevel uint8
	MaxHeld        uint32
	// DropCount is the stack one successful drop leaves (mission +0x245,
	// read by the server's gather-mission drop); zero means one.
	DropCount uint16
	// CountsPastGoal is the gather mission's past-the-count byte
	// (mission +0x24D): the item keeps counting past the goal, so a
	// pickup of it never refuses. No shipped drop rule sets it yet.
	CountsPastGoal bool
	// FastDrop makes the drop follow SRO_HWAN_3_FAST_DROP (HwanKnobs): the
	// stack is the knob's count (one off, FastDropCount on), never more than
	// the quest still needs. Port-only, not native; off is DropCount.
	FastDrop bool
}

/*
================
validateMonsterDrop

Reject malformed probability and cap contracts before loading the catalog.
================
*/
func validateMonsterDrop(spec QuestSpec) error {
	rule := spec.MonsterDrop
	if rule == nil {
		return nil
	}
	validChance := func(p float32) bool { return p > 0 && p <= 100 && !math.IsNaN(float64(p)) }
	if spec.Objective != ObjectiveCollect ||
		rule.AnyMonster == (len(rule.MonsterCodenames) != 0) ||
		(rule.ItemCodename == "" && rule.MaxHeld != 0 && rule.MaxHeld < spec.CollectCount) {
		return fmt.Errorf("quest definitions: %s has an invalid monster-drop contract", spec.Codename)
	}
	if len(rule.SpeciesChancePercent) == 0 {
		if !validChance(rule.ChancePercent) {
			return fmt.Errorf("quest %s invalid drop probability", spec.Codename)
		}
	} else {
		if rule.AnyMonster || rule.ChancePercent != 0 || len(rule.SpeciesChancePercent) != len(rule.MonsterCodenames) {
			return fmt.Errorf("quest %s invalid species rates", spec.Codename)
		}
		for _, p := range rule.SpeciesChancePercent {
			if !validChance(p) {
				return fmt.Errorf("quest %s invalid species probability", spec.Codename)
			}
		}
	}
	if len(rule.MonsterGrades) > 0 && (rule.AnyMonster || len(rule.MonsterGrades) != len(rule.MonsterCodenames)) {
		return fmt.Errorf("quest %s invalid monster grades", spec.Codename)
	}
	seen := make(map[string]bool)
	for _, code := range rule.MonsterCodenames {
		if !strings.HasPrefix(code, "MOB_") || seen[code] {
			return fmt.Errorf("quest definitions: %s has an invalid or duplicate monster target %q", spec.Codename, code)
		}
		seen[code] = true
	}
	return nil
}

/*
================
MonsterDrops

The accepted fatal-hit owner commits these personal drops with ordinary loot.
Random draws never mutate quest state or award inventory directly. rarity is
the killed monster's rarity byte.
================
*/
func (rt *Runtime) MonsterDrops(c *enterworld.Character, monster string, rarity uint8, roll func() (uint32, error)) []inventory.ItemAmount {
	return rt.MonsterDropsFor(c, monster, rarity, roll, nil)
}

/*
================
MonsterDropsFor

MonsterDrops restricted to the named quests (only nil takes all): the
party kill fan-out rolls a shared kill's gather drops for the member
the share credited, no one else. Within one quest, only one gathering
mission drops per kill (U17-15): the missions are tried in slot
order and the first that drops consumes the kill - one that matches
but drops nothing (held at its cap, or its chance missed) does not
stop the next mission's try, and another quest's missions are tried
the same way on the same kill.
================
*/
func (rt *Runtime) MonsterDropsFor(c *enterworld.Character, monster string, rarity uint8, roll func() (uint32, error), only map[uint32]bool) []inventory.ItemAmount {
	fast := rt.Hwan.OstraconDropCount()
	if c == nil || c.DeletePending || roll == nil {
		return nil
	}
	var out []inventory.ItemAmount
	for _, record := range c.ActiveQuests {
		if only != nil && !only[record.RefID] {
			continue
		}
		def, ok := rt.Defs.ByRefID(record.RefID)
		if ok {
			def, ok = definitionAtStage(def, record.Stage)
		}
		if !ok || def.TimeLimitSeconds > 0 && timedSecondsLeft(record) == 0 || waitingBranch(def, record) {
			continue
		}
		// A party quest's (DivideType 1) gathering drops count only
		// while its holder stands in a party sharing experience and
		// items, exactly as its kill counting does (kill.go).
		if def.StartParty() && !rt.inSharingParty(c) {
			continue
		}
		for i := 0; i < missionCount(def); i++ {
			m := missionDefinition(def, i)
			drops := missionMonsterDrops(c, m, monster, rarity, fast, roll)
			out = append(out, drops...)
			if len(drops) > 0 {
				break
			}
		}
	}
	return out
}

/*
================
monsterDropMatches

Whether a kill of (monster, rarity) is one the rule drops from: the
species list (or any monster), and where the mission grades its
monsters the base grade. The taker census (killQuestTakes) and the
roll below read the rule through this one predicate.
================
*/
func monsterDropMatches(rule *MonsterDropRule, monster string, rarity uint8) bool {
	if !rule.AnyMonster && !slices.Contains(rule.MonsterCodenames, monster) {
		return false
	}
	if len(rule.MonsterGrades) > 0 && rule.MonsterGrades[slices.Index(rule.MonsterCodenames, monster)] != rarity&15 {
		return false
	}
	return true
}

/*
================
missionMonsterDrops

Held-item admission and drop identity share the same codename. A knife drop
must not stop because a different stack of collected vines reached its cap.
================
*/
func missionMonsterDrops(c *enterworld.Character, def *Definition, monster string, rarity uint8, fast uint16, roll func() (uint32, error)) []inventory.ItemAmount {
	if def.Objective != ObjectiveCollect || def.MonsterDrop == nil {
		return nil
	}
	rule := def.MonsterDrop
	code := rule.ItemCodename
	if code == "" {
		code = def.CollectItemCodename
	}
	if !monsterDropMatches(rule, monster, rarity) {
		return nil
	}
	if c.Level == nil || *c.Level < int64(rule.MinPlayerLevel) {
		return nil
	}
	held := gatherHeldCount(c, def, rule, code)
	cap := rule.MaxHeld
	if cap == 0 {
		cap = def.CollectCount
	}
	if held >= uint64(cap) {
		return nil
	}
	chance := rule.ChancePercent
	if len(rule.SpeciesChancePercent) > 0 {
		chance = rule.SpeciesChancePercent[slices.Index(rule.MonsterCodenames, monster)]
	}
	first, err := roll()
	if err != nil {
		return nil
	}
	second, err := roll()
	if err != nil || !nativeQuestDropChance(chance, first, second) {
		return nil
	}
	count := uint32(max(1, rule.DropCount))
	if rule.FastDrop {
		count = min(uint32(max(1, fast)), uint32(cap)-uint32(held))
	}
	return []inventory.ItemAmount{{Codename: code, Count: count}}
}

/*
================
gatherHeldCount

How many of a gathering mission's item c holds in the bag: the count
the drop roll's admission and the pickup refusal both read.
================
*/
func gatherHeldCount(c *enterworld.Character, def *Definition, rule *MonsterDropRule, code string) uint64 {
	var held uint64
	for _, item := range c.MissionInventory {
		matches := item.RefObjID == def.CollectItemRefID
		if rule.ItemCodename != "" {
			matches = item.Codename == code
		}
		if matches && inventory.InBag(c, item.Slot) {
			held += uint64(max(1, item.StackCount))
		}
	}
	return held
}

/*
================
GatheringPickupRefused

Whether picking up itemCodename is refused for c: every gathering
mission of c's that asks for the item already holds its count, so the
pickup answers the achieve-condition refusal instead of scooping
past the count the drop roll stops at. A mission whose item counts
past its goal (CountsPastGoal) never refuses and does not hold the
pickup for the others. Held and ceiling read the same bag count and
the same admission ceiling as the drop roll (missionMonsterDrops),
so a drop the kill side may still leave stays pickable.
================
*/
func (rt *Runtime) GatheringPickupRefused(c *enterworld.Character, itemCodename string) bool {
	if c == nil || c.DeletePending || itemCodename == "" {
		return false
	}
	found := false
	for _, record := range c.ActiveQuests {
		def, ok := rt.Defs.ByRefID(record.RefID)
		if ok {
			def, ok = definitionAtStage(def, record.Stage)
		}
		if !ok || def.TimeLimitSeconds > 0 && timedSecondsLeft(record) == 0 || waitingBranch(def, record) {
			continue
		}
		asks, holds := gatheringGoalHolds(c, def, itemCodename)
		if asks && !holds {
			return false
		}
		found = found || asks
	}
	return found
}

/*
================
gatheringGoalHolds

One quest definition's gathering answer for a pickup of
itemCodename: asks whether one of its gathering missions wants the
item and can refuse it, and holds whether every such mission
already holds its count.
================
*/
func gatheringGoalHolds(c *enterworld.Character, def *Definition, itemCodename string) (asks, holds bool) {
	holds = true
	for i := 0; i < missionCount(def); i++ {
		missionAsks, missionHolds := gatheringMissionHolds(c, missionDefinition(def, i), itemCodename)
		if !missionAsks {
			continue
		}
		asks = true
		holds = holds && missionHolds
	}
	return asks, holds
}

/*
================
gatheringMissionHolds

One gathering mission's answer for a pickup: asks whether the
mission gathers itemCodename and can refuse (a past-the-count
mission never does), and holds whether c already holds the count
the drop roll admits to (MaxHeld, else the goal count).
================
*/
func gatheringMissionHolds(c *enterworld.Character, def *Definition, itemCodename string) (asks, holds bool) {
	if def.Objective != ObjectiveCollect || def.MonsterDrop == nil {
		return false, false
	}
	rule := def.MonsterDrop
	code := rule.ItemCodename
	if code == "" {
		code = def.CollectItemCodename
	}
	if code == "" || code != itemCodename || rule.CountsPastGoal {
		return false, false
	}
	ceiling := rule.MaxHeld
	if ceiling == 0 {
		ceiling = def.CollectCount
	}
	return true, gatherHeldCount(c, def, rule, code) >= uint64(ceiling)
}

// The two draws cover 30 bits before reduction to the Lua roll domain.
const (
	questDropDrawBits = 15
	questDropSamples  = 1 << (2 * questDropDrawBits)
	questDropModulus  = 1_000_000
	questDropDrawMask = (1 << questDropDrawBits) - 1
)

/*
================
nativeQuestDropChance

The server joins two 15-bit draws and rounds the normalized sample to float32
before comparison. Zero fails and equality succeeds, including fractional rates.
================
*/
func nativeQuestDropChance(chance float32, first, second uint32) bool {
	value := ((second&questDropDrawMask)<<questDropDrawBits | (first & questDropDrawMask)) % questDropModulus
	return value != 0 && questDropSampleWins(chance, value)
}

/*
================
questDropSampleWins
================
*/
func questDropSampleWins(chance float32, value uint32) bool {
	sample := float32(float64(value) / questDropModulus)
	return float64(chance) >= float64(sample)*100
}

/*
================
QuestDropProbability

Count the accepted nonzero samples in all complete modulo cycles and
the partial cycle at the end of the two-draw source.
================
*/
func QuestDropProbability(chance float32) float64 {
	stop := sort.Search(questDropModulus-1, func(n int) bool {
		return !questDropSampleWins(chance, uint32(n+1))
	})
	wins := (questDropSamples/questDropModulus)*stop +
		min(stop, questDropSamples%questDropModulus-1)
	return float64(wins) / questDropSamples
}
