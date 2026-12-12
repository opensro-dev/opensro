/*
===========================================================================

pickup_cargo.go - one-shot approved recovery of stranded pickup cargo

===========================================================================
*/
package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
)

// Consume the operator's private before-images before sessions start.
// No startup retries against a later inventory. The claimed file remains
// for audit and manual recovery even if validation fails or boot stops.
/*
================
repairPickupCargo
================
*/
func (game *gameplayPlane) repairPickupCargo(shard string) {
	path := filepath.Join(store.DirForShardFromEnv(shard), "pickup-cargo-repair.json")
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return
	}
	if err != nil || !info.Mode().IsRegular() || info.Size() > 262144 {
		log.Warn("pickup cargo repair: invalid request file")
		return
	}
	data, err := os.ReadFile(path)
	var plan action.PickupCargoRepair
	if err != nil || json.Unmarshal(data, &plan) != nil || plan.Division != game.divisionID || plan.Character <= 0 {
		log.Warn("pickup cargo repair: unreadable request or wrong division")
		return
	}
	claimed := path + ".claimed"
	if _, err := os.Lstat(claimed); !errors.Is(err, os.ErrNotExist) || os.Rename(path, claimed) != nil {
		log.Warn("pickup cargo repair: previous claim or inaccessible request")
		return
	}
	c := game.deps.CharacterByID(game.divisionID, plan.Character)
	if !game.items.RepairPickupCargo(game.divisionID, c, plan) {
		log.Warn("pickup cargo repair: refused changed or invalid rows")
		return
	}
	log.WithField("rows", len(plan.Rows)).Info("pickup cargo repair: removed approved stacks")
}
