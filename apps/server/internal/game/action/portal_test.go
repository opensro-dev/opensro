package action

import (
	"bytes"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/styria"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"strings"
	"testing"
)

func TestPortalPrimaryCatalogAndQuestAdmission(t *testing.T) {
	clientdata.RequireNativeGameData(t)
	// The census is the native catalog: a tomb-variant shell must
	// not add the tomb links to it (#2850).
	t.Setenv(monster.EnvQinShiTomb, "off")
	clientdata.RequireGameData(t)
	catalog, err := loadPortalCatalog(gamedatatest.TextdataDir(t))
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.links) != 85 {
		t.Fatalf("primary link census %d", len(catalog.links))
	}
	c := &enterworld.Character{}
	hp, gold, level := int64(100), int64(50000), int64(30)
	c.CurrentHP = &hp
	c.Gold = &gold
	c.Level = &level
	source := catalog.destinations[1]
	if !source.building {
		t.Fatal("town gate lacks authored building classification")
	}
	if got := portalAdmission(c, source, catalog.links[[2]uint32{1, 2}], portalTraveller{questMask: 0x40000}); got != 0x17 {
		t.Fatalf("quest gate refusal %x", got)
	}
	source = catalog.destinations[3]
	if source.building {
		t.Fatal("ferry misclassified as building")
	}
	if got := portalAdmission(c, source, catalog.links[[2]uint32{3, 9}], portalTraveller{questMask: 0x40000}); got != 0 {
		t.Fatalf("quest flag blocked ferry %x", got)
	}
	link := portalLink{conditions: []portalCondition{{kind: 2}}}
	if got := portalAdmission(c, source, link, portalTraveller{transportCOS: true}); got != 0x10 {
		t.Fatalf("unmounted transport admitted: %x", got)
	}
	c.Gold = nil
	if got := portalAdmission(c, source, link, portalTraveller{}); got != 0 {
		t.Fatalf("free link required gold: %x", got)
	}
	link.fee = 1
	if got := portalAdmission(c, source, link, portalTraveller{}); got != 7 {
		t.Fatalf("paid link admitted without gold: %x", got)
	}
}

/*
================
TestPortalThiefSuitFerryAdmission

Restrict kind 7, the Alexandria ferry arrivals' condition: a traveller
wearing a thief suit with a transport summoned is refused 0x1C10; either
fact missing admits. The port-only job-goods admission belongs to kind 2
and does not reach kind 7, and the conditions decide in the row's order.
================
*/
func TestPortalThiefSuitFerryAdmission(t *testing.T) {
	c := &enterworld.Character{}
	hp, gold, level := int64(100), int64(50000), int64(30)
	c.CurrentHP, c.Gold, c.Level = &hp, &gold, &level
	thiefSuit := []domain.InventoryRow{{Slot: enterworld.JobSuitSlot, TypeFlags: 0x3ac | 2<<11}}
	traderSuit := []domain.InventoryRow{{Slot: enterworld.JobSuitSlot, TypeFlags: 0x3ac | 1<<11}}
	ferry := portalLink{conditions: []portalCondition{{kind: portalConditionThiefSuitTransport}}}
	for _, tc := range []struct {
		name      string
		worn      []domain.InventoryRow
		traveller portalTraveller
		want      byte
	}{
		{"thief suit and a transport", thiefSuit, portalTraveller{transportCOS: true}, 0x10},
		{"thief suit on foot", thiefSuit, portalTraveller{}, 0},
		{"trader suit and a transport", traderSuit, portalTraveller{transportCOS: true}, 0},
		{"no suit and a transport", nil, portalTraveller{transportCOS: true}, 0},
		{"job-goods admission does not reach kind 7", thiefSuit, portalTraveller{transportCOS: true, transportAdmitted: true}, 0x10},
	} {
		c.MissionInventory = tc.worn
		if got := portalAdmission(c, portalDestination{}, ferry, tc.traveller); got != tc.want {
			t.Errorf("%s: %#x, want %#x", tc.name, got, tc.want)
		}
	}
	c.MissionInventory = thiefSuit
	ordered := portalLink{conditions: []portalCondition{
		{kind: portalConditionThiefSuitTransport},
		{kind: 1, minimum: 50, maximum: 90},
	}}
	if got := portalAdmission(c, portalDestination{}, ordered, portalTraveller{transportCOS: true}); got != 0x10 {
		t.Errorf("kind 7 first: %#x, want 0x10", got)
	}
	ordered.conditions[0], ordered.conditions[1] = ordered.conditions[1], ordered.conditions[0]
	if got := portalAdmission(c, portalDestination{}, ordered, portalTraveller{transportCOS: true}); got != 0x15 {
		t.Errorf("level first: %#x, want 0x15", got)
	}
}

