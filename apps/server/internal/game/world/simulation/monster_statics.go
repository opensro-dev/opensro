/*
===========================================================================

monster_statics.go - the division's static interest rows

A region's statics are its byRegion entries that have no mover: the
interest scan probes them per viewer answer (appendInterestStatics,
monster_worlds.go), so each region's row is built once and kept until
something it was built from changes - a listing in that region
(listRegionGid, removeRegionGid) or a mover arriving or leaving for a
gid listed there (the mover storage's roster journal). Only that
region's row is dropped. The rows used to be keyed on a division-wide
stamp, so any spawn, despawn or summon anywhere rebuilt every region a
viewer's ring asked for, probing each listed gid against the mover
map: in a cave of a few hundred listed monsters per region that
rebuild ran nearly every tick (0.4 ms of a 7 ms tick, #4587).

===========================================================================
*/

package simulation

import "slices"

/*
================
interestStaticsStamp

What a memoized viewer answer reads of the statics: the mover storage
they were derived against (a population can be handed a fresh one whose
journal restarts) and the statics generation, which moves whenever a
built row is dropped.
================
*/
type interestStaticsStamp struct {
	movers     *moverStorage
	generation uint64
}

/*
================
interestStaticsNow

Applies the mover roster journal first, so the stamp it returns
names the rows a read would be answered from.
================
*/
func (state *divisionMonsterState) interestStaticsNow() interestStaticsStamp {
	state.absorbRosterJournal()
	return interestStaticsStamp{movers: state.movers, generation: state.staticsGeneration}
}

/*
================
absorbRosterJournal

Drops the row of every region that lists a gid whose mover arrived or
left since the last read. A fresh mover storage, an overflowed
journal or a gid listed in more than one region drops every row.
================
*/
func (state *divisionMonsterState) absorbRosterJournal() {
	if state.staticsMovers != state.movers {
		state.staticsMovers = state.movers
		state.dropAllStatics()
		state.movers.takeRosterJournal()
		return
	}
	changed, overflowed := state.movers.takeRosterJournal()
	if overflowed {
		state.dropAllStatics()
		return
	}
	for _, gid := range changed {
		if _, twice := state.listedTwice[gid]; twice {
			state.dropAllStatics()
			return
		}
		if region, listed := state.listedRegion[gid]; listed {
			state.dropRegionStatics(region)
		}
	}
}

/*
================
dropRegionStatics
================
*/
func (state *divisionMonsterState) dropRegionStatics(region uint16) {
	if _, built := state.interestStatics[region]; !built {
		return
	}
	delete(state.interestStatics, region)
	state.staticsGeneration++
}

/*
================
dropAllStatics
================
*/
func (state *divisionMonsterState) dropAllStatics() {
	state.interestStatics = nil
	state.staticsGeneration++
}

/*
================
noteListing

Records which region lists gid, for absorbRosterJournal. A gid listed
in a second region is remembered as such and drops every row when
its mover changes.
================
*/
func (state *divisionMonsterState) noteListing(region uint16, gid uint32) {
	if state.listedRegion == nil {
		state.listedRegion = make(map[uint32]uint16)
	}
	if existing, listed := state.listedRegion[gid]; listed && existing != region {
		if state.listedTwice == nil {
			state.listedTwice = make(map[uint32]struct{})
		}
		state.listedTwice[gid] = struct{}{}
		return
	}
	state.listedRegion[gid] = region
}

/*
================
forgetListing

Called after one listing of gid left region's list: the gid is
forgotten only when no listing of it remains there.
================
*/
func (state *divisionMonsterState) forgetListing(region uint16, gid uint32) {
	if slices.Contains(state.byRegion[region], gid) {
		return
	}
	if _, twice := state.listedTwice[gid]; twice {
		return
	}
	delete(state.listedRegion, gid)
}

/*
================
regionStatics

The entries of byRegion[region] that have no mover. Most generated actors
have a mover once their population is active, so this keeps a scan from
probing each of them per viewer. A duplicate listing stays duplicated,
as byRegion lists it. A row is built on its region's first read and
kept until a change in that region drops it (see the file banner).
================
*/
func (state *divisionMonsterState) regionStatics(region uint16) []uint32 {
	state.absorbRosterJournal()
	if rows, ok := state.interestStatics[region]; ok {
		return rows
	}
	var rows []uint32
	for _, gid := range state.byRegion[region] {
		if !state.movers.has(gid) {
			rows = append(rows, gid)
		}
	}
	if state.interestStatics == nil {
		state.interestStatics = make(map[uint16][]uint32)
	}
	state.interestStatics[region] = rows
	return rows
}
