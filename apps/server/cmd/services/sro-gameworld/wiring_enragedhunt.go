/*
===========================================================================

wiring_enragedhunt.go - the Enraged Unique Hunt's world on the GameWorld

Port-only, custom (SRO_SERVER_MISSIONS). The event handler
(servermission/enragedhunt) decides; this adapter answers it from the
monster population (simulation/enraged*.go) and the action runtime
(the aura's token, action/enraged_unique.go):

  - the variants and the scaling are the boot template's;
  - the search runs on the real geometry, with the town areas
    (regioninfo.txt) as forbidden ground beside the safe-zone regions;
  - every unique is named by the event's stable key; the adapter maps it
    to the gid the population gave it, and to nothing once forgotten;
  - the region names are textzonename's;
  - the hunting grounds are the ordinary nests inside regioninfo.txt's
    #FIELD sections the hunt names, grouped by monster once per field
    set (the nest template never changes), and only the nests a world
    map guide tile of their monster holds, as the Treasure Rush's
    (#6662): the client always tints the ground a unique stands in, and
    its zone points at that tile's middle.

The adapter holds no state that must survive a restart: the engine
cancels a running hunt on restart and monsters are never persisted.

===========================================================================
*/
package main

import (
	"slices"
	"strings"
	"sync"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/servermission/enragedhunt"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/guidearea"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/optionalteleport"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/townarea"
)

/*
================
enragedWorld
================
*/
type enragedWorld struct {
	monsters *simulation.MonsterState
	items    *action.Runtime
	zones    map[uint16]string
	towns    *townarea.Areas
	fields   map[string]*townarea.Field
	// reachable says whether players can walk to a point (nil: not asked).
	reachable func(simulation.Spawn) bool
	mu        sync.Mutex
	// grounds keeps each field set's hunting grounds (groundsKey).
	grounds map[string][]simulation.EnragedGround
	// placed maps division and key to the gid; zero records a refused
	// spawn.
	placed map[enragedKey]uint32
	// rewards keeps each placed unique's ranked rewards by gid
	// (wiring_enragedhunt_rewards.go).
	rewards map[enragedGid]*enragedRewardRecord
	// random draws the bonus picks; nil is the process's source.
	random func(int) int
}

/*
================
enragedKey
================
*/
type enragedKey struct {
	division string
	key      string
}

/*
================
newEnragedWorld

Nil when the population or the runtime is missing (no hunt can run).
A missing town table only narrows the forbidden ground to the safe-zone
regions, and says so.
================
*/
func newEnragedWorld(monsters *simulation.MonsterState, items *action.Runtime, water *movement.WaterValidator, textdataDir string) *enragedWorld {
	if monsters == nil || items == nil {
		return nil
	}
	world := &enragedWorld{monsters: monsters, items: items, placed: map[enragedKey]uint32{}}
	if water != nil {
		world.reachable = water.OpenGround
	}
	items.EnragedUniqueKilled = world.killed
	items.EnragedUniqueRanked = world.ranked
	if textdataDir == "" {
		return world
	}
	world.zones = optionalteleport.ZoneNames(textdataDir)
	if fields, err := townarea.LoadFields(textdataDir); err != nil {
		log.WithError(err).Warn("server missions: no field areas; an Enraged hunt over hunting grounds is refused")
	} else {
		world.fields = fields
	}
	towns, err := townarea.Load(textdataDir)
	if err != nil {
		log.WithError(err).Warn("server missions: no town areas; the Enraged hunt keeps off the safe-zone regions only")
		return world
	}
	world.towns = towns
	return world
}

/*
================
enragedWorld.Variant
================
*/
func (w *enragedWorld) Variant(base, build string) (enragedhunt.Variant, bool) {
	ref, ok := w.monsters.EnragedVariant(base, enragedBuild(build))
	if !ok {
		return enragedhunt.Variant{}, false
	}
	return enragedhunt.Variant{RefObjID: ref.RefObjID, Name: ref.DisplayName()}, true
}

/*
================
enragedBuild
================
*/
func enragedBuild(build string) monster.UniqueBuild {
	if build == "STR" {
		return monster.UniqueBuildSTR
	}
	return monster.UniqueBuildINT
}

/*
================
enragedWorld.BootScaling
================
*/
func (w *enragedWorld) BootScaling() *monster.EnragedScaling {
	return w.monsters.EnragedScaling()
}

