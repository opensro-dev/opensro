/*
===========================================================================

blessing.go - the fortress blessings (v1.188)

Later-native, not in v1.150 (#4980): the fortress manager sells the
holding guild and its union a timed buff, one list per fortress. The table
is the later server's _RefSiegeBlessBuff, whole; its skill column is kept
as the codename, because an import may renumber the skill. The six skills
are staged by the same switch when the build runs
(scripts/content/fortress_blessing_import.py). Off, the manager refuses
the request as an unknown fortress.

===========================================================================
*/
package fortress

import (
	"os"
	"strings"
)

// EnvFortressBless is the switch the build and the server both read.
const EnvFortressBless = "SRO_FORTRESS_BLESS"

// The six blessing skills.
const (
	blessPhysicalDamage = "SKILL_FORT_BUFF_PHYSICAL_DMG_UP_01"
	blessMagicalDamage  = "SKILL_FORT_BUFF_MAGIC_DMG_UP_01"
	blessAbsorption     = "SKILL_FORT_BUFF_DMG_ABS_01"
	blessSpeed          = "SKILL_FORT_BUFF_SPEEDUP_01"
	blessParry          = "SKILL_FORT_BUFF_EVATION_01"
	blessHit            = "SKILL_FORT_BUFF_HIT_01"
)

// The fortress ids of siegefortress.txt.
const (
	jangan    uint32 = 1
	hotan     uint32 = 3
	bijeokdan uint32 = 6
)

// The two prices the table uses: a battle blessing and a lesser one.
const (
	battleGold   int64  = 700_000
	battlePoints uint32 = 1_800
	lesserGold   int64  = 120_000
	lesserPoints uint32 = 800
)

/*
================
Blessing

One row: the gold is the player's own, the points their guild's.
================
*/
type Blessing struct {
	ID          uint32
	Fortress    uint32
	Skill       string
	Gold        int64
	GuildPoints uint32
}

var blessings = []Blessing{
	{1, jangan, blessPhysicalDamage, battleGold, battlePoints},
	{2, jangan, blessMagicalDamage, battleGold, battlePoints},
	{3, jangan, blessHit, lesserGold, lesserPoints},
	{4, bijeokdan, blessAbsorption, battleGold, battlePoints},
	{5, bijeokdan, blessSpeed, lesserGold, lesserPoints},
	{6, hotan, blessPhysicalDamage, battleGold, battlePoints},
	{7, hotan, blessMagicalDamage, battleGold, battlePoints},
	{8, hotan, blessParry, lesserGold, lesserPoints},
}

/*
================
BlessingEnabled
================
*/
func BlessingEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvFortressBless))) {
	case "1", "on", "true":
		return true
	}
	return false
}

/*
================
BlessingByID
================
*/
func BlessingByID(id uint32) (Blessing, bool) {
	for _, row := range blessings {
		if row.ID == id {
			return row, true
		}
	}
	return Blessing{}, false
}

/*
================
IsBlessingSkill

Whether a skill is any fortress's blessing. A player holds one at a time.
================
*/
func IsBlessingSkill(codename string) bool {
	for _, row := range blessings {
		if row.Skill == codename {
			return true
		}
	}
	return false
}
