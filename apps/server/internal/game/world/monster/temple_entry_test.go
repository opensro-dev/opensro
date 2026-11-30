/*
===========================================================================

temple_entry_test.go - the entry flag pairing and pillar summon dispatch

===========================================================================
*/
package monster

import "testing"

/*
================
TestTempleEntryFlag
================
*/
func TestTempleEntryFlag(t *testing.T) {
	for _, word := range []string{"", "off", "0", "false", "on", "1", "true"} {
		t.Setenv(EnvCap110Temple, "on")
		t.Setenv(EnvForgottenWorldEntry, word)
		want := word == "on" || word == "1" || word == "true"
		if ForgottenWorldEntryEnabled() != want {
			t.Fatalf("entry flag %q", word)
		}
	}
	t.Setenv(EnvCap110Temple, "on")
	t.Setenv(EnvForgottenWorldEntry, "on")
	if _, err := AppendTemple(Template{}, t.TempDir(), false); err == nil {
		t.Fatal("entry without temple did not refuse")
	}
}

/*
================
TestTemplePillarSummonUsesHealthBandDispatch

The pillars ride the same summon dispatch as the traced unique
summoners: no cast before the damage gate, a band-matched cast after
it, and never a cast from a corpse. Pillar references only attach
while the entry switch is on, so no flag read belongs in the dispatch.
================
*/
func TestTemplePillarSummonUsesHealthBandDispatch(t *testing.T) {
	actor := Instance{Ref: MonsterRef{Codename: "MOB_GOD_PILLAR_TOGUI_35_50", MaxHP: 100}, CurrentHP: 100}
	skills := []SummonSkill{{Present: true, HPPercent: 100}}
	if _, ok := SelectSummon(actor, skills, 0); ok {
		t.Fatal("undamaged pillar selected a combat summon")
	}
	actor.CurrentHP = 90
	actor.DamageSinceSummon = 50
	index, ok := SelectSummon(actor, skills, 0)
	if !ok || index != 0 {
		t.Fatal("damaged pillar did not select its band summon")
	}
	actor.CurrentHP = 0
	if SummonDue(actor) {
		t.Fatal("dead pillar cast")
	}
}