/*
================
enragedWorld.Search
================
*/
func (w *enragedWorld) Search(division string, request enragedhunt.SearchRequest) (enragedhunt.Placement, bool) {
	search := simulation.EnragedSearch{Division: division, LeashUnits: request.LeashUnits,
		Attempts: request.Attempts, Forbidden: w.forbidden, Reachable: w.reachable, SpawnPoints: request.SpawnPoints}
	if len(request.Fields) > 0 {
		// A field set without a ground draws nothing, never every nest.
		if search.Grounds = w.groundsOf(request.Fields); len(search.Grounds) == 0 {
			return enragedhunt.Placement{}, false
		}
	}
	at, ground, ok := w.monsters.SearchEnragedGround(search)
	if !ok {
		return enragedhunt.Placement{}, false
	}
	return enragedhunt.Placement{RegionID: at.RegionID, X: at.X, Y: at.Y, Z: at.Z,
		Zone: w.zoneOrWilds(at.RegionID), Ground: ground, GroundCentre: groundCentre(ground, at.RegionID)}, true
}

/*
================
enragedWorld.FieldKnown
================
*/
func (w *enragedWorld) FieldKnown(field string) bool {
	return w.fields[field] != nil
}

/*
================
enragedWorld.HuntingGrounds
================
*/
func (w *enragedWorld) HuntingGrounds(fields []string) int {
	return len(w.groundsOf(fields))
}

/*
================
enragedWorld.groundsOf

The fields' hunting grounds, computed once per field set: the regions
their #FIELD sections hold ground in, then the ordinary nests there by
monster that the world map guide can tint (guideGrounds). An unknown
field adds no region.
================
*/
func (w *enragedWorld) groundsOf(fields []string) []simulation.EnragedGround {
	key := groundsKey(fields)
	w.mu.Lock()
	defer w.mu.Unlock()
	if grounds, ok := w.grounds[key]; ok {
		return grounds
	}
	regions := map[uint16]bool{}
	for _, name := range fields {
		field := w.fields[name]
		if field == nil {
			continue
		}
		for _, region := range field.Regions() {
			regions[region] = true
		}
	}
	grounds := guideGrounds(w.monsters.EnragedGrounds(regions))
	if w.grounds == nil {
		w.grounds = map[string][]simulation.EnragedGround{}
	}
	w.grounds[key] = grounds
	return grounds
}

/*
================
guideGrounds

Each ground cut to the nests one of its monster's world map guide tiles
holds (guidearea, the client's own guide); a monster the guide does not
list, or left without such a nest, is dropped. The Treasure Rush cuts
its grounds the same way (tileGrounds).
================
*/
func guideGrounds(grounds []simulation.EnragedGround) []simulation.EnragedGround {
	var kept []simulation.EnragedGround
	for _, ground := range grounds {
		var nests []monster.NestRow
		for _, nest := range ground.Nests {
			if groundCentre(ground.Codename, nest.RegionID) != 0 {
				nests = append(nests, nest)
			}
		}
		if len(nests) > 0 {
			kept = append(kept, simulation.EnragedGround{Codename: ground.Codename, Nests: nests})
		}
	}
	return kept
}

/*
================
groundCentre

The middle of the codename's guide tile holding the region
(guidearea.Tile.Centre), the zone's public point; 0 when no tile does.
================
*/
func groundCentre(codename string, regionID uint16) uint16 {
	for _, tile := range guidearea.Tiles(codename) {
		if tile.Holds(regionID) {
			return tile.Centre()
		}
	}
	return 0
}

/*
================
groundsKey

One key per field set, whatever the order its file lists them in.
================
*/
func groundsKey(fields []string) string {
	sorted := slices.Clone(fields)
	slices.Sort(sorted)
	return strings.Join(sorted, "\x00")
}

/*
================
enragedWorld.SpawnPoints
================
*/
func (w *enragedWorld) SpawnPoints(codename string) int {
	return len(w.monsters.EnragedSpawnPoints([]string{codename}))
}

/*
================
enragedWorld.forbidden

The town areas (regioninfo.txt): the leash and the search keep off them.
================
*/
func (w *enragedWorld) forbidden(pose monster.Pose) bool {
	return w.towns != nil && w.towns.Contains(worldgeom.RegionXZ{RegionID: pose.RegionID, X: pose.X, Z: pose.Z})
}

