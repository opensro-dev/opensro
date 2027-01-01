/*
===========================================================================

ai_named_skills_test.go - tests for ai_named_skills.go

===========================================================================
*/

package monster

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
TestNamedSkillNumbersFollowTheData

The same skill under another number in another build is still the same
skill. Rows of other skills and broken rows count for nothing.
================
*/
func TestNamedSkillNumbersFollowTheData(t *testing.T) {
	for _, number := range []string{"35768", "35780"} {
		dir := t.TempDir()
		rows := "1\t" + number + "\t0\t" + cowKingTimedCode + "\tx\r\n1\t7\t0\tSKILL_OTHER\tx\r\n1\tno number\t0\t" + cowKingSummonCode + "\tx\r\n" + cowKingTimedCode + "\r\n"
		if err := os.WriteFile(filepath.Join(dir, "skilldata_5000.txt"), []byte(rows), 0o600); err != nil {
			t.Fatal(err)
		}
		names := namedSkillNumbers(skillShardPaths(dir))
		if len(names) != 1 {
			t.Fatalf("names = %v, want the one skill", names)
		}
		for id, name := range names {
			if name != cowKingTimedCode || number != map[uint32]string{35768: "35768", 35780: "35780"}[id] {
				t.Fatalf("%s is %d, want %s", name, id, number)
			}
		}
	}
}

/*
================
TestBossWithoutItsSkillIsRefused
================
*/
func TestBossWithoutItsSkillIsRefused(t *testing.T) {
	defer func() {
		if text, _ := recover().(string); !strings.Contains(text, cowKingCode) {
			t.Fatalf("refusal = %q, want the boss named", text)
		}
	}()
	bindBossSkills(map[uint32]MonsterRef{1: cowKing().Ref}, map[uint32]string{cowKingTimed: cowKingTimedCode})
	t.Fatal("a boss without his summon was accepted")
}

/*
================
TestPublishedBossesCarryEveryNamedSkill

The whole table against the real data: each named skill belongs to a monster
that carries it under the number the data gives it.
================
*/
func TestPublishedBossesCarryEveryNamedSkill(t *testing.T) {
	clientdata.RequireGameDataImport(t, "god")
	dir := gamedatatest.TextdataDir(t)
	names := namedSkillNumbers(skillShardPaths(dir))
	left := map[string]bool{}
	for skill := range aiNamedSkills {
		left[skill] = true
	}
	for _, ref := range LoadMonsterRefs(dir) {
		if ref.Boss == nil {
			continue
		}
		for _, row := range append(ref.Boss.Timers[:], ref.Boss.Health[:]...) {
			if row.SkillID != 0 && names[row.SkillID] != row.Codename {
				t.Errorf("%s: skill %d is %q, bound as %s", ref.Codename, row.SkillID, names[row.SkillID], row.Codename)
			}
			if row.SkillID != 0 {
				delete(left, row.Codename)
			}
		}
	}
	if len(left) != 0 {
		t.Errorf("no monster carries %v", left)
	}
}
