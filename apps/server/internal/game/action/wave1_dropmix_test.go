/*
===========================================================================

wave1_dropmix_test.go - the wave 1 drop retune keeps seals per kill

Port-only, custom (closed beta balance). Wave 1 halves the equipment
passes of the drop mix (equipment 8 -> 4) to halve the NPC-sale gold that
made 57% of level 80-90 income, and doubles the rare rate (12 -> 24) so
the seals per kill stay where they were. The drop mix is not a weight
table: each family runs its own number of independent passes
(progression/dropmix.go), and the rare roll is made once per equipment
pass, so the product passes x rate is what the seals follow. The one
exception is the per-kill cap: a unique's kill fills the 16 ordinary
slots, and with fewer equipment items competing a seal survives the cap
more often, so uniques gain seals. The test pins both facts with the
same composition the seal pity counter uses (loot.SealKillChance through
Runtime.sealChanceSettings).

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
)

// The shard settings before and after wave 1 (apps/server/config/shard-settings.json).
const (
	wave1BetaDropRate    = 20
	wave1DropCap         = 16
	wave1TodayDropMix    = "potion=1,cure=1,scroll=1,elixir=1,ammo=1,stone=1,tablet=1,equipment=8"
	wave1TodayRareRate   = 12
	wave1RetunedDropMix  = "potion=1,cure=1,scroll=1,elixir=1,ammo=1,stone=1,tablet=1,equipment=4"
	wave1RetunedRareRate = 24
)

// The monster grades the test covers (characterdata rarity).
const (
	wave1RarityNormal   uint8 = 0
	wave1RarityChampion uint8 = 1
	wave1RarityUnique   uint8 = 3
	wave1RarityGiant    uint8 = 4
)

// Tolerances: below the cap the retune is exact up to float error; a
// unique's capped kill gains seals, and the gain stays under a fifth.
const (
	wave1FlatTolerance  = 0.005
	wave1UniqueGainMax  = 1.20
	wave1MonsterCountry = 0
)

// wave1Levels are the level 80-90 band the gold target is measured in.
var wave1Levels = []uint8{80, 85, 90}

/*
================
wave1SealsPerKill

One kill's expected seals of every degree and tier at one drop mix and
rare rate, with the beta seal rates on as the shard runs them.
================
*/
func wave1SealsPerKill(t *testing.T, mix string, rareRate int, level, rarity uint8) float64 {
	t.Helper()
	dropMix, err := progression.ParseDropMix(mix)
	if err != nil {
		t.Fatalf("drop mix %q: %v", mix, err)
	}
	rt := &Runtime{
		DropPassRate: wave1BetaDropRate,
		DropCap:      wave1DropCap,
		DropMix:      dropMix,
		RareRate:     rareRate,
		SealRates:    progression.BetaSealRatesFromEnv(),
	}
	mob := monster.Instance{Ref: monster.MonsterRef{Level: level, MonsterType: rarity, Codename: "MOB_WAVE1_PROBE", Country: wave1MonsterCountry}}
	chances := loot.SealKillChance(level, rarity, mob.Ref.Codename, mob.Ref.Country, rt.sealChanceSettings(mob))
	total := 0.0
	for degree := range chances {
		for tier := range chances[degree] {
			total += chances[degree][tier]
		}
	}
	return total
}

/*
================
wave1SealRatio

Wave 1's seals per kill over today's, for one monster.
================
*/
func wave1SealRatio(t *testing.T, level, rarity uint8) float64 {
	t.Helper()
	today := wave1SealsPerKill(t, wave1TodayDropMix, wave1TodayRareRate, level, rarity)
	if today <= 0 {
		t.Fatalf("level %d rarity %d drops no seal today", level, rarity)
	}
	return wave1SealsPerKill(t, wave1RetunedDropMix, wave1RetunedRareRate, level, rarity) / today
}

/*
================
TestWave1DropRetuneKeepsSealsPerKill

Below the per-kill cap (normal, champion and giant monsters) halving the
equipment passes and doubling the rare rate leaves the seals per kill
unchanged.
================
*/
func TestWave1DropRetuneKeepsSealsPerKill(t *testing.T) {
	t.Setenv(progression.EnvBetaSealRates, "on")
	for _, rarity := range []uint8{wave1RarityNormal, wave1RarityChampion, wave1RarityGiant} {
		for _, level := range wave1Levels {
			ratio := wave1SealRatio(t, level, rarity)
			if ratio < 1-wave1FlatTolerance || ratio > 1+wave1FlatTolerance {
				t.Errorf("level %d rarity %d: wave 1 seals per kill are %.3f of today's, want 1", level, rarity, ratio)
			}
		}
	}
}

/*
================
TestWave1DropRetuneUniquesGainUnderTheCap

A unique's kill fills the per-kill cap, so fewer equipment items let
more seals through: the retune raises its seals, by less than a fifth.
================
*/
func TestWave1DropRetuneUniquesGainUnderTheCap(t *testing.T) {
	t.Setenv(progression.EnvBetaSealRates, "on")
	for _, level := range wave1Levels {
		ratio := wave1SealRatio(t, level, wave1RarityUnique)
		if ratio < 1 || ratio > wave1UniqueGainMax {
			t.Errorf("level %d unique: wave 1 seals per kill are %.3f of today's, want 1..%.2f", level, ratio, wave1UniqueGainMax)
		}
	}
}
