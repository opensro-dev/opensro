/*
===========================================================================

ai_skills_test.go - the published AI skill table, pinned

===========================================================================
*/

package monster

import "testing"

/*
================
TestAISkillBindingsCarryTheWholeTable

The publication is the whole native table: 198 rows over 131 tactics,
129 health-band and 69 timer rows, 22 of them resolved to a v1.150
skill and 48 to a later boss's: 14 timed attacks, 14 timed self
effects and 20 summons. A resolved row keeps its authored shape; a later unique's other rows
publish unresolved (skill 0) for their own installing steps.
================
*/
func TestAISkillBindingsCarryTheWholeTable(t *testing.T) {
	total, resolved := 0, 0
	for _, rows := range aiSkillBindings {
		for _, binding := range rows {
			total++
			if binding.SkillID != 0 {
				resolved++
			}
		}
	}
	if total != aiSkillRows || resolved != 22 || len(aiNamedSkills) != 48 {
		t.Fatalf("bindings = %d rows, %d resolved, %d by name; want %d rows, 22 and 48", total, resolved, len(aiNamedSkills), aiSkillRows)
	}
	if len(aiSkillBindings) != 131 {
		t.Fatalf("tactics = %d, want 131", len(aiSkillBindings))
	}
	ivy := aiSkillBindingsFor(26600)
	if len(ivy) != 1 || ivy[0].Codename != "MSKILL_AM_IVY_ATTACK05" || ivy[0].SkillID != 10522 ||
		ivy[0].ConditionType != 0 || ivy[0].Data != 50 {
		t.Fatalf("Ivy binding = %+v", ivy)
	}
	seth := aiSkillBindingsFor(38690)
	if len(seth) != 9 {
		t.Fatalf("Seth bindings = %d, want 9", len(seth))
	}
	for _, binding := range seth {
		if binding.SkillID != 0 {
			t.Fatalf("Seth binding resolved early: %+v", binding)
		}
	}
	if got := aiSkillBindingsFor(999999); got != nil {
		t.Fatalf("unknown tactics = %v, want nil", got)
	}
}

/*
================
TestNestConditionalSkillsCarriesOnlyTheHealthBand

A nest carries the table's kind-0 (health-band) rows in authored
order and nothing else: timer rows publish beside them on their
own lane (TestNestConditionalTimersCarriesOnlyTheTimers),
unresolved bindings ride along skill-0, slots past the last row
stay zero, and a tactics the table does not name carries eight
empty slots.
================
*/
func TestNestConditionalSkillsCarriesOnlyTheHealthBand(t *testing.T) {
	ivy := nestConditionalSkills(26600)
	if ivy[0].Codename != "MSKILL_AM_IVY_ATTACK05" || ivy[0].SkillID != 10522 || ivy[0].ConditionType != 0 || ivy[0].Data != 50 {
		t.Fatalf("Ivy nest binding = %+v", ivy[0])
	}
	for _, extra := range ivy[1:] {
		if extra != (ConditionalSkill{}) {
			t.Fatalf("Ivy nest carries an extra binding: %+v", extra)
		}
	}
	// Seth (38690): six health-band rows, three timer rows; the
	// health-band rows keep the table's authored order.
	seth := nestConditionalSkills(38690)
	filled := 0
	lastOffset := uint64(0)
	for _, binding := range seth {
		if binding == (ConditionalSkill{}) {
			continue
		}
		filled++
		if binding.ConditionType != 0 || binding.TacticsID != 38690 {
			t.Fatalf("Seth nest binding is not a health-band row of its tactics: %+v", binding)
		}
		if binding.SourceOffset <= lastOffset {
			t.Fatalf("Seth nest bindings lost the authored order at %+v", binding)
		}
		lastOffset = binding.SourceOffset
	}
	if filled != 6 {
		t.Fatalf("Seth nest bindings = %d, want 6 (its timer rows ride the timer lane)", filled)
	}
	if got := nestConditionalSkills(999999); got != ([8]ConditionalSkill{}) {
		t.Fatalf("unknown tactics = %v, want eight empty slots", got)
	}
}

