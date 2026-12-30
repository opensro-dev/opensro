/*
===========================================================================

grounds_test.go - the Treasure Rush in hunting grounds

A wave draws huntingGrounds.perWave grounds (a field and an ordinary
monster nesting in it) among every configured field's, and deals its
chests evenly over them (owner, 2026-12-22: 40 chests, 20 Bronze, 15
Silver, 5 Gold, over 4 grounds of 10).

===========================================================================
*/
package treasurerush

import (
	"fmt"
	"math/rand/v2"
	"strings"
	"testing"

	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/world/monster"
)

// groundsPerTestField is how many grounds memoryWorld gives each field.
const groundsPerTestField = 2

// The ground view tests use an operator-defined fallback radius.
const testMapRadiusMetres = 300

/*
================
groundRushParams

The owner's grounds event: 20 / 15 / 5 chests over 4 grounds.
================
*/
func groundRushParams() Params {
	params := rushParams()
	params.Chests.Bronze.PerWave, params.Chests.Silver.PerWave, params.Chests.Golden.PerWave = 20, 15, 5
	params.HuntingGrounds = &HuntingGroundsParams{PerWave: 4}
	return params
}

/*
================
TestRushGroundDrawIsDistinctAndAvoidsTheLastWave
================
*/
func TestRushGroundDrawIsDistinctAndAvoidsTheLastWave(t *testing.T) {
	random := rand.New(rand.NewPCG(5, 6))
	var candidates []waveGround
	for region := range 3 {
		for _, codename := range []string{"MOB_A", "MOB_B"} {
			candidates = append(candidates, waveGround{Region: region, Ground: Ground{Codename: codename}})
		}
	}
	for range 200 {
		previous := drawGrounds(candidates, nil, 3, random.IntN)
		next := drawGrounds(candidates, previous, 3, random.IntN)
		seen := map[waveGround]bool{}
		for _, ground := range next {
			if seen[ground] {
				t.Fatalf("a ground drawn twice: %v", next)
			}
			seen[ground] = true
			for _, last := range previous {
				if ground == last {
					t.Fatalf("%v repeats the last wave's %v", next, previous)
				}
			}
		}
		if len(next) != 3 {
			t.Fatalf("drew %d grounds, want 3", len(next))
		}
	}
	few := drawGrounds(candidates[:2], candidates[:1], 4, random.IntN)
	if len(few) != 2 {
		t.Fatalf("with 2 grounds in all, drew %v: want both, the last wave's included", few)
	}
	if got := drawGrounds(nil, nil, 4, random.IntN); len(got) != 0 {
		t.Fatalf("no candidate drew %v", got)
	}
}

/*
================
TestRushDealSplitsEveryRarityOverTheGrounds
================
*/
func TestRushDealSplitsEveryRarityOverTheGrounds(t *testing.T) {
	random := rand.New(rand.NewPCG(7, 8))
	counts := map[monster.TreasureRarity]int{monster.TreasureBronze: 20, monster.TreasureSilver: 15, monster.TreasureGolden: 5}
	varied := false
	for range 50 {
		dealt := dealRarities(counts, 4, random.IntN)
		if len(dealt) != 4 {
			t.Fatalf("dealt over %d grounds, want 4", len(dealt))
		}
		total := map[monster.TreasureRarity]int{}
		for _, ground := range dealt {
			if len(ground) != 10 {
				t.Fatalf("a ground holds %d chests, want 10: %v", len(ground), dealt)
			}
			for _, rarity := range ground {
				total[rarity]++
			}
		}
		if fmt.Sprint(total) != fmt.Sprint(counts) {
			t.Fatalf("dealt %v, want %v", total, counts)
		}
		varied = varied || fmt.Sprint(dealt[0]) != fmt.Sprint(dealt[1])
	}
	if !varied {
		t.Fatal("every deal gave the grounds the same chests: the rarities are not shuffled")
	}
}

