/*
===========================================================================

box.go - the Alchemy box switch (later-native v1.696, #3915)

The v1.696 client's tabbed Alchemy box dismantles degree-12 equipment
with an Advanced Destroyer Rondo (ITEM_ETC_ARCHEMY_RONDO_04) the
v1.150 baseline never had: its help rows give degree 11 and lower to
the Destroyer Rondo and degree 12 and higher to the advanced one
(UIIT_STT_ALCHEMYBOX_HELP_DISMANTLING_NEW_1/2). With
SRO_ALCHEMY_BOX on, Dissolve charges the advanced rondo for a
degree-12 target; the box's window and its staged rows ride the same
switch (scripts/content/alchemy_box_items_import.py). Unset or "off"
is the v1.150 baseline.

===========================================================================
*/

package alchemy

import (
	"fmt"
	"os"
	"strings"
)

// EnvAlchemyBox names the setting: "on" or "off".
const EnvAlchemyBox = "SRO_ALCHEMY_BOX"

/*
================
ParseAlchemyBox

"" and "off" are the v1.150 baseline (false); "on" admits the
degree-12 dismantle tier. A malformed value is an error so a typo
never ships the other rule silently.
================
*/
func ParseAlchemyBox(text string) (bool, error) {
	switch strings.ToLower(strings.TrimSpace(text)) {
	case "", "off", "0", "false":
		return false, nil
	case "on", "1", "true":
		return true, nil
	}
	return false, fmt.Errorf("%s: %q is not on or off", EnvAlchemyBox, text)
}

/*
================
AlchemyBoxFromEnv
================
*/
func AlchemyBoxFromEnv() (bool, error) {
	return ParseAlchemyBox(os.Getenv(EnvAlchemyBox))
}

/*
================
BoxEnabled

The lenient read for the wiring that publishes the rule to the
client and the roster: anything but an on value is the baseline.
ConfigureAlchemy's strict parse is the boot gate, so a malformed
value never reaches a running shard.
================
*/
func BoxEnabled(value string) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "1", "true", "on":
		return true
	}
	return false
}
