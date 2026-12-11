/*
===========================================================================

fellow.go - rules shared by Fellow equipment, skill items and evolution

The role is encoded in the imported codenames. The later character table
also carries it in column 58, which has a different meaning in v1.150.

===========================================================================
*/

package companion

import "strings"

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
	name, found := strings.CutPrefix(codename, "COS_PET2_")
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