/*
================
TestRushGroundWavePlacesFortyChestsOverFourGrounds

The wave's grounds are kept, each holds ten chests searched in its own
field and ground, the notice names their fields once each, and the
panel shows one row per ground.
================
*/
func TestRushGroundWavePlacesFortyChestsOverFourGrounds(t *testing.T) {
	h := newHarnessOf(t, 1, groundRushParams())
	instance := h.startRush(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+3*tickMs)
	state := h.state(divisionA, instance)
	wave := state.Waves[0]
	if wave.Status != waveAnnounced || len(wave.Grounds) != 4 {
		t.Fatalf("wave 1 = %+v", wave)
	}
	perGround, rarities := map[int]int{}, map[string]int{}
	for _, c := range waveChests(state, 0) {
		perGround[c.Ground]++
		rarities[c.Rarity]++
	}
	if len(perGround) != 4 || perGround[0] != 10 || perGround[3] != 10 {
		t.Fatalf("chests per ground = %v", perGround)
	}
	if rarities["bronze"] != 20 || rarities["silver"] != 15 || rarities["golden"] != 5 {
		t.Fatalf("wave 1 rarities = %v", rarities)
	}
	for _, search := range h.world.searches {
		if search.Ground.Codename == "" || groundRegion(wave.Grounds, search.Ground, search.Field) < 0 {
			t.Fatalf("search %+v is not in one of the wave's grounds %v", search, wave.Grounds)
		}
	}
	var fields []string
	for _, ground := range wave.Grounds {
		if name := testRegions[ground.Region].Name; !strings.Contains(strings.Join(fields, ","), name) {
			fields = append(fields, name)
		}
	}
	notices := h.noticeTexts(divisionA)
	if len(notices) != 1 || !strings.Contains(notices[0], "40 treasure chests have appeared in ") {
		t.Fatalf("notices = %q", notices)
	}
	for _, name := range fields {
		if strings.Count(notices[0], name) != 1 {
			t.Fatalf("notice %q should name %s once (fields %v)", notices[0], name, fields)
		}
	}
	rows := 0
	for _, row := range h.display(divisionA, instance).Details {
		if strings.HasPrefix(row.Value, "Bronze ") {
			rows++
		}
	}
	if rows != 4 {
		t.Fatalf("%d ground rows, want 4", rows)
	}
}

/*
================
groundRegion

The region of the wave's ground in field, or -1.
================
*/
func groundRegion(grounds []waveGround, want Ground, field string) int {
	for _, ground := range grounds {
		if ground.Ground == want && testRegions[ground.Region].Field == field {
			return ground.Region
		}
	}
	return -1
}

/*
================
TestRushGroundsListAndJoinTheFields
================
*/
func TestRushGroundsListAndJoinTheFields(t *testing.T) {
	cases := map[string][]string{
		"Hotan":                              {"Hotan"},
		"Hotan and Jangan":                   {"Hotan", "Jangan"},
		"Hotan, Jangan and Samarkand":        {"Hotan", "Jangan", "Samarkand"},
		"Hotan, Jangan, Samarkand and Aswan": {"Hotan", "Jangan", "Samarkand", "Aswan"},
	}
	for want, names := range cases {
		if got := joinNames(names); got != want {
			t.Fatalf("joinNames(%v) = %q, want %q", names, got, want)
		}
	}
}

/*
================
TestRushGroundsRefuseAFieldWithoutGround
================
*/
func TestRushGroundsRefuseAFieldWithoutGround(t *testing.T) {
	params := groundRushParams()
	world := newMemoryWorld(params)
	world.bare = map[string]bool{testRegions[2].Field: true}
	def := servermission.EventDef{ID: "rush-0", Kind: Kind, Name: "Treasure Rush"}
	def.Params = mustJSON(t, params)
	err := Handler{World: world}.Validate(def)
	if err == nil || !strings.Contains(err.Error(), "holds no ordinary monster nest") {
		t.Fatalf("Validate = %v, want the bare field refused", err)
	}
	params.HuntingGrounds.PerWave = 3
	def.Params = mustJSON(t, params)
	if err := (Handler{World: newMemoryWorld(params)}).Validate(def); err == nil || !strings.Contains(err.Error(), "huntingGrounds.perWave") {
		t.Fatalf("40 chests over 3 grounds: Validate = %v, want refused", err)
	}
}

/*
================
TestRushGroundRowsStayWithinThePanel

Five waves of four grounds make twenty rows: the panel keeps the newest
within DetailRowsMax, beside the wave and next-wave rows.
================
*/
func TestRushGroundRowsStayWithinThePanel(t *testing.T) {
	h := newHarnessOf(t, 1, groundRushParams())
	instance := h.startRush(divisionA, t0)
	h.run(divisionA, t0+tickMs, h.state(divisionA, instance).EndsAtMs-tickMs)
	details := h.display(divisionA, instance).Details
	if len(details) > servermission.DetailRowsMax || len(details) < servermission.DetailRowsMax-1 {
		t.Fatalf("%d detail rows, want the panel full but within %d", len(details), servermission.DetailRowsMax)
	}
	state := h.state(divisionA, instance)
	last := state.Waves[len(state.Waves)-1]
	if details[1].Label != testRegions[last.Grounds[0].Region].Name {
		t.Fatalf("first ground row %+v, want the newest wave's first ground (%v)", details[1], last.Grounds)
	}
}

