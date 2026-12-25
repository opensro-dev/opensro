/*
===========================================================================

wiring_freegoods_test.go - the setting's boundaries at start-up

===========================================================================
*/
package main

import (
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/freegoods"
	"opensro.online/server/internal/game/storecall"
)

/*
================
TestComposeFreeGoods

Off, nothing is wired; an address without a token stops the start.
================
*/
func TestComposeFreeGoods(t *testing.T) {
	game := &gameplayPlane{items: &action.Runtime{}}
	t.Setenv(storecall.EnvTokenFile, "")
	t.Setenv(freegoods.EnvURL, "")
	if list, err := composeFreeGoods(game, &store.Store{}, "alpha"); list != nil || err != nil || game.items.FreeGoods != nil {
		t.Fatalf("off, but wired: %v, %v", list, err)
	}
	t.Setenv(freegoods.EnvURL, "http://127.0.0.1:1/goods")
	if _, err := composeFreeGoods(game, &store.Store{}, "alpha"); err == nil {
		t.Fatal("started without a token")
	}
	token := filepath.Join(t.TempDir(), "token")
	if err := os.WriteFile(token, []byte("one-token"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(storecall.EnvTokenFile, token)
	list, err := composeFreeGoods(game, &store.Store{}, "alpha")
	if err != nil || list == nil || game.items.FreeGoods == nil || game.items.FreeGoodsTaken == nil {
		t.Fatalf("on, but not wired: %v, %v", list, err)
	}
}
