/*
===========================================================================

growth.go - the closed-beta growth rates (port-only, not native)

Native progression grants exactly what the reward formulae compute. For the
closed beta the operator can turn on faster growth with one environment
variable; unset, every grant is native. Nothing persists the rate: switching
back is unsetting the variable and restarting the game world.

EXP: by default every level costs about as many at-level kills as level 1
does; SRO_BETA_GROWTH_BANDS gives level bands their own multiplier instead
(growthbands.go). The
level table gives both the EXP a level needs (ExpRequired) and the EXP an
at-level monster yields (MonsterExpBasis, GUST_Mob_Exp), so their ratio is
the native kill count for that level. A gain at level L is multiplied by
kills(L) / kills(1), never below 1, so every level after the first
compresses to the level-1 pace (one level costs what 1 -> 2 costs). A gain that
fills several levels takes each level's own rate (paceGain). The hunt and quest
paths share the positive EXP calculation.
Ordinary quests may have separate growth bands.
A resurrection's refund of EXP lost at death is not a gain and stays
native (ExperienceRefundUpdater).

SP: skill EXP gains get the same level compression as EXP, then a flat
SkillExpRate on top. A flat rate alone fell behind: at level 42 EXP is worth
~738x native but SP only 100x, so testers had to hold a mastery gap to keep
their skills level with their character. The optional hunting floor sets a
minimum total skill EXP multiplier at level 90 and above.

Drops: a kill makes every drop DropRate times over (the unique prepass, the
monster's assigned rewards and its ordinary passes of equipment and
consumables) and its capacity grows with them, so testers can find gear to
upgrade and alchemy materials often without inventing items. Gold keeps its
native heap count; every gold heap is GoldRate times its native amount,
because levelling at the compressed pace outruns native gold income for gear. An equipment drop is
rare (Seal of Star/Moon/Sun) RareRate times as often: the native single roll
admits the residues 1..RareRate of 1000 instead of 1 alone.

Drop cap: DropRate grows a kill's capacity with its passes (an ordinary
monster's 8 becomes 160 at rate 20), which floods the ground. DropCap bounds
the ordinary items one kill leaves: the kill plans as before, then a uniform
random subset of DropCap survives, so no item family is favoured. Gold heaps
(native count, value-scaled) and a unique's own prepass (one native round)
are never cut. 0 leaves every planned item.

Talismans: the beta rate's extra rounds never reroll a Forgotten World
talisman rule; instead the kill's one roll is BetaTalismanFactor times as
likely, capped at a sure drop.

Drop mix: SRO_BETA_DROP_MIX gives named item families their own rate in
place of DropRate (dropmix.go).

===========================================================================
*/
package progression

