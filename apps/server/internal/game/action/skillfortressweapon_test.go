/*
===========================================================================

skillfortressweapon_test.go - the fortress hammer/axe role gate at cast

The v1.188 server refuses a cast with a fortress weapon (TID4 16) in the
weapon slot with 0x3047 when the caster's fortress role shares no bit
with the weapon's role mask, Param5 (#5325).

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

const (
	shippedFortressRoleMask = 0x23   // every shipped hammer/axe: commander | deputy | engineer
	fortressWeaponKind      = 16     // TID4 of the hammers and axes
	fortressWeaponRefusal   = 0x3047 // UIIT_MSG_FORT_STRUCTURE_ACTION_ERROR_06 on the client
)

/*
================
TestSkillFortressWeaponShippedRoles

Commander, deputy and engineer cast with the shipped mask; battle,
production and training managers do not.
================
*/
func TestSkillFortressWeaponShippedRoles(t *testing.T) {
	skill := enterworld.SkillRow{RequiredWeaponKinds: [2]uint8{fortressWeaponKind, 0xff}}
	for _, tc := range []struct {
		role uint8
		want uint16
	}{
		{0x01, 0}, {0x02, 0}, {0x20, 0},
		{0x04, fortressWeaponRefusal}, {0x08, fortressWeaponRefusal}, {0x10, fortressWeaponRefusal},
	} {
		k := newReqiKit()
		k.equip(6, weapon(fortressWeaponKind), 10)
		for _, ref := range k.items {
			ref.FortressRoleMask = shippedFortressRoleMask
		}
		if got := skillEquipmentRefusal(k.c, k.items, skill, tc.role); got != tc.want {
			t.Errorf("role %#x: %#x want %#x", tc.role, got, tc.want)
		}
	}
}
