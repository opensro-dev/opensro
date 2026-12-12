/*
===========================================================================

response_aura_test.go - the reference row's aura wire shape

Port-only, custom: the client's entity-aura.ts reads a row's aura as
{"effect": path, "tint": [r, g, b]} and a native row carries none. These
tests hold that shape, so a server change cannot ship a catalog the
client refuses.

===========================================================================
*/

package enterworld

import (
	"encoding/json"
	"strings"
	"testing"
)

/*
================
TestRefObjRowAuraWire

A row with an aura writes the client's shape, its layers only when set;
a row without one writes no aura key at all.
================
*/
func TestRefObjRowAuraWire(t *testing.T) {
	row := RefObjRow{RefObjID: 1976, Kind: "monster", Aura: &RefAura{
		Effect: "monster/skill_nachal_attack1_motion_wait.efp",
		Tint:   [3]float64{1, 0.1, 0.1},
	}}
	raw, err := json.Marshal(row)
	if err != nil {
		t.Fatal(err)
	}
	want := `"aura":{"effect":"monster/skill_nachal_attack1_motion_wait.efp","tint":[1,0.1,0.1]}`
	if !strings.Contains(string(raw), want) {
		t.Fatalf("aura row = %s, want it to hold %s", raw, want)
	}
	row.Aura.Layers = []string{"jin/word02"}
	if raw, err = json.Marshal(row); err != nil {
		t.Fatal(err)
	}
	if want = `"tint":[1,0.1,0.1],"layers":["jin/word02"]}`; !strings.Contains(string(raw), want) {
		t.Fatalf("layered aura row = %s, want it to hold %s", raw, want)
	}
	row.Aura = nil
	if raw, err = json.Marshal(row); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), `"aura"`) {
		t.Fatalf("native row = %s, want no aura key", raw)
	}
}