/*
================
TestNestConditionalTimersCarriesOnlyTheTimers

The timer lane's publication: a nest carries the table's kind-1
rows in authored order beside the health slots, unresolved like
the rest of the later uniques' rows. The champion rebind and the
tactics-less copy treat them as tactics-owned, as the health
bindings are treated.
================
*/
func TestNestConditionalTimersCarriesOnlyTheTimers(t *testing.T) {
	// Seth (38690): three timer rows among its nine bindings,
	// each 120 s, in the table's authored order.
	seth := nestConditionalTimers(38690)
	want := []string{"MSKILL_SD_SETH_ATTACK03", "MSKILL_SD_SETH_ATTACK09", "MSKILL_SD_SETH_ATTACK15"}
	for slot, codename := range want {
		binding := seth[slot]
		if binding.Codename != codename || binding.ConditionType != 1 || binding.Data != 120000 || binding.SkillID != 0 {
			t.Fatalf("Seth timer slot %d = %+v, want %s at 120000 unresolved", slot, binding, codename)
		}
	}
	if seth[3] != (ConditionalSkill{}) {
		t.Fatalf("Seth carries a fourth timer: %+v", seth[3])
	}
	// Ivy has no timer rows; an unnamed tactics carries none.
	if got := nestConditionalTimers(26600); got != ([MaxConditionalTimers]ConditionalSkill{}) {
		t.Fatalf("Ivy timers = %v, want none", got)
	}
	if got := nestConditionalTimers(999999); got != ([MaxConditionalTimers]ConditionalSkill{}) {
		t.Fatalf("unknown tactics timers = %v, want none", got)
	}
	// A retail population nest reads its timers off its controls'
	// tactics, as the catalog joined its health bindings.
	population := NestRow{
		Controls:       TacticsControls{ID: 38690},
		HasControls:    true,
		RetailEvidence: true,
	}
	if got := population.TimerBindings(); got == nil || *got != seth {
		t.Fatalf("population timers = %+v, want the Seth set", got)
	}
	// The same row without the population join carries none, and
	// neither does a tactics-less copy.
	if got := (NestRow{Controls: TacticsControls{ID: 38690}, HasControls: true}).TimerBindings(); got != nil {
		t.Fatalf("unjoined nest timers = %+v, want nil", *got)
	}
	if got := population.WithoutTactics().TimerBindings(); got != nil {
		t.Fatalf("tactics-less copy kept timers: %+v", *got)
	}
	// A promoted row follows its champion controls; a control-less
	// champion keeps the nest's own, as the health bindings keep.
	nest := NestRow{
		Controls:           TacticsControls{ID: 26000},
		HasControls:        true,
		RetailEvidence:     true,
		ConditionalSkills:  nestConditionalSkills(26000),
		HasChampionTactics: true,
		ChampionTactics: ChampionTactics{
			Controls:    TacticsControls{ID: 38690},
			HasControls: true,
		},
	}
	if got := nest.PromoteToChampionTactics(2).TimerBindings(); got == nil || *got != seth {
		t.Fatalf("promoted timers = %+v, want the champion tactics' Seth timers", got)
	}
	bare := NestRow{
		Controls:           TacticsControls{ID: 38690},
		HasControls:        true,
		RetailEvidence:     true,
		ConditionalSkills:  nestConditionalSkills(38690),
		HasChampionTactics: true,
	}
	if got := bare.PromoteToChampionTactics(2).TimerBindings(); got == nil || *got != seth {
		t.Fatalf("control-less champion changed the timers: %+v", got)
	}
}

/*
================
TestPromoteToChampionTacticsRebindsBindings

The promoted row is created with the champion tactics, bindings
included: the nest's own health-band skills are replaced by the
champion tactics' rows. A champion row without controls of its own
leaves the nest's bindings in place.
================
*/
func TestPromoteToChampionTacticsRebindsBindings(t *testing.T) {
	nest := NestRow{
		ConditionalSkills:  nestConditionalSkills(26000),
		HasChampionTactics: true,
		ChampionTactics: ChampionTactics{
			Controls:    TacticsControls{ID: 26600},
			HasControls: true,
		},
	}
	promoted := nest.PromoteToChampionTactics(2)
	if got := promoted.ConditionalSkills; got != nestConditionalSkills(26600) {
		t.Fatalf("promoted bindings = %+v, want the champion tactics' Ivy binding", got[0])
	}
	bare := NestRow{
		ConditionalSkills:  nestConditionalSkills(26000),
		HasChampionTactics: true,
	}
	if got := bare.PromoteToChampionTactics(2).ConditionalSkills; got != nestConditionalSkills(26000) {
		t.Fatalf("control-less champion changed the bindings: %+v", got[0])
	}
}

