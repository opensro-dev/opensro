/*
===========================================================================

wiring_decor_test.go - the setting's boundaries at start-up

===========================================================================
*/
package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"opensro.online/server/internal/game/decor"
	"opensro.online/server/internal/game/storecall"
)

/*
================
TestComposeDecor

Off, nothing is wired; an address without a token stops the start.
================
*/
func TestComposeDecor(t *testing.T) {
	game := &gameplayPlane{}
	t.Setenv(decor.EnvURL, "")
	t.Setenv(storecall.EnvTokenFile, "")
	if book, err := composeDecor(game); book != nil || err != nil || game.decor != nil {
		t.Fatalf("off, but wired: %v, %v", book, err)
	}
	t.Setenv(decor.EnvURL, "http://127.0.0.1:1/decor")
	if _, err := composeDecor(game); err == nil {
		t.Fatal("started without a token")
	}
	token := filepath.Join(t.TempDir(), "token")
	if err := os.WriteFile(token, []byte(strings.Repeat("t", 32)), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(storecall.EnvTokenFile, token)
	t.Setenv(decor.EnvBook, "//elsewhere.example/book.json")
	if _, err := composeDecor(game); err == nil {
		t.Fatal("started with an address without a scheme")
	}
	t.Setenv(decor.EnvBook, "/decor/book.json")
	if book, err := composeDecor(game); err != nil || book == nil || game.decor != book {
		t.Fatalf("on, but not wired: %v, %v", book, err)
	}
}
