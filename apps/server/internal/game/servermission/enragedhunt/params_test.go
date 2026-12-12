/*
===========================================================================

params_test.go - the hunt's definition checks and its pool draw

A definition the boot cannot honour is refused before any instance
starts: a scaling other than the boot's, a codename with no variant, two
codenames of one unique, an empty pool for a build the waves ask for.
The draw gives every slot a unique of its build on its own: one species
may fill every slot.

===========================================================================
*/
package enragedhunt

import (
	"encoding/json"
	"strings"
	"testing"

	"opensro.online/server/internal/game/servermission"
)

/*
================
huntDef
================
*/
func huntDef(t *testing.T, params Params) servermission.EventDef {
	t.Helper()
	raw, err := json.Marshal(params)
	if err != nil {
		t.Fatal(err)
	}
	return servermission.EventDef{ID: "hunt", Kind: Kind, Name: "Enraged Unique Hunt", Params: raw}
}

/*
================
twinWorld

A memory world where MOB_CH_TIGERWOMAN_L2 is the same unique as its
base (one name), as the native _L2/_L3 rows are.
================
*/
type twinWorld struct {
	*memoryWorld
}

func (w twinWorld) Variant(base, build string) (Variant, bool) {
	if base == "MOB_CH_TIGERWOMAN_L2" {
		return w.memoryWorld.Variant("MOB_CH_TIGERWOMAN", build)
	}
	return w.memoryWorld.Variant(base, build)
}

/*
================
TestHuntValidateRefusesWhatTheBootCannotHonour
================
*/
func TestHuntValidateRefusesWhatTheBootCannotHonour(t *testing.T) {
	world := newMemoryWorld(t)
	handler := Handler{World: world}
	if err := handler.Validate(huntDef(t, huntParams())); err != nil {
		t.Fatalf("the nominal hunt was refused: %v", err)
	}
	cases := []struct {
		name   string
		edit   func(*Params)
		world  World
		reason string
	}{
		{"scaling other than the boot's", func(p *Params) { p.Scaling.HP = 4 }, world, "restart to apply"},
		{"no variant", func(p *Params) { p.StrPool = append(p.StrPool, "MOB_CH_MANGNYANG") }, world, "no Enraged STR variant"},
		{"empty pool", func(p *Params) { p.IntPool = nil }, world, "a pool is empty"},
		{"duplicate codename", func(p *Params) { p.IntPool = append(p.IntPool, testPool[0]) }, world, "twice"},
		{"no unique asked", func(p *Params) { p.Waves = []Wave{{AtMinutes: 0}} }, world, "no unique"},
		{"one unique under two codenames", func(p *Params) { p.IntPool = append(p.IntPool, "MOB_CH_TIGERWOMAN_L2") },
			twinWorld{world}, "same unique"},
	}
	for _, c := range cases {
		params := huntParams()
		c.edit(&params)
		err := Handler{World: c.world}.Validate(huntDef(t, params))
		if err == nil || !strings.Contains(err.Error(), c.reason) {
			t.Errorf("%s: err = %v, want %q", c.name, err, c.reason)
		}
	}
}

/*
================
TestAssignDrawsEachSlotAlone

A one-species pool fills two STR and two INT slots; every pick is of its
slot's build and from its pool; an asked build with an empty pool is
refused.
================
*/
func TestAssignDrawsEachSlotAlone(t *testing.T) {
	one := testPool[:1]
	picks, ok := assign(one, one, 2, 2, func(n int) int { return n - 1 })
	if !ok || len(picks) != 4 {
		t.Fatalf("picks %+v, %v", picks, ok)
	}
	for i, p := range picks {
		want := buildSTR
		if i >= 2 {
			want = buildINT
		}
		if p.Build != want || p.Codename != one[0] {
			t.Fatalf("pick %d = %+v", i, p)
		}
	}
	for seed := range 20 {
		random := func(n int) int { return (seed + n) % n }
		picks, ok := assign(testPool, testPool[2:], 3, 3, random)
		if !ok || !contains(testPool, picks[0].Codename) || !contains(testPool[2:], picks[5].Codename) {
			t.Fatalf("seed %d: picks %+v", seed, picks)
		}
	}
	if _, ok := assign(one, nil, 1, 1, nil); ok {
		t.Fatal("an INT slot was filled from an empty pool")
	}
	if _, ok := assign(nil, one, 0, 2, nil); !ok {
		t.Fatal("an unasked build's empty pool refused the draw")
	}
}

/*
================
TestBootScalingNamesTheOneScaling
================
*/
func TestBootScalingNamesTheOneScaling(t *testing.T) {
	one := huntConfig(t, 1)
	scaling, err := BootScaling([]byte(one))
	if err != nil || scaling == nil || scaling.HP != 3 || scaling.References[90] != "MOB_RM_TAHOMET" {
		t.Fatalf("boot scaling = %+v, %v", scaling, err)
	}
	if scaling, err := BootScaling([]byte(`{"events": []}`)); err != nil || scaling != nil {
		t.Fatalf("a file with no hunt gave %+v, %v", scaling, err)
	}
	other := strings.Replace(huntConfig(t, 2), `"hp":3`, `"hp":4`, 1)
	if _, err := BootScaling([]byte(other)); err == nil {
		t.Fatal("two hunts with different scalings were accepted")
	}
}

/*
================
contains
================
*/
func contains(pool []string, codename string) bool {
	for _, c := range pool {
		if c == codename {
			return true
		}
	}
	return false
}
