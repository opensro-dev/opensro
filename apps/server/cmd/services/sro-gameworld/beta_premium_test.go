/*
===========================================================================

beta_premium_test.go - exercise the release switch against the catalogue

===========================================================================
*/
package main

import (
	"testing"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// TestBetaPremiumAtBoot covers both the native default and beta switch.
func TestBetaPremiumAtBoot(t *testing.T) {
	t.Setenv("SRO_BETA_PREMIUM_BRIDGE", "")
	if err := grantBetaPremium(nil, nil, nil); err != nil {
		t.Fatal(err)
	}
	items := enterworld.NewTextdataItems(gamedatatest.TextdataDir(t))
	data := &enterworld.TextdataCatalogs{Items: items}
	options := store.Options{DefaultSkills: func(string, []uint32) ([]uint32, error) { return []uint32{1}, nil }}
	authority, err := store.Open(t.TempDir(), options)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(authority.Close)
	t.Setenv("SRO_BETA_PREMIUM_BRIDGE", "on")
	if err := grantBetaPremium(authority, []string{"alpha"}, data); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"First", "Second"} {
		c := &domain.Character{Name: name, ModelCodename: "CHAR_CH_MAN_ADVENTURER"}
		if err := authority.CreateCharacter(sweepTestShard, "alpha", c); err != nil {
			t.Fatal(err)
		}
		room, err := authority.AccountStorage(c)
		if err != nil || len(room.Rows) != 1 {
			t.Fatalf("%s sees %d gifts: %v", name, len(room.Rows), err)
		}
		ref, ok := items.ItemRefByCodename("ITEM_MALL_PREMIUM_GLOBAL_GOLDTIME_PLUS")
		gift := room.Rows[0]
		if !ok || gift.RefObjID != ref.RefObjID || gift.TypeFlags != ref.TypeFlags() || !gift.ForgeBound || gift.CharacterBound {
			t.Fatalf("bad gift %+v", gift)
		}
	}
}
