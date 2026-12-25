/*
===========================================================================

public_rules_test.go - every shard setting is on the rules page or named out

===========================================================================
*/
package main

import (
	"strings"
	"testing"

	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/config/shardsettings"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/progression"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/siegedungeon"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/temple"
)

/*
================
TestEveryShardSettingIsARuleOrUnlisted

A shard setting reaches players unless it is operator-only, so it is a rule
on the "Original vs OpenSRO" page, or unlistedSettings says why not. A new
setting cannot slip past the page (issue #938 found ten that had).
================
*/
func TestEveryShardSettingIsARuleOrUnlisted(t *testing.T) {
	rules := map[string]bool{}
	source := publicstats.Sources{Rules: publicRules(nil, nil), MissionRule: (*serverMissions)(nil).publicRule}
	for _, rule := range append(source.Rules.Rules, source.MissionRule()) {
		if rules[rule.Flag] {
			t.Fatalf("%s is listed twice", rule.Flag)
		}
		rules[rule.Flag] = true
	}
	// The store's rules stay off the page while they are off.
	for _, rule := range storeRules() {
		if rules[rule.Flag] != rule.On {
			t.Fatalf("%s is on the page while %v", rule.Flag, rule.On)
		}
		rules[rule.Flag] = true
	}
	settings := map[string]bool{}
	for _, setting := range shardsettings.Settings {
		settings[setting.Env] = true
		if !rules[setting.Env] && unlistedSettings[setting.Env] == "" {
			t.Fatalf("%s is a shard setting but neither a rule nor in unlistedSettings", setting.Env)
		}
		if rules[setting.Env] && unlistedSettings[setting.Env] != "" {
			t.Fatalf("%s is both a rule and unlisted", setting.Env)
		}
	}
	for env := range unlistedSettings {
		if !settings[env] {
			t.Fatalf("unlistedSettings names %s, which is no shard setting", env)
		}
	}
}

/*
================
fwCooldownRule

The Forgotten World cooldown rule on the page built under the
caller's environment.
================
*/
func fwCooldownRule(t *testing.T) publicstats.Rule {
	t.Helper()
	for _, rule := range publicRules(nil, nil).Rules {
		if rule.Flag == temple.EnvCooldownMinutes {
			return rule
		}
	}
	t.Fatal("no forgotten world cooldown rule")
	return publicstats.Rule{}
}

/*
================
TestPublicRulesForgottenWorldCooldown

Unset, the page states the native five hours and the rule is off; a
named length turns it on with that length (#5690).
================
*/
func TestPublicRulesForgottenWorldCooldown(t *testing.T) {
	t.Setenv(temple.EnvCooldownMinutes, "")
	if off := fwCooldownRule(t); off.On || !strings.Contains(off.Now, "300 minutes") {
		t.Errorf("unset: on=%v now=%q", off.On, off.Now)
	}
	t.Setenv(temple.EnvCooldownMinutes, "30")
	if on := fwCooldownRule(t); !on.On || !strings.Contains(on.Now, "30 minutes") {
		t.Errorf("30 minutes: on=%v now=%q", on.On, on.Now)
	}
}

/*
================
TestPublicRulesShowNativeBehaviorWhenBetaCapsAreOff

The rules page must not describe an off numeric cap as a change to zero.
================
*/
func TestPublicRulesShowNativeBehaviorWhenBetaCapsAreOff(t *testing.T) {
	rulesByFlag := func() map[string]publicstats.Rule {
		rules := make(map[string]publicstats.Rule)
		for _, rule := range publicRules(nil, nil).Rules {
			rules[rule.Flag] = rule
		}
		return rules
	}

	t.Setenv(progression.EnvBetaMastery, "off")
	t.Setenv(alchemy.EnvReinforceMaxPlus, "off")
	off := rulesByFlag()
	for flag, wantNow := range map[string]string{
		progression.EnvBetaMastery:  "The native race-specific mastery totals apply.",
		alchemy.EnvReinforceMaxPlus: "The native +250 reinforcement ceiling applies.",
	} {
		rule := off[flag]
		if rule.On {
			t.Errorf("%s is on with its switch off", flag)
		}
		if rule.Now != wantNow {
			t.Errorf("%s now = %q, want %q", flag, rule.Now, wantNow)
		}
	}

	t.Setenv(progression.EnvBetaMastery, "on")
	t.Setenv(alchemy.EnvReinforceMaxPlus, "on")
	on := rulesByFlag()
	for flag, wantNow := range map[string]string{
		progression.EnvBetaMastery:  "Every character may train masteries up to a total of 5000; each mastery's own limits stay.",
		alchemy.EnvReinforceMaxPlus: "Reinforcement stops at +11.",
	} {
		rule := on[flag]
		if !rule.On {
			t.Errorf("%s is off with its switch on", flag)
		}
		if rule.Now != wantNow {
			t.Errorf("%s now = %q, want %q", flag, rule.Now, wantNow)
		}
	}
}

