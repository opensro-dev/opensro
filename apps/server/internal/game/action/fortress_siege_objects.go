/*
===========================================================================

fortress_siege_objects.go - a summoned siege object's stored row

A summoned siege object (a fortress guard, a tablet monster, a flag)
is stored when it is raised and released when it leaves the world:
its countdown expiring, its death and its guild's dismissal each end
in the same removal (simulation.Defeat), which reports the exit
(TakeSiegeObjectExits) for this owner to answer by deleting the row.
An object whose population retires without that removal is reconciled
the same way. A restart stands none of them back up: a siege object
lives only while it stands (its lifetime is memory-only), so no boot
path reads the stored rows. Rows of objects that did not survive the
restart stay in the store for the war's settle, as a flag's or tablet
monster's row always did.

The registry (Runtime.siegeObjects) says which stored row each live
gid answers to. It is guarded by fortressPersistMu, with the
structure rows it is saved beside.

===========================================================================
*/
package action

import (
	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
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
