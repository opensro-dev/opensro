/*
===========================================================================

socketstones_test.go - which rows may carry the stones' passive effects

===========================================================================
*/
package enterworld

import "testing"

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
