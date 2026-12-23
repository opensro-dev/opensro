/*
===========================================================================

socketstones.go - the socket stones' skills in the skill table (#3911)

Port-only, not native to v1.150, behind SRO_SOCKET_ALCHEMY. A filled socket
keeps its skill by id, on or off. With the setting off the table leaves the
stones' rows out, and a skill without a row gives no stats and cannot be
used: every reader stops at once, and the saved stones work again when the
setting returns.

===========================================================================
*/
package enterworld

import (
	"strings"

	"opensro.online/server/internal/domain"
)

// EnvSocketAlchemy names the setting, "on" or "off"; the variant build reads
// it too and stages the stones, their skills and the socket counts.
const EnvSocketAlchemy = "SRO_SOCKET_ALCHEMY"

const (
	// socketStoneSkillPrefix starts the codename of each stone's skill.
	socketStoneSkillPrefix = "SKILL_ITEM_ETC_SOCKET_STONE_"
	// socketStoneKey marks a parse that holds them, apart from one without.
	socketStoneKey = "+socket_stones"

	// Tags only the stones' skills author, in the v1.696 table as in no
	// v1.150 row.
	tagSkillExpRate  = 0x737069   // spi: percent more skill experience
	tagBerserkLonger = 0x68776974 // hwit: a longer Berserk
	tagUseWhileHeld  = 0x6e6d66   // nmf: usable while frozen, asleep or stunned
	tagHealOfMaximum = 0x6e6d68   // nmh: heal's percent is of the maximum HP

	stoneHealWords = 4
)

/*
================
socketAlchemyOn

Startup refuses any other text (alchemy.SocketAlchemyFromEnv).
================
*/
func socketAlchemyOn(value string) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "1", "true", "on":
		return true
	}
	return false
}

/*
================
TextdataSkills.leavesOut
================
*/
func (t *TextdataSkills) leavesOut(codename string) bool {
	return !t.socketStones && strings.HasPrefix(codename, socketStoneSkillPrefix)
}

/*
================
socketStoneParamSpec

How many words each of the stones' own tags carries.
================
*/
func socketStoneParamSpec(tag uint32) (int, bool) {
	switch tag {
	case tagSkillExpRate, tagBerserkLonger:
		return 1, true
	case tagUseWhileHeld, tagHealOfMaximum:
		return 0, true
	}
	return 0, false
}

/*
================
stoneSelfHeal

The healing stone: an instant row whose whole program is a percent of the
maximum HP (heal, nmh). Every other instant heal keeps its own producer.
================
*/
func stoneSelfHeal(fields []string, row *SkillRow) bool {
	if len(fields) != timedBuffFields || fields[0] != "1" || fields[skilldataColActionHandler] != recoveryInstantHandler ||
		row.ChainNext != 0 || row.TargetRequired || !row.Consumption.Pinned || !row.TimingPinned {
		return false
	}
	program, err := CompileSkillProgram(fields)
	if err != nil || program.Len() != 2 || program.Instruction(1).Tag != tagHealOfMaximum {
		return false
	}
	heal := program.Instruction(0)
	return heal.Tag == recoveryTagHeal && heal.Count == stoneHealWords &&
		heal.Arguments[1] != 0 && heal.Arguments[1] <= 100 &&
		heal.Arguments[0] == 0 && heal.Arguments[2] == 0 && heal.Arguments[3] == 0
}

/*
================
HighestLentPassive

The highest value read finds among the passives the worn stones lend, once:
two stones of one kind do not add up.
================
*/
func HighestLentPassive(c *domain.Character, skills SkillDataSource, read func(SkillPassiveParameters) uint32) uint32 {
	highest := uint32(0)
	if skills == nil {
		return highest
	}
	for _, id := range domain.SkillsWithSockets(c)[len(c.Skills):] {
		if row, ok := skills.SkillByID(id); ok {
			highest = max(highest, read(row.PassiveParameters))
		}
	}
	return highest
}
