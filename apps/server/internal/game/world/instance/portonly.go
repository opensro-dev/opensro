/*
===========================================================================

portonly.go - port-only world definitions, registered behind their switches

The shipped catalogue (catalog.go) is the v1.150 table extract and never
grows: optional port-only content (the Pharaoh Tombs, #1750; the temple
bands, #1800 step 3; the Jupiter worlds, #3267; the Muhan wave worlds,
#3273; the Styria Clash arena, #3648; the Cave of Discipline, #5726)
registers its own world definitions here while its switch is on, so
Lookup and the registry builders see one catalogue. Registration is idempotent
for identical rows and refuses anything that collides with a shipped row
or with a different row already registered under the same id.

===========================================================================
*/
package instance

import (
	"fmt"
	"sync"

	"opensro.online/server/internal/game/world/arabia"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/jupiter"
	"opensro.online/server/internal/game/world/muhan"
	"opensro.online/server/internal/game/world/pharaohtomb"
	"opensro.online/server/internal/game/world/siegedungeon"
	"opensro.online/server/internal/game/world/styria"
	"opensro.online/server/internal/game/world/temple"
)

// The Pharaoh Tombs' world identities: the source database's per-tomb
// world ids (57-59), unused by the shipped 41 rows, carried as the wire
// identity so the gates' authored destination worlds name them directly.
const (
	PharaohTomb1ID DefinitionID = pharaohtomb.World1ID
	PharaohTomb2ID DefinitionID = pharaohtomb.World2ID
	PharaohTomb3ID DefinitionID = pharaohtomb.World3ID
)

// The temple bands' layer shape (port-only, #1800 step 3): the source
// world table rows for 63-84 are native type 1 with fifty layers; a
// layer's resident limit rides each world row (the leaf's PlayerLimit:
// four on the LEVEL_1/_2 worlds of a band, eight on LEVEL_3/_4).
const templeLayerLimit = 50

var portOnly struct {
	sync.RWMutex
	rows []Definition
	byID map[DefinitionID]Definition
}

/*
================
PharaohTombDefinitions

The three port-only permanent tomb worlds, in tomb order. Type zero,
one resident layer, no player limit: the default world's own shape.
================
*/
func PharaohTombDefinitions() []Definition {
	worlds := pharaohtomb.Worlds()
	definitions := make([]Definition, len(worlds))
	for index, world := range worlds {
		definitions[index] = Definition{
			ID:         DefinitionID(world.ID),
			CodeName:   world.CodeName,
			NativeType: 0,
			LayerLimit: 1,
		}
	}
	return definitions
}

/*
================
TempleDefinitions

The 22 port-only temple band worlds, in band order. Native type 1
(instanced, never opened at boot), layered per party, each layer
holding its world row's resident limit.
================
*/
func TempleDefinitions() []Definition {
	worlds := temple.Worlds()
	definitions := make([]Definition, len(worlds))
	for index, world := range worlds {
		definitions[index] = Definition{
			ID:          DefinitionID(world.ID),
			CodeName:    world.CodeName,
			NativeType:  1,
			LayerLimit:  templeLayerLimit,
			PlayerLimit: uint16(world.PlayerLimit),
		}
	}
	return definitions
}

/*
================
ArabiaDefinitions

The port-only Arabia dungeon worlds (the dungeon and its boss lair).
Type zero, one resident layer, no player limit: the default world's
own shape.
================
*/
func ArabiaDefinitions() []Definition {
	worlds := arabia.Worlds()
	definitions := make([]Definition, len(worlds))
	for index, world := range worlds {
		definitions[index] = Definition{
			ID:         DefinitionID(world.ID),
			CodeName:   world.CodeName,
			NativeType: 0,
			LayerLimit: 1,
		}
	}
	return definitions
}

/*
================
JupiterFieldDefinitions

The port-only Jupiter field world (port-only, #3267). Type zero, one
resident layer, no player limit: the default world's own shape, like
the Pharaoh Tombs' permanent worlds.
================
*/
func JupiterFieldDefinitions() []Definition {
	worlds := jupiter.FieldWorlds()
	definitions := make([]Definition, len(worlds))
	for index, world := range worlds {
		definitions[index] = Definition{
			ID:         DefinitionID(world.ID),
			CodeName:   world.CodeName,
			NativeType: 0,
			LayerLimit: 1,
		}
	}
	return definitions
}

/*
================
JupiterTempleDefinitions

The six port-only Jupiter temple worlds of the two Mirror Dimension
sets (#3267), in id order. The later client's rows are ordinary
outdoor worlds, so the shape is the field's: type zero, one resident
layer, no player limit. Which temple copy a gate admits is the
admission slice's; these register beside the field while
SRO_JUPITER_TEMPLE is on.
================
*/
func JupiterTempleDefinitions() []Definition {
	worlds := jupiter.TempleWorlds()
	definitions := make([]Definition, len(worlds))
	for index, world := range worlds {
		definitions[index] = Definition{
			ID:         DefinitionID(world.ID),
			CodeName:   world.CodeName,
			NativeType: 0,
			LayerLimit: 1,
		}
	}
	return definitions
}

