/*
===========================================================================

beta_settings_test.go - beta validation follows the shared settings registry

Pins each beta setting's value grammar and keeps unrelated settings outside
the beta validation change. Mastery remains owned by its durable policy.

===========================================================================
*/

package shardsettings

import (
	"strings"
	"testing"
)

/*
================
TestBetaSettingValidationKinds
================
*/
func TestBetaSettingValidationKinds(t *testing.T) {
	want := map[string]ValueValidation{
		"SRO_BETA_STYLE_SHOP":        ValueSwitch,
		"SRO_BETA_STARTER_KIT":       ValueSwitch,
		"SRO_BETA_PLAYER_MAP":        ValueSwitch,
		"SRO_BETA_PREMIUM_BRIDGE":    ValueSwitch,
		"SRO_BETA_MULTI_CHARACTER":   ValueSwitch,
		"SRO_BETA_MASTERY":           ValueSwitch,
		"SRO_BETA_MASTERY_EARLY":     ValueSwitch,
		"SRO_BETA_MASTERY_REBUILD":   ValueSwitch,
		"SRO_BETA_SILK":              ValueBetaSilk,
		"SRO_BETA_SILK_ACTIVE_ONLY":  ValueSwitch,
		"SRO_BETA_SILK_PRESENCE":     ValueSwitch,
		"SRO_BETA_QUEST_BANDS":       ValueBetaGrowthBands,
		"SRO_BETA_GROWTH_BANDS":      ValueBetaGrowthBands,
		"SRO_BETA_GROWTH":            ValueSwitch,
		"SRO_BETA_HUNT_SKILL_FLOOR":  ValueBetaGrowth,
		"SRO_BETA_SKILL_EXP_RATE":    ValueBetaGrowth,
		"SRO_BETA_DROP_RATE":         ValueBetaGrowth,
		"SRO_BETA_DROP_MIX":          ValueBetaDropMix,
		"SRO_BETA_DROP_CAP":          ValueBetaGrowth,
		"SRO_BETA_GOLD_RATE":         ValueBetaGrowth,
		"SRO_BETA_RARE_RATE":         ValueBetaGrowth,
		"SRO_BETA_SHOP_ONLY_DEGREE9": ValueSwitch,
		"SRO_BETA_SEAL_RATES":        ValueSwitch,
		"SRO_BETA_CTF_PRACTICE":      ValueSwitch,
		"SRO_BETA_MERCHANT_SAFETY":   ValueSwitch,
		"SRO_BETA_COMBO_RESUME":      ValueSwitch,
		"SRO_BETA_CROWN_UNIQUE_GAIN": ValueSwitch,
		"SRO_BETA_UNIQUE_RESPAWN":    ValueSwitch,
		// Not beta rules: the Blue Berserk quest knobs share the grammar check.
		"SRO_HWAN_NIYA_CAPTURE_RATES": ValueHwanKnob,
		"SRO_HWAN_SUN_RELIC":          ValueHwanKnob,
		"SRO_HWAN_3_FAST_DROP":        ValueHwanKnob,
	}
	for _, setting := range Settings {
		expected, beta := want[setting.Env]
		if !beta {
			if strings.HasPrefix(setting.Env, "SRO_BETA_") {
				t.Errorf("new beta setting %s needs an explicit grammar expectation", setting.Env)
			}
			if setting.Validation != ValueUnchecked {
				t.Errorf("non-beta setting %s gained validation %v", setting.Env, setting.Validation)
			}
			continue
		}
		if setting.Validation != expected {
			t.Errorf("%s validation = %v, want %v", setting.Env, setting.Validation, expected)
		}
		if setting.Env == "SRO_BETA_MASTERY" {
			if setting.Source != Built {
				t.Errorf("mastery source = %v, want durable Built policy", setting.Source)
			}
		} else if setting.Source != FromTable {
			t.Errorf("%s source = %v, want FromTable", setting.Env, setting.Source)
		}
		delete(want, setting.Env)
	}
	for env := range want {
		t.Errorf("beta setting %s missing from registry", env)
	}
}
