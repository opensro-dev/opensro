/*
===========================================================================

temple_entry_test.go - the entry flag pairing and passive pillar summon admission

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
TestTemplePillarNeverCastsWhileAlive
================
*/
func TestTemplePillarNeverCastsWhileAlive(t *testing.T) {
	t.Setenv(EnvCap110Temple, "on")
	t.Setenv(EnvForgottenWorldEntry, "on")
	actor := Instance{Ref: MonsterRef{Codename: "MOB_GOD_PILLAR_TOGUI_35_50", MaxHP: 100}, CurrentHP: 100}
	skills := []SummonSkill{{Present: true}}
	if _, ok := SelectSummon(actor, skills, 0); ok {
		t.Fatal("passive pillar selected a combat summon")
	}
	actor.CurrentHP = 0
	if SummonDue(actor) {
		t.Fatal("dead pillar cast")
	}
	actor.CurrentHP = 100
	t.Setenv(EnvCap110Temple, "on")
	t.Setenv(EnvForgottenWorldEntry, "off")
	if SummonDue(actor) {
		t.Fatal("flag off activated pillar AI")
	}
}
