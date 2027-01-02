/*
===========================================================================

wiring_treasurerush.go - the Treasure Rush's world on the GameWorld

Port-only, custom (SRO_SERVER_MISSIONS). The event handler
(servermission/treasurerush) decides; this adapter answers it from the
monster population (simulation/treasure.go), the movement geometry and
the action runtime (action/treasure_chest.go):

  - the fields are regioninfo.txt's #FIELD sections (townarea.LoadFields)
    and the towns its #TOWN sections, forbidden ground beside the
    safe-zone regions;
  - a point is kept only on walkable outdoor ground, at the terrain's own
    height (no deck, roof or bridge), out of water, out of closed
    objects and event zones, and away from the event's other chests;
  - every chest is named by the event's stable key; the adapter maps it
    to the gid the population gave it and to its contents, and pays the
    contents once, to the final hit's player (Runtime
    .TreasureChestDestroyed), with the chest's Activity Honor under the
    event's key, before it reports the chest destroyed.

The adapter holds no state that must survive a restart: the engine
cancels a running event on restart, monsters are never persisted, and a
contents record dies with its chest.

===========================================================================
*/
package main

import (
	"maps"
	"math"
	"math/rand/v2"
	"slices"
	"strings"
	"sync"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/servermission/treasurerush"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/guidearea"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/townarea"
)

const (
	// treasureDeckSlack is how far above the terrain a chest's ground may
	// stand: more is a deck, a roof or a bridge, not the field's ground
	// (world units, 10 per metre).
	treasureDeckSlack = 20
	// treasureDryMargin is how far above a water surface the ground must
	// be: a shore whose ground sits just under the waterline is water.
	treasureDryMargin = 5
	// treasureNestScatter is the scatter around a ground's nest when the
	// nest names no generate radius, in world units (the Enraged hunt's).
	treasureNestScatter = 100
	// treasureSettleGrace is how long a chest's corpse may wait for its
	// settlement before the adapter reports it destroyed with no finder
	// (a death no settlement answered pays nothing).
	treasureSettleGrace = 5 * time.Second
	// treasureHonorRefPrefix opens a chest's honor ledger reference; the
	// event's key (tr<instance>:<slot>) makes it one per chest.
	treasureHonorRefPrefix = "treasure-rush:"
)

/*
================
treasureWorld
================
*/
type treasureWorld struct {
	monsters *simulation.MonsterState
	items    *action.Runtime
	water    *movement.WaterValidator
	fields   map[string]*townarea.Field
	towns    *townarea.Areas
	random   func() float64
	mu       sync.Mutex
	// placed maps division and key to its chest; a zero gid records a
	// refused spawn. byGid finds the key of a destroyed chest.
	placed map[treasureKey]*treasureChest
	byGid  map[treasureGid]treasureKey
	// grounds caches each field's hunting grounds and their nests.
	grounds map[string]map[treasurerush.Ground][]monster.NestRow
}

/*
================
treasureKey / treasureGid
================
*/
type treasureKey struct {
	division string
	key      string
}

type treasureGid struct {
	division string
	gid      uint32
}

/*
================
treasureChest

One placed chest: its contents until they are paid, then its finder.
================
*/
type treasureChest struct {
	gid         uint32
	contents    []loot.DropItem
	honor       int64
	key         string
	reservation time.Duration
	paid        bool
	winner      string
	paidAtMs    int64
}

/*
================
newTreasureWorld

Nil when the population, the runtime, the geometry or the field table is
missing: no Treasure Rush can run, and the kind is not registered. A
missing town table only narrows the forbidden ground to the safe-zone
regions, and says so. On, the runtime pays the chests through it.
================
*/
func newTreasureWorld(monsters *simulation.MonsterState, items *action.Runtime, water *movement.WaterValidator, textdataDir string) *treasureWorld {
	if monsters == nil || items == nil || water == nil || textdataDir == "" {
		return nil
	}
	fields, err := townarea.LoadFields(textdataDir)
	if err != nil {
		log.WithError(err).Warn("server missions: no field areas; the Treasure Rush cannot run")
		return nil
	}
	world := &treasureWorld{monsters: monsters, items: items, water: water, fields: fields, random: rand.Float64,
		placed: map[treasureKey]*treasureChest{}, byGid: map[treasureGid]treasureKey{}}
	if towns, err := townarea.Load(textdataDir); err != nil {
		log.WithError(err).Warn("server missions: no town areas; the Treasure Rush keeps off the safe-zone regions only")
	} else {
		world.towns = towns
	}
	items.TreasureChestDestroyed = world.destroyed
	return world
}

