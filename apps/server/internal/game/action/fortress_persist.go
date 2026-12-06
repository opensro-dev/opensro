/*
===========================================================================

fortress_persist.go - fortress structures across a restart

The siege tick persists its fortress every thirty seconds (natively the
siege tick's slot 0), and a structure's row is rewritten once its
hit points have moved by 500 or its state changed
(the native vitals publication, 0x1F4). After a restart the
first tick that finds every fortress world's structures standing puts each
zone's stored occupant, hit points and state back on it. A row's RefObjID
is the zone's occupant: 0 is a vacant zone (a demolished structure;
on a headquarters or defensive site, its level-0 base), any
other reference stands there even when it is not the nest's authored
default (construction, upgrade); a zone with no row keeps the default.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

const (
	fortressPersistPeriodMs = 30000
	structureHPSaveDelta    = 500
)

/*
================
savedStructureKey
================
*/
type savedStructureKey struct {
	division string
	fortress uint32
	zone     uint32
}

/*
================
fortressPersistence

What this runtime last saved and restored, owned by advanceFortressStructures.
================
*/
type fortressPersistence struct {
	saved    map[savedStructureKey]domain.FortressStructureRecord
	restored map[string]bool
	lastMs   map[string]int64
}

/*
================
advanceFortressStructures
================
*/
func (rt *Runtime) advanceFortressStructures(nowMs int64) {
	if rt.Fortresses == nil || rt.Monsters == nil || rt.FortressStore == nil {
		return
	}
	rt.fortressPersistMu.Lock()
	defer rt.fortressPersistMu.Unlock()
	p := &rt.fortressPersist
	if p.saved == nil {
		p.saved, p.restored, p.lastMs = map[savedStructureKey]domain.FortressStructureRecord{}, map[string]bool{}, map[string]int64{}
	}
	for _, division := range rt.Fortresses.Divisions() {
		if !p.restored[division] && !rt.restoreFortressStructures(division, nowMs) {
			continue
		}
		p.restored[division] = true
		if nowMs-p.lastMs[division] < fortressPersistPeriodMs {
			continue
		}
		p.lastMs[division] = nowMs
		rt.saveFortressStructures(division)
	}
}

/*
================
fortressWorlds

Each fortress of the shipped catalog with its world.
================
*/
func (rt *Runtime) fortressWorlds() map[uint32]instance.ID {
	out := map[uint32]instance.ID{}
	for _, definition := range instance.Shipped() {
		if fortressID, ok := rt.Fortresses.ForWorld(definition); ok {
			out[fortressID] = instance.Pack(definition.ID, portalWorldLayer)
		}
	}
	return out
}

/*
================
restoreFortressStructures

Applies the stored rows once every fortress world's structures stand;
false until then (the populations spawn on their first hive tick).
================
*/
func (rt *Runtime) restoreFortressStructures(division string, nowMs int64) bool {
	byZone := map[savedStructureKey]monster.Instance{}
	for fortressID, world := range rt.fortressWorlds() {
		structures := rt.Monsters.WorldStructures(division, world)
		if len(structures) == 0 {
			return false
		}
		for _, row := range structures {
			byZone[savedStructureKey{division, fortressID, row.Nest.EventStructID}] = row
		}
	}
	stored, err := rt.FortressStore.FortressStructures(division)
	if err != nil {
		return false
	}
	worlds := rt.fortressWorlds()
	for _, record := range stored {
		if record.RefObjID == 0 {
			// The v1.188 server never registers a row of no object (an
			// unknown reference stops its spawn pass), and a site's camp
			// leaves its level-0 base behind: an empty row on a site is
			// that base.
			record.RefObjID = rt.siteBase(division, worlds[record.FortressID], record.EventStructID)
		}
		key := savedStructureKey{division, record.FortressID, record.EventStructID}
		row, ok := byZone[key]
		if !ok || row.Ref.RefObjID != record.RefObjID {
			world, known := worlds[record.FortressID]
			if !known || !rt.Monsters.SetStructureOccupant(division, world, record.EventStructID, record.RefObjID, nowMs) {
				continue
			}
			rt.fortressPersist.saved[key] = record
			if record.RefObjID == 0 {
				continue
			}
			if row, ok = rt.structureOnZone(division, world, record.EventStructID); !ok {
				continue
			}
		}
		rt.Monsters.RestoreStructure(division, row.Gid, record.HP, record.State)
		rt.fortressPersist.saved[key] = record
		if row.Ref.TypeID4 == structureKindHeadquarters && record.OwnerGuildID != 0 {
			rt.fortressCamps.set(fortressCampKey{division, record.FortressID, record.EventStructID}, record.OwnerGuildID)
			rt.nameCampOwner(division, worlds[record.FortressID], record.EventStructID, record.OwnerGuildID)
		}
		if row.Ref.TypeID4 == structureKindBarricade && record.OwnerGuildID != 0 {
			rt.fortressBarricades.set(fortressCampKey{division, record.FortressID, record.EventStructID}, record.OwnerGuildID)
		}
	}
	return true
}