/*
================
TestGateMurdererRefusedScope

The 0x1C16 scope in port terms: a structure's gate, a murderer, the
ordinary game world as destination, and the player in that world too
- or the gate standing in the tomb region. An NPC's ferry and an
instanced destination never refuse.
================
*/
func TestGateMurdererRefusedScope(t *testing.T) {
	murdererChar := func() *enterworld.Character {
		c := &enterworld.Character{}
		c.PK = &domain.PKRecord{Penalty: 1}
		return c
	}
	building := portalDestination{building: true, world: 1, spawn: simulation.Spawn{RegionID: 25000}}
	ordinary := portalDestination{world: 1, spawn: simulation.Spawn{RegionID: 25000}}
	instanced := portalDestination{world: 2, spawn: simulation.Spawn{RegionID: 25000}}

	if !gateMurdererRefused(murdererChar(), building, ordinary) {
		t.Fatal("a murderer at a building gate into the ordinary world was admitted")
	}
	if gateMurdererRefused(murdererChar(), portalDestination{world: 1}, ordinary) {
		t.Fatal("a murderer at an NPC's point was refused")
	}
	if gateMurdererRefused(murdererChar(), building, instanced) {
		t.Fatal("a murderer bound for an instanced world was refused")
	}
	plain := &enterworld.Character{}
	if gateMurdererRefused(plain, building, ordinary) {
		t.Fatal("a player without penalty was refused")
	}
	// A player in an instanced world is outside the refusal, unless the
	// gate stands in the tomb region.
	away := murdererChar()
	packed := uint32(instance.Pack(2, 1))
	away.World = &domain.CharacterWorld{PackedInstance: &packed}
	if gateMurdererRefused(away, building, ordinary) {
		t.Fatal("a murderer standing in an instanced world was refused")
	}
	tombGate := portalDestination{building: true, world: 1, spawn: simulation.Spawn{RegionID: tombFloor6RegionID}}
	if !gateMurdererRefused(away, tombGate, ordinary) {
		t.Fatal("a murderer at a tomb-region gate was admitted")
	}
	// Natively the tomb clause stands whatever the destination world, as
	// long as it is no fortress: a tomb floor's gate into the next floor
	// (a world of its own) refuses a murderer too.
	var siege, floor instance.DefinitionID
	for _, row := range instance.Shipped() {
		switch {
		case row.Siege() && siege == 0:
			siege = row.ID
		case !row.Siege() && row.ID != ordinaryWorldID && floor == 0:
			floor = row.ID
		}
	}
	if siege == 0 || floor == 0 {
		t.Fatalf("the shipped catalogue has no siege (%d) or other world (%d)", siege, floor)
	}
	if !gateMurdererRefused(away, tombGate, portalDestination{world: floor}) {
		t.Fatal("a murderer at a tomb-region gate into another floor was admitted")
	}
	if gateMurdererRefused(murdererChar(), tombGate, portalDestination{world: siege}) {
		t.Fatal("a murderer bound for a fortress world was refused")
	}
	if gateMurdererRefused(murdererChar(), building, portalDestination{world: floor, spawn: simulation.Spawn{RegionID: 25000}}) {
		t.Fatal("a murderer at an ordinary gate into another world was refused")
	}
}

