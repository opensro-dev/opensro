/*
===========================================================================

temple_entry_test.go - the entry flag, its boot refusals and its rebuild survival

The entry's triggers and tactics ride beside the refs and nests, so this
file also pins that the population appends keep them.

===========================================================================
*/
package monster

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/world/temple"
)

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
TestResolveTempleSummonControls

forgotten-world-envy-aggression-v1188.md claim 2: the spawner reads a
kind's own tactics row first, then its original reference's. An Envy kind
with neither row would spawn passive, so boot refuses it by name.
================
*/
func TestResolveTempleSummonControls(t *testing.T) {
	template := Template{Refs: map[uint32]MonsterRef{
		7: {RefObjID: 7, Codename: "MOB_GOD_PILLAR_ENVY_DROP_35_50", OriginalCodename: "MOB_GOD_GHOST_ENVY_A1"},
		8: {RefObjID: 8, Codename: "MOB_GOD_SOLDIER"},
	}}
	own := TacticsControls{ID: 901, ObjectID: 7, SightRange: 120}
	ghost := TacticsControls{ID: 43420, ObjectID: 36305, SightRange: 400}
	got, err := resolveTempleSummonControls(template, map[string]TacticsControls{
		"MOB_GOD_GHOST_ENVY_A1": ghost,
	})
	if err != nil || len(got) != 1 || got[7].ID != ghost.ID {
		t.Fatalf("original reference row not resolved: %v (%+v)", err, got)
	}
	got, err = resolveTempleSummonControls(template, map[string]TacticsControls{
		"MOB_GOD_PILLAR_ENVY_DROP_35_50": own,
		"MOB_GOD_GHOST_ENVY_A1":          ghost,
	})
	if err != nil || got[7].ID != own.ID {
		t.Fatalf("the kind's own row did not win: %v (%+v)", err, got)
	}
	if _, err := resolveTempleSummonControls(template, map[string]TacticsControls{}); err == nil ||
		!strings.Contains(err.Error(), "MOB_GOD_PILLAR_ENVY_DROP_35_50") {
		t.Fatalf("an Envy kind without tactics was admitted: %v", err)
	}
}

/*
================
TestTemplateRebuildsKeepTempleEntry

forgotten-world-entry-v1188.md claim 2: the entry's triggers and tactics ride
beside the refs and nests, so every population append that rebuilds a
template must carry them over; the boot appends after AppendTemple would
otherwise leave a pillar that summons nothing.
================
*/
func TestTemplateRebuildsKeepTempleEntry(t *testing.T) {
	triggers := &temple.Definitions{}
	pillar := TacticsControls{ID: 43001, ObjectID: 1, SightRange: 100}
	envy := TacticsControls{ID: 43420, ObjectID: 36305, SightRange: 400}
	template := tombTemplate("MOB_GOD_SOLDIER", 70, 0)
	template.TempleTriggers = triggers
	template.PillarControls = map[uint32]TacticsControls{1: pillar}
	template.TempleSummonControls = map[uint32]TacticsControls{2: envy}
	check := func(name string, got Template) {
		if got.TempleTriggers != triggers || got.PillarControls[1].ID != pillar.ID || got.TempleSummonControls[2].ID != envy.ID {
			t.Fatalf("%s dropped the entry data: %v %+v %+v", name, got.TempleTriggers, got.PillarControls, got.TempleSummonControls)
		}
	}
	check("WithAdditionalNests", template.WithAdditionalNests([]NestRow{{MaxCount: 1}}))
	appended, err := appendTempleData(template, templeSource(t, "MOB_GOD_SOLDIER", 70, 0))
	if err != nil {
		t.Fatalf("temple population: %v", err)
	}
	check("appendNestRows", appended)
	uniques := strIntTestTemplate()
	uniques.TempleTriggers = triggers
	uniques.PillarControls, uniques.TempleSummonControls = template.PillarControls, template.TempleSummonControls
	split, err := AppendStrIntUniques(uniques, StrIntField)
	if err != nil {
		t.Fatalf("build-locked uniques: %v", err)
	}
	check("AppendStrIntUniques", split)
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
