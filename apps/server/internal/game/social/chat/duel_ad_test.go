/*
===========================================================================

duel_ad_test.go - Verify that only a GM can publish a fixed invitation.

===========================================================================
*/
package chat

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

/*
================
TestDuelAdAuthority
================
*/
func TestDuelAdAuthority(t *testing.T) {
	var sent []string
	rt := Runtime{AdvertiseDuel: func(d string) bool { sent = append(sent, d); return true }}
	c := &enterworld.Character{}
	if msg, ok := rt.duelAd(c, "alpha", "/pvp-ad"); !ok || msg == "" {
		t.Fatal("unprivileged ad")
	}
	c.GMPrivilege = true
	if _, ok := rt.duelAd(c, "alpha", "/pvp-add"); ok {
		t.Fatal("prefix swallowed")
	}
	if msg, ok := rt.duelAd(c, "alpha", "/pvp-ad custom"); !ok || msg == "" {
		t.Fatal("custom ad")
	}
	if msg, ok := rt.duelAd(c, "beta", " /PVP-ad "); !ok || msg != "" {
		t.Fatal("GM command failed")
	}
	if len(sent) != 1 || sent[0] != "beta" {
		t.Fatal(sent)
	}
	rt.AdvertiseDuel = nil
	if msg, ok := rt.duelAd(c, "alpha", "/pvp-ad"); !ok || msg == "" {
		t.Fatal("disabled ad")
	}
}
