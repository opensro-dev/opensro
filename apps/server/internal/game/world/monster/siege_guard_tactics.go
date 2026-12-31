/*
===========================================================================

siege_guard_tactics.go - the fortress guards' default tactics

A guard raised from a guard scroll (COS_GUARD_*) binds its reference's
default tactics like any summon (ResolveSummonTactics). The v1.188 shard
data lists them only for each guard's _001 row, which every level row
names as its original reference: sight 150, always aggressive (AggressType
0) and flags 0x110, whose 0x100 bit selects the siege-object query that
finds the other side's players and siege objects. Without these rows a
guard had no tactics at all and never acquired anyone.

The rows come from Tab_RefTactics in the shard backup named by Source
(scripts/build/import_siege_guard_tactics.py). The Blue Berserk quests'
monsters come from the same table (hwan_tactics.go).

===========================================================================
*/

package monster

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
)

const (
	// shardTacticsSource is the v1.188 shard backup's SHA-256, the one the
	// caravan and tactics-control evidence pin.
	shardTacticsSource = "9b9179e598f303f3293df1771ed7a9339a5e9c9de0dd2401884db2817d5dd9a4"
	// siegeGuardTacticsRows: six guard kinds in two grades.
	siegeGuardTacticsRows = 12
)

//go:embed data/v1188_siege_guard_tactics.json
var siegeGuardTacticsJSON []byte

/*
================
loadSiegeGuardTactics

Adds the guards' default tactics to the summon table.
================
*/
func loadSiegeGuardTactics(out map[string][2][]SummonTactics) {
	loadShardTactics(out, "siege guard tactics", siegeGuardTacticsJSON, shardTacticsSource, siegeGuardTacticsRows)
}

/*
================
loadShardTactics

Adds one published set of the shard's default tactics to the summon table,
each row in the list its champion id selects, as the other default lists are
partitioned. label names the set in a refusal, source is the file it was read
from and want its row count.
================
*/
func loadShardTactics(out map[string][2][]SummonTactics, label string, data []byte, source string, want int) {
	var doc struct {
		Source string
		Rows   map[string][]TacticsControls
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&doc); err != nil {
		panic(fmt.Errorf("%s: %w", label, err))
	}
	if doc.Source != source || len(doc.Rows) != want {
		panic(label + " provenance mismatch")
	}
	for code, records := range doc.Rows {
		if _, exists := out[code]; exists {
			panic(label + " collision: " + code)
		}
		var groups [2][]SummonTactics
		for _, c := range records {
			group := 1
			if c.ChampionID != 0 {
				group = 0
			}
			groups[group] = append(groups[group], SummonTactics{TargetPolicy: c.ChangeTarget,
				SightRange: float64(c.SightRange), NativeFlags: c.Flags, Controls: c, HasControls: true})
		}
		out[code] = groups
	}
}