/*
================
TestPortalMurdererGateRefusalOrder

0x1C16 stands last in the gate use: a link restriction and the gold
check both answer before it, a building gate refuses a clean murderer,
and an NPC's ferry carries the same murderer through.
================
*/
func TestPortalMurdererGateRefusalOrder(t *testing.T) {
	newGate := func(building bool, link portalLink) (*Runtime, *enterworld.Character) {
		rt, c, _, _ := returnFixture(t, 30000)
		rt.NpcRoster = []simulation.NpcDef{{ObjectID: 2001, RefObjID: 2011, Codename: "NPC_GATE", TalkFlags: simulation.NpcTalkFlagTeleport,
			Services:      simulation.NpcServices(0).With(simulation.NpcServiceTeleport),
			AuthoredSpawn: true, Spawn: simulation.SeedWorldState(c).Spawn}}
		rt.NpcSpawn.Enabled = true
		rt.portals = &portalCatalog{
			sources: map[uint32]uint32{2011: 1},
			destinations: map[uint32]portalDestination{
				1: {building: building, spawn: simulation.SeedWorldState(c).Spawn, world: instance.DefinitionID(1)},
				2: {spawn: simulation.Spawn{RegionID: 25000, X: 100, Y: 30, Z: 200}, world: instance.DefinitionID(1)},
			},
			links: map[[2]uint32]portalLink{{1, 2}: link},
		}
		rt.Selected.Set(testDivision, c.Name, 2001)
		// Past the free-fare watermark, so the gold check can answer.
		c.MaxLevel = testInt64(30)
		c.PK = &domain.PKRecord{Penalty: 100}
		return rt, c
	}
	use := func(rt *Runtime, c *enterworld.Character) byte {
		out := rt.HandlePortal(testDivision, c, wire.NewWriter(9).U32(2001).U8(2).U32(2).Payload())
		if len(out.Frames) == 1 && out.Frames[0].Opcode == 0xb495 && len(out.Frames[0].Payload) == 2 && out.Frames[0].Payload[0] == 2 {
			return out.Frames[0].Payload[1]
		}
		return 0
	}

	rt, c := newGate(true, portalLink{source: 1, target: 2, conditions: []portalCondition{{kind: 1, minimum: 50, maximum: 90}}})
	if got := use(rt, c); got != 0x15 {
		t.Fatalf("restricted murderer: %#x, want the link restriction", got)
	}
	rt, c = newGate(true, portalLink{source: 1, target: 2, fee: 1000000})
	if got := use(rt, c); got != 7 {
		t.Fatalf("broke murderer: %#x, want the gold refusal", got)
	}
	rt, c = newGate(true, portalLink{source: 1, target: 2})
	if got := use(rt, c); got != errCodeMurdererGate {
		t.Fatalf("clean murderer at a building gate: %#x, want %#x", got, errCodeMurdererGate)
	}
	rt, c = newGate(false, portalLink{source: 1, target: 2})
	if got := use(rt, c); got == errCodeMurdererGate || got != 0 {
		t.Fatalf("murderer at a ferry: %#x, want passage", got)
	}
}

type portalRejectEntry struct{ Dependencies }

func (portalRejectEntry) ReentryPackets(string, string) ([]enterworld.Packet, bool) {
	return nil, false
}
func TestPortalSelectedNpcTransactionAndRollback(t *testing.T) {
	clientdata.RequireGameData(t)
	rt, c, _, _ := returnFixture(t, 30000)
	// A paying traveller: past the free-fare watermark (U8-10).
	c.MaxLevel = testInt64(25)
	dir := gamedatatest.TextdataDir(t)
	rt.NpcRoster = []simulation.NpcDef{{ObjectID: 2001, RefObjID: 2011, Codename: "NPC_CH_FERRY", TalkFlags: 2}}
	rt.NpcSpawn.Enabled = true
	if err := rt.ConfigurePortals(dir); err != nil {
		t.Fatal(err)
	}
	if rt.NpcRoster[0].TalkFlags&0x80 == 0 {
		t.Fatal("destination menu capability absent")
	}
	body := wire.NewWriter(9).U32(2001).U8(2).U32(9).Payload()
	original := c.Snapshot()
	rt.HandlePortal(testDivision, c, body)
	if *c.Gold != *original.Gold {
		t.Fatal("unselected portal charged")
	}
	rt.Selected.Set(testDivision, c.Name, 2001)
	before := c.Snapshot()
	deps := rt.deps
	rt.deps = portalRejectEntry{deps}
	out := rt.HandlePortal(testDivision, c, body)
	if len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, []byte{2, 2}) || *c.Gold != *before.Gold || missionSpawnFromWorld(c.World.Spawn, simulation.Spawn{}) != missionSpawnFromWorld(before.World.Spawn, simulation.Spawn{}) {
		t.Fatal("failed re-entry did not roll back")
	}
	rt.deps = deps
	out = rt.HandlePortal(testDivision, c, body)
	if len(out.Frames) == 0 || out.Frames[0].Opcode != enterworld.OpcodeResetClient {
		t.Fatalf("portal did not enter: %+v", out)
	}
	if *c.Gold != *before.Gold-500 || *c.World.Spawn.RegionID != 25761 {
		t.Fatal("wrong authoritative portal destination or fee")
	}
	paid := *c.Gold
	rt.HandlePortal(testDivision, c, body)
	if *c.Gold != paid {
		t.Fatal("duplicate request charged twice")
	}
}

