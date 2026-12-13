/*
===========================================================================

public_rules_forgotten_test.go - the Forgotten World worlds row follows the entry switch

The guide read "They have no entrance unless the Forgotten World entry
rule is also on" while the shard ran that rule, so a player read a
closed door beside the row that explains the way in.

===========================================================================
*/
package main

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/world/monster"
)

// fwClosedDoor is the sentence the worlds row carries only with entry off.
const fwClosedDoor = "no entrance"

/*
================
forgottenWorldsNow

The instanced worlds row's words at the environment's settings.
================
*/
func forgottenWorldsNow(t *testing.T) string {
	t.Helper()
	for _, rule := range worldRules(false) {
		if rule.Flag == monster.EnvCap110Temple {
			return rule.Now
		}
	}
	t.Fatal("no Forgotten World worlds row")
	return ""
}

/*
================
TestPublicRulesForgottenWorldEntrance

Entry on: the worlds row no longer says there is no entrance. Entry off:
it still points at the entry rule.
================
*/
func TestPublicRulesForgottenWorldEntrance(t *testing.T) {
	t.Setenv(monster.EnvForgottenWorldEntry, "on")
	if now := forgottenWorldsNow(t); strings.Contains(now, fwClosedDoor) {
		t.Fatalf("entry on: %q, want no closed door", now)
	}

	t.Setenv(monster.EnvForgottenWorldEntry, "off")
	if now := forgottenWorldsNow(t); !strings.Contains(now, fwClosedDoor) {
		t.Fatalf("entry off: %q, want the entry rule named", now)
	}
}
