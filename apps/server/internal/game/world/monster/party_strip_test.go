/*
===========================================================================

party_strip_test.go - the worlds without party monsters and their kind rule

===========================================================================
*/

package monster

import "testing"

/*
================
TestStripPartyGradeClearsOnlyThePartyNibble

The data-driven world's spawn entry (0x609900) clears a party kind's high
nibble and keeps the champion or giant grade; other kinds pass unchanged.
================
*/
func TestStripPartyGradeClearsOnlyThePartyNibble(t *testing.T) {
	for _, tc := range []struct{ grade, want uint8 }{
		{0x10, 0x00},
		{0x11, 0x01},
		{0x14, 0x04},
		{0x01, 0x01},
		{0x00, 0x00},
		{0x20, 0x20},
	} {
		if got := StripPartyGrade(tc.grade); got != tc.want {
			t.Errorf("StripPartyGrade(%#02x) = %#02x, want %#02x", tc.grade, got, tc.want)
		}
	}
}

/*
================
TestPartyStripWorlds

The Forgotten World bands, the Pharaoh temples and the siege dungeon create
no party monsters; the field world, the fortresses and the Jupiter worlds
that set PARTYMONSTER_SPAWN ON do.
================
*/
func TestPartyStripWorlds(t *testing.T) {
	for _, tc := range []struct {
		id   int
		want bool
	}{
		{76, true}, {63, true}, {84, true}, {51, true}, {86, true},
		{1, false}, {62, false}, {85, false}, {90, false}, {93, false}, {94, false},
	} {
		if got := SourceWorldStripsParty(tc.id); got != tc.want {
			t.Errorf("SourceWorldStripsParty(%d) = %v, want %v", tc.id, got, tc.want)
		}
	}
	for _, tc := range []struct {
		code string
		want bool
	}{
		{"INS_SIEGE_DUNGEON", true}, {"INS_GOD_FLAME_81_90_LEVEL_4", true},
		{"INS_DEFAULT", false}, {"INS_FORT_JA", false}, {"GROUP_JUPITER_FIELD", false},
	} {
		if got := WorldCodeStripsParty(tc.code); got != tc.want {
			t.Errorf("WorldCodeStripsParty(%q) = %v, want %v", tc.code, got, tc.want)
		}
	}
}
