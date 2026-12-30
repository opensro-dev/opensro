/*
===========================================================================

response_ground_ring_test.go - the reference row's ground ring wire shape

Port-only, custom: the client's entity-ground-ring.ts reads a row's ring
as {"slot": n, "tint": [r, g, b], "size": width} and a native row
carries none. These tests hold that shape, so a server change cannot
ship a catalog the client refuses.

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
TestRefObjRowGroundRingWire

A row with a ring writes the client's shape; a row without one writes
no ring key at all.
================
*/
func TestRefObjRowGroundRingWire(t *testing.T) {
	row := RefObjRow{RefObjID: 5002000, Kind: "monster", GroundRing: &RefGroundRing{
		Slot: 3, Tint: [3]float64{1, 0.3, 0.25}, Size: 30,
	}}
	raw, err := json.Marshal(row)
	if err != nil {
		t.Fatal(err)
	}
	want := `"groundRing":{"slot":3,"tint":[1,0.3,0.25],"size":30}`
	if !strings.Contains(string(raw), want) {
		t.Fatalf("ring row = %s, want it to hold %s", raw, want)
	}
	row.GroundRing = nil
	if raw, err = json.Marshal(row); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), `"groundRing"`) {
		t.Fatalf("native row = %s, want no ring key", raw)
	}
}

/*
================
TestRefObjRowAuraWire

A row with an aura writes the client's shape; a row without one writes
no aura key at all.
================
*/
func TestRefObjRowAuraWire(t *testing.T) {
	row := RefObjRow{RefObjID: 5002000, Kind: "monster", Aura: &RefAura{
		Effect: "monster/skill_nachal_attack1_motion_wait.efp", Tint: [3]float64{1, 0.42, 0.34},
	}}
	raw, err := json.Marshal(row)
	if err != nil {
		t.Fatal(err)
	}
	want := `"aura":{"effect":"monster/skill_nachal_attack1_motion_wait.efp","tint":[1,0.42,0.34]}`
	if !strings.Contains(string(raw), want) {
		t.Fatalf("aura row = %s, want it to hold %s", raw, want)
	}
	row.Aura = nil
	if raw, err = json.Marshal(row); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), `"aura"`) {
		t.Fatalf("native row = %s, want no aura key", raw)
	}
}