import (
	"os"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

// EnvBetaGrowth turns the closed-beta growth on ("on", "1", "true").
const EnvBetaGrowth = "SRO_BETA_GROWTH"

// EnvBetaSkillExpRate overrides the beta skill-EXP multiplier.
const EnvBetaSkillExpRate = "SRO_BETA_SKILL_EXP_RATE"

// EnvHuntSkillFloor sets the minimum total hunting skill EXP multiplier
// from the original cap onward. Zero leaves all rewards unchanged.
const EnvHuntSkillFloor = "SRO_BETA_HUNT_SKILL_FLOOR"

// EnvBetaDropRate overrides the beta drop-pass multiplier.
const EnvBetaDropRate = "SRO_BETA_DROP_RATE"

// EnvBetaGoldRate overrides the beta gold-heap multiplier.
const EnvBetaGoldRate = "SRO_BETA_GOLD_RATE"

// EnvBetaRareRate overrides the beta rare-equipment (SoX) multiplier.
const EnvBetaRareRate = "SRO_BETA_RARE_RATE"

// EnvBetaDropCap overrides the beta per-kill item cap (0 turns it off).
const EnvBetaDropCap = "SRO_BETA_DROP_CAP"

// BetaReferenceLevel is the level whose kill pace every level is held to.
const BetaReferenceLevel = 1

// betaSkillExpRateDefault makes skill training generous for testers.
const betaSkillExpRateDefault = 100

// betaDropRateDefault makes every drop of a kill twenty times over: a test
// server, so plus upgrades and alchemy can be tried without long farming.
const betaDropRateDefault = 20

// maxBetaDropRate bounds an operator override; capacity bounds the drops.
const maxBetaDropRate = 100

// betaDropCapDefault keeps a kill to sixteen ordinary items, twice an
// ordinary monster's native capacity, so the rate shows as better finds
// rather than a carpet of potions.
const betaDropCapDefault = 16

// maxBetaDropCap bounds an operator override.
const maxBetaDropCap = 1000

// betaGoldRateDefault makes each gold heap one hundred times its native
// amount (the deployment default, shardsettings' SRO_BETA_GOLD_RATE).
const betaGoldRateDefault = 100

// maxBetaGoldRate bounds an operator override; heaps also clamp to a dword.
const maxBetaGoldRate = 10_000

// betaRareRateDefault makes a rare (SoX) equipment drop five times as likely.
const betaRareRateDefault = 5

// maxBetaRareRate bounds an operator override to the native roll's domain.
const maxBetaRareRate = 1000

// BetaTalismanFactor multiplies the chance of a Forgotten World treasure
// box's or boss's one talisman roll while the beta drop rate is on, capped
// at a sure drop (action.planMonsterKillLoot, loot.AssignedRound).
const BetaTalismanFactor = 3

/*
================
GrowthRates

The multipliers applied to positive gains. The zero value is native.
================
*/
type GrowthRates struct {
	Enabled        bool
	SkillExpRate   int64
	HuntSkillFloor int64
	DropRate       int
	DropCap        int
	GoldRate       int
	RareRate       int
	// Bands is the per-level-band multiplier (growthbands.go); empty keeps
	// every level at the level-1 pace.
	Bands GrowthBands
}

/*
================
BetaGrowthFromEnv
================
*/
func BetaGrowthFromEnv() GrowthRates {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvBetaGrowth))) {
	case "on", "1", "true":
	default:
		return GrowthRates{}
	}
	rates := GrowthRates{
		Enabled:      true,
		SkillExpRate: betaSkillExpRateDefault,
		DropRate:     betaDropRateDefault,
		DropCap:      betaDropCapDefault,
		GoldRate:     betaGoldRateDefault,
		RareRate:     betaRareRateDefault,
	}
	rates.HuntSkillFloor, _ = HuntSkillFloorFromEnv()
	if text := strings.TrimSpace(os.Getenv(EnvBetaSkillExpRate)); text != "" {
		if n, err := ParseBetaGrowthSetting(EnvBetaSkillExpRate, text); err == nil {
			rates.SkillExpRate = n
		}
	}
	if text := strings.TrimSpace(os.Getenv(EnvBetaDropRate)); text != "" {
		if n, err := ParseBetaGrowthSetting(EnvBetaDropRate, text); err == nil {
			rates.DropRate = int(n)
		}
	}
	if text := strings.TrimSpace(os.Getenv(EnvBetaDropCap)); text != "" {
		if n, err := ParseBetaGrowthSetting(EnvBetaDropCap, text); err == nil {
			rates.DropCap = int(n)
		}
	}
	if text := strings.TrimSpace(os.Getenv(EnvBetaGoldRate)); text != "" {
		if n, err := ParseBetaGrowthSetting(EnvBetaGoldRate, text); err == nil {
			rates.GoldRate = int(n)
		}
	}
	// An invalid band list keeps the all-pace default here; sro-nomad's
	// admission and the GameWorld boot (wiring_levelcap.go) refuse it.
	if bands, err := GrowthBandsFromEnv(); err == nil {
		rates.Bands = bands
	}
	if text := strings.TrimSpace(os.Getenv(EnvBetaRareRate)); text != "" {
		if n, err := ParseBetaGrowthSetting(EnvBetaRareRate, text); err == nil {
			rates.RareRate = int(n)
		}
	}
	return rates
}

/*
================
levelKills

The native at-level kill count of one level, or false without table rows.
================
*/
func levelKills(levels enterworld.LevelDataSource, level int64) (float64, bool) {
	need, ok := levels.ExpRequired(level)
	if !ok || need <= 0 {
		return 0, false
	}
	basis, ok := levels.MonsterExpBasis(level)
	if !ok || basis <= 0 {
		return 0, false
	}
	return float64(need) / float64(basis), true
}

