/*
===========================================================================

world.go - what the Treasure Rush asks of the world

Port-only, custom. The handler decides; the world places, watches and
removes. The world port keeps the engine generic and the handler
testable without a simulation: gameworld wires the real one
(cmd/services/sro-gameworld, wiring_treasurerush.go).

Every chest is named by a stable key (event instance and slot, Key).
The key outlives the chest's gid: the handler reads its fate by it, so
a destruction, an expiry and a cancellation can never be confused, and
the world decides which came first under the monster lock (a
destruction that landed first wins over a removal).

===========================================================================
*/
package treasurerush

import (
	"fmt"

	"opensro.online/server/internal/game/servermission/rewarddraw"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
World
================
*/
type World interface {
	// BootChests are the chest references the boot built (nil: none).
	BootChests() []monster.TreasureChestSpec
	// FieldKnown is whether regioninfo.txt names the field and it holds
	// outdoor ground.
	FieldKnown(field string) bool
	// Grounds are the hunting grounds of the field: each ordinary
	// monster nesting in it on each world map guide tile painted for it
	// that holds one of its nests there, sorted (nil: none).
	Grounds(field string) []Ground
	// CheckItem refuses an item no drop could make: unknown, a quantity
	// over its stack, or one the shard's drop rules refuse.
	CheckItem(codename string, quantity int) error
	// Search draws one valid point of the field, at bounded cost; false
	// when no attempt found one.
	Search(division string, request SearchRequest) (Placement, bool)
	// Spawn places a chest (an effect: it runs once the state that
	// called for it is kept). Its outcome is read back through Fate.
	Spawn(division string, request SpawnRequest)
	// Fate is what became of the key's chest.
	Fate(division, key string) Fate
	// Remove takes a standing chest out of the world, silently: no
	// destruction, no reward. A chest already destroyed stays destroyed.
	Remove(division, key string)
	// Forget drops the key's record once its fate is kept.
	Forget(division, key string)
}

/*
================
SearchRequest

What a point must satisfy beside the world's own rules (outdoor, in the
field, not a town, a safe zone, water, a building or a closed object,
walkable): at least SpacingUnits from every point in Avoid, and near
one of Ground's nests when Ground is set.
================
*/
type SearchRequest struct {
	Field string
	// Ground, when set, keeps the point near a nest of that monster
	// inside the field and its guide tile.
	Ground       Ground
	Attempts     int
	SpacingUnits float64
	Avoid        []Placement
}

/*
================
Ground

A hunting ground: a monster and the index of the world map guide tile
(guidearea.Tiles) its chests stand in, so the client's tint of that
monster's ground always covers them (owner, 2026-12-22).
================
*/
type Ground struct {
	Codename string `json:"codename"`
	Tile     int    `json:"tile"`
	// Centre is the region whose south-west corner is the tile's
	// middle: the ground's public map point, never a chest's.
	Centre uint16 `json:"centre"`
}

/*
================
Placement

A point in world units. It is kept in the event's state for the spacing
and the operator's log; it is never shown to a player.
================
*/
type Placement struct {
	RegionID uint16  `json:"regionId"`
	X        float64 `json:"x"`
	Y        float64 `json:"y"`
	Z        float64 `json:"z"`
}

/*
================
SpawnRequest

Contents are the chest's rewards, drawn when it is placed; the world
pays them once, to the final hit's player, reserved to that player for
ReservationMs. Honor is the Activity Honor that player earns with them.
================
*/
type SpawnRequest struct {
	Key           string
	RefObjID      uint32
	At            Placement
	Contents      []Reward
	Honor         int
	ReservationMs int64
	NowMs         int64
}

/*
================
Reward

One drawn item and how many (rewarddraw.Reward).
================
*/
type Reward = rewarddraw.Reward

// The states a chest's fate can be in.
const (
	// FateUnknown: the world holds no record of the key.
	FateUnknown = iota
	// FatePlaced: the chest stands in the world.
	FatePlaced
	// FateRefused: the spawn found the point taken or invalid.
	FateRefused
	// FateDestroyed: its destruction was processed and its contents paid.
	FateDestroyed
	// FateRemoved: Remove took it out standing.
	FateRemoved
	// FateVanished: something else took it out standing.
	FateVanished
)

/*
================
Fate

Winner is the player whose hit destroyed the chest ("" when no player
landed it).
================
*/
type Fate struct {
	State       int
	SpawnedAtMs int64
	EndedAtMs   int64
	Winner      string
}

/*
================
Key

The stable identity of one chest: its event instance and its slot.
================
*/
func Key(instance int64, slot int) string {
	return fmt.Sprintf("tr%d:%d", instance, slot)
}