/*
================
treasureWorld.BootChests
================
*/
func (w *treasureWorld) BootChests() []monster.TreasureChestSpec {
	var specs []monster.TreasureChestSpec
	for _, rarity := range monster.TreasureRarities {
		ref, ok := w.monsters.TreasureChestRef(rarity)
		look, styled := w.monsters.TreasureLook(ref.RefObjID)
		if !ok || !styled {
			return nil
		}
		model, _ := w.monsters.Reference(look.ModelRefObjID)
		specs = append(specs, monster.TreasureChestSpec{Rarity: rarity, Name: ref.Name, MaxHP: ref.MaxHP,
			Model: model.Codename, ModelScale: float64(look.ModelScale), Ring: look.Ring})
	}
	return specs
}

/*
================
treasureWorld.FieldKnown
================
*/
func (w *treasureWorld) FieldKnown(field string) bool {
	return w.fields[field] != nil
}

/*
================
treasureWorld.CheckItem
================
*/
func (w *treasureWorld) CheckItem(codename string, quantity int) error {
	return w.items.CheckTreasureItem(codename, quantity)
}

/*
================
treasureWorld.Search

Draws points uniformly over the field's ground until one is admitted
or the attempts run out.
================
*/
func (w *treasureWorld) Search(_ string, request treasurerush.SearchRequest) (treasurerush.Placement, bool) {
	field := w.fields[request.Field]
	if field == nil {
		return treasurerush.Placement{}, false
	}
	if request.Ground.Codename != "" {
		return w.searchGround(field, request)
	}
	for range request.Attempts {
		drawn, ok := field.Sample(w.random)
		if !ok {
			return treasurerush.Placement{}, false
		}
		if at, admitted := w.admit(drawn, request); admitted {
			return at, true
		}
	}
	return treasurerush.Placement{}, false
}

/*
================
treasureWorld.searchGround

Points around the ground's nests, kept inside the field and the
ground's guide tile, through every rule a field point goes through.
================
*/
func (w *treasureWorld) searchGround(field *townarea.Field, request treasurerush.SearchRequest) (treasurerush.Placement, bool) {
	nests := w.groundNests(request.Field, request.Ground)
	tiles := guidearea.Tiles(request.Ground.Codename)
	if len(nests) == 0 || request.Ground.Tile >= len(tiles) {
		return treasurerush.Placement{}, false
	}
	tile := tiles[request.Ground.Tile]
	inField := map[uint16]bool{}
	for _, region := range field.Regions() {
		inField[region] = true
	}
	for range request.Attempts {
		nest := nests[min(int(w.random()*float64(len(nests))), len(nests)-1)]
		drawn := scatterAroundNest(nest, w.random)
		if !inField[drawn.RegionID] || !tile.Holds(drawn.RegionID) {
			continue
		}
		if at, admitted := w.admit(drawn, request); admitted {
			return at, true
		}
	}
	return treasurerush.Placement{}, false
}

/*
================
scatterAroundNest

A point within the nest's generate radius (treasureNestScatter when it
names none), carried into the region it falls in.
================
*/
func scatterAroundNest(nest monster.NestRow, random func() float64) worldgeom.RegionXZ {
	reach := nest.GenerateRadius
	if reach <= 0 {
		reach = treasureNestScatter
	}
	angle, distance := random()*2*math.Pi, random()*reach
	return worldgeom.NormalizeOutdoor(worldgeom.RegionXZ{RegionID: nest.RegionID,
		X: nest.X + math.Cos(angle)*distance, Z: nest.Z + math.Sin(angle)*distance})
}

/*
================
treasureWorld.Grounds
================
*/
func (w *treasureWorld) Grounds(field string) []treasurerush.Ground {
	return slices.SortedFunc(maps.Keys(w.groundsOf(field)), compareGrounds)
}

/*
================
compareGrounds

By monster, then tile.
================
*/
func compareGrounds(a, b treasurerush.Ground) int {
	if c := strings.Compare(a.Codename, b.Codename); c != 0 {
		return c
	}
	return a.Tile - b.Tile
}

/*
================
treasureWorld.groundNests
================
*/
func (w *treasureWorld) groundNests(field string, ground treasurerush.Ground) []monster.NestRow {
	return w.groundsOf(field)[ground]
}

