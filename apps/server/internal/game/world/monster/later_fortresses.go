/*
===========================================================================

later_fortresses.go - one feature switch per fortress (#5322).

Port-only, not native: the v1.150 shard always runs Jangan's fortress,
and no binary turns a fortress off. An operator with few guilds runs
only the fortresses the population fills; turning a fortress off is
that operator's choice. Each fortress has one switch named after its
codename, read by the build and the server alike:

	SRO_FORT_JANGAN          Jangan (v1.150 native)        on by default
	SRO_FORT_BIJEOKDAN       Bandit (later-native, #3586)  off by default
	SRO_FORT_HOTAN           Hotan (port-only, #3886)      off by default
	SRO_FORT_CONSTANTINOPLE  Constantinople (port-only)    off by default

Jangan's data is part of the v1.150 client, so its switch acts on the
server only; the other three also leave their imported rows out of the
build (scripts/content/*_fortress_import.py, constantinople_import.py).

Off means the fortress is not registered: the authority catalog leaves
it out (action/portal_world.go), so it has no list row, application,
official, tax, revival link, open siege world or war schedule, and its
structures do not stand (enterworld/fortress_structures.go). Its stored
rows stay in the database untouched, parked, and switching it back on
restores them (world/fortress/persist.go).

===========================================================================
*/
package monster

import (
	"os"
	"strings"
)

const (
	// EnvJanganFortress is Jangan's switch (nomad var fort_jangan): on
	// unless set off. On is the native v1.150 shard.
	EnvJanganFortress = "SRO_FORT_JANGAN"
	// EnvBanditFortress is the Bandit fortress's switch (nomad var
	// fort_bijeokdan): off unless set on (#5322; it was always on
	// between #3586 and #5322).
	EnvBanditFortress = "SRO_FORT_BIJEOKDAN"
	// EnvHotanFortress is the Hotan fortress shard switch (nomad var
	// fort_hotan). Off is the native v1.150 shard.
	EnvHotanFortress = "SRO_FORT_HOTAN"
)

/*
================
HotanFortressEnabled
================
*/
func HotanFortressEnabled() bool { return switchOn(EnvHotanFortress) }

/*
================
BanditFortressEnabled
================
*/
func BanditFortressEnabled() bool { return switchOn(EnvBanditFortress) }

/*
================
JanganFortressEnabled

The one switch that is on by default: only an explicit "0", "off" or
"false" turns Jangan's fortress off.
================
*/
func JanganFortressEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvJanganFortress))) {
	case "0", "off", "false":
		return false
	}
	return true
}

/*
================
FortressEnabled

Whether the fortress a siegefortress codename names is registered. A
codename with no switch (none ships today) stays registered.
================
*/
func FortressEnabled(codename string) bool {
	switch codename {
	case "FORTRESS_JANGAN":
		return JanganFortressEnabled()
	case "FORTRESS_BIJEOKDAN":
		return BanditFortressEnabled()
	case "FORTRESS_HOTAN":
		return HotanFortressEnabled()
	case "FORTRESS_CONSTANTINOPLE":
		return ConstantinopleEnabled()
	}
	return true
}