func TestPortalStructureGrantAndDestinationTransaction(t *testing.T) {
	clientdata.RequireGameData(t)
	rt, c, _, _ := returnFixture(t, 30000)
	// A paying traveller: past the free-fare watermark (U8-10).
	c.MaxLevel = testInt64(25)
	// The fixture gate stands at the player, inside its hit range.
	rt.NpcSpawn.Enabled, rt.NpcSpawn.AtPlayer = true, true
	rt.NpcRoster = []simulation.NpcDef{{ObjectID: 252094, RefObjID: 2094, Codename: "STORE_CH", Teleport: &simulation.TeleportGateBounds{Radius: 10, Height: 25, FortressID: 1}}}
	if err := rt.ConfigurePortals(gamedatatest.TextdataDir(t)); err != nil {
		t.Fatal(err)
	}
	out := rt.HandleObjectSelect(testDivision, c, wire.NewWriter(4).U32(252094).Payload())
	want := wire.NewWriter(11).U8(1).U32(252094).U32(0xc0).U16(0).Payload()
	if out.Refusal != "" || len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, want) {
		t.Fatalf("native structure grant: %+v", out)
	}
	before := *c.Gold
	result := rt.HandlePortal(testDivision, c, wire.NewWriter(9).U32(252094).U8(2).U32(2).Payload())
	if len(result.Frames) == 0 || result.Frames[0].Opcode != enterworld.OpcodeResetClient {
		t.Fatalf("gate travel: %+v", result)
	}
	if *c.Gold != before-int64(rt.portals.links[[2]uint32{1, 2}].fee) {
		t.Fatal("city fee not committed")
	}
}