/*
================
TestAISkillBindingsRefuseOtherShapes

The loader is fail-closed: a wrong source pin, an unknown condition,
a health share no health can have, an authored option, a repeated row
or a short table each panic instead of publishing a different table.
================
*/
func TestAISkillBindingsRefuseOtherShapes(t *testing.T) {
	header := "# Generated by scripts/build/import_ai_skill_bindings.py; DO NOT EDIT.\n" +
		"# SourceSHA256: " + aiSkillSourceSHA256 + "\n" +
		"# Rows: pinned by the loader\n" +
		"# tactics\tskill\tcodename\ttype\tdata\toption\tsource-offset\n"
	row := "25000\t10495\tMSKILL_AM_WOLF_CLON_ATTACK05\t0\t60\t0\t72\n"
	for name, text := range map[string]string{
		"source pin":   "# SourceSHA256: 0000\n" + row,
		"header":       "# Generated by hand\n" + row,
		"columns":      header + "25000\t10495\tMSKILL_AM_WOLF_CLON_ATTACK05\t0\t60\t0\n",
		"kind":         header + "25000\t10495\tMSKILL_AM_WOLF_CLON_ATTACK05\t2\t60\t0\t72\n",
		"health range": header + "25000\t10495\tMSKILL_AM_WOLF_CLON_ATTACK05\t0\t101\t0\t72\n",
		"timer range":  header + "25000\t10495\tMSKILL_AM_WOLF_CLON_ATTACK05\t1\t0\t0\t72\n",
		"option":       header + "25000\t10495\tMSKILL_AM_WOLF_CLON_ATTACK05\t0\t60\t1\t72\n",
		"duplicate":    header + row + row,
		"short table":  header + row,
	} {
		t.Run(name, func(t *testing.T) {
			defer func() {
				if recover() == nil {
					t.Fatalf("%s: loadAISkillBindings did not panic", name)
				}
			}()
			loadAISkillBindings(text)
		})
	}
}

/*
================
TestTacticsSkillClassNamesTheFactorySets

The class is a fact of the tactics ID alone: the factory's two
target-class tactics, its ten band tactics, its three ordered
tactics, and the basic handler for everything else - including
tactics the AI table names but the factory does not (26000).
================
*/
func TestTacticsSkillClassNamesTheFactorySets(t *testing.T) {
	for _, tacticsID := range []uint32{38670, 38690} {
		if got := TacticsSkillClassFor(tacticsID); got != TacticsSkillClassTargetClass {
			t.Fatalf("tactics %d class = %d, want target-class", tacticsID, got)
		}
	}
	for _, tacticsID := range []uint32{33, 63, 229, 26600, 32900, 33000, 33100, 33200, 33268, 33500} {
		if got := TacticsSkillClassFor(tacticsID); got != TacticsSkillClassBandSummon {
			t.Fatalf("tactics %d class = %d, want band", tacticsID, got)
		}
	}
	for _, tacticsID := range []uint32{113, 154, 185} {
		if got := TacticsSkillClassFor(tacticsID); got != TacticsSkillClassOrderedSummon {
			t.Fatalf("tactics %d class = %d, want ordered", tacticsID, got)
		}
	}
	for _, tacticsID := range []uint32{0, 1, 26000, 38669, 38691, 999999} {
		if got := TacticsSkillClassFor(tacticsID); got != TacticsSkillClassBasic {
			t.Fatalf("tactics %d class = %d, want basic", tacticsID, got)
		}
	}
}

/*
================
TestNestSkillClassFollowsTheNestJoin

A nest's class rides the same join as its bindings: the controls'
tactics for a retail population row, the champion controls after a
promotion, the health bindings' tactics where a promotion kept
them. No retail evidence, no tactics, no class but basic.
================
*/
func TestNestSkillClassFollowsTheNestJoin(t *testing.T) {
	population := NestRow{
		Controls:       TacticsControls{ID: 26600},
		HasControls:    true,
		RetailEvidence: true,
	}
	if got := population.SkillClass(); got != TacticsSkillClassBandSummon {
		t.Fatalf("population class = %d, want Ivy's band class", got)
	}
	if got := (NestRow{Controls: TacticsControls{ID: 26600}, HasControls: true}).SkillClass(); got != TacticsSkillClassBasic {
		t.Fatalf("unjoined nest class = %d, want basic", got)
	}
	if got := population.WithoutTactics().SkillClass(); got != TacticsSkillClassBasic {
		t.Fatalf("tactics-less copy class = %d, want basic", got)
	}
	// A control-less row reads the class its bindings name, the
	// champion-promotion shape TimerBindings documents.
	bare := NestRow{
		RetailEvidence:    true,
		ConditionalSkills: nestConditionalSkills(38690),
	}
	if got := bare.SkillClass(); got != TacticsSkillClassTargetClass {
		t.Fatalf("control-less class = %d, want Seth's target class", got)
	}
	// A promoted row follows its champion controls.
	nest := NestRow{
		Controls:           TacticsControls{ID: 26000},
		HasControls:        true,
		RetailEvidence:     true,
		ConditionalSkills:  nestConditionalSkills(26000),
		HasChampionTactics: true,
		ChampionTactics: ChampionTactics{
			Controls:    TacticsControls{ID: 113},
			HasControls: true,
		},
	}
	if got := nest.PromoteToChampionTactics(2).SkillClass(); got != TacticsSkillClassOrderedSummon {
		t.Fatalf("promoted class = %d, want the champion tactics' ordered class", got)
	}
}
