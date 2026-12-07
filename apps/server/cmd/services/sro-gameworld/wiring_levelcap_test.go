/*
===========================================================================

wiring_levelcap_test.go - the level cap and growth bands at GameWorld boot

A valid cap sets the runtime's limit; a malformed growth band list refuses
the boot instead of running the all-pace fallback silently.

===========================================================================
*/
package main

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/quest"
)

/*
================
TestApplyLevelCapRefusesMalformedBands
================
*/
func TestApplyLevelCapRefusesMalformedBands(t *testing.T) {
	t.Setenv(progression.EnvLevelCap, "110")
	t.Setenv(progression.EnvBetaGrowthBands, "1-59:pace,60-89:20,90-110:10")
	stats := &progression.Runtime{}
	if err := applyLevelCap(stats); err != nil || stats.LevelLimit != progression.ExpansionLevelCap {
		t.Fatalf("valid settings: limit %d, err %v", stats.LevelLimit, err)
	}
	t.Setenv(progression.EnvBetaGrowthBands, "90-110:10,1-59:pace")
	if err := applyLevelCap(&progression.Runtime{}); err == nil {
		t.Fatal("a descending band list booted")
	}
}

/*
================
TestUnreachableContentWarnings

Content above the configured max stays loaded and the boot says so
(#5013): the loaded quests no capped character can take, and Arabia
while the max sits below the level it opens at. Nothing warns at a
max that reaches all of it, and the warnings never refuse.
================
*/
func TestUnreachableContentWarnings(t *testing.T) {
	defs := []*quest.Definition{
		{Level: 95},
		{Level: 105},
		{Level: 110},
	}
	for _, test := range []struct {
		limit      int64
		arabiaOn   bool
		wantQuests bool
		wantArabia bool
	}{
		{100, false, true, false},
		{100, true, true, true},
		{110, false, false, false},
		{110, true, false, true},
		{120, true, false, true},
		{121, true, false, false},
		{90, false, true, false},
	} {
		lines := unreachableContentWarnings(test.limit, defs, test.arabiaOn)
		joined := strings.Join(lines, "\n")
		if got := strings.Contains(joined, "cannot be taken"); got != test.wantQuests {
			t.Fatalf("limit %d arabia %v: quest warning %v, lines %q", test.limit, test.arabiaOn, got, joined)
		}
		if got := strings.Contains(joined, "Arabia is imported but unreachable"); got != test.wantArabia {
			t.Fatalf("limit %d arabia %v: arabia warning %v, lines %q", test.limit, test.arabiaOn, got, joined)
		}
	}
	if lines := unreachableContentWarnings(140, defs, true); len(lines) != 0 {
		t.Fatalf("a max of 140 warned: %q", lines)
	}
	lines := unreachableContentWarnings(100, defs, false)
	if len(lines) != 1 || !strings.Contains(lines[0], "2 loaded quests") || !strings.Contains(lines[0], "110") {
		t.Fatalf("quest warning does not name the count and the highest level: %q", lines)
	}
}

/*
================
TestPublishedLevelCap

Only a configured cap above the native one reaches the world-entry blob;
the native cap and an unset limit publish nothing, so the native blob
stays byte-identical.
================
*/
func TestPublishedLevelCap(t *testing.T) {
	for _, tc := range []struct {
		limit int64
		want  int64
	}{
		{0, 0},
		{progression.LevelCap, 0},
		{progression.Degree10LevelCap, progression.Degree10LevelCap},
		{progression.ExpansionLevelCap, progression.ExpansionLevelCap},
	} {
		if got := publishedLevelCap(tc.limit); got != tc.want {
			t.Fatalf("limit %d: published %d, want %d", tc.limit, got, tc.want)
		}
	}
}