/*
================
structureRowOwner

The guild a structure's row is stored under: a camp and a barricade
keep the guild that built them, every other structure is the holder's.
================
*/
func (rt *Runtime) structureRowOwner(division string, record fortress.Record, row monster.Instance) int64 {
	key := fortressCampKey{division, record.ID, row.Nest.EventStructID}
	switch row.Ref.TypeID4 {
	case structureKindHeadquarters:
		return rt.fortressCamps.owner(key)
	case structureKindBarricade:
		if built := rt.fortressBarricades.owner(key); built != 0 {
			return built
		}
	}
	return record.Holder()
}

/*
================
saveFortressStructures

Writes every structure whose row moved enough since it was last saved.
================
*/
func (rt *Runtime) saveFortressStructures(division string) {
	for fortressID, world := range rt.fortressWorlds() {
		record, _ := rt.Fortresses.Get(division, fortressID)
		for _, row := range rt.Monsters.WorldStructures(division, world) {
			key := savedStructureKey{division, fortressID, row.Nest.EventStructID}
			next := domain.FortressStructureRecord{
				FortressID: fortressID, EventStructID: row.Nest.EventStructID, RefObjID: row.Ref.RefObjID,
				OwnerGuildID: rt.structureRowOwner(division, record, row), HP: row.CurrentHP, State: row.StructureState,
			}
			previous, saved := rt.fortressPersist.saved[key]
			// The made time is the upgrade's, not the tick's: keep it.
			next.MadeAtMs = previous.MadeAtMs
			if saved && previous.RefObjID == next.RefObjID && previous.State == next.State &&
				previous.OwnerGuildID == next.OwnerGuildID && hpDelta(previous.HP, next.HP) < structureHPSaveDelta {
				continue
			}
			if rt.FortressStore.SaveFortressStructure(division, next, true) == nil {
				rt.fortressPersist.saved[key] = next
			}
		}
	}
}

/*
================
hpDelta
================
*/
func hpDelta(a, b uint32) uint32 {
	if a > b {
		return a - b
	}
	return b - a
}

/*
================
forceFortressSave

A reinstall rewrites every row on the next tick.
================
*/
func (rt *Runtime) forceFortressSave(division string) {
	rt.fortressPersistMu.Lock()
	defer rt.fortressPersistMu.Unlock()
	if rt.fortressPersist.lastMs != nil {
		rt.fortressPersist.lastMs[division] = -fortressPersistPeriodMs
	}
}

/*
================
structureOnZone

The structure standing on a fortress world's event zone.
================
*/
func (rt *Runtime) structureOnZone(division string, world instance.ID, zone uint32) (monster.Instance, bool) {
	for _, row := range rt.Monsters.WorldStructures(division, world) {
		if row.Nest.EventStructID == zone {
			return row, true
		}
	}
	return monster.Instance{}, false
}