/*
================
MuhanDefinitions

The port-only Muhan wave worlds (#3273), in id order. The later
server's rows are ordinary permanent worlds, so the shape is the
Jupiter field's: type zero, one resident layer, no player limit.
The unbanded shells (99-102) bind no region and author no waves, so
they stay unregistered. Which arena a player enters is the entry
slice's; these register while SRO_MUHAN is on.
*/
func MuhanDefinitions() []Definition {
	worlds := muhan.Worlds()
	definitions := make([]Definition, len(worlds))
	for index, world := range worlds {
		definitions[index] = Definition{
			ID:         DefinitionID(world.ID),
			CodeName:   world.CodeName,
			NativeType: 0,
			LayerLimit: 1,
		}
	}
	return definitions
}

/*
================
StyriaDefinitions

The one port-only Styria Clash arena world (#3648). The later
client's gameworlddata row 107 (INS_ARENA_JOB_WAR) is native type 1
with a single layer and no resident limit, so the shape is the row's:
one match per division at a time, as many entrants as the match
owner fields. It registers while SRO_STYRIA_CLASH is on.
================
*/
func StyriaDefinitions() []Definition {
	return []Definition{{
		ID:          DefinitionID(styria.WorldID),
		CodeName:    styria.WorldCodeName,
		NativeType:  1,
		LayerLimit:  1,
		PlayerLimit: 0,
	}}
}

/*
================
SiegeDungeonDefinitions

The one port-only Cave of Discipline world (#5726). The later
client's gameworlddata row 61 (INS_SIEGE_DUNGEON) is native type 1
with eight layers and thirty residents a layer: one open cave per
fortress, never opened at boot. It registers while
SRO_SIEGE_DUNGEON is on; its rules are the siegedungeon leaf's.
================
*/
func SiegeDungeonDefinitions() []Definition {
	return []Definition{{
		ID:          DefinitionID(siegedungeon.WorldID),
		CodeName:    siegedungeon.WorldCodeName,
		NativeType:  siegedungeon.NativeType,
		LayerLimit:  siegedungeon.LayerLimit,
		PlayerLimit: siegedungeon.PlayerLimit,
	}}
}

/*
================
BattleArenaDefinitions

The Battle Arena worlds whose rules this port runs (#3910): the later
client's gameworlddata rows (native type 1, 200 layers, 30/50/100
residents by size), one layer per match. They register while
SRO_BATTLE_ARENA is on; the Flag worlds join with their rule's slice.
================
*/
func BattleArenaDefinitions() []Definition {
	worlds := battlearena.RunningWorlds()
	definitions := make([]Definition, len(worlds))
	for index, world := range worlds {
		nativeType, layers, players := battlearena.WorldShape(world)
		definitions[index] = Definition{
			ID:          DefinitionID(world.ID),
			CodeName:    world.CodeName,
			NativeType:  nativeType,
			LayerLimit:  layers,
			PlayerLimit: players,
		}
	}
	return definitions
}

/*
================
RegisterPortOnly

Adds port-only definitions to the catalogue Lookup and Definitions see.
A row whose id is already shipped, or already registered with different
content, is refused; re-registering identical rows is a no-op, so every
enabling caller may register without coordinating.
================
*/
func RegisterPortOnly(definitions []Definition) error {
	portOnly.Lock()
	defer portOnly.Unlock()
	if portOnly.byID == nil {
		portOnly.byID = make(map[DefinitionID]Definition)
	}
	for _, row := range definitions {
		if row.ID == 0 || row.CodeName == "" {
			return fmt.Errorf("port-only world has no identity: %+v", row)
		}
		if _, shippedRow := lookupShipped(row.ID); shippedRow {
			return fmt.Errorf("port-only world %d collides with a shipped world", row.ID)
		}
		if existing, ok := portOnly.byID[row.ID]; ok {
			if existing != row {
				return fmt.Errorf("port-only world %d re-registered with different content", row.ID)
			}
			continue
		}
		portOnly.byID[row.ID] = row
		portOnly.rows = append(portOnly.rows, row)
	}
	return nil
}

/*
================
Definitions

The whole catalogue: the shipped rows in authored order, then the
registered port-only rows in registration order.
================
*/
func Definitions() []Definition {
	portOnly.RLock()
	defer portOnly.RUnlock()
	out := Shipped()
	return append(out, portOnly.rows...)
}

/*
================
lookupPortOnly
================
*/
func lookupPortOnly(id DefinitionID) (Definition, bool) {
	portOnly.RLock()
	defer portOnly.RUnlock()
	row, ok := portOnly.byID[id]
	return row, ok
}
