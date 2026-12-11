/*
===========================================================================

fellowskill_test.go - optional Fellow trigger rows survive reference caching

===========================================================================
*/
package enterworld

import (
	"os"
	"path/filepath"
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
