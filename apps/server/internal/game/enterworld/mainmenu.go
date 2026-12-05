/*
===========================================================================

mainmenu.go - publication of the Main Menu entries switch

Port-only, not native (#4962): neither native client has a Main Menu
with Event Schedule, Achievements and Changelog entries. While
SRO_MAIN_MENU is on, the world-entry bootstrap names the menu
(mainMenu), and the client offers the three entries beside its own
Experimental row; off, the blob never names it and the entries stay
absent whatever the client saved. The switch gates the entries only:
the Event Schedule entry hands off to the schedule feed the Event
Calendar already reads, and the Changelog entry reads the catalogue's
published notes, so this file owns no content of its own.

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
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvMainMenu))) {
	case "on", "1", "true":
		return true
	}
	return false
}