/*
================
TestMuhanCatalogJoinsOnlyWithTheFlag

Port-only, not native (#3314): with SRO_MUHAN on, the catalogue gains
the arena manager hub and the eight gates (227..235) with the 16 links
between them and back to the town gate; off, none of them exists. The
on-catalogue load also proves the gate rows name worlds the instance
registry knows (worlds 103..111) and the links are fee-free.
================
*/
func TestMuhanCatalogJoinsOnlyWithTheFlag(t *testing.T) {
	clientdata.RequireGameData(t)
	dir := gamedatatest.TextdataDir(t)

	t.Setenv(monster.EnvMuhan, "off")
	off, err := loadPortalCatalog(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := off.destinations[227]; ok {
		t.Fatal("hub present with the flag off")
	}

	// Registration is the bootstrap's half of the flag (devdeps.go):
	// the catalogue reads the worlds only once they are registered.
	if err := instance.RegisterPortOnly(instance.MuhanDefinitions()); err != nil {
		t.Fatal(err)
	}
	t.Setenv(monster.EnvMuhan, "on")
	on, err := loadPortalCatalog(dir)
	if err != nil {
		t.Fatal(err)
	}
	for id := uint32(227); id <= 235; id++ {
		if _, ok := on.destinations[id]; !ok {
			t.Fatalf("teleport %d missing with the flag on", id)
		}
		if on.sources[on.destinations[id].ref] != id {
			t.Fatalf("teleport %d does not own its manager ref", id)
		}
	}
	for gate := uint32(228); gate <= 235; gate++ {
		for _, key := range [][2]uint32{{227, gate}, {gate, 5}} {
			link, ok := on.links[key]
			if !ok {
				t.Fatalf("link %v missing with the flag on", key)
			}
			if link.fee != 0 || len(link.conditions) != 0 {
				t.Fatalf("link %v charges or restricts: %+v", key, link)
			}
		}
	}
}

/*
================
TestMuhanArenaSoloPartyAdmission

Port-only, not native (#3314): the arena half of the world admission.
A solo arena refuses a player in a live party, a party arena refuses
one without; no Monsters seam is wired, so an admitted player ends at
the missing-world refusal beyond the arena check.
================
*/
func TestMuhanArenaSoloPartyAdmission(t *testing.T) {
	if err := instance.RegisterPortOnly(instance.MuhanDefinitions()); err != nil {
		t.Fatal(err)
	}
	solo := portalDestination{world: 103}
	partyGate := portalDestination{world: 105}
	lone := &Runtime{}
	if _, refusal := lone.portalWorldAdmission(testDivision, &enterworld.Character{}, partyGate); refusal == 0 {
		t.Fatal("party arena admitted a lone player")
	}
	// No Monsters seam: a non-default destination ends at the missing
	// world refusal (3); reaching it proves the arena let the player by.
	if _, refusal := lone.portalWorldAdmission(testDivision, &enterworld.Character{}, solo); refusal != 3 {
		t.Fatalf("solo arena lone player: refusal %d, want the missing-world 3", refusal)
	}
	joined := &Runtime{RewardParties: func(string) []RewardParty {
		return []RewardParty{{Members: []uint32{100007, 100008}}}
	}}
	member := &enterworld.Character{ID: 7}
	if _, refusal := joined.portalWorldAdmission(testDivision, member, solo); refusal == 0 {
		t.Fatal("solo arena admitted a party member")
	}
	if _, refusal := joined.portalWorldAdmission(testDivision, member, partyGate); refusal != 3 {
		t.Fatalf("party arena party member: refusal %d, want the missing-world 3 past the arena", refusal)
	}
}

// TestFortressGateFeeTaxFillsTheTreasury: a gate bound to a fortress
// (teleportbuilding column 55) shows the holder's ratio on select, charges
// it on the fee and credits the tax to the treasury once the move holds
// (as the native teleport use does).
func TestFortressGateFeeTaxFillsTheTreasury(t *testing.T) {
	clientdata.RequireGameData(t)
	rt, c, _, _ := returnFixture(t, 30000)
	c.MaxLevel = testInt64(25) // a paying traveller (free fares end at 20)
	rt.NpcSpawn.Enabled, rt.NpcSpawn.AtPlayer = true, true
	rt.NpcRoster = []simulation.NpcDef{{ObjectID: 252094, RefObjID: 2094, Codename: "STORE_CH", FortressID: 1,
		Teleport: &simulation.TeleportGateBounds{Radius: 10, Height: 25, FortressID: 1}}}
	if err := rt.ConfigurePortals(gamedatatest.TextdataDir(t)); err != nil {
		t.Fatal(err)
	}
	bindMerchantTax(t, rt, 2094, 10, 0)
	out := rt.HandleObjectSelect(testDivision, c, wire.NewWriter(4).U32(252094).Payload())
	want := wire.NewWriter(11).U8(1).U32(252094).U32(0xc0).U16(10).Payload()
	if len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, want) {
		t.Fatalf("select did not carry the fortress ratio: %+v", out)
	}
	base := uint64(rt.portals.links[[2]uint32{1, 2}].fee)
	fee, ok := commerce.AdjustPrice(base, commerce.Tax{Percent: 10, Precision: fortressTaxPrecision}, true)
	if !ok || fee <= base {
		t.Fatalf("expected a taxed fee above %d, got %d", base, fee)
	}
	// Gold covering the base fee but not its tax is refused (portalAdmission 7).
	*c.Gold = int64(fee) - 1
	request := wire.NewWriter(9).U32(252094).U8(2).U32(2).Payload()
	refused := rt.HandlePortal(testDivision, c, request)
	if len(refused.Frames) != 1 || !bytes.Equal(refused.Frames[0].Payload, []byte{2, 7}) {
		t.Fatalf("taxed fee above the purse was not refused: %+v", refused)
	}
	*c.Gold = int64(fee) + 1000
	before := *c.Gold
	result := rt.HandlePortal(testDivision, c, request)
	if len(result.Frames) == 0 || result.Frames[0].Opcode != enterworld.OpcodeResetClient {
		t.Fatalf("gate travel with gold %d, fee %d: %+v", before, fee, result)
	}
	record, _ := rt.Fortresses.Get(testDivision, 1)
	if *c.Gold != before-int64(fee) || record.TaxGold != int64(fee-base) {
		t.Fatalf("fee %d of base %d: gold %d -> %d, treasury %d", fee, base, before, *c.Gold, record.TaxGold)
	}
}

