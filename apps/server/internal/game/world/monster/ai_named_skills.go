/*
===========================================================================

ai_named_skills.go - the boss skills the AI table binds by name

The Forgotten World bosses' skills are not v1.150's. The game data gives
them their numbers when it is built, and an import that comes earlier moves
them all. A number written into the table stayed behind once: the bosses
then kept their heaviest attack in the ordinary draw and called no helpers.

So the table names these skills, and the monsters' own load finds each
number in the same data. A boss carries its rows with it (MonsterRef.Boss),
so its copies in the arena or from a GM have them too.

===========================================================================
*/

package monster

import (
	"fmt"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
)

const (
	// aiSkillByName stands in the table's skill column for these rows.
	aiSkillByName = "name"
	// A boss MOB_X_A1 owns the skills MSKILL_X_A1_ATTACKnn.
	bossCodenamePrefix  = "MOB_"
	skillCodenamePrefix = "MSKILL_"
	skillAttackMarker   = "_ATTACK"
	// skilldata: service, number, group, codename, then the rest.
	skillRowHead       = 5
	skillRowIDColumn   = 1
	skillRowCodeColumn = 3
	skillShardsPattern = "skilldata_*.txt"
)

/*
================
BossSkills

The AI-table rows of one boss, with the numbers its own data gives the
skills. Shared by every copy of the boss's reference and never changed.
================
*/
type BossSkills struct {
	Timers [MaxConditionalTimers]ConditionalSkill
	Health [8]ConditionalSkill
}

// The tactics that names each such skill.
var aiNamedSkills = loadAINamedSkills(aiSkillsTSV)

/*
================
loadAINamedSkills

loadAISkillBindings has checked the rows; here each skill must belong to one
tactics, or a boss could not know which rows are its own.
================
*/
func loadAINamedSkills(text string) map[string]uint32 {
	named := map[string]uint32{}
	for lineNumber, line := range strings.Split(text, "\n") {
		columns := strings.Split(strings.TrimSpace(line), "\t")
		if strings.HasPrefix(line, "#") || len(columns) < 3 || columns[1] != aiSkillByName {
			continue
		}
		if _, twice := named[columns[2]]; twice {
			panic(fmt.Sprintf("ai skill line %d: %s is named twice", lineNumber+1, columns[2]))
		}
		named[columns[2]] = uint32(mustEvidenceUint(columns[0], 32, lineNumber))
	}
	return named
}

/*
================
skillShardPaths
================
*/
func skillShardPaths(textdataDir string) []string {
	paths, err := filepath.Glob(filepath.Join(textdataDir, skillShardsPattern))
	if err != nil {
		return nil
	}
	sort.Strings(paths)
	return paths
}

/*
================
namedSkillNumbers

The numbers this data gives the named skills. Only the head of each line is
split: a skill row has hundreds of columns and two are needed.
================
*/
func namedSkillNumbers(paths []string) map[uint32]string {
	names := map[uint32]string{}
	for _, path := range paths {
		for line := range strings.Lines(readTextdata(path)) {
			columns := strings.SplitN(line, "\t", skillRowHead)
			if len(columns) < skillRowHead || aiNamedSkills[columns[skillRowCodeColumn]] == 0 {
				continue
			}
			if id, err := strconv.ParseUint(columns[skillRowIDColumn], 10, 32); err == nil {
				names[uint32(id)] = columns[skillRowCodeColumn]
			}
		}
	}
	return names
}

/*
================
BindBossSkills

Gives the monster the rows of the named skills it carries. names holds the
number of each named skill.
================
*/
func BindBossSkills(ref *MonsterRef, names map[uint32]string) {
	carried, tacticsID := map[string]uint32{}, uint32(0)
	for _, skill := range ref.DefaultSkillIDs {
		if name := names[skill]; name != "" {
			carried[name], tacticsID = skill, aiNamedSkills[name]
		}
	}
	if tacticsID == 0 {
		return
	}
	boss := &BossSkills{Timers: nestConditionalTimers(tacticsID), Health: nestConditionalSkills(tacticsID)}
	for i := range boss.Timers {
		boss.Timers[i].SkillID = carried[boss.Timers[i].Codename]
	}
	for i := range boss.Health {
		boss.Health[i].SkillID = carried[boss.Health[i].Codename]
	}
	ref.Boss = boss
}

/*
================
bindBossSkills

Every boss of this data. One that is here without a skill the table names
for it means the table and the data do not fit, and the boss would fight
wrongly without a word: refuse.
================
*/
func bindBossSkills(refs map[uint32]MonsterRef, names map[uint32]string) {
	bosses := map[string]*MonsterRef{}
	for id, ref := range refs {
		BindBossSkills(&ref, names)
		refs[id] = ref
		bosses[ref.Codename] = &ref
	}
	for skill := range aiNamedSkills {
		owner, _, _ := strings.Cut(strings.TrimPrefix(skill, skillCodenamePrefix), skillAttackMarker)
		if boss := bosses[bossCodenamePrefix+owner]; boss != nil && !boss.Boss.binds(skill) {
			panic(fmt.Sprintf("ai skill table: %s does not carry its skill %s", boss.Codename, skill))
		}
	}
}

/*
================
BossSkills.binds
================
*/
func (boss *BossSkills) binds(codename string) bool {
	bound := func(row ConditionalSkill) bool { return row.Codename == codename && row.SkillID != 0 }
	return boss != nil && (slices.ContainsFunc(boss.Timers[:], bound) || slices.ContainsFunc(boss.Health[:], bound))
}

/*
================
carriesAny

Whether the monster still carries one of the rows' skills: a quest copy may
have been left without any.
================
*/
func carriesAny(ref *MonsterRef, rows []ConditionalSkill) bool {
	return slices.ContainsFunc(rows, func(row ConditionalSkill) bool {
		return row.SkillID != 0 && slices.Contains(ref.DefaultSkillIDs[:], row.SkillID)
	})
}
