/*
===========================================================================

siege_object.go - the siege objects' type band: guards and flags

The fortress war's siege objects a guard scroll or a flag item raises
(COS_GUARD_*, STRUCTURE_*_FLAG) share one characterdata band, TID1 1,
TID2 2, TID3 4, which the client's guard type test selects CICGuard by.
The loader admits the band beside the monsters; these tests tell its
members apart.

===========================================================================
*/
package monster

/*
==================
SiegeGuardTidGate

The fortress guards' band (COS_GUARD_*): TID1=1, TID2=2, TID3=4, with or
without the character bit, the word the client's guard type test
(client 516810) selects CICGuard by. A guard scroll raises one as a
siege object; it fights as a monster, so it shares the population owner.
==================
*/
func SiegeGuardTidGate(w uint16) bool {
	return w&0x7FC == 0x0244
}

// SiegeFlagTID4 is the fortress flags' TypeID4 inside the guard band
// (STRUCTURE_AGGRESSIVE_FLAG, _DEFENSIVE_, _HEALING_: TID 1/2/4/2).
const SiegeFlagTID4 = 2

/*
==================
SiegeFlag

A fortress flag: a siege object of the guard band that never fights. A
flag item raises it for the user's guild; its authored default skill is
a standing aura, not an attack.
==================
*/
func SiegeFlag(ref MonsterRef) bool {
	return SiegeGuardTidGate(ref.TidWord) && ref.TypeID4 == SiegeFlagTID4
}
