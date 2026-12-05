/*
===========================================================================

siegedungeon_test.go - the Cave of Discipline's authored shape

===========================================================================
*/
package siegedungeon

import "testing"

/*
================
TestWorldIdentity

The later client's gameworlddata row 61, as this leaf carries it:
the siege-dungeon world, instanced, eight layers, thirty residents.
================
*/
func TestWorldIdentity(t *testing.T) {
	if WorldID != 61 || WorldCodeName != "INS_SIEGE_DUNGEON" || GroupCodeName != "GROUP_SIEGE_DUNGEON" {
		t.Fatalf("identity = %d %q %q, want 61 INS_SIEGE_DUNGEON GROUP_SIEGE_DUNGEON",
			WorldID, WorldCodeName, GroupCodeName)
	}
	if NativeType != 1 || LayerLimit != 8 || PlayerLimit != 30 {
		t.Fatalf("shape = type %d, layers %d, limit %d; want the authored 1/8/30",
			NativeType, LayerLimit, PlayerLimit)
	}
}

/*
================
TestConfiguration

The siege-dungeon row's rules: two creations a fortress a day for
the three creating roles, an entry at 600,000 gold and 3,000 guild
points, and the world group's five entry conditions all on.
================
*/
func TestConfiguration(t *testing.T) {
	config := Config()
	if config.DailyCreationLimit != 2 {
		t.Fatalf("daily creation limit = %d, want 2", config.DailyCreationLimit)
	}
	if config.EntryGold != 600_000 || config.EntryGuildPoints != 3_000 {
		t.Fatalf("entry price = %d gold, %d GP; want 600000 and 3000", config.EntryGold, config.EntryGuildPoints)
	}
	if !config.JobSuit || !config.FreePvpCape || !config.Ride || !config.Transport || !config.Stall {
		t.Fatalf("entry conditions = %+v, want all five on", config)
	}
	if Config() != config {
		t.Fatal("the configuration reading moved between calls")
	}
}

/*
================
TestCreatorRoles

Exactly the commander, the deputy and the war administrator create;
no other fortress role does.
================
*/
func TestCreatorRoles(t *testing.T) {
	for _, role := range []uint8{1, 2, 4} {
		if !CreatorRoleAllowed(role) {
			t.Fatalf("role %d refused, want allowed", role)
		}
	}
	for _, role := range []uint8{0, 3, 5, 8, 16, 255} {
		if CreatorRoleAllowed(role) {
			t.Fatalf("role %d allowed, want refused", role)
		}
	}
}

/*
================
TestEnabledValue

The switch reads the build's on set; everything else is off.
================
*/
func TestEnabledValue(t *testing.T) {
	for _, value := range []string{"1", "on", "true", "ON", " True "} {
		if !EnabledValue(value) {
			t.Fatalf("%q reads off, want on", value)
		}
	}
	for _, value := range []string{"", "0", "off", "false", "yes"} {
		if EnabledValue(value) {
			t.Fatalf("%q reads on, want off", value)
		}
	}
}