/*
================
TestRushClearedWavesCannotHideAnOlderChest

The last chest may be in the first wave after the newer waves fill
the panel. Its ground still needs a row linked to its own map zone.
================
*/
func TestRushClearedWavesCannotHideAnOlderChest(t *testing.T) {
	params := groundRushParams()
	params.MapZone = &MapZoneParams{RadiusMetres: testMapRadiusMetres}
	h := newHarnessOf(t, 1, params)
	instance := h.startRush(divisionA, t0)
	h.run(divisionA, t0+tickMs, h.state(divisionA, instance).EndsAtMs-tickMs)
	state := h.state(divisionA, instance)
	if len(announcedGrounds(state)) <= maxGroundRows {
		t.Fatal("fixture must overflow the panel")
	}
	first := waveChests(state, 0)
	if len(first) == 0 {
		t.Fatal("fixture needs a chest in the first wave")
	}
	state.Chests = first[:1]
	ground := state.Waves[0].Grounds[state.Chests[0].Ground]
	rows, zones := groundView(params, state)
	if len(rows) != maxGroundRows || rows[0].Zone != 1 || len(zones) != 1 || zones[0].Guide != ground.Codename || zones[0].RegionID != ground.Centre {
		t.Fatalf("oldest chest lost its map link: rows %+v, zones %+v", rows, zones)
	}
	state.Chests = nil
	rows, zones = groundView(params, state)
	if len(rows) != maxGroundRows || len(zones) != 0 || rows[0].Zone != 0 {
		t.Fatal("cleared grounds must stay unlinked")
	}
}

/*
================
TestRushGroundZonesMarkTheStandingGrounds

Each announced ground with a chest standing marks a gold zone naming its
monster, with the treasure marker, linked from its row; a ground whose
chests are all found leaves the map, its row unlinked.
================
*/
func TestRushGroundZonesMarkTheStandingGrounds(t *testing.T) {
	params := groundRushParams()
	params.MapZone = &MapZoneParams{RadiusMetres: testMapRadiusMetres}
	h := newHarnessOf(t, 1, params)
	instance := h.startRush(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+3*tickMs)
	state := h.state(divisionA, instance)
	progress := h.display(divisionA, instance)
	if len(progress.Zones) != 4 {
		t.Fatalf("%d zones, want the wave's 4 grounds", len(progress.Zones))
	}
	for i, zone := range progress.Zones {
		if zone.Tone != servermission.ToneGold || zone.Marker != servermission.MarkerTreasure || zone.Radius != testMapRadiusMetres*worldUnitsPerMetre ||
			zone.Guide != state.Waves[0].Grounds[i].Ground.Codename || zone.X < 0 || zone.X >= 1920 {
			t.Fatalf("zone %d = %+v (grounds %v)", i, zone, state.Waves[0].Grounds)
		}
	}
	links := 0
	for _, row := range progress.Details {
		if row.Zone > 0 {
			links++
		}
	}
	if links != 4 {
		t.Fatalf("%d linked rows, want 4: %+v", links, progress.Details)
	}
	at := t0 + 4*tickMs
	for _, c := range waveChests(state, 0) {
		if c.Ground == 0 {
			h.world.destroy(divisionA, Key(instance, c.Slot), "Rebrax", at)
		}
	}
	h.run(divisionA, at, at+2*tickMs)
	progress = h.display(divisionA, instance)
	if len(progress.Zones) != 3 {
		t.Fatalf("%d zones after ground 1 was emptied, want 3", len(progress.Zones))
	}
	for _, zone := range progress.Zones {
		if zone.Guide == state.Waves[0].Grounds[0].Ground.Codename && zone.Guide != state.Waves[0].Grounds[1].Ground.Codename &&
			zone.Guide != state.Waves[0].Grounds[2].Ground.Codename && zone.Guide != state.Waves[0].Grounds[3].Ground.Codename {
			t.Fatalf("the emptied ground still marks a zone: %+v", zone)
		}
	}
	for _, row := range progress.Details {
		if row.Tone == servermission.ToneMuted && row.Zone != 0 {
			t.Fatalf("an emptied ground's row still links a zone: %+v", row)
		}
	}
}

