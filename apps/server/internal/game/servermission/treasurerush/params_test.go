/*
===========================================================================

params_test.go - the Treasure Rush's definition and its refusals

The nominal params validate; every malformed one is refused with a
reason, never trimmed: an empty or short table, a repeated item, a
zero weight, an unknown or refused item, an unknown field, a last wave
at or after the end, chests other than the boot's. The boot reads one
set of chests from the file and refuses two that disagree.

===========================================================================
*/
package treasurerush

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"opensro.online/server/internal/game/servermission"
)

/*
================
defOf
================
*/
func defOf(t *testing.T, params Params) servermission.EventDef {
	t.Helper()
	data, err := json.Marshal(params)
	if err != nil {
		t.Fatal(err)
	}
	return servermission.EventDef{ID: "rush", Kind: Kind, Name: "Treasure Rush", Params: data}
}

/*
================
TestRushParamsRefuseMalformedConfigs
================
*/
func TestRushParamsRefuseMalformedConfigs(t *testing.T) {
	handler := Handler{World: newMemoryWorld(rushParams())}
	if err := handler.Validate(defOf(t, rushParams())); err != nil {
		t.Fatalf("the nominal params: %v", err)
	}
	cases := map[string]struct {
		edit func(*Params)
		want string
	}{
		"more draws than items": {func(p *Params) { p.Chests.Golden.Draws = 5 }, "draws 5 items from a table of 4"},
		"empty table":           {func(p *Params) { p.Chests.Bronze.Loot = nil }, "chests.bronze.loot 0"},
		"honor over the cap":    {func(p *Params) { p.Chests.Golden.Honor = maxChestHonor + 1 }, "chests.golden.honor 101"},
		"negative honor":        {func(p *Params) { p.Chests.Bronze.Honor = -1 }, "chests.bronze.honor -1"},
		"repeated item": {func(p *Params) { p.Chests.Silver.Loot[1].Codename = p.Chests.Silver.Loot[0].Codename },
			"twice or empty"},
		"zero weight":      {func(p *Params) { p.Chests.Bronze.Loot[0].Weight = 0 }, "weight 1.."},
		"zero quantity":    {func(p *Params) { p.Chests.Bronze.Loot[0].Quantity = 0 }, "quantity 1.."},
		"unknown item":     {func(p *Params) { p.Chests.Bronze.Loot[0].Codename = "NOT_AN_ITEM" }, "no such item"},
		"refused item":     {func(p *Params) { p.Chests.Bronze.Loot[0].Codename = "ITEM_ELIXIR" }, "drop rules refuse"},
		"over the stack":   {func(p *Params) { p.Chests.Bronze.Loot[0].Quantity = testStack + 1 }, "over its stack"},
		"unknown field":    {func(p *Params) { p.Regions[0].Field = "nowhere" }, "regioninfo.txt does not hold"},
		"repeated region":  {func(p *Params) { p.Regions[1].Name = p.Regions[0].Name }, "repeats the name"},
		"no region":        {func(p *Params) { p.Regions = nil }, "regions 0"},
		"wave after end":   {func(p *Params) { p.DurationMinutes = 20 }, "at or after the event's end"},
		"too many waves":   {func(p *Params) { p.Waves = maxWaves + 1 }, "waves 15"},
		"empty wave":       {func(p *Params) { p.Chests.Bronze.PerWave, p.Chests.Silver.PerWave, p.Chests.Golden.PerWave = 0, 0, 0 }, "holds 0 chests"},
		"zero HP":          {func(p *Params) { p.Chests.Golden.HP = 0 }, "chests.golden.hp 0"},
		"long reservation": {func(p *Params) { p.ReservationSeconds = 600 }, "reservationSeconds 600"},
		"bad ring":         {func(p *Params) { p.Chests.Silver.Ring.Tint[0] = 2 }, "chests.silver.ring"},
		"no model":         {func(p *Params) { p.Chests.Bronze.Model = "" }, "needs a model"},
		"boot differs":     {func(p *Params) { p.Chests.Bronze.HP = 6 }, "restart to apply"},
	}
	for name, c := range cases {
		params := rushParams()
		params.Regions = append([]RegionParams(nil), testRegions...)
		for _, rarity := range []*ChestParams{&params.Chests.Bronze, &params.Chests.Silver, &params.Chests.Golden} {
			rarity.Loot = append([]LootEntry(nil), rarity.Loot...)
			ring := *rarity.Ring
			rarity.Ring = &ring
		}
		c.edit(&params)
		err := handler.Validate(defOf(t, params))
		if err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: err = %v, want %q", name, err, c.want)
		}
	}
}

/*
================
TestRushParamsRefuseUnknownFields

A misspelt key is refused, not ignored (DecodeStrict).
================
*/
func TestRushParamsRefuseUnknownFields(t *testing.T) {
	def := defOf(t, rushParams())
	def.Params = json.RawMessage(strings.Replace(string(def.Params), `"waves"`, `"wavez"`, 1))
	if err := (Handler{World: newMemoryWorld(rushParams())}).Validate(def); err == nil {
		t.Fatal("a misspelt key was accepted")
	}
}

/*
================
TestRushBootChests

The boot builds the chests every enabled Treasure Rush names; a disabled
one does not count, two that disagree refuse the boot's set, and a file
with none builds nothing.
================
*/
func TestRushBootChests(t *testing.T) {
	file := func(defs ...string) []byte {
		return []byte(fmt.Sprintf(`{"events": [%s]}`, strings.Join(defs, ",")))
	}
	def := func(id string, disabled bool, params Params) string {
		data, err := json.Marshal(params)
		if err != nil {
			t.Fatal(err)
		}
		return fmt.Sprintf(`{"id": %q, "kind": %q, "name": "Treasure Rush", "disabled": %t, "params": %s}`, id, Kind, disabled, data)
	}
	other := rushParams()
	other.Chests.Golden.HP = 9
	chests, err := BootChests(file(def("a", false, rushParams()), def("b", true, other)))
	if err != nil || !sameChests(chests, rushParams().bootChests()) {
		t.Fatalf("boot chests = %+v, %v", chests, err)
	}
	if chests[2].Name != "Golden Treasure Chest" || chests[2].MaxHP != 5 || chests[2].ModelScale != 1.5 || !chests[2].Ring.Shown {
		t.Fatalf("golden chest = %+v", chests[2])
	}
	if _, err := BootChests(file(def("a", false, rushParams()), def("b", false, other))); err == nil {
		t.Fatal("two disagreeing Treasure Rushes were accepted")
	}
	if none, err := BootChests(file()); err != nil || none != nil {
		t.Fatalf("no Treasure Rush: %+v, %v", none, err)
	}
}
