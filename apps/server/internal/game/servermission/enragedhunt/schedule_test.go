/*
===========================================================================

schedule_test.go - the timed schedule: one unique every interval

The owner's Phase 4 event (2026-12-22): four uniques two minutes apart,
STR and INT in turn from a random first build, no unique and no field
twice in the event, each living its own 120 minutes.

===========================================================================
*/
package enragedhunt

import (
	"slices"
	"testing"
)

// testFields are five fields the memory world knows, as the shipped
// hunting grounds.
var testFields = []string{testField, "돈황필드", "호탄필드", "동유럽", "중앙아시아"}

/*
================
scheduleParams

The owner's Phase 4 hunt: four spawns two minutes apart over the five
fields, 120 minutes of life.
================
*/
func scheduleParams() Params {
	p := huntParams()
	p.Waves = nil
	p.Schedule = &ScheduleParams{Spawns: 4, EveryMinutes: 2}
	p.LifetimeMinutes = 120
	p.HuntingGrounds = &HuntingGroundsParams{Fields: testFields}
	return p
}

/*
================
TestScheduleSpawnsOneUniqueEveryInterval
================
*/
func TestScheduleSpawnsOneUniqueEveryInterval(t *testing.T) {
	h := newHarnessOf(t, 1, scheduleParams())
	instance := h.startHunt(divisionA, t0)
	uniques := h.uniques(divisionA, instance)
	if len(uniques) != 4 {
		t.Fatalf("%d uniques, want 4", len(uniques))
	}
	codenames, fields := map[string]bool{}, map[string]bool{}
	for i, u := range uniques {
		if due := u.DueAtMs - uniques[0].DueAtMs; due != int64(i)*2*msPerMinute {
			t.Errorf("unique %d due %d ms after the first, want %d", i, due, int64(i)*2*msPerMinute)
		}
		if u.Wave != i {
			t.Errorf("unique %d is wave %d", i, u.Wave)
		}
		if i > 0 && u.Build == uniques[i-1].Build {
			t.Errorf("uniques %d and %d are both %s", i-1, i, u.Build)
		}
		if !slices.Contains(testFields, u.Field) {
			t.Errorf("unique %d draws in %q, not a configured field", i, u.Field)
		}
		codenames[u.Codename], fields[u.Field] = true, true
	}
	if len(codenames) != 4 || len(fields) != 4 {
		t.Fatalf("%d distinct uniques over %d distinct fields, want 4 and 4: %+v", len(codenames), len(fields), uniques)
	}
}

/*
================
TestScheduleSearchesOnlyTheUniquesField
================
*/
func TestScheduleSearchesOnlyTheUniquesField(t *testing.T) {
	h := newHarnessOf(t, 1, scheduleParams())
	instance := h.startHunt(divisionA, t0)
	first := h.uniques(divisionA, instance)[0]
	h.run(divisionA, t0+2*engineStepMs, t0+tickMs*3)
	if got := h.world.fieldsSearched(); !slices.Equal(got, []string{first.Field}) {
		t.Fatalf("the first spawn searched %v, want only its field %q", got, first.Field)
	}
	u := h.uniques(divisionA, instance)[0]
	if u.Status != stateActive || u.ExpiresAtMs-u.SpawnedAtMs != 120*msPerMinute {
		t.Fatalf("the first unique is %s and lives %d ms, want active for 120 minutes", u.Status, u.ExpiresAtMs-u.SpawnedAtMs)
	}
	if h.uniques(divisionA, instance)[1].Status != stateScheduled {
		t.Fatal("the second unique left its schedule before its two minutes")
	}
}

/*
================
TestDrawScheduleAlternatesFromTheFirstBuild

random(2) picks the first build; the builds then alternate and no unique
repeats.
================
*/
func TestDrawScheduleAlternatesFromTheFirstBuild(t *testing.T) {
	for first, want := range []string{buildSTR, buildINT} {
		draws := 0
		random := func(n int) int {
			draws++
			if draws == 1 {
				return first
			}
			return 0
		}
		picks, ok := drawSchedule(testPool, testPool, 4, random)
		if !ok || len(picks) != 4 {
			t.Fatalf("first %d: %v %v", first, picks, ok)
		}
		seen := map[string]bool{}
		for i, p := range picks {
			build := want
			if i%2 == 1 {
				build = map[string]string{buildSTR: buildINT, buildINT: buildSTR}[want]
			}
			if p.Build != build || seen[p.Codename] {
				t.Fatalf("first %s: pick %d is %+v", want, i, p)
			}
			seen[p.Codename] = true
		}
	}
}

/*
================
TestScheduleValidate
================
*/
func TestScheduleValidate(t *testing.T) {
	cases := map[string]func(p *Params){
		"waves and schedule": func(p *Params) { p.Waves = []Wave{{Str: 1}} },
		"neither":            func(p *Params) { p.Schedule = nil },
		"no spawn":           func(p *Params) { p.Schedule.Spawns = 0 },
		"too many spawns":    func(p *Params) { p.Schedule.Spawns = maxScheduleSpawns + 1 },
		"negative interval":  func(p *Params) { p.Schedule.EveryMinutes = -1 },
		"fewer fields":       func(p *Params) { p.HuntingGrounds.Fields = testFields[:3] },
		"fewer uniques":      func(p *Params) { p.StrPool, p.IntPool = testPool[:1], testPool[:1] },
	}
	if err := scheduleParams().validate(); err != nil {
		t.Fatalf("the owner's schedule is refused: %v", err)
	}
	for name, change := range cases {
		p := scheduleParams()
		change(&p)
		if p.validate() == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}
