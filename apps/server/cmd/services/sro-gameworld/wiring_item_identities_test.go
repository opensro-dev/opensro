/*
===========================================================================

wiring_item_identities_test.go - a build that lost the job equipment

===========================================================================
*/
package main

import (
	"strings"
	"testing"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
)

const (
	storedJobHat   = "ITEM_TRADE_HUNTER_HELM_A_PA"
	storedJobStone = "ITEM_TRADE_MATERIAL_LIGHTSTONE_A"
	storedStrayRow = "ITEM_OF_ANOTHER_BUILD"
	freshStoneID   = 61001
)

/*
================
storedCatalogue

A build's items by codename, and no character.
================
*/
type storedCatalogue map[string]uint32

func (c storedCatalogue) ItemRefByCodename(codename string) (*enterworld.ItemRef, bool) {
	id, ok := c[codename]
	return &enterworld.ItemRef{RefObjID: id, Codename: codename}, ok
}

func (storedCatalogue) CharacterRefByCodename(string) (*enterworld.CharacterRef, bool) {
	return nil, false
}

/*
================
TestStoredJobEquipmentNeedsItsBuild

A piece in the bag, a worn one or a stone stops a build without its row. An
item of nothing known here does not, and a build with the rows gives them
their ids.
================
*/
func TestStoredJobEquipmentNeedsItsBuild(t *testing.T) {
	bagged := func(codename string) *domain.Character {
		return &domain.Character{MissionInventory: []domain.InventoryRow{{Slot: 13, RefObjID: 9, Codename: codename, StackCount: 1}}}
	}
	worn := &domain.Character{}
	worn.WearJobGear([]domain.InventoryRow{{RefObjID: 9, Codename: storedJobHat, StackCount: 1}})
	for name, test := range map[string]struct {
		character *domain.Character
		refused   bool
	}{
		"in the bag": {bagged(storedJobHat), true}, "worn": {worn, true},
		"a stone": {bagged(storedJobStone), true}, "another item": {bagged(storedStrayRow), false},
	} {
		t.Run(name, func(t *testing.T) {
			options := store.Options{DefaultSkills: func(string, []uint32) ([]uint32, error) { return []uint32{1}, nil }}
			authority, err := store.Open(t.TempDir(), options)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(authority.Close)
			c := test.character
			c.Name, c.ModelCodename = "Hunter", "CHAR_CH_MAN_ADVENTURER"
			if err := authority.CreateCharacter(sweepTestShard, "alpha", c); err != nil {
				t.Fatal(err)
			}
			err = rebindStoredItems(authority, sweepTestShard, storedCatalogue{})
			if refused := err != nil && strings.Contains(err.Error(), alchemy.EnvJobEquipment); refused != test.refused || !refused && err != nil {
				t.Fatalf("without the items: %v", err)
			}
			if err := rebindStoredItems(authority, sweepTestShard, storedCatalogue{storedJobHat: freshStoneID, storedJobStone: freshStoneID}); err != nil {
				t.Fatalf("with the items: %v", err)
			}
			stored := append(c.WornJobGear(), c.MissionInventory...)
			if moved := stored[0].RefObjID == freshStoneID; len(stored) != 1 || moved != test.refused {
				t.Fatalf("stored as %+v", stored)
			}
		})
	}
}
