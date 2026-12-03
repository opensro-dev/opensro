/*
===========================================================================

fortress_settle.go - a capture's and a war end's native settlement

The native war rules settle a fortress the moment it changes hands
and again when the war ends: _SiegeFortressTempFinished runs at a
temporary capture, _SiegeFortressFinished at the war's end (the
server's QUERY_SIEGE_TEMP_FINISHED and QUERY_SIEGE_FINISHED jobs).
Both delete the barricades and reset the camps to their empty sites.
A capture then drops every heart, tower, gate and defensive
position (TID4 1-4) one upgrade level - level 1 stays - at that
level's full hit points under the temporary holder, and deletes
every siege object (guards, flags, tablet monsters). A war's end
keeps a held fortress's structures exactly as they stand, level and
hit points, deleting only the flags and tablet monsters, while a
fortress that changed hands starts again at base level under its
new owner with every siege object gone.

During the war, a destroyed barricade is removed for good
(RequestStructRemove), which frees its zone, and a destroyed camp
is re-queued as its empty HEADQUARTERS_00 site (this port's empty
site is the vacant nest: the template keeps no site reference
standing), so its guild may build again.

A structure's stone damage needs no sweep here: contributions are
per-instance and die with the replaced stone.

Later ISRO-R procedure variants drop the barricade delete's
fortress filter and skip TID4 4 in the temporary drop; those are
later bugs, not the v1.150/v1.188 rules this port follows.
===========================================================================
*/
package action

import (
	"sort"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// structureKindDefensivePosition is the defensive position's TID4:
	// the last of the kinds (1-4) a capture or a war end settles
	// (v1.188 _SiegeFortressTempFinished / _SiegeFortressFinished).
	structureKindDefensivePosition uint8 = 4
)

/*
================
structureSettle

One fortress settlement: which fortress, in which world, under which
holder, at what tick. Base is the war-end reset: true puts every
structure back on its nest's authored structure at base level;
false (the capture) drops every structure one upgrade level.
================
*/
type structureSettle struct {
	division   string
	fortressID uint32
	world      instance.ID
	holder     int64
	nowMs      int64
	base       bool
}

/*
================
settleFortressStructures

Every standing TID4 1-4 structure of the fortress is reinstalled at
its settled level (see structureSettle) at that level's full hit
points under the holder. Camps (TID4 5) settle by the camp ledger
(clearFortressCamps) and barricades (TID4 6) are deleted
(removeFortressBarricades); neither is this loop's business.
================
*/
func (rt *Runtime) settleFortressStructures(s structureSettle) {
	if rt.Monsters == nil {
		return
	}
	for _, row := range rt.Monsters.WorldStructures(s.division, s.world) {
		rt.settleStructureRow(s, row)
	}
}

/*
================
settleStructureRow

One structure's settlement: its zone's occupant becomes the settled
reference at full hit points, the zone's owner becomes the holder
(the spawn reads the owners map, so the occupant swap comes first),
and the settled row is stored as made now.
================
*/
func (rt *Runtime) settleStructureRow(s structureSettle, row monster.Instance) {
	kind := row.Ref.TypeID4
	if kind < structureKindFortStone || kind > structureKindDefensivePosition {
		return
	}
	target := rt.settledStructureRef(s, row)
	zone := row.Nest.EventStructID
	if !rt.Monsters.SetStructureOccupant(s.division, s.world, zone, target.RefObjID, s.nowMs) {
		return
	}
	if s.holder != 0 {
		rt.Monsters.SetStructureOwner(s.division, s.world, zone, uint32(s.holder), rt.guildName(s.division, s.holder))
	}
	rt.storeStructureRow(s.division, domain.FortressStructureRecord{
		FortressID: s.fortressID, EventStructID: zone, RefObjID: target.RefObjID,
		OwnerGuildID: s.holder, HP: target.MaxHP, MadeAtMs: s.nowMs,
	})
}

/*
================
settledStructureRef

The reference a structure settles to. Base settlement is the nest's
authored structure. A capture drops one upgrade level: the previous
level is the row of siegestructupgradedata.txt whose target is the
standing structure (the table read backwards); a structure whose
codename no row targets - level 1, or a kind the table does not know
- stays as it is.
================
*/
func (rt *Runtime) settledStructureRef(s structureSettle, row monster.Instance) monster.MonsterRef {
	if s.base {
		if base, _, found := rt.Monsters.StructureZone(s.division, s.world, row.Nest.EventStructID); found && base.RefObjID != 0 {
			return base
		}
		return row.Ref
	}
	source := structureUpgradeReverse(rt.structureUpgrades)[row.Ref.Codename]
	if source == "" || source == row.Ref.Codename {
		return row.Ref
	}
	if previous, ok := rt.Monsters.ReferenceByCodename(source); ok {
		return previous
	}
	return row.Ref
}

/*
================
structureUpgradeReverse

The upgrade table read backwards: target codename to the codename
that upgrades into it. Two rows never target the same structure
natively; if data did, the lowest codename wins so the walk stays
deterministic.
================
*/
func structureUpgradeReverse(table structureUpgradeTable) map[string]string {
	sources := make([]string, 0, len(table))
	for source := range table {
		sources = append(sources, source)
	}
	sort.Strings(sources)
	reverse := make(map[string]string, len(sources))
	for _, source := range sources {
		noteUpgradeTargets(table[source], source, reverse)
	}
	return reverse
}

