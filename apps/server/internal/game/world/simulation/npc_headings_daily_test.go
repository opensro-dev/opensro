/*
===========================================================================

npc_headings_daily_test.go - the Daily Quest Managers' facing and switch

The five stands the import lays (the later npcpos rows, as the variant
writes them) must each find their heading through npcPlacementHeading,
or the published-roster coverage test refuses a build with the switch
on. The roster stands them only with the switch on at boot, and the
switch parser refuses a typo.

===========================================================================
*/
package simulation

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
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

/*
================
TestDailyManagersStandOnlyWithTheSwitch

The data always carries the stand (#6137): off and a malformed value
leave it out of the roster, on stands it, and a town NPC stands either
way.
================
*/
func TestDailyManagersStandOnlyWithTheSwitch(t *testing.T) {
	dir := t.TempDir()
	rows := muhanCharacterRow(21901, "NPC_TEST_TOWN", 2) + "\n" +
		muhanCharacterRow(40777, "NPC_WC_DAYMISSION", 2) + "\n"
	stands := "21901\t26265\t1100\t-106.74\t1700\n40777\t26265\t1138.34\t-106.74\t1775.12\n"
	for name, body := range map[string]string{"characterdata_25000.txt": rows, "npcpos.txt": stands} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	for value, want := range map[string]string{
		"":    "NPC_TEST_TOWN",
		"off": "NPC_TEST_TOWN",
		"yes": "NPC_TEST_TOWN",
		"on":  "NPC_TEST_TOWN,NPC_WC_DAYMISSION",
	} {
		t.Setenv(EnvDailyQuestManagers, value)
		var codes []string
		for _, npc := range LoadNpcWorldRoster(dir) {
			codes = append(codes, npc.Codename)
		}
		if got := strings.Join(codes, ","); got != want {
			t.Fatalf("%s=%q: roster %s, want %s", EnvDailyQuestManagers, value, got, want)
		}
	}
}