/*
================
TestGateRefusesAFarTransport

The native teleport use case 2: a summoned transport standing beyond gateTransportRange is
refused 0x1C13 on any link, after the quest bit and before the link's own
conditions. A near transport then meets the link's Restrict: kind 2 (the
town gates) refuses it 0x1C10, a link without it (a ferry) lets it pass.
================
*/
func TestGateRefusesAFarTransport(t *testing.T) {
	c := &enterworld.Character{}
	hp, gold := int64(100), int64(50000)
	c.CurrentHP, c.Gold = &hp, &gold
	town := portalDestination{building: true}
	restricted := portalLink{conditions: []portalCondition{{kind: portalConditionTransport}}}
	for _, tc := range []struct {
		name      string
		source    portalDestination
		link      portalLink
		traveller portalTraveller
		want      byte
	}{
		{"near transport through a town gate", town, restricted, portalTraveller{transportCOS: true}, 0x10},
		{"far transport through a town gate", town, restricted, portalTraveller{transportCOS: true, transportFar: true}, 0x13},
		{"far transport on a ferry", portalDestination{}, portalLink{}, portalTraveller{transportCOS: true, transportFar: true}, 0x13},
		{"near transport on a ferry", portalDestination{}, portalLink{}, portalTraveller{transportCOS: true}, 0},
		{"quest bit before range", town, restricted, portalTraveller{questMask: 0x40000, transportCOS: true, transportFar: true}, 0x17},
		{"no transport", town, restricted, portalTraveller{transportFar: true}, 0},
	} {
		if got := portalAdmission(c, tc.source, tc.link, tc.traveller); got != tc.want {
			t.Errorf("%s: %#x, want %#x", tc.name, got, tc.want)
		}
	}
}

/*
================
TestShippedTownGatesRefuseATransportAndFerriesAllowIt

The shipped links take Restrict kind 2 from the server databases
(portaltransport_generated.go), not from the client's teleportlink.txt:
the four town gate links (Jangan-Donwhang, Donwhang-Hotan) refuse a near summoned
transport 0x1C10, and all 30 ferry, flyship and tunnel links let it through, still
behind the 1000-unit range (#916).
================
*/
func TestShippedTownGatesRefuseATransportAndFerriesAllowIt(t *testing.T) {
	clientdata.RequireGameData(t)
	catalog, err := loadPortalCatalog(gamedatatest.TextdataDir(t))
	if err != nil {
		t.Fatal(err)
	}
	c := &enterworld.Character{}
	hp, gold, level := int64(100), int64(50000), int64(30)
	c.CurrentHP, c.Gold, c.Level = &hp, &gold, &level
	near := portalTraveller{transportCOS: true}
	far := portalTraveller{transportCOS: true, transportFar: true}
	gates, crossings := 0, 0
	for key, link := range catalog.links {
		source, target := catalog.destinations[key[0]], catalog.destinations[key[1]]
		got := portalAdmission(c, source, link, near)
		switch {
		case isTownGate(source.code) && isTownGate(target.code):
			gates++
			if got != 0x10 {
				t.Errorf("%s -> %s admitted a transport: %#x", source.code, target.code, got)
			}
		case isCrossing(source.code):
			crossings++
			if got != 0 {
				t.Errorf("%s -> %s refused a near transport: %#x", source.code, target.code, got)
			}
			if got := portalAdmission(c, source, link, far); got != 0x13 {
				t.Errorf("%s -> %s admitted a far transport: %#x", source.code, target.code, got)
			}
		}
	}
	if gates != 4 || crossings != 30 {
		t.Fatalf("census: %d town gate links, %d crossings", gates, crossings)
	}
}