/*
================
treasureWorld.groundsOf

The field's grounds, built once per field: the Enraged hunt's (ordinary
nests, by monster), cut by the monster's world map guide tiles; a
monster the guide does not place, or a tile without one of its nests,
is no ground.
================
*/
func (w *treasureWorld) groundsOf(name string) map[treasurerush.Ground][]monster.NestRow {
	w.mu.Lock()
	defer w.mu.Unlock()
	if grounds, ok := w.grounds[name]; ok {
		return grounds
	}
	grounds := map[treasurerush.Ground][]monster.NestRow{}
	if field := w.fields[name]; field != nil {
		regions := map[uint16]bool{}
		for _, region := range field.Regions() {
			regions[region] = true
		}
		for _, ground := range w.monsters.EnragedGrounds(regions) {
			tileGrounds(grounds, ground)
		}
	}
	if w.grounds == nil {
		w.grounds = map[string]map[treasurerush.Ground][]monster.NestRow{}
	}
	w.grounds[name] = grounds
	return grounds
}

/*
================
tileGrounds

Cuts one monster's nests by its guide tiles into grounds, each centred
on its tile's middle (its public map point).
================
*/
func tileGrounds(grounds map[treasurerush.Ground][]monster.NestRow, ground simulation.EnragedGround) {
	for index, tile := range guidearea.Tiles(ground.Codename) {
		for _, nest := range ground.Nests {
			if !tile.Holds(nest.RegionID) {
				continue
			}
			key := treasurerush.Ground{Codename: ground.Codename, Tile: index, Centre: tile.Centre()}
			grounds[key] = append(grounds[key], nest)
		}
	}
}

/*
================
treasureWorld.admit

One drawn point through every rule, cheapest first.
================
*/
func (w *treasureWorld) admit(drawn worldgeom.RegionXZ, request treasurerush.SearchRequest) (treasurerush.Placement, bool) {
	if w.forbidden(monster.Pose{RegionID: drawn.RegionID, X: drawn.X, Z: drawn.Z}) {
		return treasurerush.Placement{}, false
	}
	terrain, walkable := w.water.WalkableTerrainHeightAt(drawn.RegionID, drawn.X, drawn.Z)
	if !walkable {
		return treasurerush.Placement{}, false
	}
	at, grounded := w.monsters.TreasurePoint(simulation.Spawn{RegionID: drawn.RegionID, X: drawn.X, Y: terrain, Z: drawn.Z}, w.forbidden)
	if !grounded || math.Abs(at.Y-terrain) > treasureDeckSlack {
		return treasurerush.Placement{}, false
	}
	if surface, wet := w.water.WaterSurfaceAt(at.RegionID, at.X, at.Z); wet && surface > at.Y-treasureDryMargin {
		return treasurerush.Placement{}, false
	}
	if _, inside := w.water.InsideClosedObject(at); inside || w.water.WalkInZoneAt(at) != "" {
		return treasurerush.Placement{}, false
	}
	point := treasurerush.Placement{RegionID: at.RegionID, X: at.X, Y: at.Y, Z: at.Z}
	return point, spaced(point, request) && w.water.OpenGround(at)
}

/*
================
spaced

Whether the point keeps the spacing from every other chest.
================
*/
func spaced(point treasurerush.Placement, request treasurerush.SearchRequest) bool {
	here := worldgeom.ExpandGrid(worldgeom.RegionXZ{RegionID: point.RegionID, X: point.X, Z: point.Z})
	for _, other := range request.Avoid {
		there := worldgeom.ExpandGrid(worldgeom.RegionXZ{RegionID: other.RegionID, X: other.X, Z: other.Z})
		if math.Hypot(here.X-there.X, here.Z-there.Z) < request.SpacingUnits {
			return false
		}
	}
	return true
}

/*
================
treasureWorld.forbidden

The town areas (regioninfo.txt #TOWN).
================
*/
func (w *treasureWorld) forbidden(pose monster.Pose) bool {
	return w.towns != nil && w.towns.Contains(worldgeom.RegionXZ{RegionID: pose.RegionID, X: pose.X, Z: pose.Z})
}

