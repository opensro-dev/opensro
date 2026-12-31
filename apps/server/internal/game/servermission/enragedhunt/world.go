/*
===========================================================================

world.go - what the Enraged Unique Hunt asks of the world

Port-only, custom. The handler decides; the world places, watches and
removes. The world port keeps the engine generic and the handler
testable without a simulation: gameworld wires the real one
(cmd/services/sro-gameworld, wiring_enragedhunt.go).

Every unique instance is named by a stable key (event instance and slot,
Key). The key outlives the monster's gid: the handler reads the
unique's fate by it, so a death, an expiry and a cancellation can never
be confused, and the world decides which came first under the monster
lock (a death that landed first wins over an expiry).

===========================================================================
*/
package enragedhunt

import (
	"fmt"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
World
================
*/
type World interface {
	// Variant is the Enraged reference of base for build ("STR"/"INT"),
	// built at boot; false when the boot built none.
	Variant(base, build string) (Variant, bool)
	// BootScaling is the scaling the boot built the variants with (nil:
	// none were built).
	BootScaling() *monster.EnragedScaling
	// Search draws one valid outdoor point for the request, at bounded
	// cost; false when no attempt found one.
	Search(division string, request SearchRequest) (Placement, bool)
	// SpawnPoints is how many distinct native open-world spawn points the
	// codename has (zero: none, or not a known reference).
	SpawnPoints(codename string) int
	// FieldKnown is whether regioninfo.txt names the #FIELD section.
	FieldKnown(field string) bool
	// HuntingGrounds is how many ordinary monsters nest in the fields
	// (zero: no ground to draw from).
	HuntingGrounds(fields []string) int
	// Spawn places a unique (an effect: it runs once the state that
	// called for it is kept). Its outcome is read back through Fate.
	Spawn(division string, request SpawnRequest)
	// Fate is what became of the key's unique.
	Fate(division, key string) Fate
	// Remove takes a living unique out of the world, silently: no death,
	// no reward, no kill notice. A unique already dead stays killed.
	Remove(division, key string)
	// Forget drops the key's record once its fate is kept.
	Forget(division, key string)
	// CheckItem refuses a bonus reward no unique could drop: an unknown
	// item, a quantity over what one pick may land, one the shard's drop
	// rules refuse, or one nobody may pick up (rewards.go).
	CheckItem(codename string, quantity int) error
}

/*
================
Variant
================
*/
type Variant struct {
	RefObjID uint32
	Name     string
}

/*
================
SearchRequest

What a point must satisfy beside the world's own rules (outdoor, not a
town or safe zone, walkable): near one of the named uniques' native
spawn points, the leash circle kept clear of towns, the attempt bound.
================
*/
type SearchRequest struct {
	RefObjID   uint32
	LeashUnits float64
	Attempts   int
	// SpawnPoints are the codenames whose native spawn points anchor the
	// draw (Params.SpawnPoints); none: any open-world nest.
	SpawnPoints []string
	// Fields, when set, draw in those fields' hunting grounds instead
	// (Params.HuntingGrounds).
	Fields []string
}

/*
================
Placement

A point in world units. It is kept in the event's state for the leash
and the region name; it is never announced. Zone is the region's native
name (textzonename, or UnknownZone), filled by the world's Search: the
panel names it beside the living unique (display.go), never the point.
A state kept before the field shows UnknownZone.
================
*/
type Placement struct {
	RegionID uint16  `json:"regionId"`
	X        float64 `json:"x"`
	Y        float64 `json:"y"`
	Z        float64 `json:"z"`
	Zone     string  `json:"zone,omitempty"`
	// Ground is the codename of the monster whose hunting ground the
	// point was drawn in (a hunting-grounds search); kept with the
	// point, so a restart names the same ground.
	Ground string `json:"ground,omitempty"`
	// GroundCentre is the region whose south-west corner is the middle
	// of the ground's world map guide tile the point stands in
	// (guidearea.Tile.Centre): the zone's public point, never the
	// unique's (#6662). Zero for a point without a ground.
	GroundCentre uint16 `json:"groundCentre,omitempty"`
}

/*
================
SpawnRequest
================
*/
type SpawnRequest struct {
	Key            string
	RefObjID       uint32
	At             Placement
	LeashUnits     float64
	ReturnMs       int64
	ReturnAttempts int
	LifetimeMs     int64
	AuraSkillID    uint32
	// Rewards are the ranked rewards the unique pays at its death
	// (rewards.go); nil: the native single winner.
	Rewards *Rewards
	NowMs   int64
}

// The states a unique's fate can be in.
const (
	// FateUnknown: the world holds no record of the key.
	FateUnknown = iota
	// FatePlaced: the unique stands in the world, alive.
	FatePlaced
	// FateRefused: the spawn found the point taken or invalid.
	FateRefused
	// FateKilled: its death was processed (the native kill path ran).
	FateKilled
	// FateRemoved: Remove took it out alive.
	FateRemoved
	// FateVanished: something else took it out alive.
	FateVanished
)

/*
================
Fate
================
*/
type Fate struct {
	State       int
	Gid         uint32
	SpawnedAtMs int64
	EndedAtMs   int64
	// Ranking is a killed unique's ranked places, one chat line each
	// (action/enraged_notices.go); none when nobody ranked.
	Ranking []string
}

/*
================
Key

The stable identity of one unique instance: its event instance and its
slot.
================
*/
func Key(instance int64, slot int) string {
	return fmt.Sprintf("%d:%d", instance, slot)
}
