/*
===========================================================================

mainmenu.go - publication of the Main Menu entry switches

Port-only, not native (#4962): neither native client has a Main Menu
with Event Schedule, Achievements and Changelog entries. While
SRO_MAIN_MENU is on, the world-entry bootstrap names the menu
(mainMenu), and the client offers the three entries beside its own
Experimental row; off, the blob never names it and the entries stay
absent whatever the client saved. The switch gates the entries only:
the Event Schedule entry hands off to the schedule feed the Event
Calendar already reads, and the Changelog entry reads the catalogue's
published notes, so this file owns no content of its own.

The same publication carries SRO_GRANT_NAME (#4959): while it is on,
the bootstrap names the Grant Name entry (grantName) and the client
lists it in the Main Menu beside its own Experimental row, opening
the Title window (#3502). Off, the blob never names it and the entry
stays absent whatever the client saved.

===========================================================================
*/
package enterworld

import (
	"os"
	"strings"
)

// EnvMainMenu switches the Main Menu entries on ("on", "1" or "true").
const EnvMainMenu = "SRO_MAIN_MENU"

/*
================
MainMenuFromEnv

Whether SRO_MAIN_MENU publishes the menu: "on", "1" or "true". Anything
else, unset included, is the native default (no menu entries).
================
*/
func MainMenuFromEnv() bool {
	return switchFromEnv(EnvMainMenu)
}

// EnvGrantName switches the Grant Name entry on ("on", "1" or "true").
const EnvGrantName = "SRO_GRANT_NAME"

/*
================
GrantNameFromEnv

Whether SRO_GRANT_NAME publishes the Grant Name entry: "on", "1" or
"true". Anything else, unset included, is the native default (no
Grant Name entry).
================
*/
func GrantNameFromEnv() bool {
	return switchFromEnv(EnvGrantName)
}

/*
================
switchFromEnv

The one reading of a Main Menu entry switch: "on", "1" or "true"
(case-insensitive, trimmed) is on; anything else, unset included,
is off.
================
*/
func switchFromEnv(env string) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(env))) {
	case "on", "1", "true":
		return true
	}
	return false
}
