/*
===========================================================================

fellowskill_test.go - optional Fellow trigger rows survive reference caching

===========================================================================
*/
package enterworld

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func TestFellowTriggerCatalogueSurvivesCompaction(t *testing.T) {
	dir := t.TempDir()
	write := func(name, contents string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte(contents), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("skilldata.txt", "skilldata_140000.txt\n")
	fields := make([]string, 118)
	for i := range fields {
		fields[i] = "0"
	}
	fields[0], fields[1], fields[3] = "1", "33804", "P2SKILL_SOCKET_ENC_A090"
	copy(fields[69:], []string{"1751474540", "0", "40", "0", "0", "1885697074", "1835561072", "50", "1", "12"})
	write("skilldata_140000.txt", strings.Join(fields, "\t")+"\n")
	skills := NewTextdataSkills(dir)
	program, ok := skills.FellowProgram(33804)
	if !ok || program.HealHPPercent != 40 || program.Threshold != 50 {
		t.Fatalf("Fellow heal was not read: %+v", program)
	}
	if err := skills.UseBoundedCache(4); err != nil {
		t.Fatal(err)
	}
	defer skills.Close()
	if after, found := skills.FellowProgram(33804); !found || after != program {
		t.Fatalf("bounded cache discarded Fellow trigger: %+v", after)
	}
}

/*
================
fellowRow

A Fellow skill row with tail as its encoded columns; each tail entry is a
tag word ("pet2") or a number.
================
*/
func fellowRow(code string, tail ...string) []string {
	fields := make([]string, skilldataColEncodedTail+len(tail)+fellowMaxArity)
	for i := range fields {
		fields[i] = "0"
	}
	fields[skilldataColCodename] = code
	for i, cell := range tail {
		if len(cell) > 0 && (cell[0] < '0' || cell[0] > '9') {
			cell = strconv.FormatUint(uint64(tagWord(cell)), 10)
		}
		fields[skilldataColEncodedTail+i] = cell
	}
	return fields
}

/*
================
tagWord
================
*/
func tagWord(tag string) uint32 {
	var word uint32
	for i := 0; i < len(tag); i++ {
		word = word<<8 | uint32(tag[i])
	}
	return word
}

/*
================
TestFellowSkillTailWalksEachTagsArity

The tails are v1.696 rows (P2SKILL_PRO_110_C, P2SKILL_ENC_80_C,
P2SKILL_ASS_70_A, P2SKILL_SPECIAL_SP_SAVE_A). The last case puts a read tag's word ("cr") where a
pet2 value sits: the walk steps over pet2's four values, so it is never
read as a critical bonus.
================
*/
func TestFellowSkillTailWalksEachTagsArity(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name string
		row  []string
		want FellowSkillProgram
	}{
		{"guard", fellowRow("P2SKILL_PRO_110_C", "defp", "475", "0", "0", "dura", "20000", "pet2", "mdbf", "bl", "1", "100"),
			FellowSkillProgram{Trigger: tagWord("mdbf"), Threshold: tagWord("bl"), Share: 1, Duration: 20000, PhysicalDefense: 475}},
		{"heal", fellowRow("P2SKILL_ENC_80_C", "heal", "364", "0", "0", "0", "dura", "60000", "pet2", "mhp", "2", "1", "100"),
			FellowSkillProgram{Trigger: tagWord("mhp"), Threshold: 2, Share: 1, Duration: 60000, HealHP: 364}},
		{"attack", fellowRow("P2SKILL_ASS_70_A", "att", "9", "544", "713", "872", "100", "mc", "2", "1", "pet2", "all", "100", "0", "100", "bl", "15000", "10", "7", "755", "20"),
			FellowSkillProgram{Trigger: tagWord("all"), Threshold: 100}},
		{"tag word as a value", fellowRow("P2SKILL_PRO_120_E", "pet2", "php", "70", "cr", "5", "dura", "20000"),
			FellowSkillProgram{Trigger: tagWord("php"), Threshold: 70, Share: tagWord("cr"), Duration: 20000}},
		{"sp save", fellowRow("P2SKILL_SPECIAL_SP_SAVE_A", "4", "pet2", "spsv", "100", "80", "1"),
			FellowSkillProgram{Trigger: tagWord("spsv"), Threshold: 100, Share: 80}},
	}
	for _, c := range cases {
		got := parseFellowSkill(c.row)
		if got == nil || *got != c.want {
			t.Errorf("%s: got %+v, want %+v", c.name, got, c.want)
		}
	}
	if parseFellowSkill(fellowRow("P2SKILL_INNATE_ASS_DEF_A_008", "pet2", "all", "1", "0", "1")) != nil {
		t.Error("an innate row read as a Fellow program")
	}
}
