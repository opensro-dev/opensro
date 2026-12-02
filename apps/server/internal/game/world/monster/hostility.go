/*
===========================================================================

hostility.go - whether a monster may choose a target

The default world controller's mob decision in the reference server (its
hostility evaluation chain into the body-status predicate) as plain values:
an observer, a target, and the predicate. Its last branch is the
first-attack protection the Bard's Noise (pola) installs.

===========================================================================
*/

package monster

// The native type word's fields (NativeTypeWord) the siege-object bit
// (0x10) of a tactics query's type mask tests: TID 1/2/4 with TID4 1, 3
// or 4 (CAITactics_AcquireTargetByTacticsQuery, GS:0x5478F0, mask 0x11).
const (
	siegeObjectBionicBit  uint16 = 0x2    // the character bit
	siegeObjectTID1Mask   uint16 = 0x1c   // TID1, bits 2..4
	siegeObjectTID1       uint16 = 0x4    // TID1 1: a character
	siegeObjectTID2Mask   uint16 = 0x60   // TID2, bits 5..6
	siegeObjectTID2       uint16 = 0x40   // TID2 2: an NPC
	siegeObjectTID3Mask   uint16 = 0x780  // TID3, bits 7..10
	siegeObjectTID3       uint16 = 0x200  // TID3 4: a siege object
	siegeObjectGuardBand  uint16 = 0x800  // TID4 1: a fortress guard
	siegeObjectTabletBand uint16 = 0x1800 // TID4 3: a tablet monster
	siegeObjectTID4Band4  uint16 = 0x2000 // TID4 4: a guard kind
)

/*
================
HostilityObserver

HostilityObserver and HostilityTarget are the inputs consumed by the
mob decision. They are values, not a shared combat-eligibility cache.
Numeric restrictions remain unnamed where their gameplay producers have
not been recovered.
================
*/
type HostilityObserver struct {
	TID             uint16
	ReferenceFlags  uint32
	Mode            uint8 // the native temporary mode; ordinary acquisition passes 1
	Level           uint8
	Rarity          uint8
	RestrictionD34  uint32
	Restriction118C bool
	ExcludedGID     uint32
	HasBoundTarget  bool
	BoundTargetGID  uint32
}

/*
================
HostilityTarget
================
*/
type HostilityTarget struct {
	GID              uint32
	BodyStatus       uint8
	RejectedType43C  bool
	Player           bool
	RestrictionC44   bool
	RejectedType3C   bool
	ProtectionActive bool
	ProtectionMask   uint32
	ProtectionLevel  uint32
}

/*
================
AllowsHostility

The player-target projection. COS substitution inside the reference
server's hostility evaluation and non-default world controllers require
their own adapters. LIFE/visibility are caller responsibilities: this
function does not invent a life test or replace the independent native
observer-status predicate.
================
*/
func AllowsHostility(actor HostilityObserver, target HostilityTarget) bool {
	if !AllowsBodyStatus(actor, target) {
		return false
	}
	if (target.Player && target.RestrictionC44) || target.RejectedType3C {
		return false
	}
	return !FirstAttackProtected(actor, target)
}

/*
================
AllowsBodyStatus

The native body-status predicate alone: a live, detectable target in a
body state the observer may strike, not its Fear source, and its bound
target when it has one. The siege-object hostility rule applies this
test by itself at war; AllowsHostility continues past it.
================
*/
func AllowsBodyStatus(actor HostilityObserver, target HostilityTarget) bool {
	if target.GID == 0 || target.RejectedType43C ||
		(target.BodyStatus >= 2 && target.BodyStatus <= 4) {
		return false
	}
	if target.BodyStatus == 6 || target.BodyStatus == 7 {
		// The native body-status check jumps directly to success after
		// detection. In particular it
		// skips the excluded-GID and bound-target checks below.
		return actor.TID&2 != 0 && actor.TID&0x1c == 4 && actor.TID&0x60 == 0x40 &&
			actor.TID&0x780 == 0x80 && actor.ReferenceFlags&0x200 != 0
	}
	if actor.RestrictionD34&0x200 != 0 && actor.Restriction118C && target.GID == actor.ExcludedGID {
		return false
	}
	return !actor.HasBoundTarget || target.GID == actor.BoundTargetGID
}

/*
================
SiegeObjectCandidate

Whether a monster reference answers the siege-object bit (0x10) of the
tactics query's type mask: TID 1/2/4 with TID4 1, 3 or 4 - the fortress
guards and tablet monsters. A siege flag (TID4 2) and the fortress
structures (TID3 5) never answer, so they are no siege object's target.
================
*/
func SiegeObjectCandidate(ref MonsterRef) bool {
	tid := NativeTypeWord(ref)
	if tid&siegeObjectBionicBit == 0 || tid&siegeObjectTID1Mask != siegeObjectTID1 ||
		tid&siegeObjectTID2Mask != siegeObjectTID2 || tid&siegeObjectTID3Mask != siegeObjectTID3 {
		return false
	}
	switch tid & typeID4Mask {
	case siegeObjectGuardBand, siegeObjectTabletBand, siegeObjectTID4Band4:
		return true
	}
	return false
}

/*
================
FirstAttackProtected

The protection branch at the end of the native hostility decision: a
regular monster (type word
0x8C6) in a scanning mode does not choose a target whose protection names
its grade bit, unless its level is above the protection's level.
================
*/
func FirstAttackProtected(actor HostilityObserver, target HostilityTarget) bool {
	if actor.Mode == 0 || actor.TID&typeWordFlagMask != regularMonsterTypeWord || !target.ProtectionActive {
		return false
	}
	var mask uint32
	switch actor.Rarity & rarityGradeMask {
	case 0:
		mask = 1
	case 1:
		mask = 2
	case 3:
		mask = 4
	case 6:
		mask = 8
	}
	return target.ProtectionMask&mask != 0 && uint32(actor.Level) <= target.ProtectionLevel
}

/*
================
FirstAttackGuard

A player's live first-attack protection (the Bard's Noise): the grade
mask and level of its pola block. A zero mask protects nothing.
================
*/
type FirstAttackGuard struct {
	Mask, Level uint32
}

/*
================
Protect

Copy the guard onto a hostility target's protection fields.
================
*/
func (g FirstAttackGuard) Protect(target HostilityTarget) HostilityTarget {
	target.ProtectionActive = g.Mask != 0
	target.ProtectionMask, target.ProtectionLevel = g.Mask, g.Level
	return target
}

/*
================
Observer

The hostility observer an ordinary acquisition scan (mode 1) passes for
this monster: its full type word (TID4 in bits 11-15), level and grade.
================
*/
func (i Instance) Observer() HostilityObserver {
	return HostilityObserver{
		TID: NativeTypeWord(i.Ref), ReferenceFlags: i.Nest.NativeTacticsFlags, Mode: 1,
		Level: i.Ref.Level, Rarity: i.Rarity(),
	}
}
