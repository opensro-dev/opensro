/*
===========================================================================

god.go - the Forgotten World's database rewards (#4892)

Port-only, not native: SRO_CAP110_TEMPLE's. The v1.150 loot catalogue
has no rule for the MOB_GOD_ bosses and treasure boxes, because the
v1.150 client lacks them. god-rewards.txt (scripts/content/god_rewards.py)
carries the rules the pinned retail v1.188 shard authors for them, cut
at build time to the items the variant installs, in the
cap110-rewards.txt shape (forgotten-world-drops-v1188.md claim 2).
InitGod joins it after InitRoc, so the Forgotten World's rules ride
beside the cap110 and Roc overlays' and change no rule either owns.

===========================================================================
*/

package loot

import (
	"fmt"
	"log"
	"os"
	"path/filepath"
)

const godRewardsFile = "god-rewards.txt"

/*
================
InitGod

Startup only, once, after InitCap110 and InitRoc and before the entry
overlay and gameplay owners start. Off leaves the catalogue as InitRoc
left it. On, a missing file means the variant installs none of the
rewards' items, so the bosses drop what the native passes roll; a file
that is present must join whole.
================
*/
func InitGod(textdataDir string, enabled bool) error {
	if !enabled {
		return nil
	}
	data, err := os.ReadFile(filepath.Join(textdataDir, godRewardsFile))
	if os.IsNotExist(err) {
		log.Printf("forgotten world rewards: no %s; the bosses roll only the native passes", godRewardsFile)
		return nil
	}
	if err != nil {
		return fmt.Errorf("forgotten world rewards: %w", err)
	}
	next, err := joinRewardOverlay("forgotten world rewards", consumables, data)
	if err != nil {
		return err
	}
	consumables = next
	return nil
}
