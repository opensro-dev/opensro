/*
===========================================================================

temple_entry.go - the temple-association entry limit on the Temple gate

Port-only, not native to v1.150: the Pharaoh Temple rides
SRO_PHARAOH_TEMPLE. The native Temple world group carries the
TEMPLE_ASSOCIATION entry-limit condition, checked when a gate lands in
the Temple region (pharaohtemple/entry.go has the rate rule). Its counts
are the occupants of the seven temple regions by registered job, whether
or not they wear the suit (the native counting sets read the joined job,
not the suit), in the groups whose USER_COUNTING_ON_TEMPLE_ASSOCIATION
is on: the Temple itself and its six sanctums.

The port keeps those counts from the live region bindings of the
division's admitted characters, so a character counts from the moment its
region bind names one of the seven regions, and a character in transit or
outside the temple does not.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/pharaohtemple"
	"opensro.online/server/internal/game/world/simulation"
)

// errCodeTempleAssociation is the native entry-limit refusal byte (0x15).
const errCodeTempleAssociation byte = 0x15

/*
================
templeAssociationCounts

The live occupants of the seven temple regions in one division, by
registered job whether or not they wear the suit: Trader/Hunter (jobs 1
and 3) and Thief (job 2). Jobless characters are not counted, as the
native counting sets ignore them. The caller holds the
division lock.
================
*/
func (rt *Runtime) templeAssociationCounts(division string) (traderHunter, thief int) {
	rt.characterAdmissions.Range(func(_, value any) bool {
		admission, ok := value.(populationAdmission)
		if !ok || admission.division != division || admission.runtimeOnly ||
			!admission.regionBound || !pharaohtemple.IsRegion(admission.region) {
			return true
		}
		c := rt.findCharacter(division, admission.name)
		if c == nil {
			return true
		}
		switch c.Job.Type {
		case domain.JobTrader, domain.JobHunter:
			traderHunter++
		case domain.JobThief:
			thief++
		}
		return true
	})
	return traderHunter, thief
}

/*
================
templeEntryRefusal

The entry refusal for a gate arriving at destination, or 0 when the move
is admitted. Only the Temple region (0x8010) carries the condition; the
sanctums and the desert gate back do not. The caller holds the division
lock.
================
*/
func (rt *Runtime) templeEntryRefusal(division string, c *enterworld.Character, destination simulation.Spawn) byte {
	if destination.RegionID != pharaohtemple.TempleRegionID {
		return 0
	}
	traderHunter, thief := rt.templeAssociationCounts(division)
	if pharaohtemple.EntryAllowed(enterworld.DressedJob(c), traderHunter, thief) {
		return 0
	}
	return errCodeTempleAssociation
}
