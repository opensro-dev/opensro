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
	tagBlockReturn   = 0x626c6472 // bldr: returns part of the damage a block stopped
	tagFreeSpell     = 0x6d7372   // msr: a chance that the next spell costs no MP

	stoneHealWords = 4
	// stoneKnockbackBlocks: kb, efr, att.
	stoneKnockbackBlocks = 3
	// blockReturnAlways: bldr authors no chance and its text names none.
	blockReturnAlways = 100
	// freeSpellWhole is msr's second word on every stone: the whole MP cost.
	freeSpellWhole = 100
)

/*
================
SocketStonePublication

One stone as the world-entry blob lists it. An item's body names a socket's
stone by id and level alone, and the viewer of someone's item need not have
met that stone, so the list gives the id its name, icon and skills.
================
*/
type SocketStonePublication struct {
	RefObjID uint32   `json:"refObjId"`
	Name     string   `json:"name"`
	Icon     string   `json:"icon,omitempty"`
	Skills   []uint32 `json:"skills"`
}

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
	case tagFreeSpell:
		return 2, true
	case tagBlockReturn:
		return 3, true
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
stoneKnockbackArea

The knockback stone: kb, a caster-centred efr of hostile characters and an att
that deals nothing, on a used skill whose one target is an enemy player. Any
other row stays refused.
================
*/
func stoneKnockbackArea(fields []string, row SkillRow) (SkillOffensiveArea, bool) {
	if len(fields) != timedBuffFields || !strings.HasPrefix(fields[skilldataColCodename], socketStoneSkillPrefix) ||
		fields[0] != "1" || fields[8] != "1" || fields[9] != "0" || fields[21] != "0" || fields[68] != "0" ||
		row.ChainNext != 0 || !row.TargetRequired || !row.Consumption.Pinned || !row.TimingPinned {
		return SkillOffensiveArea{}, false
	}
	enemyPlayer := SkillTargets{Present: true, Required: true, Animal: true, EnemyP: true}
	push := row.Knockback
	if row.Targets != enemyPlayer || !push.Present || push.Chance == 0 || push.Chance > 100 || push.Distance == 0 {
		return SkillOffensiveArea{}, false
	}
	program, err := CompileSkillProgram(fields)
	if err != nil || program.Len() != stoneKnockbackBlocks {
		return SkillOffensiveArea{}, false
	}
	efr, att := program.Instruction(1), program.Instruction(2)
	a := efr.Arguments
	harmless := att.Arguments[0] == 0 && att.Arguments[1] == 0 && att.Arguments[2] == 0 && att.Arguments[3] == 0
	if program.Instruction(0).Tag != tagKnockback || efr.Tag != tagEfr || att.Tag != uint32(skillAttackTag) || !harmless ||
		a[0] != 1 || a[1] != 1 || a[2] == 0 || a[2] > 0xffff || a[3] == 0 || a[3] > 255 || a[4] != 0 || a[5] != statusCastPlayers {
		return SkillOffensiveArea{}, false
	}
	return SkillOffensiveArea{Shape: 1, Radius: a[2], MaxTargets: uint8(a[3]), Select: statusCastPlayers}, true
}

/*
================
admitStoneKnockback

One zero-damage record per victim, as a status cast has, which carries only
the displacement roll. The row has no range of its own and its text names the
wearer's surroundings, so the selected enemy must stand inside the area. It
must be a player: the area filter never sees the selected target.
================
*/
func admitStoneKnockback(row *SkillRow, area SkillOffensiveArea) {
	row.StatusCast = true
	row.Targets.PlayerOnly = true
	row.OffensiveArea = area
	row.ActionRange = float64(area.Radius)
	row.Attack = SkillAttack{ImpactCount: 1}
	row.OffensiveStagePinned = true
	row.DirectOffensePinned = true
}

/*
================
parseBlockReturn

bldr {physical %, magical %, range}: dmgr's words without its chance.
Inferred from the values (35, 35, 100 up to 65, 65, 100): v1.150 has no bldr,
and each dmgr passive ends in the same range 100.
================
*/
func parseBlockReturn(op SkillInstruction) (SkillDamageReturn, bool) {
	if op.Count != 3 || op.Arguments[2] == 0 || op.Arguments[0] == 0 && op.Arguments[1] == 0 {
		return SkillDamageReturn{}, false
	}
	return SkillDamageReturn{Present: true, Chance: blockReturnAlways, Physical: op.Arguments[0],
		Magical: op.Arguments[1], Range: op.Arguments[2]}, true
}

/*
================
parseStruckStatus

abnb {range} on a stone's passive row: Scream Mask's word, with the wearer as
both the caster and the masked member. No other passive may author it.
================
*/
func parseStruckStatus(fields []string, op SkillInstruction) (SkillStruckStatus, bool) {
	level, ok := textdataInt(fields[skilldataColLevel])
	if !strings.HasPrefix(fields[skilldataColCodename], socketStoneSkillPrefix) || !ok || level <= 0 || level > 255 || op.Count != 1 || op.Arguments[0] == 0 {
		return SkillStruckStatus{}, false
	}
	return SkillStruckStatus{Range: op.Arguments[0], Level: uint32(level)}, true
}

/*
================
HighestLentPassive

The highest value read finds among the passives the worn stones lend, once:
two stones of one kind do not add up.
================
*/
func HighestLentPassive(c *domain.Character, skills SkillDataSource, read func(SkillPassiveParameters) uint32) uint32 {
	highest, _ := HighestLentSkill(c, skills, read)
	return highest
}

/*
================
HighestLentSkill

HighestLentPassive with the skill that lends it.
================
*/
func HighestLentSkill(c *domain.Character, skills SkillDataSource, read func(SkillPassiveParameters) uint32) (uint32, uint32) {
	highest, skill := uint32(0), uint32(0)
	if skills == nil {
		return highest, skill
	}
	for _, id := range domain.SkillsWithSockets(c)[len(c.Skills):] {
		row, ok := skills.SkillByID(id)
		if !ok {
			continue
		}
		if value := read(row.PassiveParameters); value > highest {
			highest, skill = value, id
		}
	}
	return highest, skill
}
