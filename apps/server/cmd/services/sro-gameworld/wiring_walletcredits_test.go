/*
===========================================================================

wiring_walletcredits_test.go - no feed unless the operator names one

===========================================================================
*/
package main

import (
	"os"
	"path/filepath"
	"testing"

	log "github.com/sirupsen/logrus"
	logtest "github.com/sirupsen/logrus/hooks/test"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/walletcredits"
)

/*
================
TestComposeWalletCredits

Unset, nothing; half set, a refused start; whole, a feed that tells the
account's characters.
================
*/
func TestComposeWalletCredits(t *testing.T) {
	token := filepath.Join(t.TempDir(), "token")
	if err := os.WriteFile(token, []byte("secret"), 0o600); err != nil {
		t.Fatal(err)
	}
	authority := &store.Store{}
	for _, c := range []struct {
		address, path string
		on, refused   bool
	}{
		{"", "", false, false},
		{"http://127.0.0.1:9000/credits", "", false, true},
		{"http://127.0.0.1:9000/credits", token, true, false},
	} {
		t.Setenv(walletcredits.EnvURL, c.address)
		t.Setenv(walletcredits.EnvTokenFile, c.path)
		feed, err := composeWalletCredits(nil, authority, "alpha")
		if (feed != nil) != c.on || (err != nil) != c.refused || feed != nil && feed.Paid == nil {
			t.Errorf("%q, %q: feed %v, %v", c.address, c.path, feed != nil, err)
		}
	}
}

/*
================
TestWalletCreditToNobodyIsLogged

A paid credit whose account has no character is an error in the log.
================
*/
func TestWalletCreditToNobodyIsLogged(t *testing.T) {
	token := filepath.Join(t.TempDir(), "token")
	if err := os.WriteFile(token, []byte("secret"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(walletcredits.EnvURL, "http://127.0.0.1:9000/credits")
	t.Setenv(walletcredits.EnvTokenFile, token)
	feed, err := composeWalletCredits(nil, &store.Store{}, "alpha")
	if err != nil {
		t.Fatal(err)
	}
	hook := logtest.NewGlobal()
	defer hook.Reset()
	feed.Paid(domain.WalletCredit{ID: 1, AccountID: "nobody", Silk: 5}, domain.MallBalance{Silk: 5})
	if last := hook.LastEntry(); last == nil || last.Level != log.ErrorLevel || last.Data["account"] != "nobody" {
		t.Fatalf("logged %+v", last)
	}
}
