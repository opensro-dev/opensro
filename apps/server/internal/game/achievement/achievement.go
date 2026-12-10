/*
===========================================================================

achievement.go - the later client's achievement tables (#3502, #6176):
what each achievement asks for, when it unlocks, and which title
completing it grants

Later-native, not port-only: the achievement system is the later
client's own (build 1696), so it ships as the default with no switch
(the owner's later-native rule). achievements.txt
(scripts/content/achievement_import.py, cut from that client's
Media.pk2) carries the in-service rows of the client's reference
tables (parse.go reads them).

The rules come from the iSRO-R shard's own procedures
(research/notes/achievements-native-evidence-2026-12-10.md):

  - An achievement unlocks once the character's level reaches its
    UnlockLevel, inside its StartDate..EndDate window
    (_Achievement_AddNewChar, _Achievement_CharLevelUP).
  - A condition is done once its count reaches its CompleteCount; the
    achievement completes when every condition is done
    (_Achievement_PlayingData).
  - Only rows in service count: the cut leaves the rest out, so the
    Japan-only rows and the out-of-service conditions of a served
    achievement never reach the server.

The condition kinds are named by the v1.696 client's own strings
(UIIT_STT_ACHIEVE_TYPE_xx, read by the client title window at E2EF20).

InitAchievements is the one load, at wiring time beside the title
table; a missing file leaves every achievement unknown and nothing
advances, as a native lookup miss does.

===========================================================================
*/
package achievement

import (
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"
)

// achievementsFile is the generated table's name in the server textdata root.
const achievementsFile = "achievements.txt"

// The condition kinds (UIIT_STT_ACHIEVE_TYPE_xx in the v1.696 client).
const (
	KindGoldGain         = 0  // Acquire %s gold
	KindGoldUse          = 1  // Spend %s gold
	KindItemGainCode     = 3  // Acquire %s (x%d), one item
	KindItemGainType     = 4  // Acquire %s (x%d), an item type
	KindItemUseCode      = 5  // Use %s (x%d), one item
	KindItemUseType      = 6  // Use %s (x%d), an item type
	KindItemEquip        = 7  // Equip %s
	KindCharLevel        = 8  // Achieve %d (character level)
	KindJobLevel         = 9  // Achieve %d (job level)
	KindMonsterKill      = 10 // Slay %s (x%d), one monster
	KindMonsterRarity    = 11 // Slay %s (x%d), a rarity
	KindWinBattleArena   = 17 // Win %d Battle Arena matches
	KindWinStyria        = 19 // Win %d Styria Clash matches
	KindWinFortress      = 20 // Win %d Fortress War matches
	KindConsignmentTrade = 21 // consignment trades (a later job system)
	KindTargetTrade      = 22 // target trades (a later job system)
)

// An item type detail packs TypeID1-4, TypeID1 in the highest byte;
// 255 matches any value (RefAchievementConditionItem).
const (
	itemTypeBits     = 8
	itemTypeMask     = 0xFF
	itemTypeWildcard = 0xFF
	itemTypeFields   = 4
)

// trackedKinds are the kinds a v1.150 world can produce, each with a
// source in action/achievement_sources.go. 21 and 22 count trades of
// a later job system (_Invest_ConsignmentTrade, the target trade) that
// v1.150 does not have; 3, 4, 5, 7, 9 and 11 have no in-service row.
var trackedKinds = map[uint32]bool{
	KindGoldGain:       true,
	KindGoldUse:        true,
	KindItemUseType:    true,
	KindCharLevel:      true,
	KindMonsterKill:    true,
	KindWinBattleArena: true,
	KindWinStyria:      true,
	KindWinFortress:    true,
}

/*
================
Achievement

One in-service row of the later client's RefAchievement: its unlock
level, its category (the title categories: 0 general, 2 unique, 3
matches, 4 event), its window in Unix seconds and its English name.
================
*/
type Achievement struct {
	ID          uint32
	Codename    string
	Name        string
	UnlockLevel uint32
	Category    uint8
	StartUnix   int64
	EndUnix     int64
}

/*
================
Condition

One in-service row of RefAchievementCondition with the detail its
kind reads: the monster's object id, the item's object id, the packed
item type or the level; zero while the kind reads none. Label is the
English name its window line prints (the monster, the item type),
empty for a kind that names none.
================
*/
type Condition struct {
	ID        uint32
	AchieveID uint32
	Kind      uint32
	Required  uint32
	Detail    uint32
	Label     string
}

// tables is the loaded achievement set, replaced whole by
// InitAchievements before gameplay starts and read-only after (the
// title table's shape).
type tables struct {
	achievements map[uint32]Achievement
	order        []uint32
	byKind       map[uint32][]Condition
	byMonster    map[uint32][]Condition
	conditionsOf map[uint32][]Condition
	rewardsOf    map[uint32][]uint32
}