/*
================
treasureWorld.Spawn

Places the chest in the division's open world. A refused spawn is
recorded, so the handler reads it back as refused and searches again.
The point goes to the server log (operators and local tests find the
chest there); never to a player.
================
*/
func (w *treasureWorld) Spawn(division string, request treasurerush.SpawnRequest) {
	var gid uint32
	for _, population := range w.monsters.OpenWorldPopulations() {
		if population.Division != division {
			continue
		}
		gid, _ = w.monsters.SpawnTreasure(simulation.TreasureSpawn{Division: division, Population: population.Lease,
			RefObjID: request.RefObjID, NowMs: request.NowMs,
			At: simulation.Spawn{RegionID: request.At.RegionID, X: request.At.X, Y: request.At.Y, Z: request.At.Z}})
		break
	}
	chest := &treasureChest{gid: gid, honor: int64(request.Honor), key: request.Key,
		reservation: time.Duration(request.ReservationMs) * time.Millisecond}
	for _, reward := range request.Contents {
		chest.contents = append(chest.contents, loot.DropItem{Codename: reward.Codename, Count: uint16(reward.Quantity), Assigned: true})
	}
	if gid != 0 {
		// The operator's log only: no player-facing line carries the point.
		log.Infof("server missions: Treasure Rush chest %d (ref %d, key %s) placed in region 0x%04x at x %.1f y %.1f z %.1f",
			gid, request.RefObjID, request.Key, request.At.RegionID, request.At.X, request.At.Y, request.At.Z)
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	w.placed[treasureKey{division, request.Key}] = chest
	if gid != 0 {
		w.byGid[treasureGid{division, gid}] = treasureKey{division, request.Key}
	}
}

/*
================
treasureWorld.destroyed

The runtime's answer to a chest's destruction, inside its fatal door:
the contents, once. A second answer for one chest, or an answer for a
chest no event placed, pays nothing.
================
*/
func (w *treasureWorld) destroyed(kill action.TreasureChestKill) action.TreasureChestReward {
	w.mu.Lock()
	defer w.mu.Unlock()
	key, ok := w.byGid[treasureGid{kill.Division, kill.Gid}]
	chest := w.placed[key]
	if !ok || chest == nil || chest.paid {
		return action.TreasureChestReward{}
	}
	chest.paid, chest.winner, chest.paidAtMs = true, kill.Winner, kill.NowMs
	if kill.Winner == "" {
		return action.TreasureChestReward{}
	}
	return action.TreasureChestReward{Items: chest.contents, Reservation: chest.reservation,
		Honor: chest.honor, HonorRef: treasureHonorRefPrefix + chest.key}
}

/*
================
treasureWorld.chestOf
================
*/
func (w *treasureWorld) chestOf(division, key string) (treasureChest, bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	chest, ok := w.placed[treasureKey{division, key}]
	if !ok {
		return treasureChest{}, false
	}
	return *chest, true
}

/*
================
treasureWorld.Fate

Destroyed only once the settlement paid (or the grace for one passed):
until then a corpse still reads as placed, so the handler never ends a
chest before its finder is known.
================
*/
func (w *treasureWorld) Fate(division, key string) treasurerush.Fate {
	chest, ok := w.chestOf(division, key)
	if !ok {
		return treasurerush.Fate{State: treasurerush.FateUnknown}
	}
	if chest.gid == 0 {
		return treasurerush.Fate{State: treasurerush.FateRefused}
	}
	fate := w.monsters.TreasureFate(division, chest.gid)
	out := treasurerush.Fate{SpawnedAtMs: fate.SpawnedAtMs, EndedAtMs: fate.EndedAtMs, Winner: chest.winner}
	switch {
	case fate.Destroyed && (chest.paid || w.monsters.CurrentTimeMillis()-fate.EndedAtMs >= treasureSettleGrace.Milliseconds()):
		out.State = treasurerush.FateDestroyed
	case fate.Destroyed, fate.Alive:
		out.State = treasurerush.FatePlaced
	case fate.Removed:
		out.State = treasurerush.FateRemoved
	default:
		out.State = treasurerush.FateVanished
	}
	return out
}

/*
================
treasureWorld.Remove
================
*/
func (w *treasureWorld) Remove(division, key string) {
	if chest, ok := w.chestOf(division, key); ok && chest.gid != 0 {
		w.monsters.RemoveTreasure(division, chest.gid)
	}
}

/*
================
treasureWorld.Forget
================
*/
func (w *treasureWorld) Forget(division, key string) {
	chest, ok := w.chestOf(division, key)
	if !ok {
		return
	}
	if chest.gid != 0 {
		w.monsters.ForgetTreasure(division, chest.gid)
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	delete(w.placed, treasureKey{division, key})
	delete(w.byGid, treasureGid{division, chest.gid})
}