/*
================
isTownGate
================
*/
func isTownGate(code string) bool {
	return code == "GATE_CH" || code == "GATE_WC" || code == "GATE_KT"
}

/*
================
isCrossing

A ferry, flyship or tunnel teleport.
================
*/
func isCrossing(code string) bool {
	return strings.Contains(code, "_FERRY") || strings.Contains(code, "_FLYSHIP") || strings.Contains(code, "_TUNNEL")
}

/*
================
TestArenaManagerRowOwnsTheMuhanHub

#4866: with Alexandria's manager row (24642) spawned in place of the
later client's 26790, the stand still owns the Muhan hub (227): the
teleport service and the links to the eight gates. A roster that spawns
26790 itself keeps the authored binding.
================
*/
func TestArenaManagerRowOwnsTheMuhanHub(t *testing.T) {
	const treeManager = 24642
	for _, ref := range []uint32{treeManager, styria.ManagerRefObjID} {
		catalog := &portalCatalog{sources: map[uint32]uint32{styria.ManagerRefObjID: 227}}
		roster := []simulation.NpcDef{
			{Codename: styria.ManagerCodename, RefObjID: ref},
			{Codename: "NPC_OTHER", RefObjID: 777},
		}
		bound := bindArenaManagerSource(catalog, roster)
		if bound.sources[ref] != 227 {
			t.Fatalf("manager row %d does not own the hub: %v", ref, bound.sources)
		}
		if _, ok := bound.sources[777]; ok {
			t.Fatalf("another NPC took the hub: %v", bound.sources)
		}
		if _, ok := catalog.sources[treeManager]; ok && ref == treeManager {
			t.Fatalf("the binding wrote into the loaded catalogue: %v", catalog.sources)
		}
	}
}

/*
================
TestArenaManagerStandGetsTheHubLinks

ConfigurePortals on the real catalogue with SRO_MUHAN on: a stand of
the tree's row 24642 gets the teleport service, and its source is
teleport 227, which links to the gates 228..235.
================
*/
func TestArenaManagerStandGetsTheHubLinks(t *testing.T) {
	clientdata.RequireGameData(t)
	if err := instance.RegisterPortOnly(instance.MuhanDefinitions()); err != nil {
		t.Fatal(err)
	}
	t.Setenv(monster.EnvMuhan, "on")
	rt, _, _, _ := returnFixture(t, 30000)
	rt.NpcRoster = []simulation.NpcDef{{ObjectID: 324642, RefObjID: 24642, Codename: styria.ManagerCodename}}
	if err := rt.ConfigurePortals(gamedatatest.TextdataDir(t)); err != nil {
		t.Fatal(err)
	}
	if !rt.NpcRoster[0].Services.Has(simulation.NpcServiceTeleport) {
		t.Fatalf("stand 24642 has no teleport service: %+v", rt.NpcRoster[0].Services)
	}
	id := rt.portals.sources[24642]
	if id != 227 {
		t.Fatalf("stand 24642 resolves to teleport %d, want 227", id)
	}
	for gate := uint32(228); gate <= 235; gate++ {
		if _, ok := rt.portals.links[[2]uint32{id, gate}]; !ok {
			t.Fatalf("hub link to gate %d missing", gate)
		}
	}
	// The loaded catalogue is shared: a fresh load must not carry this
	// runtime's binding.
	fresh, err := loadPortalCatalog(gamedatatest.TextdataDir(t))
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := fresh.sources[24642]; ok {
		t.Fatal("the binding leaked into the shared catalogue")
	}
}