/*
================
TestPublicRulesReportTheGachaTheRuntimeServes

SRO_MAGIC_POP_V1696 can be on while its tables are absent: ConfigureGacha
then serves the v1.150 machine and leaves pool v2 to its own flag, so the
page must show the v1.696 machine off and pool v2 as the runtime has it.
================
*/
func TestPublicRulesReportTheGachaTheRuntimeServes(t *testing.T) {
	t.Setenv(action.EnvMagicPopV1696, "on")
	t.Setenv(action.EnvGachaPoolV2, "on")
	// What ConfigureGacha settles on the fallback: no v1.696 table and
	// pool v2 left to its own flag.
	fallback := action.NewRuntime(nil, nil)
	fallback.GachaPoolV2 = true
	rules := map[string]publicstats.Rule{}
	for _, rule := range publicRules(fallback, nil).Rules {
		rules[rule.Flag] = rule
	}
	if rules[action.EnvMagicPopV1696].On {
		t.Error("the page shows the v1.696 machine that fell back to v1.150")
	}
	if !rules[action.EnvGachaPoolV2].On {
		t.Error("the page hides the pool v2 the fallback serves")
	}

	v1696 := action.NewRuntime(nil, nil)
	v1696.GachaCatalog = &gacha.Catalog{V1696: true}
	rules = map[string]publicstats.Rule{}
	for _, rule := range publicRules(v1696, nil).Rules {
		rules[rule.Flag] = rule
	}
	if !rules[action.EnvMagicPopV1696].On {
		t.Error("the page hides the v1.696 machine the runtime serves")
	}
	if rules[action.EnvGachaPoolV2].On {
		t.Error("the page shows pool v2 beside the v1.696 machine")
	}
}

/*
================
TestPublicRulesRequireTheCaveMap

An enabled shard still needs a registered world, a layer manager and
a loaded dungeon before the page may send players to the fortress.
================
*/
func TestPublicRulesRequireTheCaveMap(t *testing.T) {
	t.Setenv(siegedungeon.Env, "on")
	if err := instance.RegisterPortOnly(instance.SiegeDungeonDefinitions()); err != nil {
		t.Fatal(err)
	}
	items := &action.Runtime{Monsters: &simulation.MonsterState{}}
	t.Cleanup(worldgeom.InstallDungeonMessageGrids(nil))
	if rule := siegeDungeonRule(items); rule.On || rule.Now != rule.Native {
		t.Fatal("cave advertised without a map")
	}
	t.Cleanup(worldgeom.InstallDungeonMessageGrids(map[uint16]worldgeom.DungeonMessageGrid{
		siegedungeon.Region: {},
	}))
	if siegeDungeonRule(nil).On || siegeDungeonRule(&action.Runtime{}).On {
		t.Fatal("cave advertised without a running world")
	}
	rule := siegeDungeonRule(items)
	if !rule.On || rule.Flag != siegedungeon.Env || !strings.Contains(rule.Now, "600,000 gold") || !strings.Contains(rule.Now, "3,000 guild points") {
		t.Fatalf("wrong cave rule: %+v", rule)
	}
	t.Setenv(siegedungeon.Env, "off")
	if rule := siegeDungeonRule(items); rule.On || rule.Now != rule.Native {
		t.Fatal("cave advertised with the switch off")
	}
}
