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
	if msg, ok := rt.gmChat(c, "alpha", "/pvp-ad"); !ok || msg == "" {
		t.Fatal("unprivileged ad")
	}
	c.GMPrivilege = true
	if _, ok := rt.gmChat(c, "alpha", "/pvp-add"); ok {
		t.Fatal("prefix swallowed")
	}
	if msg, ok := rt.gmChat(c, "alpha", "/pvp-ad custom"); !ok || msg == "" {
		t.Fatal("custom ad")
	}
	if msg, ok := rt.gmChat(c, "beta", " /PVP-ad "); !ok || msg != "" {
		t.Fatal("GM command failed")
	}
	if len(sent) != 1 || sent[0] != "beta" {
		t.Fatal(sent)
	}
	rt.AdvertiseDuel = nil
	if msg, ok := rt.gmChat(c, "alpha", "/pvp-ad"); !ok || msg == "" {
		t.Fatal("disabled ad")
	}
}

func TestCaravanChatAuthority(t *testing.T) {
	var got []string
	rt := Runtime{JobWarCommand: func(d, n string, id int64, op string) string {
		if d != "alpha" || n != "GM" || id != 7 {
			t.Fatal("wrong GM")
		}
		got = append(got, op)
		return ""
	}}
	c := &enterworld.Character{Name: "GM", ID: 7}
	if msg, ok := rt.gmChat(c, "alpha", "/caravan start"); !ok || msg == "" {
		t.Fatal("non-GM")
	}
	c.GMPrivilege = true
	for _, line := range []string{"/caravan", "/caravan stop now", "/caravan heal"} {
		if msg, ok := rt.gmChat(c, "alpha", line); !ok || msg != caravanUsage {
			t.Fatal(line)
		}
	}
	if _, ok := rt.gmChat(c, "alpha", "/caravans start"); ok {
		t.Fatal("prefix swallowed")
	}
	if len(got) != 0 {
		t.Fatal(got)
	}
	for _, op := range []string{"start", "stop", "restart", "debug"} {
		if msg, ok := rt.gmChat(c, "alpha", " /CARAVAN  "+op); !ok || msg != "" || got[len(got)-1] != op {
			t.Fatal(op)
		}
	}
}
