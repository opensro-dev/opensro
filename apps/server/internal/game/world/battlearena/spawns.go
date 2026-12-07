/*
===========================================================================

spawns.go - the Score worlds' monster spots

Port-only, not native to v1.150 (#3910). The reference database's
world NPC rows for the three Score worlds (data/score_spawns.tsv,
written by scripts/build/import_battle_arena_spawns.py from the v1.188
backup; the ISRO-R backup holds the same rows): per level band (1-6)
a full set of spots, each a monster kind at a place with its points,
its count, its rarity, a scatter radius and a delay read as its
respawn in seconds (PORT INFERENCE: the column climbs with the points,
8/20/60/1000, and nothing else in the row times a respawn). A match
spawns the spots of its own band: the band of its fighters' average
level, as the reference shard manager sends it with the arena.

The table is compiled into the binary: a malformed row is a build
defect and panics at init.

===========================================================================
*/
package battlearena

import (
	_ "embed"
	"fmt"
	"strconv"
	"strings"
)

//go:embed data/score_spawns.tsv
var scoreSpawnsData string

// scoreSpawnColumns is the table's column count.
const scoreSpawnColumns = 12

/*
================
Spawn

One monster spot.
================
*/
type Spawn struct {
	World      string
	Codename   string
	Band       int
	RegionID   uint16
	X          float64
	Y          float64
	Z          float64
	Points     int
	Count      int
	RespawnSec int
	Rarity     uint8
	Radius     float64
}

var scoreSpawns = mustParseSpawns(scoreSpawnsData)

/*
================
mustParseSpawns
================
*/
func mustParseSpawns(data string) []Spawn {
	spawns, err := parseSpawns(data)
	if err != nil {
		panic(err)
	}
	return spawns
}

/*
================
parseSpawns

The table after its header line.
================
*/
func parseSpawns(data string) ([]Spawn, error) {
	lines := strings.Split(strings.TrimSpace(data), "\n")
	var spawns []Spawn
	for index, line := range lines {
		if index == 0 {
			continue
		}
		cols := strings.Split(line, "\t")
		if len(cols) != scoreSpawnColumns {
			return nil, fmt.Errorf("score spawns line %d: %d columns", index+1, len(cols))
		}
		numbers := make([]int, scoreSpawnColumns)
		for at := 2; at < scoreSpawnColumns; at++ {
			value, err := strconv.Atoi(cols[at])
			if err != nil {
				return nil, fmt.Errorf("score spawns line %d column %d: %w", index+1, at+1, err)
			}
			numbers[at] = value
		}
		spawns = append(spawns, Spawn{
			World: cols[0], Codename: cols[1], Band: numbers[2], RegionID: uint16(numbers[3]),
			X: float64(numbers[4]), Y: float64(numbers[5]), Z: float64(numbers[6]),
			Points: numbers[7], Count: numbers[8], RespawnSec: numbers[9],
			Rarity: uint8(numbers[10]), Radius: float64(numbers[11]),
		})
	}
	return spawns, nil
}

/*
================
SpawnsFor

The spots a world raises for a level band. A band outside 1-6 reads
as the nearest band.
================
*/
func SpawnsFor(world World, band int) []Spawn {
	band = max(1, min(band, bandCount))
	var out []Spawn
	for _, spawn := range scoreSpawns {
		if spawn.World == world.CodeName && spawn.Band == band {
			out = append(out, spawn)
		}
	}
	return out
}
