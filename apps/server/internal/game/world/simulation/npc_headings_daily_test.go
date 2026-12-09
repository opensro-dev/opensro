/*
===========================================================================

npc_headings_daily_test.go - the Daily Quest Managers' facing and switch

The five stands the import lays (the later npcpos rows, as the variant
writes them) must each find their heading through npcPlacementHeading,
or the published-roster coverage test refuses a build with the switch
on. The switch parser accepts the importer's words and refuses a typo.

===========================================================================
*/
package simulation

import (
	"strconv"
	"testing"
)

/*
================
TestDailyManagerStandsHaveHeadings

The stands as the variant writes them: the v1.696 npcpos cells verbatim,
parsed as the roster parses a float cell.
================
*/
func TestDailyManagerStandsHaveHeadings(t *testing.T) {
	stands := []struct {
		code    string
		region  uint16
		x, y, z string
		heading uint16
	}{
		{"NPC_CH_DAYMISSION", 25000, "716.98999", "-33.169998", "1107.1899", 55964},
		{"NPC_WC_DAYMISSION", 26265, "1138.34", "-106.74", "1775.12", 58232},
		{"NPC_KT_DAYMISSION", 23687, "1674.91", "248.42", "559.34003", 1786},
		{"NPC_EU_DAYMISSION", 26959, "897.96002", "83.739998", "721.15997", 64712},
		{"NPC_CA_DAYMISSION", 27500, "239.17999", "180.0", "339.64001", 13097},
	}
	for _, stand := range stands {
		x, _ := strconv.ParseFloat(stand.x, 32)
		y, _ := strconv.ParseFloat(stand.y, 32)
		z, _ := strconv.ParseFloat(stand.z, 32)
		got, found := npcPlacementHeading(stand.code, stand.region, x, y, z)
		if !found || got != stand.heading {
			t.Fatalf("%s: heading %d found=%v, want %d", stand.code, got, found, stand.heading)
		}
	}
	// An exact-placement join: the same manager one tenth away is unknown.
	if _, found := npcPlacementHeading("NPC_WC_DAYMISSION", 26265, 1138.44, -106.74, 1775.12); found {
		t.Fatal("a moved stand matched")
	}
}

/*
================
TestDailyQuestManagersFromEnv
================
*/
func TestDailyQuestManagersFromEnv(t *testing.T) {
	for value, want := range map[string]bool{"": false, "off": false, "0": false, "on": true, "1": true, " TRUE ": true} {
		t.Setenv(EnvDailyQuestManagers, value)
		got, err := DailyQuestManagersFromEnv()
		if err != nil || got != want {
			t.Fatalf("%q: got %v %v, want %v", value, got, err, want)
		}
	}
	t.Setenv(EnvDailyQuestManagers, "yes please")
	if _, err := DailyQuestManagersFromEnv(); err == nil {
		t.Fatal("a typo was accepted")
	}
}