// loaded is the table set InitAchievements last installed.
var loaded tables

/*
================
InitAchievements

Loads achievements.txt from the server textdata root. A missing file
is not an error: the generated table is cut on the maintainer's
machine, and without it no achievement is known and nothing advances.
A present file must parse whole.
================
*/
func InitAchievements(textdataDir string) error {
	data, err := os.ReadFile(filepath.Join(textdataDir, achievementsFile))
	if os.IsNotExist(err) {
		log.Printf("achievements: no %s; no achievement advances", achievementsFile)
		loaded = tables{}
		return nil
	}
	if err != nil {
		return fmt.Errorf("achievements: %w", err)
	}
	parsed, err := ParseAchievements(data)
	if err != nil {
		return fmt.Errorf("achievements: %w", err)
	}
	loaded = parsed
	return nil
}

/*
================
index

Builds the lookups a parsed set answers from: the ids in order, and
the conditions by kind and by monster.
================
*/
func (t *tables) index() {
	for id := range t.achievements {
		t.order = append(t.order, id)
	}
	sort.Slice(t.order, func(i, j int) bool { return t.order[i] < t.order[j] })
	for _, id := range t.order {
		for _, condition := range t.conditionsOf[id] {
			t.byKind[condition.Kind] = append(t.byKind[condition.Kind], condition)
			if condition.Kind == KindMonsterKill {
				t.byMonster[condition.Detail] = append(t.byMonster[condition.Detail], condition)
			}
		}
	}
}

/*
================
Known

Whether the table carries an achievement id at all.
================
*/
func Known(achieveID uint32) bool {
	_, ok := loaded.achievements[achieveID]
	return ok
}

/*
================
Get

One achievement's row; false while the table does not carry it.
================
*/
func Get(achieveID uint32) (Achievement, bool) {
	row, ok := loaded.achievements[achieveID]
	return row, ok
}

/*
================
All

Every achievement the table carries, in id order.
================
*/
func All() []Achievement {
	rows := make([]Achievement, 0, len(loaded.order))
	for _, id := range loaded.order {
		rows = append(rows, loaded.achievements[id])
	}
	return rows
}

/*
================
ConditionsOfKind

Every condition of one kind, in achievement then table order; nil
while the table carries none.
================
*/
func ConditionsOfKind(kind uint32) []Condition {
	return loaded.byKind[kind]
}

/*
================
ConditionsForMonster

The kill conditions one monster's death advances, in table order;
nil while the table carries none for it.
================
*/
func ConditionsForMonster(refObjID uint32) []Condition {
	return loaded.byMonster[refObjID]
}

/*
================
ConditionsOf

Every condition of an achievement, in table order; all of them must
reach their required value to complete it.
================
*/
func ConditionsOf(achieveID uint32) []Condition {
	return loaded.conditionsOf[achieveID]
}

/*
================
RewardsOf

The title ids completing an achievement grants, in table order;
nil while it grants none.
================
*/
func RewardsOf(achieveID uint32) []uint32 {
	return loaded.rewardsOf[achieveID]
}

/*
================
Tracked

Whether this server advances the kind: an achievement with a kind it
does not track can never complete here, and its window row reads
unavailable.
================
*/
func Tracked(kind uint32) bool {
	return trackedKinds[kind]
}

/*
================
Advanceable

Whether every condition of the achievement is of a tracked kind.
================
*/
func Advanceable(achieveID uint32) bool {
	conditions := loaded.conditionsOf[achieveID]
	if len(conditions) == 0 {
		return false
	}
	for _, condition := range conditions {
		if !trackedKinds[condition.Kind] {
			return false
		}
	}
	return true
}

/*
================
Unlocked

Whether a character of the given level may advance the achievement
at nowUnix: its level reached the unlock level and the window is
open (_Achievement_ManageAchievement).
================
*/
func (a Achievement) Unlocked(level int64, nowUnix int64) bool {
	if level < int64(a.UnlockLevel) {
		return false
	}
	return nowUnix >= a.StartUnix && nowUnix <= a.EndUnix
}

/*
================
ItemTypeMatches

Whether an item of TypeID1-4 matches a packed item type detail, each
255 byte matching any value.
================
*/
func ItemTypeMatches(detail uint32, typeIDs [itemTypeFields]uint8) bool {
	for i := 0; i < itemTypeFields; i++ {
		shift := uint((itemTypeFields - 1 - i) * itemTypeBits)
		want := (detail >> shift) & itemTypeMask
		if want != itemTypeWildcard && want != uint32(typeIDs[i]) {
			return false
		}
	}
	return true
}
