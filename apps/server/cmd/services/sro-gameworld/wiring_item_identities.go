/*
===========================================================================

wiring_item_identities.go - the stored items meet this build's catalogue

Runs once at boot, before any session. Every stored item takes the id its
codename has in this build (store.RebindItemIdentities).

It is also where a build that lost the job equipment is stopped. The client
cannot read an item it has no row for, so whoever owns such a piece could no
longer enter the game.

===========================================================================
*/
package main

import (
	"fmt"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/jobgear"
)

/*
================
objectCatalogue

This build's items and characters by codename (enterworld.TextdataItems).
================
*/
type objectCatalogue interface {
	ItemRefByCodename(codename string) (*enterworld.ItemRef, bool)
	CharacterRefByCodename(codename string) (*enterworld.CharacterRef, bool)
}

/*
================
rebindStoredItems

A build that numbered an object afresh (#3994) leaves stored rows under the
old id, so every row, and the companion it carries (#4019), takes its
codename's current one. Stored job equipment this build has no row for
refuses the boot.
================
*/
func rebindStoredItems(authority *store.Store, shard string, catalogue objectCatalogue) error {
	missing, example := 0, ""
	rebound, err := authority.RebindItemIdentities(shard, store.ObjectIdentities{
		Item: func(codename string) (uint32, bool) {
			ref, ok := catalogue.ItemRefByCodename(codename)
			if ok && ref != nil {
				return ref.RefObjID, true
			}
			if jobgear.Named(codename) {
				missing, example = missing+1, codename
			}
			return 0, false
		},
		Companion: func(codename string) (uint32, bool) {
			ref, ok := catalogue.CharacterRefByCodename(codename)
			if !ok || ref == nil {
				return 0, false
			}
			return ref.RefObjID, true
		},
	})
	if err != nil {
		return fmt.Errorf("shard %q item identities: %w", shard, err)
	}
	if missing > 0 {
		return fmt.Errorf("shard %q: %d stored job equipment items, such as %s, are not in this build: "+
			"build the game data with %s=on; the server's own switch may stay off", shard, missing, example, alchemy.EnvJobEquipment)
	}
	if rebound > 0 {
		log.Infof("store: %d stored item rows moved to their codename's current id", rebound)
	}
	return nil
}
