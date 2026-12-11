/*
===========================================================================

fellow.go - rules shared by Fellow equipment, skill items and evolution

The role is encoded in the imported codenames. The later character table
also carries it in column 58, which has a different meaning in v1.150.

===========================================================================
*/

package companion

import (
	"os"
	"strings"
)

// FellowCodenamePrefix names every Fellow kind the pet pass stages: the
// COS_PET2_* level rows and their single-row evolution summons.
const FellowCodenamePrefix = "COS_PET2_"

// EnvFellowEvolution switches growth-pet evolution on (port-only,
// later-native v1.696, #4797); unset is v1.150, which has none.
const EnvFellowEvolution = "SRO_FELLOW_EVOLUTION"

// FellowRole is the later client's role code (COS2InfoData, v1.696 0x6e2ee0).
type FellowRole uint8

const (
	FellowAssault FellowRole = 3 + iota
	FellowProtection
	FellowEnchantment
)

/*
================
FellowRoleOf

The exact COS_PET2 family and role required by the later item system.
================
*/
func FellowRoleOf(codename string) FellowRole {
	name, found := strings.CutPrefix(codename, FellowCodenamePrefix)
	if !found {
		return 0
	}
	return fellowRoleToken(name)
}

/*
================
fellowRoleToken
================
*/
func fellowRoleToken(name string) FellowRole {
	token, rest, found := strings.Cut(name, "_")
	if !found || rest == "" {
		return 0
	}
	switch token {
	case "ASS":
		return FellowAssault
	case "PRO":
		return FellowProtection
	case "ENC":
		return FellowEnchantment
	default:
		return 0
	}
}

/*
================
IsFellowCodename

Whether a character codename is a Fellow kind: the one later-native COS
family the growth lane carries (#4788), so the prefix is the kind test
every Fellow gate shares. Unlike FellowRoleOf it admits the evolution
summons, which carry no role.
================
*/
func IsFellowCodename(codename string) bool {
	return strings.HasPrefix(codename, FellowCodenamePrefix)
}

/*
================
FellowEvolutionEnabled

Whether SRO_FELLOW_EVOLUTION runs ("on", "1", "true"). It lives here so
the item use and the honor shelf read one switch.
================
*/
func FellowEvolutionEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvFellowEvolution))) {
	case "on", "1", "true":
		return true
	}
	return false
}
