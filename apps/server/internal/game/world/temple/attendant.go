/*
===========================================================================

attendant.go - the Forgotten World attendant placements

The staged temple-attendants.json holds the v1.188 shard's 132 non-monster
Tab_RefNest rows in worlds 63-84: 92 NPC_FWORLD_RECALL_PARTY and 40
NPC_INS_EXIT_TELEPORT (forgotten-world-attendants.md claim 1). This file
owns their plain shapes and the loader. The simulation places them as
world NPCs; nothing here reads the shard.

===========================================================================
*/
package temple

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"sort"
	"strconv"
)

/*
================
Attendant

One placement. NestID is the shard's authored identity, Codename one of
the two attendant kinds, and RegionID/X/Y/Z the nest's standing position.
Direction is Tab_RefNest.wInitialDir, the authored heading word.
================
*/
type Attendant struct {
	NestID    uint32
	Codename  string
	RegionID  uint16
	X         float64
	Y         float64
	Z         float64
	Direction uint16
}

/*
================
Attendants

The immutable staged placements, keyed by world id 63-84.
================
*/
type Attendants struct {
	worlds map[int][]Attendant
}

// The staged file's wire shape.
type stagedAttendants struct {
	Format       string                       `json:"format"`
	SourceSHA256 string                       `json:"sourceSHA256"`
	Worlds       map[string][]stagedAttendant `json:"worlds"`
}

type stagedAttendant struct {
	Nest      uint32  `json:"nest"`
	CodeName  string  `json:"codeName"`
	Region    uint16  `json:"region"`
	X         float64 `json:"x"`
	Y         float64 `json:"y"`
	Z         float64 `json:"z"`
	Direction uint16  `json:"direction"`
}

// attendantNames is the only codename set claim 1 proves.
var attendantNames = map[string]bool{
	"NPC_FWORLD_RECALL_PARTY": true,
	"NPC_INS_EXIT_TELEPORT":   true,
}

// The shard's census (forgotten-world-attendants.md claim 1): 132 rows,
// 92 party-recall pillars and 40 instance exits. A projection missing one
// placement would stand a partial set and shift every later identity.
const (
	AttendantCount             = 132
	AttendantRecallPartyCount  = 92
	AttendantInstanceExitCount = 40
)

/*
================
LoadAttendants

Reads the staged placement file. Every world, codename, region and nest
is checked by name, so a data change this port does not know stops boot
instead of being dropped. Each of the 22 worlds must stand at least one
attendant, and the projection must carry the shard's exact census
(AttendantCount and the two kinds' counts).
================
*/
func LoadAttendants(path string) (*Attendants, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("temple attendants: %w", err)
	}
	var file stagedAttendants
	if err := json.Unmarshal(data, &file); err != nil {
		return nil, fmt.Errorf("temple attendants: %w", err)
	}
	if file.Format != "opensro-temple-attendant-source-v1" {
		return nil, fmt.Errorf("temple attendants: %s is not an attendant projection", path)
	}
	defs := &Attendants{worlds: make(map[int][]Attendant, len(file.Worlds))}
	seen := make(map[uint32]bool)
	seenWorlds := make(map[int]bool)
	counts := make(map[string]int, len(attendantNames))
	total := 0
	for key, rows := range file.Worlds {
		world, err := strconv.Atoi(key)
		if err != nil || strconv.Itoa(world) != key || world < FirstWorldID || world > LastWorldID {
			return nil, fmt.Errorf("temple attendants: unknown world %q", key)
		}
		if seenWorlds[world] {
			return nil, fmt.Errorf("temple attendants: world %d is named twice", world)
		}
		seenWorlds[world] = true
		attendants := make([]Attendant, 0, len(rows))
		for _, row := range rows {
			if !attendantNames[row.CodeName] {
				return nil, fmt.Errorf("temple attendants: world %d nest %d names unsupported attendant %q", world, row.Nest, row.CodeName)
			}
			if row.Nest == 0 || row.Region == 0 {
				return nil, fmt.Errorf("temple attendants: world %d attendant %q has no nest or region", world, row.CodeName)
			}
			if seen[row.Nest] {
				return nil, fmt.Errorf("temple attendants: nest %d stands twice", row.Nest)
			}
			if math.IsNaN(row.X) || math.IsNaN(row.Y) || math.IsNaN(row.Z) ||
				math.IsInf(row.X, 0) || math.IsInf(row.Y, 0) || math.IsInf(row.Z, 0) {
				return nil, fmt.Errorf("temple attendants: nest %d has an invalid position", row.Nest)
			}
			seen[row.Nest] = true
			counts[row.CodeName]++
			total++
			attendants = append(attendants, Attendant{
				NestID: row.Nest, Codename: row.CodeName, RegionID: row.Region,
				X: row.X, Y: row.Y, Z: row.Z, Direction: row.Direction,
			})
		}
		defs.worlds[world] = attendants
	}
	for world := FirstWorldID; world <= LastWorldID; world++ {
		if len(defs.worlds[world]) == 0 {
			return nil, fmt.Errorf("temple attendants: world %d has no attendant", world)
		}
	}
	if total != AttendantCount ||
		counts["NPC_FWORLD_RECALL_PARTY"] != AttendantRecallPartyCount ||
		counts["NPC_INS_EXIT_TELEPORT"] != AttendantInstanceExitCount {
		return nil, fmt.Errorf("temple attendants: the projection holds %d placements (%d recall, %d exit), want %d (%d, %d)",
			total, counts["NPC_FWORLD_RECALL_PARTY"], counts["NPC_INS_EXIT_TELEPORT"],
			AttendantCount, AttendantRecallPartyCount, AttendantInstanceExitCount)
	}
	return defs, nil
}

/*
================
World

The placements bound to world id, in staged order. A world outside the
temple band has none.
================
*/
func (a *Attendants) World(id int) []Attendant {
	return a.worlds[id]
}

/*
================
Worlds

Every world that holds an attendant, in id order.
================
*/
func (a *Attendants) Worlds() []int {
	out := make([]int, 0, len(a.worlds))
	for world := range a.worlds {
		out = append(out, world)
	}
	sort.Ints(out)
	return out
}

/*
================
Count

Every staged placement.
================
*/
func (a *Attendants) Count() int {
	total := 0
	for _, rows := range a.worlds {
		total += len(rows)
	}
	return total
}
