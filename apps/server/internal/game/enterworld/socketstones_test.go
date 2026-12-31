/*
===========================================================================

socketstones_test.go - which rows may carry the stones' effects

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

/*
================
TestStruckStatusNeedsAStoneAndOneRange

abnb in a passive is the weakness stone's: with status blocks beside it, once,
and in a stone's row alone.
================
*/
func TestStruckStatusNeedsAStoneAndOneRange(t *testing.T) {
	const (
		abnb  = "1633840738"
		cspd  = "1668509796"
		stone = socketStoneSkillPrefix + "CS_G_01"
	)
	status := []string{cspd, "15000", "5", "13", "3230"}
	rule := append([]string{abnb, "50"}, status...)
	for _, tc := range []struct {
		name, codename string
		tail           []string
		want           uint32
	}{
		{"the stone", stone, rule, 50},
		{"another passive", "SKILL_CH_SWORD_PASSIVE", rule, 0},
		{"no status", stone, []string{abnb, "50"}, 0},
		{"no range word", stone, status, 0},
		{"zero range", stone, append([]string{abnb, "0"}, status...), 0},
		{"two ranges", stone, append([]string{abnb, "99"}, rule...), 0},
	} {
		fields := passiveProgramFields(tc.tail...)
		fields[skilldataColCodename], fields[skilldataColLevel] = tc.codename, "1"
		got := encodedPassiveParameters(fields)
		if got.StruckStatus.Range != tc.want || got.Pinned != (tc.want != 0) {
			t.Errorf("%s: %+v", tc.name, got.StruckStatus)
		}
	}
}

/*
================
TestKnockbackStoneAdmitsOnlyItsOwnShape

The shipped row through the whole skill loader, then the same row with one
column changed.
================
*/
func TestKnockbackStoneAdmitsOnlyItsOwnShape(t *testing.T) {
	const firstID, width = 36622, 118
	t.Setenv(EnvSocketAlchemy, "on")
	shipped := map[int]int{0: 1, 2: 934, 7: 5, 8: 1, 14: 180000, 22: 1, 23: 1, 30: 1, 34: 1, 47: 3, 50: 255, 51: 255,
		69: 0x6b62, 70: 80, 71: 50, 72: 0x656672, 73: 1, 74: 1, 75: 30, 76: 5, 78: 8, 79: 0x617474, 84: 100}
	cases := []struct {
		name   string
		column int
		value  string
		want   bool
	}{
		{"shipped", 0, "1", true}, {"lowest chance", 70, "30", true},
		{"another skill", 3, "SKILL_TEST_OTHER", false}, {"passive", 68, "4", false}, {"passive activity", 8, "0", false},
		{"own range", 21, "180", false}, {"land", 24, "1", false}, {"building", 25, "1", false}, {"self", 26, "1", false},
		{"ally", 27, "1", false}, {"party", 28, "1", false}, {"monster", 29, "1", false}, {"no enemy player", 30, "0", false},
		{"neutral", 31, "1", false}, {"anything", 32, "1", false}, {"corpse", 33, "1", false},
		{"no chance", 70, "0", false}, {"chance over 100", 70, "101", false}, {"no distance", 71, "0", false},
		{"no radius", 75, "0", false}, {"no victims", 76, "0", false}, {"an attack", 81, "1", false},
	}
	var rows strings.Builder
	for i, tc := range cases {
		fields := make([]string, width)
		for column := range fields {
			fields[column] = strconv.Itoa(shipped[column])
		}
		fields[1], fields[3] = strconv.Itoa(firstID+i), socketStoneSkillPrefix+"KB_"+strconv.Itoa(i)
		fields[tc.column] = tc.value
		rows.WriteString(strings.Join(fields, "\t") + "\r\n")
	}
	dir := t.TempDir()
	for name, text := range map[string]string{"skilldata.txt": "skilldata_430000.txt\r\n", "skilldata_430000.txt": rows.String()} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	table := NewTextdataSkills(dir)
	for i, tc := range cases {
		row, found := table.SkillByID(uint32(firstID + i))
		if admitted := row.StatusCast && row.DirectOffensePinned; !found || admitted != tc.want || row.Targets.PlayerOnly != tc.want {
			t.Errorf("%s: found %v, admitted %v", tc.name, found, admitted)
		}
	}
}
