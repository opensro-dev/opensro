/*
===========================================================================

policy.go - optional cosmetic avatar clothes (port-only)

The smith's three garment sockets are also sold for hourly Silk.
Leave the stored options intact so the rule is reversible. The flag
and the Devil's Spirit are separate earned effects.

===========================================================================
*/
package wardrobe

import (
	"os"
	"strings"
)

const Env = "SRO_COSMETIC_WARDROBE"

// The worn hat, dress and attachment occupy slots zero through two.
const lastGarmentSlot = 2

/*
================
Cosmetic
================
*/
func Cosmetic() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(Env))) {
	case "on", "true", "1", "yes":
		return true
	}
	return false
}

/*
================
SuppressOptions
================
*/
func SuppressOptions(slot int) bool {
	return slot >= 0 && slot <= lastGarmentSlot && Cosmetic()
}
