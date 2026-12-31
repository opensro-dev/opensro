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
groundlessWorld

A memory world whose fields hold no ordinary monster nest.
================
*/
type groundlessWorld struct {
	*memoryWorld
}

func (groundlessWorld) HuntingGrounds([]string) int { return 0 }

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
	grounds := huntParams()
	grounds.HuntingGrounds = &HuntingGroundsParams{Fields: []string{testField}}
	if err := handler.Validate(huntDef(t, grounds)); err != nil {
		t.Fatalf("a hunt over the hunting grounds was refused: %v", err)
	}
	cases := []struct {
		name   string
		edit   func(*Params)
		world  World
		reason string
	}{
		{"scaling other than the boot's", func(p *Params) { p.Scaling.HP = 4 }, world, "restart to apply"},
		{"no variant", func(p *Params) { p.StrPool = append(p.StrPool, "MOB_CH_MANGNYANG") }, world, "no Enraged STR variant"},
		{"empty pool", func(p *Params) { p.IntPool = nil }, world, "the pools hold too few"},
		{"one unique for a wave's two slots", func(p *Params) { p.StrPool, p.IntPool = testPool[:1], testPool[:1] }, world,
			"the pools hold too few"},
		{"spawn point without a nest", func(p *Params) { p.SpawnPoints = []string{testPool[0], "MOB_CH_MANGNYANG"} }, world,
			"no open-world spawn point"},
		{"spawn point named twice", func(p *Params) { p.SpawnPoints = []string{testPool[0], testPool[0]} }, world, "twice"},
		{"duplicate codename", func(p *Params) { p.IntPool = append(p.IntPool, testPool[0]) }, world, "twice"},
		{"no unique asked", func(p *Params) { p.Waves = []Wave{{AtMinutes: 0}} }, world, "no unique"},
		{"one unique under two codenames", func(p *Params) { p.IntPool = append(p.IntPool, "MOB_CH_TIGERWOMAN_L2") },
			twinWorld{world}, "same unique"},
		{"both spawn sources", func(p *Params) {
			p.SpawnPoints, p.HuntingGrounds = testPool[:1], &HuntingGroundsParams{Fields: []string{testField}}
		}, world, "exclusive"},
		{"field without a name", func(p *Params) { p.HuntingGrounds = &HuntingGroundsParams{Fields: []string{""}} }, world,
			"huntingGrounds.fields"},
		{"no field", func(p *Params) { p.HuntingGrounds = &HuntingGroundsParams{} }, world, "huntingGrounds.fields"},
		{"nine fields", func(p *Params) {
			p.HuntingGrounds = &HuntingGroundsParams{Fields: []string{"a", "b", "c", "d", "e", "f", "g", "h", "i"}}
		}, world, "huntingGrounds.fields"},
		{"field named twice", func(p *Params) {
			p.HuntingGrounds = &HuntingGroundsParams{Fields: []string{testField, testField}}
		}, world, "twice"},
		{"unknown field", func(p *Params) { p.HuntingGrounds = &HuntingGroundsParams{Fields: []string{"nowhere"}} }, world,
			"regioninfo.txt does not hold"},
		{"fields without a ground", func(p *Params) {
			p.HuntingGrounds = &HuntingGroundsParams{Fields: []string{testField}}
		}, groundlessWorld{world}, "no ordinary monster nest"},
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
TestDrawWaveNeverRepeatsAUnique

One wave never fields one unique twice, STR and INT alike (owner,
2026-12-13); every pick is of its slot's build and from its pool. A wave
the pools cannot fill with distinct uniques is refused, by the draw and
by waveFillable, and an unasked build's empty pool refuses nothing.
================
*/
func TestDrawWaveNeverRepeatsAUnique(t *testing.T) {
	for seed := range 50 {
		random := func(n int) int { return (seed*7 + n) % n }
		picks, ok := drawWave(testPool, testPool[2:], 3, 3, random)
		if !ok || len(picks) != 6 {
			t.Fatalf("seed %d: picks %+v, %v", seed, picks, ok)
		}
		seen := map[string]bool{}
		for i, p := range picks {
			pool, build := testPool, buildSTR
			if i >= 3 {
				pool, build = testPool[2:], buildINT
			}
			if seen[p.Codename] || p.Build != build || !contains(pool, p.Codename) {
				t.Fatalf("seed %d: pick %d = %+v in %+v", seed, i, p, picks)
			}
			seen[p.Codename] = true
		}
	}
	two := testPool[:2]
	first := func(int) int { return 0 }
	if picks, ok := drawWave(two, two, 1, 1, first); !ok || picks[0].Codename == picks[1].Codename {
		t.Fatalf("two uniques for one STR and one INT slot = %+v, %v", picks, ok)
	}
	if _, ok := drawWave(testPool[:1], testPool[:1], 1, 1, first); ok || waveFillable(testPool[:1], testPool[:1], 1, 1) {
		t.Fatal("one unique filled an STR and an INT slot of one wave")
	}
	if _, ok := drawWave(two, nil, 1, 1, first); ok || waveFillable(two, nil, 1, 1) {
		t.Fatal("an INT slot was filled from an empty pool")
	}
	if _, ok := drawWave(nil, two, 0, 2, first); !ok || !waveFillable(nil, two, 0, 2) {
		t.Fatal("an unasked build's empty pool refused the draw")
	}
	// Hall's condition: three slots over the two pools' three uniques.
	if !waveFillable(two, testPool[1:3], 2, 1) || waveFillable(two, two, 2, 1) {
		t.Fatal("waveFillable misjudged the union of the pools")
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

/*
================
TestBootScalingCarriesTheEmblem

The emblem block reaches the boot's scaling per build; a texture the
client would refuse fails the definition; no block, no emblem.
================
*/
func TestBootScalingCarriesTheEmblem(t *testing.T) {
	params := huntParams()
	params.Emblem = &EmblemParams{
		StrTexture: "Media/icon/item/etc/mall_vip_scroll_str.ddj", StrColor: [3]float64{1, 0.42, 0.34},
		IntTexture: "Media/icon/item/etc/mall_vip_scroll_int.ddj", IntColor: [3]float64{0.45, 0.7, 1},
	}
	scaling, err := params.bootScaling()
	if err != nil {
		t.Fatal(err)
	}
	emblem := scaling.Emblem
	if !emblem.Shown || emblem.STRTexture != params.Emblem.StrTexture || emblem.INT != params.Emblem.IntColor {
		t.Fatalf("emblem = %+v", emblem)
	}
	params.Emblem.IntTexture = "Media/../secret.ddj"
	if _, err := params.bootScaling(); err == nil || !strings.Contains(err.Error(), "enraged emblem") {
		t.Fatalf("a bad texture gave %v", err)
	}
	params.Emblem = nil
	if scaling, err = params.bootScaling(); err != nil || scaling.Emblem.Shown {
		t.Fatalf("no block gave %+v, %v", scaling.Emblem, err)
	}
}

/*
================
TestDebuffAreaParams

The block in world units and name order; absent or off, no area; a bad one
is refused, on or off.
================
*/
func TestDebuffAreaParams(t *testing.T) {
	scaling := ScalingParams{References: map[string]string{"90": "MOB_RM_TAHOMET"}, HP: 1, PhysicalAttack: 1, MagicalAttack: 1,
		Defense: 1, ModelScale: 1}
	if out, err := (Params{Scaling: scaling}).bootScaling(); err != nil || out.DebuffArea != nil {
		t.Fatalf("absent: %+v, %v", out, err)
	}
	good := func() *DebuffAreaParams {
		return &DebuffAreaParams{Enabled: true, IntervalSeconds: [2]int{8, 12}, DurationSeconds: 10, Chance: 200, Grade: 9, RadiusMetres: 10,
			Debuffs: map[string][]uint32{"dull": {}, "decay": {331}}}
	}
	out, err := (Params{Scaling: scaling, DebuffArea: good()}).bootScaling()
	if err != nil || out.DebuffArea.MaxIntervalMs != 12000 || out.DebuffArea.Radius != 100 ||
		out.DebuffArea.Debuffs[0].Name != "decay" {
		t.Fatalf("%+v, %v", out, err)
	}
	off := good()
	off.Enabled = false
	if out, err := (Params{Scaling: scaling, DebuffArea: off}).bootScaling(); err != nil || out.DebuffArea != nil {
		t.Fatalf("off: %+v, %v", out, err)
	}
	again, _ := (Params{Scaling: scaling, DebuffArea: good()}).bootScaling()
	if other, _ := (Params{Scaling: scaling}).bootScaling(); !sameScaling(out, again) || sameScaling(out, other) {
		t.Fatal("sameScaling ignores the debuff area")
	}
	for name, spoil := range map[string]func(*DebuffAreaParams){
		"interval": func(p *DebuffAreaParams) { p.IntervalSeconds = [2]int{12, 8} },
		"duration": func(p *DebuffAreaParams) { p.DurationSeconds = 0 },
		"chance":   func(p *DebuffAreaParams) { p.Chance = 0 },
		"byte":     func(p *DebuffAreaParams) { p.Chance = 300 },
		"grade":    func(p *DebuffAreaParams) { p.Grade = 0 },
		"radius":   func(p *DebuffAreaParams) { p.RadiusMetres = 51 },
		"unknown":  func(p *DebuffAreaParams) { p.Debuffs = map[string][]uint32{"stun": {}} },
		"words":    func(p *DebuffAreaParams) { p.Debuffs = map[string][]uint32{"division": {}} },
		"percent":  func(p *DebuffAreaParams) { p.Debuffs = map[string][]uint32{"division": {101}} },
		"empty":    func(p *DebuffAreaParams) { p.Debuffs = nil },
	} {
		p := good()
		spoil(p)
		for _, p.Enabled = range []bool{true, false} {
			if _, err := (Params{Scaling: scaling, DebuffArea: p}).bootScaling(); err == nil {
				t.Errorf("%s accepted (enabled %v)", name, p.Enabled)
			}
		}
	}
}
