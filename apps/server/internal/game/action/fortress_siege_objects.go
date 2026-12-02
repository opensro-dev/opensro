/*
===========================================================================

fortress_siege_objects.go - a summoned siege object's stored row

A summoned siege object (a fortress guard, a tablet monster, a flag)
is stored when it is raised and released when it leaves the world:
its countdown expiring, its death and its guild's dismissal each end
in the same removal (simulation.Defeat), which reports the exit
(TakeSiegeObjectExits) for this owner to answer by deleting the row.
An object whose population retires without that removal is reconciled
the same way. After a restart the stored guards stand back up at
their stored points (the native startup rebuild reads the same rows);
a stored tablet monster or flag is not rebuilt, its row stays until
its object is somehow released.

The registry (Runtime.siegeObjects) says which stored row each live
gid answers to; Runtime.siegeRestored marks the divisions the startup
rebuild has visited. Both are guarded by fortressPersistMu, with the
structure rows they are saved beside.

===========================================================================
*/
package action

import (
	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
siegeObjectKey

One standing siege object's registry key: its division and gid.
================
*/
type siegeObjectKey struct {
	division string
	gid      uint32
}

/*
================
storeSiegeObject

Stores a just-raised siege object's row and registers the gid as
answering to it. A failed save is logged, never silent: the object
stands, but its row is missing until a later write.
================
*/
func (rt *Runtime) storeSiegeObject(division string, record domain.FortressSiegeObjectRecord) {
	if rt.FortressStore == nil {
		return
	}
	rt.fortressPersistMu.Lock()
	defer rt.fortressPersistMu.Unlock()
	if err := rt.FortressStore.SaveFortressSiegeObject(division, record, true); err != nil {
		log.Warnf("action: siege object %d (%s) in %s stands without its stored row: %v", record.GID, record.Codename, division, err)
		return
	}
	rt.registerSiegeObjectLocked(division, record)
}

/*
================
registerSiegeObjectLocked

The caller holds fortressPersistMu.
================
*/
func (rt *Runtime) registerSiegeObjectLocked(division string, record domain.FortressSiegeObjectRecord) {
	if rt.siegeObjects == nil {
		rt.siegeObjects = map[siegeObjectKey]domain.FortressSiegeObjectRecord{}
	}
	rt.siegeObjects[siegeObjectKey{division, record.GID}] = record
}

/*
================
deleteSiegeObjectRow

Releases one standing object's stored row, by gid. An object no
registry knows has no row to release.
================
*/
func (rt *Runtime) deleteSiegeObjectRow(division string, gid uint32) {
	rt.fortressPersistMu.Lock()
	defer rt.fortressPersistMu.Unlock()
	rt.deleteSiegeObjectRowLocked(division, gid)
}

/*
================
deleteSiegeObjectRowLocked

The caller holds fortressPersistMu.
================
*/
func (rt *Runtime) deleteSiegeObjectRowLocked(division string, gid uint32) {
	key := siegeObjectKey{division, gid}
	record, registered := rt.siegeObjects[key]
	if !registered {
		return
	}
	delete(rt.siegeObjects, key)
	if rt.FortressStore == nil {
		return
	}
	if err := rt.FortressStore.SaveFortressSiegeObject(division, record, false); err != nil {
		log.Warnf("action: siege object %d (%s) in %s left its stored row behind: %v", gid, record.Codename, division, err)
	}
}

/*
================
advanceSiegeObjects

Releases the stored rows of the siege objects that left since the
last tick: every Defeat exit (a death, a countdown, a dismissal that
did not release its own row first) and every registered object whose
population retired without one.
================
*/
func (rt *Runtime) advanceSiegeObjects(nowMs int64) {
	if rt.Monsters == nil {
		return
	}
	exits := rt.Monsters.TakeSiegeObjectExits()
	rt.fortressPersistMu.Lock()
	defer rt.fortressPersistMu.Unlock()
	for _, exit := range exits {
		rt.deleteSiegeObjectRowLocked(exit.Division, exit.GID)
	}
	for key := range rt.siegeObjects {
		if _, stands := rt.Monsters.Get(key.division, key.gid); !stands {
			rt.deleteSiegeObjectRowLocked(key.division, key.gid)
		}
	}
}

/*
================
restoreSiegeObjects

The startup rebuild, once a division's fortress structures stand:
each stored guard (the kinds with no countdown) is raised again at
its stored point in its fortress's world, under its stored guild,
and its row is re-keyed to the new gid. Stored tablet monsters and
flags are not rebuilt. Called with fortressPersistMu held, from
advanceFortressStructures; runs once per division.
================
*/
func (rt *Runtime) restoreSiegeObjects(division string, nowMs int64) {
	if rt.siegeRestored == nil {
		rt.siegeRestored = map[string]bool{}
	}
	if rt.siegeRestored[division] {
		return
	}
	rt.siegeRestored[division] = true
	stored, err := rt.FortressStore.FortressSiegeObjects(division)
	if err != nil {
		log.Warnf("action: stored siege objects in %s unreadable, no guard rebuilt: %v", division, err)
		return
	}
	if len(stored) == 0 {
		return
	}
	worlds := rt.fortressWorlds()
	for _, record := range stored {
		ref, known := rt.Monsters.ReferenceByCodename(record.Codename)
		if !known {
			log.Warnf("action: stored siege object %d in %s names %s, which no reference knows; left stored", record.GID, division, record.Codename)
			continue
		}
		if !simulation.SiegeGuardKind(ref) {
			continue
		}
		world, known := worlds[record.FortressID]
		if !known {
			continue
		}
		lease, admitted := rt.Monsters.PopulationLease(division, world)
		if !admitted {
			continue
		}
		gid, spawned := rt.Monsters.SpawnQuestMonsterGID(simulation.QuestMonsterSpawn{
			Division: division, Population: lease, Codename: record.Codename,
			Position:      simulation.Spawn{RegionID: record.RegionID, X: record.X, Y: record.Y, Z: record.Z},
			FixedPosition: true, SiegeGuildID: uint32(record.GuildID),
			SiegeGuildName: rt.guildName(division, record.GuildID), NowMs: nowMs,
		})
		if !spawned {
			log.Warnf("action: stored guard %s for guild %d in %s did not land at its stored point; left stored", record.Codename, record.GuildID, division)
			continue
		}
		rebuilt := record
		rebuilt.GID = gid
		rt.registerSiegeObjectLocked(division, rebuilt)
		if gid == record.GID {
			continue
		}
		if err := rt.FortressStore.SaveFortressSiegeObject(division, rebuilt, true); err != nil {
			log.Warnf("action: rebuilt guard %s in %s stands without its row under gid %d: %v", record.Codename, division, gid, err)
			continue
		}
		if err := rt.FortressStore.SaveFortressSiegeObject(division, record, false); err != nil {
			log.Warnf("action: rebuilt guard %s in %s left its pre-restart row behind: %v", record.Codename, division, err)
		}
	}
}
