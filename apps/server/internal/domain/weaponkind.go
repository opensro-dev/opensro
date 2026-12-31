/*
===========================================================================

weaponkind.go - the weapon kinds of the item data

===========================================================================
*/
package domain

// WeaponKinds names each weapon kind (an equipment item of TypeID3 6) by its
// TypeID4. The item catalogue and the market's weapon type filter share it.
var WeaponKinds = map[int64]string{
	2:  "sword",
	3:  "blade",
	4:  "spear",
	5:  "glaive",
	6:  "bow",
	7:  "one-handed-sword",
	8:  "two-handed-sword",
	9:  "dual-axe",
	10: "dark-staff",
	11: "two-handed-staff",
	12: "crossbow",
	13: "dagger",
	14: "harp",
	15: "light-staff",
	16: "siege",
}
