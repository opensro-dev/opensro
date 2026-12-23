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

import "strings"

// EnvSocketAlchemy names the setting, "on" or "off"; the variant build reads
// it too and stages the stones, their skills and the socket counts.
const EnvSocketAlchemy = "SRO_SOCKET_ALCHEMY"

const (
	// socketStoneSkillPrefix starts the codename of each stone's skill.
	socketStoneSkillPrefix = "SKILL_ITEM_ETC_SOCKET_STONE_"
	// socketStoneKey marks a parse that holds them, apart from one without.
	socketStoneKey = "+socket_stones"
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