/*
================
levelPace

How many native gains one gain at this level is worth: the level's kill
count over the reference level's, never below 1. A level without both
table rows keeps the native pace.
================
*/
func levelPace(levels enterworld.LevelDataSource, level int64) float64 {
	if levels == nil {
		return 1
	}
	kills, ok := levelKills(levels, level)
	reference, refOK := levelKills(levels, BetaReferenceLevel)
	if !ok || !refOK || kills <= reference {
		return 1
	}
	return kills / reference
}

/*
================
ExpPace

The multiplier a positive EXP gain at this level gets: the level band's
(growthbands.go) with the beta on, 1 (native) with it off. Attack pets read it
at min(owner, pet) level (action.Runtime.PetExpPace, petgrowth.go).
================
*/
func (g GrowthRates) ExpPace(levels enterworld.LevelDataSource, level int64) float64 {
	if !g.Enabled {
		return 1
	}
	return g.Bands.multiplier(levels, level)
}

/*
================
paceGain

A native EXP gain priced over the levels it fills, each part at the rate of
the level that part lands in (domain.PacedGain). scale prices one level only:
the skill EXP, which fills no level.
================
*/
func (g GrowthRates) paceGain(levels enterworld.LevelDataSource, level, held, gain int64) int64 {
	if !g.Enabled {
		return gain
	}
	pace := func(level int64) float64 { return g.Bands.multiplier(levels, level) }
	required := func(int64) (int64, bool) { return 0, false }
	if levels != nil {
		required = levels.ExpRequired
	}
	return domain.PacedGain(pace, required, level, held, gain)
}

/*
================
scale

Positive gains only: the death penalty and every refusal stay native.
clampExpDelta and clampSkillExpDelta bound the results to the wire's
signed dword.
================
*/
func (g GrowthRates) scale(levels enterworld.LevelDataSource, level, expDelta, skillExpDelta int64) (int64, int64) {
	return g.scaleWithFloor(levels, level, expDelta, skillExpDelta, 0)
}

/*
================
HuntSkillFloorFromEnv
================
*/
func HuntSkillFloorFromEnv() (int64, error) {
	raw := strings.TrimSpace(os.Getenv(EnvHuntSkillFloor))
	if raw == "" {
		return 0, nil
	}
	return ParseBetaGrowthSetting(EnvHuntSkillFloor, raw)
}

/*
================
HuntRewards

A hunting award to a player who has just reached this level. Floor the
total skill multiplier, never the number of points per kill. A split award
stays proportional. Quest and fixed rewards bypass this.
================
*/
func (g GrowthRates) HuntRewards(levels enterworld.LevelDataSource, level, expDelta, skillExpDelta int64) (int64, int64) {
	floor := int64(0)
	if level >= LevelCap {
		floor = g.HuntSkillFloor
	}
	_, skillExp := g.scaleWithFloor(levels, level, 0, skillExpDelta, floor)
	return g.paceGain(levels, level, 0, expDelta), skillExp
}

/*
================
scaleWithFloor
================
*/
func (g GrowthRates) scaleWithFloor(levels enterworld.LevelDataSource, level, expDelta, skillExpDelta, floor int64) (int64, int64) {
	if !g.Enabled {
		return expDelta, skillExpDelta
	}
	pace := g.Bands.multiplier(levels, level)
	if expDelta > 0 {
		expDelta = int64(min(float64(expDelta)*pace, float64(1<<62)))
	}
	if skillExpDelta > 0 {
		rate := float64(max(g.SkillExpRate, 1))
		scaled := float64(skillExpDelta) * pace * rate
		skillExpDelta = int64(min(max(scaled, float64(skillExpDelta)*float64(floor)), float64(1<<62)))
	}
	return expDelta, skillExpDelta
}

/*
================
PaidRewards

What the beta growth pays for a native EXP / skill-EXP reward to a player
who has just reached this level: the rates a grant uses, priced by the
catalogue export so the website shows the paid amounts beside the
native ones (issue #2539). The export passes the quest's own level; a
grant passes the player's, and the EXP already held there. Beta off, the
native rewards come back unchanged. The site never recomputes this: it renders what the export
says, so the page cannot drift from the grant.
================
*/
func (g GrowthRates) PaidRewards(levels enterworld.LevelDataSource, level, expReward, skillExpReward int64) (int64, int64) {
	_, skillExp := g.scale(levels, level, 0, skillExpReward)
	return g.paceGain(levels, level, 0, expReward), skillExp
}