/*
================
enragedWorld.Spawn

Places the unique in the division's open world. A refused spawn is
recorded, so the handler reads it back as refused and retries. The
point goes to the server log (operators and local tests find the unique
there); never to a player.
================
*/
func (w *enragedWorld) Spawn(division string, request enragedhunt.SpawnRequest) {
	var gid uint32
	for _, population := range w.monsters.OpenWorldPopulations() {
		if population.Division != division {
			continue
		}
		gid, _ = w.items.SpawnEnraged(simulation.EnragedSpawn{
			Division: division, Population: population.Lease, RefObjID: request.RefObjID,
			At:         simulation.Spawn{RegionID: request.At.RegionID, X: request.At.X, Y: request.At.Y, Z: request.At.Z},
			LeashUnits: request.LeashUnits, ReturnMs: request.ReturnMs, ReturnAttempts: request.ReturnAttempts,
			LifetimeMs: request.LifetimeMs, ZoneName: w.zoneOrWilds(request.At.RegionID),
			Forbidden: w.forbidden, NowMs: request.NowMs,
		}, request.AuraSkillID)
		break
	}
	if gid != 0 {
		// The operator's log only: no player-facing line carries the point.
		log.Infof("server missions: Enraged unique %d (ref %d, key %s) placed in region 0x%04x at x %.0f z %.0f",
			gid, request.RefObjID, request.Key, request.At.RegionID, request.At.X, request.At.Z)
	}
	w.remember(division, gid, request.Rewards)
	w.mu.Lock()
	defer w.mu.Unlock()
	w.placed[enragedKey{division, request.Key}] = gid
}

/*
================
enragedWorld.gidOf
================
*/
func (w *enragedWorld) gidOf(division, key string) (uint32, bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	gid, ok := w.placed[enragedKey{division, key}]
	return gid, ok
}

/*
================
enragedWorld.Fate

Killed only once the settlement ranked it (or the grace for one passed,
enragedWorld.settled), with the lines it ranked: until then a corpse
still reads as placed, so the event never ends the slot and forgets the
rules the settlement is about to ask for (as treasureWorld.Fate).
================
*/
func (w *enragedWorld) Fate(division, key string) enragedhunt.Fate {
	gid, ok := w.gidOf(division, key)
	if !ok {
		return enragedhunt.Fate{State: enragedhunt.FateUnknown}
	}
	if gid == 0 {
		return enragedhunt.Fate{State: enragedhunt.FateRefused}
	}
	fate := w.monsters.EnragedFate(division, gid)
	out := enragedhunt.Fate{Gid: gid, SpawnedAtMs: fate.SpawnedAtMs, EndedAtMs: fate.EndedAtMs}
	done := false
	if fate.Killed {
		done, out.Ranking = w.settled(division, gid, fate.EndedAtMs)
	}
	switch {
	case done:
		out.State = enragedhunt.FateKilled
	case fate.Killed, fate.Alive:
		out.State = enragedhunt.FatePlaced
	case fate.Removed:
		out.State = enragedhunt.FateRemoved
	default:
		out.State = enragedhunt.FateVanished
	}
	return out
}

/*
================
enragedWorld.Remove
================
*/
func (w *enragedWorld) Remove(division, key string) {
	if gid, ok := w.gidOf(division, key); ok && gid != 0 {
		w.monsters.RemoveEnraged(division, gid)
	}
}

/*
================
enragedWorld.Forget
================
*/
func (w *enragedWorld) Forget(division, key string) {
	gid, ok := w.gidOf(division, key)
	if !ok {
		return
	}
	if gid != 0 {
		w.monsters.ForgetEnraged(division, gid)
		w.forgetRewards(division, gid, w.monsters.CurrentTimeMillis())
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	delete(w.placed, enragedKey{division, key})
}

/*
================
enragedWorld.zoneOrWilds

The region's native name for the appearance notice, or the event's
stand-in for a region textzonename does not name.
================
*/
func (w *enragedWorld) zoneOrWilds(regionID uint16) string {
	if name := w.zones[regionID]; name != "" {
		return name
	}
	return enragedhunt.UnknownZone
}

/*
================
enragedWorld.CheckItem

A bonus reward is checked as a Treasure Rush chest's is: the same drop
rules any monster drop meets, and pickability.
================
*/
func (w *enragedWorld) CheckItem(codename string, quantity int) error {
	return w.items.CheckTreasureItem(codename, quantity)
}
