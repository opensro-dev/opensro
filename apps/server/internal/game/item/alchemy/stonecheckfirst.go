/*
===========================================================================

stonecheckfirst.go - a magic stone is checked before the roll (port-only,
not native)

Natively a magic stone rolls first and the item is checked only after a
passed roll (#2122), so a failed roll spends a stone the item could never
take. With SRO_ALCHEMY_STONE_CHECK_FIRST on, the same checks answer before
the roll and nothing is spent, and a stone for the wrong equipment is
answered with a line about the item instead of one about an Elixir. Unset
or "off" is native.

===========================================================================
*/

package alchemy

import (
	"fmt"
	"os"
	"strings"
)

// EnvStoneCheckFirst names the setting: "on" or "off".
const EnvStoneCheckFirst = "SRO_ALCHEMY_STONE_CHECK_FIRST"

/*
================
ParseStoneCheckFirst

"" and "off" are native (false). A malformed value is an error so a typo
never ships the other rule silently.
================
*/
func ParseStoneCheckFirst(text string) (bool, error) {
	switch strings.ToLower(strings.TrimSpace(text)) {
	case "", "off", "0", "false":
		return false, nil
	case "on", "1", "true":
		return true, nil
	}
	return false, fmt.Errorf("%s: %q is not on or off", EnvStoneCheckFirst, text)
}

/*
================
StoneCheckFirstFromEnv
================
*/
func StoneCheckFirstFromEnv() (bool, error) {
	return ParseStoneCheckFirst(os.Getenv(EnvStoneCheckFirst))
}

/*
================
Catalog.wrongItemRefusal

The answer for a stone the item's kind can never take.
================
*/
func (c *Catalog) wrongItemRefusal() Refusal {
	if c.StoneCheckFirst {
		return stoneErrWrongItem
	}
	return stoneErrWrongItemNative
}
