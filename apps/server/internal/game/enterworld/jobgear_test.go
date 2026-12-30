/*
===========================================================================

jobgear_test.go - the entry's job gear field, which names the switch

===========================================================================
*/
package enterworld

import (
	"encoding/json"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
TestEncodedEntryNamesTheJobGearSwitch

The client shows its job page while the entry has the field: with the switch
on even for a character who wears nothing, with it off only while a piece is
left to take off, and then it says so. Every encoded view says the same.
================
*/
func TestEncodedEntryNamesTheJobGearSwitch(t *testing.T) {
	piece := domain.InventoryRow{Slot: 6, RefObjID: 2}
	cases := []struct {
		name  string
		on    bool
		worn  []domain.InventoryRow
		field bool
		rows  int
	}{
		{"off", false, nil, false, 0},
		{"off, worn", false, []domain.InventoryRow{piece}, true, 1},
		{"on", true, nil, true, 0},
		{"on, worn", true, []domain.InventoryRow{piece}, true, 1},
	}
	for _, tc := range cases {
		character := chinaSpearman()
		character.WearJobGear(tc.worn)
		deps := testDeps(character)
		deps.JobGear = tc.on
		result := Build(deps, BootstrapRequest{CharacterName: character.Name})
		for view, fields := range encodedEntryFields(t, result) {
			var rows []EquipItemRow
			raw, ok := fields["jobGear"]
			if ok && json.Unmarshal(raw, &rows) != nil {
				t.Fatalf("%s, %s: %s", tc.name, view, raw)
			}
			if ok != tc.field || len(rows) != tc.rows {
				t.Fatalf("%s, %s: named %v with %s", tc.name, view, ok, raw)
			}
			if _, off := fields["jobGearOff"]; off != (tc.field && !tc.on) {
				t.Fatalf("%s, %s: jobGearOff named %v", tc.name, view, off)
			}
		}
	}
}
