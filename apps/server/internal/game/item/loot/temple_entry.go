/*
===========================================================================

temple_entry.go - the v1.188 pillar children's 22 fixed Hole drops

forgotten-world-entry-v1188.md claim 3. The generated overlay is loaded
only with entry enabled, after the existing cap-110 and Roc overlays.

===========================================================================
*/
package loot

import (
	"fmt"
	"os"
	"path/filepath"
)

/*
================
InitTempleEntry
================
*/
func InitTempleEntry(textdataDir string, enabled bool) error {
	if !enabled {
		return nil
	}
	data, err := os.ReadFile(filepath.Join(textdataDir, "temple-entry-rewards.txt"))
	if err != nil {
		return fmt.Errorf("temple entry rewards: %w", err)
	}
	next, err := joinRewardOverlay("temple entry rewards", consumables, data)
	if err != nil {
		return err
	}
	consumables = next
	return nil
}
