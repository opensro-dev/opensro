/*
===========================================================================

boss_helper_tactics.go - the monsters a Forgotten World boss calls attack

The Togui Captain, the Togui Elder and the Flame Cow King call helpers
(ai_health_skills.go). A helper binds its reference's default tactics like
any summon (ResolveSummonTactics). The v1.188 shard has rows of their own
for all sixty: aggressive on sight, with the ordinary player query. Without
them a helper would stand beside its boss until it was hit.

The rows come from the export of Tab_RefTactics
(scripts/build/import_siege_guard_tactics.py --tsv --set helpers).

===========================================================================
*/

package monster

import _ "embed"

const (
	// bossHelperTacticsSource is the exported table's SHA-256.
	bossHelperTacticsSource = "068cbc1529f07926be6ff75e5d67b753bd2634a271d22e1a5507e6ee9bb93e51"
	// bossHelperTacticsRows: six Togui kinds in six tiers, three Flame kinds
	// in eight.
	bossHelperTacticsRows = 60
)

//go:embed data/v1188_boss_helper_tactics.json
var bossHelperTacticsJSON []byte

/*
================
loadBossHelperTactics

Adds the helpers' default tactics to the summon table.
================
*/
func loadBossHelperTactics(out map[string][2][]SummonTactics) {
	loadShardTactics(out, "boss helper tactics", bossHelperTacticsJSON, bossHelperTacticsSource, bossHelperTacticsRows)
}