/*
================
TestRushGroundZonesStayWithinTheView
================
*/
func TestRushGroundZonesStayWithinTheView(t *testing.T) {
	params := groundRushParams()
	params.MapZone = &MapZoneParams{RadiusMetres: testMapRadiusMetres}
	h := newHarnessOf(t, 1, params)
	instance := h.startRush(divisionA, t0)
	h.run(divisionA, t0+tickMs, h.state(divisionA, instance).EndsAtMs-tickMs)
	progress := h.display(divisionA, instance)
	if len(progress.Zones) == 0 || len(progress.Zones) > servermission.MapZonesMax {
		t.Fatalf("%d zones, want some and at most %d", len(progress.Zones), servermission.MapZonesMax)
	}
	for _, row := range progress.Details {
		if row.Zone > len(progress.Zones) {
			t.Fatalf("row %+v links past the %d zones", row, len(progress.Zones))
		}
	}
}

// testGroundCentre is the first test ground's guide tile centre region.
const testGroundCentre = 0x5e90

/*
================
TestRushGroundZonesHoldStillAsChestsFall

A ground's zone is centred on its guide tile's middle, never on its
chests: it stays where it is while they are destroyed, down to the last
one, so no message gives a chest's point away (review of #6635).
================
*/
func TestRushGroundZonesHoldStillAsChestsFall(t *testing.T) {
	params := groundRushParams()
	params.MapZone = &MapZoneParams{RadiusMetres: testMapRadiusMetres}
	h := newHarnessOf(t, 1, params)
	instance := h.startRush(divisionA, t0)
	h.run(divisionA, t0+tickMs, t0+3*tickMs)
	state := h.state(divisionA, instance)
	first := state.Waves[0].Grounds[0]
	at := t0 + 4*tickMs
	chests := waveChests(state, 0)
	left := 0
	for _, c := range chests {
		if c.Ground == 0 {
			left++
		}
	}
	for _, c := range chests {
		if c.Ground != 0 || left == 0 {
			continue
		}
		zone, ok := sentGroundZone(h.display(divisionA, instance).Zones, first.Ground)
		if !ok || zone.RegionID != first.Centre || zone.X != 0 || zone.Z != 0 {
			t.Fatalf("with %d chests left the zone is %+v (found %v), want the tile centre 0x%x", left, zone, ok, first.Centre)
		}
		h.world.destroy(divisionA, Key(instance, c.Slot), "Rebrax", at)
		h.run(divisionA, at, at+2*tickMs)
		at += 2 * tickMs
		left--
	}
}

/*
================
sentGroundZone

The zone a ground marks among the sent ones (its centre and monster).
================
*/
func sentGroundZone(zones []servermission.MapZone, ground Ground) (servermission.MapZone, bool) {
	for _, zone := range zones {
		if zone.Guide == ground.Codename && zone.RegionID == ground.Centre {
			return zone, true
		}
	}
	for _, zone := range zones {
		if zone.Guide == ground.Codename {
			return zone, true
		}
	}
	return servermission.MapZone{}, false
}

/*
================
TestRushMovesAChestOffAFullGround

A ground with room for two chests of its ten: the other eight go to the
wave's other grounds instead of failing, and the wave stands whole.
================
*/
func TestRushMovesAChestOffAFullGround(t *testing.T) {
	const roomInSmallGround = 2
	h := newHarnessOf(t, 1, groundRushParams())
	instance := h.startRush(divisionA, t0)
	small := map[string]bool{}
	h.world.groundRoom = map[string]int{}
	for _, region := range testRegions[:len(testRegions)/2] {
		small[region.Name] = true
		for _, ground := range h.world.Grounds(region.Field) {
			h.world.groundRoom[roomKey(region.Field, ground)] = roomInSmallGround
		}
	}
	h.run(divisionA, t0+tickMs, t0+12*tickMs)
	state := h.state(divisionA, instance)
	standing := map[int]int{}
	for _, c := range waveChests(state, 0) {
		if c.Status != stateStanding {
			t.Fatalf("chest %d is %s after %d attempts", c.Slot, c.Status, c.Attempts)
		}
		standing[c.Ground]++
	}
	full := 0
	for index, ground := range state.Waves[0].Grounds {
		if !small[testRegions[ground.Region].Name] {
			continue
		}
		full++
		if standing[index] > roomInSmallGround {
			t.Fatalf("ground %d holds %d chests, over its room", index, standing[index])
		}
	}
	if full == 0 {
		t.Fatal("the wave drew no small ground: the test proves nothing")
	}
}
