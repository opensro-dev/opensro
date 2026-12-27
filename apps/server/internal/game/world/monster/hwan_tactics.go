/*
===========================================================================

hwan_tactics.go - the Blue Berserk quests' monsters fight on sight

The quests' soldiers, wandering souls and tombstone are spawned by their
quest, so they bind their reference's default tactics like any summon
(ResolveSummonTactics). The v1.188 shard has a row of their own for each:
sight 120, always aggressive (AggressType 0) and the ordinary player query.

Without these rows a soldier fell back to its original reference, a fortress
guard (COS_GUARD_*_02_001), whose siege query looks only for the enemies of
its guild: it had none, so it never attacked, and standing still passed the
trial. The souls had no tactics at all.

The rows come from Tab_RefTactics in the shard backup named by Source
(scripts/build/import_siege_guard_tactics.py).

===========================================================================
*/

package monster

import _ "embed"

// hwanTacticsRows: four soldiers of each race, two souls and the tombstone.
const hwanTacticsRows = 11

//go:embed data/v1188_hwan_tactics.json
var hwanTacticsJSON []byte

/*
================
loadHwanTactics

Adds the quest monsters' default tactics to the summon table.
================
*/
func loadHwanTactics(out map[string][2][]SummonTactics) {
	loadShardTactics(out, "hwan tactics", hwanTacticsJSON, shardTacticsSource, hwanTacticsRows)
}