/*
================
noteUpgradeTargets

Each target of one upgrade row claims its source, first claim wins.
================
*/
func noteUpgradeTargets(targets [structureUpgradeTargets]string, source string, reverse map[string]string) {
	for _, target := range targets {
		if target == "" {
			continue
		}
		if _, taken := reverse[target]; !taken {
			reverse[target] = source
		}
	}
}

/*
================
removeFortressBarricades

Every barricade (TID4 6) of the fortress is deleted, as both native
settlements delete them.
================
*/
func (rt *Runtime) removeFortressBarricades(s structureSettle) {
	if rt.Monsters == nil {
		return
	}
	for _, row := range rt.Monsters.WorldStructures(s.division, s.world) {
		rt.removeBarricadeRow(s, row)
	}
}

/*
================
removeBarricadeRow

One barricade's removal: its zone is vacated (the removal frees the
zone; RequestStructRemove) and the vacancy is stored as a structure
row of no object under the holder, the shape a demolition stores.
Reports whether the barricade went.
================
*/
func (rt *Runtime) removeBarricadeRow(s structureSettle, row monster.Instance) bool {
	if row.Ref.TypeID4 != structureKindBarricade {
		return false
	}
	zone := row.Nest.EventStructID
	if !rt.Monsters.SetStructureOccupant(s.division, s.world, zone, 0, s.nowMs) {
		return false
	}
	rt.fortressBarricades.drop(fortressCampKey{s.division, s.fortressID, zone})
	rt.storeStructureRow(s.division, domain.FortressStructureRecord{
		FortressID: s.fortressID, EventStructID: zone, OwnerGuildID: s.holder,
	})
	return true
}

/*
================
settleDestroyedBarricade

A destroyed barricade does not stay a destroyed row: it is removed
for good, which frees its zone, and the fortress world hears the new
roster.
================
*/
func (rt *Runtime) settleDestroyedBarricade(division string, record fortress.Record, world instance.ID, row monster.Instance, nowMs int64) {
	settle := structureSettle{division: division, fortressID: record.ID, world: world, holder: record.Holder(), nowMs: nowMs}
	if rt.removeBarricadeRow(settle, row) {
		rt.pushStructureRoster(division, record.ID, world)
	}
}

/*
================
settleDestroyedCamp

A destroyed camp returns to its empty site: the camp ledger entry
goes, the zone empties and the vacancy is stored, so its guild may
build again (the native re-queue as HEADQUARTERS_00, owner 0), and
the fortress world hears the new roster.
================
*/
func (rt *Runtime) settleDestroyedCamp(division string, record fortress.Record, world instance.ID, row monster.Instance, nowMs int64) {
	zone := row.Nest.EventStructID
	rt.fortressCamps.drop(fortressCampKey{division, record.ID, zone})
	if !rt.Monsters.SetStructureOccupant(division, world, zone, 0, nowMs) {
		return
	}
	rt.storeStructureRow(division, domain.FortressStructureRecord{FortressID: record.ID, EventStructID: zone})
	rt.pushStructureRoster(division, record.ID, world)
}

/*
================
sweepFortressSiegeObjects

The siege objects of a fortress are released: standing ones are
defeated and their stored rows deleted; stored rows whose object
does not stand are deleted outright. All sweeps every object - the
capture and the changed-hands war end; otherwise (the held war end)
the guards keep standing and only flags and tablet monsters go.

INFERENCE: a stored row whose codename no reference knows is swept
in both modes: it cannot be proven a guard, and the native finished
rules delete what is not a guard.
================
*/
func (rt *Runtime) sweepFortressSiegeObjects(division string, fortressID uint32, world instance.ID, all bool) {
	if rt.Monsters == nil {
		return
	}
	swept := map[uint32]bool{}
	for _, row := range rt.Monsters.WorldSiegeObjects(division, world) {
		if all || !siegeObjectIsGuard(row.Ref) {
			swept[row.Gid] = true
		}
	}
	for gid := range swept {
		if !rt.releaseSiegeObject(division, gid) {
			rt.deleteSiegeObjectRow(division, gid)
		}
	}
	rt.sweepStoredSiegeObjects(division, fortressID, all, swept)
}

/*
================
sweepStoredSiegeObjects

The stored half of a sweep: the fortress's stored rows whose object
was not swept standing. A standing guard kept by the sweep is left
stored; anything else goes.
================
*/
func (rt *Runtime) sweepStoredSiegeObjects(division string, fortressID uint32, all bool, swept map[uint32]bool) {
	rt.fortressPersistMu.Lock()
	var stored []domain.FortressSiegeObjectRecord
	for key, record := range rt.siegeObjects {
		if key.division == division && record.FortressID == fortressID {
			stored = append(stored, record)
		}
	}
	rt.fortressPersistMu.Unlock()
	for _, record := range stored {
		if swept[record.GID] {
			continue
		}
		ref, known := rt.Monsters.ReferenceByCodename(record.Codename)
		if !all && known && siegeObjectIsGuard(ref) {
			continue
		}
		rt.deleteSiegeObjectRow(division, record.GID)
	}
}

/*
================
siegeObjectIsGuard

A guard keeps standing at a held fortress's war end; a flag does
not. A flag shares the guard band, so the flag test comes first.
================
*/
func siegeObjectIsGuard(ref monster.MonsterRef) bool {
	if monster.SiegeFlag(ref) {
		return false
	}
	return simulation.SiegeGuardKind(ref)
}
