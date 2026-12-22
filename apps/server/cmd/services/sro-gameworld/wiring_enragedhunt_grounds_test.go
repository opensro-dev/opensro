/*
===========================================================================

wiring_enragedhunt_grounds_test.go - the Enraged hunting grounds on real data

Port-only, custom (SRO_SERVER_MISSIONS, owner 2026-12-21). An Enraged
hunt over hunting grounds draws a monster among the ordinary ones
nesting in the five fields Treasure Rush already uses; the client tints
that monster's world map guide entry. This test reads the real nests
and regioninfo.txt, and the published guide, and reports how many of
the grounds the guide can tint (the others draw the circle).

===========================================================================
*/

package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/townarea"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// shippedHuntingFields are the fields the shipped Enraged hunts draw in
// (owner, 2026-12-21): Jangan, Donwhang, Hotan, Constantinople and
// Samarkand, the #FIELD sections Treasure Rush already uses.
var shippedHuntingFields = []string{"장안필드", "돈황필드", "호탄필드", "동유럽", "중앙아시아"}

const (
	// guideFile is the published world map guide, below client-public.
	guideFile = "assets/data/worldmap-guide.json"
	// guideFieldPage is the guide page of the open world.
	guideFieldPage = "field"
)

/*
================
guideFieldCodenames

The codenames the published guide has a world page entry for; skips
the test when the client tree or the guide is absent.
================
*/
func guideFieldCodenames(t *testing.T) map[string]bool {
	t.Helper()
	root, err := clientdata.ClientPublicRoot()
	if err != nil {
		t.Skipf("no client tree: %v", err)
	}
	raw, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(guideFile)))
	if err != nil {
		t.Skipf("no world map guide: %v", err)
	}
	var guide struct {
		Monsters []struct {
			Codename string `json:"codename"`
			Page     string `json:"page"`
		} `json:"monsters"`
	}
	if err := json.Unmarshal(raw, &guide); err != nil {
		t.Fatal(err)
	}
	codenames := map[string]bool{}
	for _, m := range guide.Monsters {
		if m.Page == guideFieldPage {
			codenames[m.Codename] = true
		}
	}
	return codenames
}

/*
================
TestShippedHuntingGroundsCoverTheGuide

The five fields hold hunting grounds, and the guide can tint some of
them; the log says how many.
================
*/
func TestShippedHuntingGroundsCoverTheGuide(t *testing.T) {
	textdata := gamedatatest.TextdataDir(t)
	guide := guideFieldCodenames(t)
	fields, err := townarea.LoadFields(textdata)
	if err != nil {
		t.Fatal(err)
	}
	world := &enragedWorld{monsters: simulation.NewMonsterState(monster.LoadTemplate(textdata)), fields: fields}
	for _, field := range shippedHuntingFields {
		if !world.FieldKnown(field) {
			t.Fatalf("regioninfo.txt has no #FIELD %s", field)
		}
	}
	grounds := world.groundsOf(shippedHuntingFields)
	tinted, nests := 0, 0
	var circles []string
	for _, ground := range grounds {
		nests += len(ground.Nests)
		if guide[ground.Codename] {
			tinted++
			continue
		}
		circles = append(circles, ground.Codename)
	}
	t.Logf("%d hunting grounds (%d nests); the guide tints %d, %d draw the circle: %v",
		len(grounds), nests, tinted, len(circles), circles)
	if len(grounds) == 0 || tinted == 0 {
		t.Fatalf("%d grounds, %d tinted: the shipped hunt would show no hunting ground", len(grounds), tinted)
	}
}
