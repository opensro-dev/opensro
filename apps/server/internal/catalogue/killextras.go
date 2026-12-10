/*
===========================================================================

killextras.go - the drops a kill adds outside its loot tables

Port-only rules the loot planner appends after admission and the drop cap
(monsterloot.go planMonsterKillLoot), or pays into the bag beside the
loot (nasrun_drops.go), so neither the level gap nor the per-kill cap can
take them:

  - earn: the wave 1 drop rows (SRO_EARN_DROP_ROWS, earn_drops.go), on
    the ground for the loot owner;
  - lucky: a unique's lucky drops (SRO_NASRUN_UNIQUE_DROPS, with the
    Gacha Card under SRO_GACHA_EARN_SOURCES), in the bag of each
    contributor within the level band;
  - tomb-key: the Ch'in Tomb treasure box keys (SRO_TOMB_TREASURE_BOXES,
    tombbox.go), on the ground for the loot owner.

Each spawn form lists its own: a champion's earn row is not the normal
form's, and a party monster rolls the keys eight times as often. The
chances come from the same functions the planner rolls with, so a page
cannot promise a drop the server does not pay. The timed events' drops
(Halloween's and So-Ok's boxes) are events.json's: their windows decide.

===========================================================================
*/
package catalogue

import (
	"os"
	"strings"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/game/tombbox"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/temple"
)

// The published sources of a kill extra.
const (
	extraSourceEarn    = "earn"
	extraSourceLucky   = "lucky"
	extraSourceTombKey = "tomb-key"
	extraSourceEvent   = "event"
)

// templeSpeciesPrefix names the Forgotten World's own species (monster
// admitTemple): a unique of it is the band's boss.
const templeSpeciesPrefix = "MOB_GOD_"

var killExtraSourceEnum = []string{extraSourceEarn, extraSourceLucky, extraSourceTombKey, extraSourceEvent}

/*
================
KillExtra

One drop a kill of the form adds outside its loot tables.
================
*/
type KillExtra struct {
	ItemID    uint32  `json:"itemId"`
	AltItemID uint32  `json:"altItemId,omitempty" doc:"The other sex's row of the same drop: a contributor receives the row that fits their character (the Devil's Spirit)."`
	Chance    float64 `json:"chance" doc:"The chance per kill, outside the level gap and the drop cap."`
	Source    string  `json:"source" enum:"killExtraSource" doc:"earn: a wave 1 drop row (droptables earnRows), on the ground for the loot owner. lucky: a unique's lucky drop, put in the bag of every contributor within the level band, each rolling for themself. tomb-key: a Ch'in Tomb treasure box key, on the ground for the loot owner. event: the drop of the event the monster belongs to (its event)."`
	// CountMin and CountMax bound how many of the item one drop holds.
	CountMin int `json:"countMin,omitempty" doc:"The fewest of the item one drop holds; absent: one."`
	CountMax int `json:"countMax,omitempty" doc:"The most of the item one drop holds; absent: one."`
	// Helpers says every character who damaged the monster gets their
	// own, not only the loot owner.
	Helpers bool `json:"helpers,omitempty" doc:"Every character who damaged the monster gets their own (each rolling for themself), not only the loot owner."`
	// LevelBand is how many levels above the monster a helper may stand
	// and still roll (nasrun.TokenLevelBand).
	LevelBand int `json:"levelBand,omitempty" doc:"A helper more than this many levels above the monster rolls nothing. Absent: no band."`
	// DailyCap bounds the item per account per day (04:00 UTC reset).
	DailyCap int `json:"dailyCap,omitempty" doc:"How many of the item one account may get per day; the day resets at 04:00 UTC. Absent: no cap."`
	// LevelGap says the extra joins the planned list and passes the
	// level-gap admission with it (a White Knight's flakes,
	// winterKnightFlakes); every other extra is paid past it.
	LevelGap bool `json:"levelGap,omitempty" doc:"The extra joins the kill's planned drops and passes the level-gap admission with them (droptables levelGap), unless the unique gap exemption covers the monster. Absent: every looter gets it whatever the gap."`
}

/*
================
KillExtraRules

The switches the extras follow, read once per export.
================
*/
type KillExtraRules struct {
	EarnRows   bool
	Lucky      bool
	LuckyCards bool
	TombKeys   bool
}

/*
================
KillExtraRulesFromEnv

The switches as the GameWorld wires them (wiring_gameplay.go).
================
*/
func KillExtraRulesFromEnv() KillExtraRules {
	return KillExtraRules{
		EarnRows:   action.EarnDropRowsFromEnv(),
		Lucky:      nasrun.UniqueDropsEnabled(os.Getenv),
		LuckyCards: action.GachaEarnSourcesFromEnv(),
		TombKeys:   tombbox.Enabled(os.Getenv(tombbox.Env)),
	}
}

/*
================
killExtras

One spawn form's extras: the grade byte (party flag included) is the
rarity the planner reads.
================
*/
func killExtras(ref monster.MonsterRef, grade uint8, rules KillExtraRules, itemID func(string) uint32) []KillExtra {
	var out []KillExtra
	if rules.EarnRows {
		for _, drop := range action.EarnDropsFor(ref.BaseCodename(), ref.Level, grade, fgwBandTop(ref)) {
			out = appendExtra(out, KillExtra{ItemID: itemID(drop.Codename), Chance: drop.Chance, Source: extraSourceEarn})
		}
	}
	if rules.Lucky && monster.RarityIsUnique(grade) {
		for _, drop := range action.UniqueLuckyDrops(ref.BaseCodename(), rules.LuckyCards) {
			extra := KillExtra{ItemID: itemID(drop.Codename), Chance: drop.Chance, Source: extraSourceLucky,
				Helpers: true, LevelBand: nasrun.TokenLevelBand}
			if drop.Alt != "" {
				extra.AltItemID = itemID(drop.Alt)
			}
			out = appendExtra(out, extra)
		}
	}
	if rules.TombKeys && tombbox.IsTombMonster(ref.Codename) {
		for _, box := range tombbox.Boxes {
			chance := tombbox.KeyChancePerKill(box, grade&gradeParty != 0)
			out = appendExtra(out, KillExtra{ItemID: itemID(box.Key), Chance: chance, Source: extraSourceTombKey})
		}
	}
	return out
}

/*
================
appendExtra

Adds an extra whose item the tree holds: the planner drops nothing for
a codename the item tree lacks (the runes before the Styria import).
================
*/
func appendExtra(out []KillExtra, extra KillExtra) []KillExtra {
	if extra.ItemID == 0 || extra.Chance <= 0 {
		return out
	}
	return append(out, extra)
}

/*
================
fgwBandTop

The top level of the Forgotten World band a temple species stands in,
0 for every other monster. The planner reads the band off the looter's
world (classifyEarnKill); a temple species is placed only in its own
band's worlds, so its level names the same band.
================
*/
func fgwBandTop(ref monster.MonsterRef) int {
	if !strings.HasPrefix(ref.Codename, templeSpeciesPrefix) {
		return 0
	}
	top, _ := temple.BandTopOfLevel(int(ref.Level))
	return top
}
