/*
===========================================================================

public_rules_honor_test.go - the Activity Honor sources row

===========================================================================
*/
package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"opensro.online/server/internal/game/honor"
)

/*
================
TestHonorSourcesRowNamesThePricesAndCaps

The row reads the shard's prices and caps: a priced activity is named
with its points, an unpriced one is left out, the caps follow; with no
price the row is empty.
================
*/
func TestHonorSourcesRowNamesThePricesAndCaps(t *testing.T) {
	config := honor.Config{Enabled: true,
		Rewards: map[string]int64{"styria-win": 6, "styria-loss": 3, "ctf": 5,
			"achievement-1": 5, "achievement-2": 10, "achievement-3": 15, "achievement-4": 25},
		Caps: map[string]int64{"styria": 18, "total": 40}}
	now := honorSourcesNow(config)
	for _, want := range []string{"Styria Clash pays 6 for a win, 3 for a loss", "Capture the Flag pays 5 a match",
		"an achievement, once, by its tier pays 5, 10, 15, 25 (the last rung", "Styria Clash 18, 40 in all"} {
		if !strings.Contains(now, want) {
			t.Fatalf("row %q lacks %q", now, want)
		}
	}
	if strings.Contains(now, "Battle Arena pays") || strings.Contains(now, "draw") {
		t.Fatalf("row %q names an unpriced activity", now)
	}
	if got := honorSourcesNow(honor.Config{Enabled: true}); got != "" {
		t.Fatalf("no prices gave the row %q, want none", got)
	}
}

/*
================
TestHonorGuideCarriesTheRowsFigures

The guide's figures follow the same prices and caps: each priced
activity with its awards and its own cap, the achievements outside the
daily total, the total and the day's reset hour; nothing priced gives
no guide.
================
*/
func TestHonorGuideCarriesTheRowsFigures(t *testing.T) {
	config := honor.Config{Enabled: true,
		Rewards: map[string]int64{"styria-win": 6, "styria-loss": 3, "achievement-1": 5},
		Caps:    map[string]int64{"styria": 18, "total": 40}}
	guide := honorSourcesGuide(config)
	if guide == nil || guide.Total != 40 || guide.DayResetHourUTC != honor.EarnDayResetHour || len(guide.Sources) != 2 {
		t.Fatalf("guide %+v, want two sources, total 40, reset hour %d", guide, honor.EarnDayResetHour)
	}
	styria, achievement := guide.Sources[0], guide.Sources[1]
	if styria.Key != honor.SourceStyria || styria.Cap != 18 || styria.OutsideTotal || len(styria.Awards) != 2 {
		t.Fatalf("styria %+v, want its two awards under cap 18", styria)
	}
	if styria.Awards[0].Points != 6 || styria.Awards[0].Text != "6 for a win" {
		t.Fatalf("styria's first award %+v, want 6 for a win", styria.Awards[0])
	}
	if !achievement.OutsideTotal || achievement.Cap != 0 || achievement.Awards[0].Points != 5 {
		t.Fatalf("achievement %+v, want 5 outside the total, uncapped", achievement)
	}
	if got := honorSourcesGuide(honor.Config{Enabled: true}); got != nil {
		t.Fatalf("no prices gave the guide %+v, want none", got)
	}
}

/*
================
TestShippedHonorPricesNameKeysTheGameEarns

Every key the shipped shard settings price is one a payer earns (the
row's keys): a price on a key no payer names pays nothing. The shard
once priced "battlearena" while the arena earns "battlearena-finish",
so a finished match paid 0.
================
*/
func TestShippedHonorPricesNameKeysTheGameEarns(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "config", "shard-settings.json"))
	if err != nil {
		t.Fatal(err)
	}
	var settings map[string]string
	if err := json.Unmarshal(data, &settings); err != nil {
		t.Fatal(err)
	}
	known := map[string]bool{honor.SourceNasrunUnique: true}
	for _, line := range honorSourceLines {
		for _, part := range line.parts {
			known[part.key] = true
		}
	}
	for _, pair := range strings.Split(settings[honor.EnvRewards], ",") {
		key, _, _ := strings.Cut(strings.TrimSpace(pair), "=")
		if key != "" && !known[key] {
			t.Errorf("%s prices %q, which no payer earns", honor.EnvRewards, key)
		}
	}
}

func TestWinterExchangeHonorGuide(t *testing.T) {
	cfg := honor.Config{Enabled: true, Rewards: map[string]int64{honor.SourceServerMission: 1}}
	guide := honorSourcesGuide(cfg)
	if guide == nil || len(guide.Sources) != 1 || len(guide.Sources[0].Awards) != 1 {
		t.Fatal("missing winter offer")
	}
	award := guide.Sources[0].Awards[0]
	if award.Key != honor.SourceServerMission || !strings.Contains(award.Text, "1 per 50 Snowflakes exchanged (5 gifts), wallet only") || !strings.Contains(honorSourcesNow(cfg), award.Text) {
		t.Fatalf("winter reward %v", award)
	}
}
