/*
===========================================================================

gacha_recovery.go - match stored prizes against the shard's Gori catalogue

===========================================================================
*/
package main

import (
	"errors"
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/market"
)

/*
================
recoverGachaSeals
================
*/
func recoverGachaSeals(game *gameplayPlane, authority *store.Store) error {
	catalog := game.items.GachaCatalog
	if !market.FromEnv() || game.honorEngine == nil || !game.items.GachaEarnSources || catalog == nil {
		return nil
	}
	items := game.deps.ItemReferences()
	result, err := authority.RecoverGachaSeals(game.divisionID, func(row domain.InventoryRow) bool {
		if !commerce.GachaSeal(row.Codename, row.TypeFlags) || !catalog.IsPrizePair(row.RefObjID, 1) {
			return false
		}
		ref, ok := items.ItemRefByID(row.RefObjID)
		return ok && ref != nil && ref.Codename == row.Codename && ref.TypeFlags() == row.TypeFlags
	})
	if errors.Is(err, store.ErrGachaHistory) {
		log.WithError(err).Warn("Magic POP sale recovery deferred. No changes applied. Check the history verifier before retrying on next boot.")
		return nil
	}
	if err == nil && !result.AlreadyApplied {
		log.Infof("Magic POP sale recovery: verified=%d inStorage=%d ambiguous=%d", result.Granted, result.Stored, result.Skipped)
	}
	return err
}
