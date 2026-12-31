/*
===========================================================================
flagwar_roles.go - Role equipment and skill loadouts
===========================================================================
*/
package action

import (
	"fmt"
	"slices"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

// Roles cycle independently for each side, so even a short fill has support.
type flagWarRole struct {
	model, weapon                  string
	mastery                        uint32
	attack, alternate, third, aura string
}

var flagWarRoles = [...]flagWarRole{
	{"CHAR_EU_WOMAN_NOBLE", "HARP", 517, "BARD_BATTLAA_DAMAGE", "BARD_BATTLAA_EXPLOSION", "", "BARD_BATTLAA_GUARD_A"},
	{"CHAR_CH_MAN_FIGHTER", "BLADE", 257, "SWORD_SMASH", "SWORD_GEOMGI", "SWORD_KNOCKDOWN", "FIRE_GONGUP"},
	{"CHAR_EU_MAN_PRIEST", "STAFF", 518, "CLERIC_BATTLEA_CROSS", "CLERIC_BATTLEA_OVERHEAL", "", "CLERIC_RECOVERYA_GROUP"},
	{"CHAR_CH_WOMAN_FIGHTER", "TBLADE", 258, "SPEAR_PIERCE", "SPEAR_STUN", "SPEAR_SHOOT", "FIRE_GONGUP"},
	{"CHAR_EU_WOMAN_WITCH", "TSTAFF", 514, "WIZARD_FIREA_POINT", "WIZARD_COLDA_POINT", "WIZARD_COLDA_AREA", "WIZARD_EARTHA_GUARD"},
	{"CHAR_CH_MAN_ADVENTURER", "BOW", 259, "BOW_CRITICAL", "BOW_PIERCE", "BOW_POWER", "FIRE_GONGUP"},
	{"CHAR_EU_MAN_NECROMENCER", "TSTAFF", 514, "WIZARD_COLDA_POINT", "WIZARD_EARTHA_AREA", "WIZARD_EARTHA_POINT", "WIZARD_EARTHA_GUARD"},
	{"CHAR_CH_WOMAN_ASSASSIN", "BLADE", 257, "SWORD_GEOMGI", "SWORD_SMASH", "SWORD_KNOCKDOWN", "FIRE_GONGUP"},
}

type flagWarSpell struct {
	id       uint32
	cooldown int64
	next     int64
}

/*
================
flagWarMastery
================
*/
func flagWarMastery(c *domain.Character, id uint32, level int64) bool {
	for _, m := range c.Masteries {
		if m.ID == id && m.Level >= level {
			return true
		}
	}
	return false
}

/*
================
flagWarSpellFor

Pick the highest usable rank from the shipped books, respecting both mastery slots.
================
*/
func flagWarSpellFor(data enterworld.SkillDataSource, c *domain.Character, role flagWarRole, code string) flagWarSpell {
	catalog, ok := data.(enterworld.SkillCodenameSource)
	if !ok || code == "" {
		return flagWarSpell{}
	}
	prefix := "SKILL_" + role.model[5:7] + "_" + code
	books := []string{""}
	if !strings.HasSuffix(prefix, "_A") {
		books = []string{"_A", "_B", "_C", "_D", "_E"}
	}
	var best enterworld.SkillRow
	for _, book := range books {
		best = flagWarBookRank(data, catalog, c, prefix+book, best)
	}
	if best.ID == 0 {
		return flagWarSpell{}
	}
	if !slices.Contains(c.Skills, best.ID) {
		c.Skills = append(c.Skills, best.ID)
	}
	return flagWarSpell{id: best.ID, cooldown: int64(best.CoolTimeMs)}
}

/*
================
trainFlagWarBot

Build a fresh loadout. Use ordinary +5 gear regardless of the human loadout.
================
*/
func (rt *Runtime) trainFlagWarBot(c *domain.Character, bot *flagWarBot, ordinal int) {
	role := flagWarRoles[ordinal%len(flagWarRoles)]
	race, gender, armor, key := "CH", "M", "HEAVY", enterworld.RaceKeyChina
	raceIndex, sex := int64(1), int64(0)
	level := *c.Level
	str, intel := 20+4*(level-1), 20+level-1
	if strings.HasPrefix(role.model, "CHAR_EU_") {
		race, armor, key, raceIndex = "EU", "CLOTHES", enterworld.RaceKeyEurope, 0
		str, intel = intel, str
	}
	if strings.Contains(role.model, "_WOMAN_") {
		gender, sex = "W", 1
	}
	c.ModelCodename, c.RaceIndex, c.Gender = role.model, &raceIndex, &sex
	c.Strength, c.Intellect = &str, &intel
	c.Masteries = domain.DefaultMasteries(key)
	for i, m := range c.Masteries {
		if m.ID == role.mastery || (race == "CH" && m.ID == 275) {
			c.Masteries[i].Level = level
		}
	}
	data := rt.deps.SkillData()
	if data != nil {
		c.Skills, _ = enterworld.DefaultSkillSeeder(data)(key, nil)
		flagWarAttacks(data, c, bot, role)
		if race == "CH" {
			bot.imbue = flagWarSpellFor(data, c, role, "FIRE_GIGONGTA").id
		}
		if role.weapon == "HARP" {
			// Vibration passively boosts music damage and stays out of the rotation.
			flagWarSpellFor(data, c, role, "BARD_MUSICP_ATTPOINT_A")
		}
		bot.partyAura = role.weapon == "STAFF" || role.weapon == "HARP"
		bot.aura = flagWarSpellFor(data, c, role, role.aura)
	}
	items := rt.deps.ItemReferences()
	if items == nil {
		return
	}
	equip := func(slot int64, kind, part string) {
		for degree := min(int64(11), level/10+1); degree >= 1; degree-- {
			code := fmt.Sprintf("ITEM_%s_%s_%02d%s_C", race, kind, degree, part)
			ref, ok := items.ItemRefByCodename(code)
			if !ok || !flagWarCanEquip(ref, level) {
				continue
			}
			c.MissionInventory = append(c.MissionInventory, domain.InventoryRow{Slot: slot, RefObjID: ref.RefObjID, Codename: code, TypeFlags: ref.TypeFlags(), Plus: 5, Durability: max(ref.MaxDurability, 1), StackCount: 1, VarianceBits: "0"})
			return
		}
	}
	for i, part := range []string{"HA", "BA", "SA", "AA", "LA", "FA"} {
		equip(int64(i), gender+"_"+armor, "_"+part)
	}
	equip(6, role.weapon, "")
	switch role.weapon {
	case "STAFF", "BLADE":
		equip(7, "SHIELD", "")
	case "BOW":
		if ref, ok := items.ItemRefByCodename("ITEM_ETC_AMMO_ARROW_01"); ok {
			c.MissionInventory = append(c.MissionInventory, domain.InventoryRow{Slot: 7, RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: 10000})
		}
	}
	for i, kind := range []string{"EARRING", "NECKLACE", "RING", "RING"} {
		equip(int64(i+9), kind, "")
	}
}

/*
================
flagWarBookRank
================
*/
func flagWarBookRank(data enterworld.SkillDataSource, catalog enterworld.SkillCodenameSource, c *domain.Character, prefix string, best enterworld.SkillRow) enterworld.SkillRow {
	for rank := 1; rank <= 99; rank++ {
		row, found := catalog.SkillByCodename(fmt.Sprintf("%s_%02d", prefix, rank))
		if !found {
			break
		}
		if row.ChainSub || row.PositionEffect.Pinned || (!row.PassiveParameters.Pinned && !SkillPressHandled(data, row)) {
			continue
		}
		if flagWarMeetsMasteries(c, row) && (best.ID == 0 || row.Masteries[0].Level >= best.Masteries[0].Level) {
			best = row
		}
	}
	return best
}

/*
================
flagWarMeetsMasteries
================
*/
func flagWarMeetsMasteries(c *domain.Character, row enterworld.SkillRow) bool {
	for _, req := range row.Masteries {
		if req.Level > 0 && !flagWarMastery(c, req.ID, req.Level) {
			return false
		}
	}
	return true
}

/*
================
flagWarAttacks
================
*/
func flagWarAttacks(data enterworld.SkillDataSource, c *domain.Character, bot *flagWarBot, role flagWarRole) {
	// Rotate the full-strength books first. Retain a cheaper first
	// book for sustained fights when the stronger ranks are unavailable.
	reserve := role.attack + "_A"
	if role.weapon == "TSTAFF" {
		reserve = "WIZARD_COLDA_POINT_A"
	}
	for _, code := range []string{role.attack, role.alternate, role.third, reserve} {
		if code == "" {
			continue
		}
		spell := flagWarSpellFor(data, c, role, code)
		if spell.id == 0 {
			continue
		}
		if slices.ContainsFunc(bot.attacks, func(known flagWarSpell) bool { return known.id == spell.id }) {
			continue
		}
		bot.attacks = append(bot.attacks, spell)
	}
}

/*
================
flagWarCanEquip
================
*/
func flagWarCanEquip(ref *enterworld.ItemRef, level int64) bool {
	for i, t := range ref.ReqQuadTypes {
		if t == 1 && ref.ReqQuadValues[i] > level {
			return false
		}
	}
	return true
}
