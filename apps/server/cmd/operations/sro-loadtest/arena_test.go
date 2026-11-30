/*
===========================================================================

arena_test.go - the arena bot speaks the server's wire, and judges runs

Every C->S body the bot sends is read back by the server's own decoder;
every 0x34D2 layout the bot reads is written by the server's own
encoder. The world model, the planner, the side reading and the run's
checks are exercised on built frames - no stack, no game data.

===========================================================================
*/

package main

import (
	"context"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/gmcommand"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

/*
================
TestArenaRequestsDecodeAsTheServerReadsThem
================
*/
func TestArenaRequestsDecodeAsTheServerReadsThem(t *testing.T) {
	apply, err := wire.DecodeBattleArenaRequest(encodeArenaApply(battlearena.ModeRandom, battlearena.RuleFlag, []uint32{9}))
	if err != nil || apply.Action != arenaActionApply || apply.Mode != battlearena.ModeRandom || apply.Rule != battlearena.RuleFlag || len(apply.Entrants) != 0 {
		t.Fatalf("random apply = %+v, %v", apply, err)
	}
	guild, err := wire.DecodeBattleArenaRequest(encodeArenaApply(battlearena.ModeGuild, battlearena.RuleScore, []uint32{7, 8}))
	if err != nil || len(guild.Entrants) != 2 || guild.Entrants[0] != 7 || guild.Entrants[1] != 8 {
		t.Fatalf("guild apply = %+v, %v", guild, err)
	}
	cancel, err := wire.DecodeBattleArenaRequest(encodeArenaCancel())
	if err != nil || cancel.Action != arenaActionCancel {
		t.Fatalf("cancel = %+v, %v", cancel, err)
	}
	if gid, err := wire.DecodeObjectSelectRequest(encodeObjectSelect(0x1234)); err != nil || gid != 0x1234 {
		t.Fatalf("select = %d, %v", gid, err)
	}
	if gid, mask, err := wire.DecodeNpcActionRequest(encodeNpcAction(55, npcShopMask)); err != nil || gid != 55 || mask != npcShopMask {
		t.Fatalf("npc action = %d %d, %v", gid, mask, err)
	}
	move, moveErr := simulation.DecodeClientMovementRequest(encodeMoveTo(botPos{Region: 29910, X: 408, Y: 172, Z: 108}))
	if moveErr != nil || move.RegionID != 29910 || move.X != 408 || move.Y != 172 || move.Z != 108 {
		t.Fatalf("move = %+v, %v", move, moveErr)
	}
	angular, angularErr := simulation.DecodeClientMovementRequest(encodeAngularStep(0x4000))
	if angularErr != nil || angular.Mode != simulation.MovementAckAngularMode || angular.HeadingWord != 0x4000 {
		t.Fatalf("angular = %+v, %v", angular, angularErr)
	}
	attack, err := wire.DecodeSkillAction(encodeAttack(3, 77))
	if err != nil || attack.ActionId != 3 || !attack.HasTarget || attack.TargetGid != 77 {
		t.Fatalf("attack = %+v, %v", attack, err)
	}
	if choice, err := wire.DecodeLocalRebirthRequest(encodeRebirth()); err != nil || choice != wire.RebirthAtSpecifiedPoint {
		t.Fatalf("rebirth = %d, %v", choice, err)
	}
	gm, err := gmcommand.DecodeGmCommand(encodeGmMoveToNpc("NPC_BATTLE_ARENA_MANAGER"))
	if err != nil || gm.Subcmd != gmcommand.SubMoveToNPC || !gm.HasName || gm.Name != "NPC_BATTLE_ARENA_MANAGER" {
		t.Fatalf("gm = %+v, %v", gm, err)
	}
	body, err := encodeShopBuy(1, 4, 90)
	if err != nil {
		t.Fatal(err)
	}
	buy, err := wire.DecodeItemMoveRequest(body)
	if err != nil || buy.MovementType != wire.MoveTypeShopBuy || buy.ShopTab != 1 || buy.ShopSlot != 4 || buy.Quantity != 1 || buy.NpcGID != 90 {
		t.Fatalf("buy = %+v, %v", buy, err)
	}
}

/*
================
TestArenaNoticesDecodeFromTheServersEncoders
================
*/
func TestArenaNoticesDecodeFromTheServersEncoders(t *testing.T) {
	at := time.Unix(1700000000, 0)
	decode := func(payload []byte) arenaEvent {
		t.Helper()
		event, err := decodeArenaNotice(payload, at)
		if err != nil {
			t.Fatalf("decode %x: %v", payload, err)
		}
		return event
	}
	if e := decode(wire.EncodeBattleArenaNotice(arenaCodeOpenLast, battlearena.ModeParty, 0x60)); e.Kind != "open" || *e.Mode != battlearena.ModeParty || *e.Mask != 0x60 {
		t.Fatalf("open = %+v", e)
	}
	if e := decode(wire.EncodeBattleArenaRefusal(5)); e.Kind != "refusal" || *e.Refusal != 5 {
		t.Fatalf("refusal = %+v", e)
	}
	if e := decode(wire.EncodeBattleArenaAccepted(battlearena.ModeJob, arenaActionApply)); e.Kind != "ack" || *e.Mode != battlearena.ModeJob || *e.Action != arenaActionApply {
		t.Fatalf("ack = %+v", e)
	}
	if e := decode(wire.EncodeBattleArenaArm(battlearena.ModeRandom, battlearena.RuleFlag)); e.Kind != "arm" || *e.Rule != battlearena.RuleFlag {
		t.Fatalf("arm = %+v", e)
	}
	if e := decode(wire.EncodeBattleArenaBegin(1_200_000)); e.Kind != "begin" || *e.PlayMs != 1_200_000 {
		t.Fatalf("begin = %+v", e)
	}
	if e := decode(wire.EncodeBattleArenaEnd(battlearena.ModeRandom)); e.Kind != "end" {
		t.Fatalf("end = %+v", e)
	}
	if e := decode(wire.EncodeBattleArenaResult(battlearena.ModeRandom, battlearena.WireWin, 5, 7050)); e.Kind != "result" || *e.Outcome != battlearena.WireWin || *e.Coins != 5 || *e.SkillExp != 7050 {
		t.Fatalf("result = %+v", e)
	}
	if e := decode(wire.EncodeBattleArenaPoints(60)); e.Kind != "points" || *e.Points != 60 {
		t.Fatalf("points = %+v", e)
	}
	scores := decode(wire.EncodeBattleArenaScores(12, 7, []wire.BattleArenaRankRow{{Side: 1, Name: "Bot2", Points: 7}, {Side: 0, Name: "Bot1", Points: 6}}))
	if scores.Kind != "scores" || *scores.ScoreA != 12 || *scores.ScoreB != 7 || len(scores.Ranks) != 2 || scores.Ranks[0].Name != "Bot2" || scores.Ranks[1].Points != 6 {
		t.Fatalf("scores = %+v", scores)
	}
	if e := decode(wire.EncodeBattleArenaSync(9000, 4000, battlearena.ModeRandom, battlearena.RuleScore)); e.Kind != "sync" || *e.LeftMs != 5000 || *e.Rule != battlearena.RuleScore {
		t.Fatalf("sync = %+v", e)
	}
	if e := decode(wire.EncodeBattleArenaEndGuidance()); e.Kind != "end-guidance" {
		t.Fatalf("end guidance = %+v", e)
	}
	if e := decode(wire.EncodeBattleArenaRewardLost()); e.Kind != "reward-lost" {
		t.Fatalf("reward lost = %+v", e)
	}
	if e := decode(wire.EncodeBattleArenaFlagTakenOurs("Bot1")); e.Kind != "flag-taken-ours" || e.Name != "Bot1" {
		t.Fatalf("taken ours = %+v", e)
	}
	if e := decode(wire.EncodeBattleArenaFlagPlaced(1, "Bot3")); e.Kind != "flag-placed" || *e.Side != 1 || e.Name != "Bot3" {
		t.Fatalf("placed = %+v", e)
	}
	if e := decode(wire.EncodeBattleArenaFlagScores(1001, 2)); e.Kind != "flag-scores" || *e.ScoreA != 1001 {
		t.Fatalf("flag scores = %+v", e)
	}
	for sub, kind := range map[uint8]string{
		wire.BattleArenaFlagTakenTheirs: "flag-taken-theirs", wire.BattleArenaFlagActionBegun: "flag-action-begun",
		wire.BattleArenaFlagDropped: "flag-dropped", wire.BattleArenaFlagTakeBusy: "flag-take-busy",
		wire.BattleArenaFlagPlaceBusy: "flag-place-busy", wire.BattleArenaFlagSafeZone: "flag-safe-zone",
		wire.BattleArenaFlagAlreadyCarry: "flag-already-carrying",
	} {
		if e := decode(wire.EncodeBattleArenaFlagEvent(sub)); e.Kind != kind {
			t.Fatalf("flag sub 0x%02X = %+v, want %s", sub, e, kind)
		}
	}
	if _, err := decodeArenaNotice([]byte{arenaCodeResult, 1}, at); err == nil {
		t.Fatal("a short result body decoded")
	}
	if e := decode([]byte{0x11, 0xAA}); e.Kind != "unread" || e.Raw != "11aa" {
		t.Fatalf("unknown code = %+v", e)
	}
}

/*
================
TestMovementAckDecodesTheServersPayload
================
*/
func TestMovementAckDecodesTheServersPayload(t *testing.T) {
	payload := simulation.BuildMovementAckPayload(42,
		simulation.MovementRequest{Mode: simulation.MovementAckDestinationMode, RegionID: 29910, X: 400, Y: 170, Z: 100},
		&simulation.MovementSource{RegionID: 29910, X: 380.5, Y: 171, Z: 95.25})
	ack, err := decodeMovementAck(payload)
	if err != nil || ack.Gid != 42 || ack.Destination == nil || ack.Destination.X != 400 || ack.Source == nil || ack.Source.X != 380.5 {
		t.Fatalf("ack = %+v, %v", ack, err)
	}
	angular := simulation.BuildMovementAckPayload(43,
		simulation.MovementRequest{Mode: simulation.MovementAckAngularMode, AngularMode: simulation.AngularFlagGo, HeadingWord: 7},
		&simulation.MovementSource{RegionID: 25000, X: 1, Y: 2, Z: 3})
	ack, err = decodeMovementAck(angular)
	if err != nil || ack.Destination != nil || ack.Source == nil || ack.Source.Region != 25000 {
		t.Fatalf("angular ack = %+v, %v", ack, err)
	}
}

/*
================
spawnRow

A non-player spawn row's identity prefix and a tail the decoder must
ignore.
================
*/
func spawnRow(ref, gid uint32, pos botPos, structure bool) []byte {
	w := wire.NewWriter(40).U32(ref)
	if structure {
		w.U32(1).U32(2).U16(3)
	}
	return w.U32(gid).U16(pos.Region).F32(float32(pos.X)).F32(float32(pos.Y)).F32(float32(pos.Z)).U16(0).U8(0).U8(0).Payload()
}

/*
================
TestWorldFindsObjectsByCodenameNotByID
================
*/
func TestWorldFindsObjectsByCodenameNotByID(t *testing.T) {
	world := newBotWorld()
	// Deliberately unusual ids: the bot must read them from the
	// references, never assume them.
	world.addRefs([]refRow{
		{RefObjID: 91001, Codename: "NPC_BATTLE_ARENA_MANAGER", Kind: refKindNpc},
		{RefObjID: 91002, Codename: "MOB_TK_BONESOLDIER_CLON", Kind: refKindMonster},
		{RefObjID: 91003, Codename: "STRUCTURE_X", Kind: refKindStructure},
	})
	near := botPos{Region: 23687, X: 1240, Y: 245, Z: 505}
	far := botPos{Region: 23687, X: 1500, Y: 245, Z: 505}
	for _, row := range [][]byte{
		spawnRow(91001, 501, far, false),
		spawnRow(91001, 502, near, false),
		spawnRow(91002, 503, near, false),
		spawnRow(91003, 504, near, true),
	} {
		if err := world.applySpawn(row, true); err != nil {
			t.Fatal(err)
		}
	}
	// A reference the references lack is skipped, and reported once.
	if err := world.applySpawn(spawnRow(77777, 505, near, false), true); err == nil {
		t.Fatal("a spawn of an unknown reference went unreported")
	}
	if err := world.applySpawn(spawnRow(77777, 506, near, false), true); err != nil {
		t.Fatalf("the unknown reference was reported again: %v", err)
	}
	if world.refByCodename("NPC_BATTLE_ARENA_MANAGER") != 91001 {
		t.Fatal("the manager's reference was not read from the references")
	}
	manager := world.nearest(botPos{Region: 23687, X: 1242, Y: 245, Z: 507}, func(o *botObject) bool { return o.Codename == "NPC_BATTLE_ARENA_MANAGER" })
	if manager == nil || manager.Gid != 502 {
		t.Fatalf("nearest manager = %+v, want gid 502", manager)
	}
	if structures := world.byCodename("STRUCTURE_X"); len(structures) != 1 || structures[0].Pos.X != near.X {
		t.Fatalf("structure row = %+v", structures)
	}
	if got := len(world.objects); got != 4 {
		t.Fatalf("objects = %d, want 4 (an unknown reference is skipped)", got)
	}
	world.applyLife(503, true)
	if world.nearest(near, func(o *botObject) bool { return o.Kind == refKindMonster }) != nil {
		t.Fatal("a dead monster is still a target")
	}
	world.applyDespawn(502)
	if manager := world.nearest(near, func(o *botObject) bool { return o.Codename == "NPC_BATTLE_ARENA_MANAGER" }); manager == nil || manager.Gid != 501 {
		t.Fatalf("after the despawn the manager is %+v", manager)
	}
	world.setSelf(9, &near)
	world.applyMove(movementAck{Gid: 9, Destination: &far})
	if _, pos, _ := world.self(); pos != far {
		t.Fatalf("own move left the bot at %+v", pos)
	}
	world.reset()
	if len(world.objects) != 0 || world.resets != 1 {
		t.Fatal("a reset kept the scene")
	}
}

/*
================
TestStraightPlannerStepsAcrossRegions
================
*/
func TestStraightPlannerStepsAcrossRegions(t *testing.T) {
	from := botPos{Region: 0x74D6, X: 1900, Y: 100, Z: 100}
	goal := botPos{Region: 0x74D7, X: 200, Y: 100, Z: 100}
	route := straightPlanner{}.route(from, goal)
	if len(route) != int(math.Ceil(from.distance(goal)/straightStepUnits)) || route[len(route)-1] != goal {
		t.Fatalf("route = %+v", route)
	}
	for _, point := range route {
		if point.X < 0 || point.X >= regionSpan || point.Z < 0 || point.Z >= regionSpan {
			t.Fatalf("waypoint %+v is outside its region's frame", point)
		}
	}
	if crossed := route[len(route)/2]; crossed.Region != 0x74D6 && crossed.Region != 0x74D7 {
		t.Fatalf("mid waypoint region %#x", crossed.Region)
	}
	near := botPos{Region: 25000, X: 10, Z: 10}
	if one := (straightPlanner{}).route(near, botPos{Region: 25000, X: 20, Z: 10}); len(one) != 1 {
		t.Fatalf("a short walk took %d steps", len(one))
	}
	wx, wz := near.worldXZ()
	if back := fromWorldXZ(wx, near.Y, wz); back != near {
		t.Fatalf("grid round trip moved %+v to %+v", near, back)
	}
	if x, z := near.worldXZ(); x != 10+float64(25000&0xFF)*regionSpan || z != 10+float64(25000>>8)*regionSpan {
		t.Fatalf("grid round trip moved the point to %v, %v", x, z)
	}
}

/*
================
TestSideIsTheNearestGate
================
*/
func TestSideIsTheNearestGate(t *testing.T) {
	var world battlearena.World
	for _, candidate := range battlearena.Worlds {
		if candidate.Rule == battlearena.RuleScore {
			world = candidate
			break
		}
	}
	if world.CodeName == "" {
		t.Fatal("no Score world in the table")
	}
	for side, gate := range world.Gates {
		got, gotSide, found := sideOf(botPos{Region: gate.RegionID, X: gate.X + 3, Y: gate.Y, Z: gate.Z}, battlearena.RuleScore)
		if !found || got.CodeName != world.CodeName || gotSide != side {
			t.Fatalf("at gate %d: %s side %d", side, got.CodeName, gotSide)
		}
	}
	if _, _, found := sideOf(botPos{Region: 0x8001}, battlearena.RuleScore); found {
		t.Fatal("a dungeon place found a gate")
	}
}

/*
================
TestRunChecksJudgeResults
================
*/
func TestRunChecksJudgeResults(t *testing.T) {
	side0, side1 := 0, 1
	bot := func(name string, side *int, mode uint8, a, b uint32, outcome, coins uint8, exp uint32) arenaBotReport {
		return arenaBotReport{Character: name, Mode: mode, Side: side, ScoreA: a, ScoreB: b, Outcome: &outcome, Coins: &coins, SkillExp: &exp}
	}
	refusal := uint8(5)
	good := []arenaBotReport{
		bot("A", &side0, battlearena.ModeRandom, 12, 6, battlearena.WireWin, 5, 100),
		bot("B", &side1, battlearena.ModeRandom, 12, 6, battlearena.WireLose, 1, 20),
		bot("C", &side1, battlearena.ModeJob, 3, 3, battlearena.WireDraw, 2, 30),
		{Character: "Low", Refusal: &refusal},
	}
	for _, check := range checkArenaRun(good) {
		if !check.OK {
			t.Fatalf("%s failed on a good run: %s", check.Name, check.Detail)
		}
	}
	bad := []arenaBotReport{
		bot("Coins", &side0, battlearena.ModeGuild, 9, 1, battlearena.WireWin, 5, 100),
		bot("Verdict", &side1, battlearena.ModeRandom, 9, 1, battlearena.WireWin, 5, 100),
		bot("Exp", &side0, battlearena.ModeRandom, 9, 1, battlearena.WireWin, 5, 0),
		{Character: "Lost", FailedStage: "match-arm", Error: "timeout"},
	}
	failed := map[string]bool{}
	for _, check := range checkArenaRun(bad) {
		failed[check.Name] = !check.OK
	}
	for _, name := range []string{"every-bot-got-a-result", "results-match-the-scores", "coins-match-the-mode-table", "skill-exp-paid"} {
		if !failed[name] {
			t.Fatalf("%s passed a broken run", name)
		}
	}
}

/*
================
TestSuitRowPicksTheLowestGradeOfThePrefix
================
*/
func TestSuitRowPicksTheLowestGradeOfThePrefix(t *testing.T) {
	items := []itemRow{
		{RefObjID: 3, Codename: "ITEM_CH_M_TRADE_THIEF_03"},
		{RefObjID: 1, Codename: "ITEM_CH_M_TRADE_THIEF_01"},
		{RefObjID: 9, Codename: "ITEM_EU_M_TRADE_THIEF_01"},
		{RefObjID: 4, Codename: "ITEM_CH_M_TRADE_HUNTER_02"},
	}
	if suit, ok := suitRow(items, "ITEM_CH_M_", "THIEF"); !ok || suit.RefObjID != 1 {
		t.Fatalf("thief suit = %+v %v", suit, ok)
	}
	if _, ok := suitRow(items, "ITEM_CH_W_", "HUNTER"); ok {
		t.Fatal("a suit of another prefix was taken")
	}
}

/*
================
TestScenarioRefusesWhatCannotRun
================
*/
func TestScenarioRefusesWhatCannotRun(t *testing.T) {
	dir := t.TempDir()
	write := func(body string) string {
		path := filepath.Join(dir, "scenario.json")
		if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
		return path
	}
	if _, err := loadArenaScenario(write(`{"bots":[{"account":"a","password":"p","character":"C","mode":0,"rule":0}]}`)); err == nil {
		t.Fatal("an Occupy application was accepted")
	}
	if _, err := loadArenaScenario(write(`{"bots":[{"account":"a","password":"p","mode":0,"rule":1}]}`)); err == nil {
		t.Fatal("a bot without a character was accepted")
	}
	scenario, err := loadArenaScenario(write(`{"bots":[{"account":"a","password":"p","character":"C","mode":3,"rule":2}]}`))
	if err != nil || scenario.TimeoutMinutes != defaultArenaMinutes || scenario.SuitPrefix != "ITEM_CH_M_" {
		t.Fatalf("scenario = %+v, %v", scenario, err)
	}
}

/*
================
TestExampleScenarioLoads

The shipped example (testdata/arena-random-score.json) is a scenario
the tool accepts: eight bots, the smallest Random field at level 90.
================
*/
func TestExampleScenarioLoads(t *testing.T) {
	scenario, err := loadArenaScenario(filepath.Join("testdata", "arena-random-score.json"))
	if err != nil {
		t.Fatal(err)
	}
	if len(scenario.Bots) != 8 || !scenario.Navigation || scenario.Bots[0].Shop == nil {
		t.Fatalf("example = %+v", scenario)
	}
}

/*
================
fakeSkills
================
*/
type fakeSkills map[string]uint32

/*
================
fakeSkills.SkillByCodename
================
*/
func (f fakeSkills) SkillByCodename(codename string) (enterworld.SkillRow, bool) {
	id, ok := f[codename]
	return enterworld.SkillRow{ID: id, Codename: codename}, ok
}

/*
================
TestBaseAttackIsTheRacesOneHandBase
================
*/
func TestBaseAttackIsTheRacesOneHandBase(t *testing.T) {
	skills := fakeSkills{}
	for index, codename := range enterworld.DefaultSkillCodenames(enterworld.RaceKeyChina) {
		skills[codename] = uint32(100 + index)
	}
	if got := baseAttackSkill(skills, enterworld.RaceKeyChina); got != 101 {
		t.Fatalf("base attack = %d, want the second default (101)", got)
	}
	if got := baseAttackSkill(fakeSkills{}, enterworld.RaceKeyChina); got != 0 {
		t.Fatalf("missing skill data gave %d", got)
	}
}

/*
================
TestPurchaseOutcomeWords
================
*/
func TestPurchaseOutcomeWords(t *testing.T) {
	if got := purchaseOutcome([]byte{1, 8}); got != "bought" {
		t.Fatalf("success = %q", got)
	}
	if got := purchaseOutcome([]byte{2, 0x4D, 0x18}); got != "refused 024d18" {
		t.Fatalf("refusal = %q", got)
	}
}

/*
================
TestParseBootstrapReadsTheNestedRows

The server nests the enter-world rows under "bootstrap"; a bot that read
the top level knew no NPC and never found the arena manager.
================
*/
const arenaManagerCodename = "NPC_BATTLE_ARENA_MANAGER"

func TestParseBootstrapReadsTheNestedRows(t *testing.T) {
	const managerRef = 24642
	// enterworld.referenceBlobValue: version 2, the rows under "bootstrap",
	// the shared monster catalogue named under "references".
	blob := []byte(`{"v":2,"bootstrap":{"refObjSnapshot":[{"refObjId":24642,"codename":"` + arenaManagerCodename +
		`","kind":"npc"}],"character":{"name":"Arena01"}},"references":{"path":"/transport/references/x.json"}}`)
	boot, err := parseBootstrap(blob)
	if err != nil {
		t.Fatal(err)
	}
	world := newBotWorld()
	world.addRefs(boot.RefObjSnapshot)
	if got := world.refByCodename(arenaManagerCodename); got != managerRef {
		t.Fatalf("manager reference = %d, want %d (rows read: %d)", got, managerRef, len(boot.RefObjSnapshot))
	}
	if boot.Character == nil || boot.Character.Name != "Arena01" {
		t.Fatalf("character = %+v, want Arena01", boot.Character)
	}
	if boot.References == nil || boot.References.Path != "/transport/references/x.json" {
		t.Fatalf("references = %+v, want the shared file's path", boot.References)
	}
}

/*
================
TestApplySpawnDecodesAnArmedPeer

A peer wearing an enhanced weapon: the row's plus byte follows the
weapon only because the item reference says it is equipment. A bot
that knew object references alone misread the row and saw no enemy.
================
*/
func TestApplySpawnDecodesAnArmedPeer(t *testing.T) {
	const (
		playerRef = 1907
		bladeRef  = 107
		// bladeTypeFlags is an equipment-band type word (wire.IsEquipmentBand).
		bladeTypeFlags = 0x1B2C
	)
	if !wire.IsEquipmentBand(bladeTypeFlags) {
		t.Fatalf("fixture type word %#x is not equipment", bladeTypeFlags)
	}
	row := wire.PlayerSpawnRow{
		RefObjID: playerRef, BodyShapeByte: 4, Gid: 100042,
		Position:  wire.Position{RegionID: 25000, X: 1616, Y: 20, Z: 1650},
		WalkSpeed: 20, RunSpeed: 50, ScaleDenom: 100, Name: "Arena02",
		Equipment: []wire.PlayerEquipItem{{RefObjID: bladeRef, TypeFlags: bladeTypeFlags, OptLevel: 10}},
	}
	world := newBotWorld()
	world.addRefs([]refRow{{RefObjID: playerRef, Codename: "CHAR_CH_MAN_ADVENTURER", Kind: refKindPlayer}})
	world.addItemTypes([]itemRow{{RefObjID: bladeRef, TypeFlags: bladeTypeFlags, Codename: "ITEM_CH_SWORD_11_A_RARE"}})
	if err := world.applySpawn(row.Encode(), false); err != nil {
		t.Fatal(err)
	}
	if world.gidByName("Arena02") != 100042 {
		t.Fatalf("the armed peer was not placed")
	}
}

/*
================
fixedPlanner

A planner that answers every route with its waypoints, then the goal,
and records each goal it was asked for.
================
*/
type fixedPlanner struct {
	via   []botPos
	asked *[]botPos
}

/*
================
fixedPlanner.route
================
*/
func (p fixedPlanner) route(_, goal botPos) []botPos {
	*p.asked = append(*p.asked, goal)
	return append(append([]botPos{}, p.via...), goal)
}

/*
================
TestFightWalksTheRouteBeforeItAttacks

A Score fighter at its gate attacks a spot behind the gate yard's wall.
The server's pursuit is one straight move that stops at that wall, so
the bot walks the planner's route (around the wall) first and sends the
attack only once it stands near the target. A target already in reach
is attacked without a walk.
================
*/
func TestFightWalksTheRouteBeforeItAttacks(t *testing.T) {
	const self, monster = 9, 503
	gate := botPos{Region: 29910, X: 1172, Y: 155, Z: 108}
	yardExit := botPos{Region: 29910, X: 1000, Y: 152, Z: 108}
	spot := botPos{Region: 29910, X: 754, Y: 154, Z: 339}
	for _, c := range []struct {
		name      string
		start     botPos
		wantWalks int
	}{
		{"from the gate", gate, 1},
		{"in reach", botPos{Region: 29910, X: 760, Y: 154, Z: 339}, 0},
	} {
		t.Run(c.name, func(t *testing.T) {
			var asked []botPos
			b := newArenaBot(arenaBotSpec{}, runConfig{}, arenaKit{planner: fixedPlanner{via: []botPos{yardExit}, asked: &asked}}, nil)
			// No travel time to wait: the legs end at the walk slack.
			b.runSpeed = math.Inf(1)
			b.world.addRefs([]refRow{{RefObjID: 91002, Codename: "MOB_WC_DEVILBUG", Kind: refKindMonster}})
			if err := b.world.applySpawn(spawnRow(91002, monster, spot, false), true); err != nil {
				t.Fatal(err)
			}
			start := c.start
			b.world.setSelf(self, &start)
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			var moves []botPos
			attacked := false
			b.sendFrame = func(frame transport.Frame) error {
				switch frame.Opcode {
				case opMovementRequest:
					request, err := simulation.DecodeClientMovementRequest(frame.Payload)
					if err != nil {
						t.Fatal(err)
					}
					to := botPos{Region: request.RegionID, X: request.X, Y: request.Y, Z: request.Z}
					moves = append(moves, to)
					// The server's acknowledgement: the bot stands there.
					b.world.applyMove(movementAck{Gid: self, Destination: &to})
				case wire.OpTargetInteract:
					attack, err := wire.DecodeSkillAction(frame.Payload)
					if err != nil || attack.TargetGid != monster {
						t.Fatalf("attack = %+v, %v", attack, err)
					}
					if !attacked && b.selfPos().distance(spot) > attackWalkReach {
						t.Errorf("attacked from %+v, %.0f from the target", b.selfPos(), b.selfPos().distance(spot))
					}
					attacked = true
					cancel()
				}
				return nil
			}
			b.fight(ctx, 1, true)
			if !attacked {
				t.Fatal("the bot never attacked")
			}
			if len(asked) != c.wantWalks {
				t.Fatalf("planned %d walks (%+v), want %d", len(asked), asked, c.wantWalks)
			}
			if c.wantWalks > 0 && (len(moves) != 2 || moves[0] != yardExit) {
				t.Fatalf("moves = %+v, want the yard exit then the approach", moves)
			}
		})
	}
}

/*
================
TestWorldSeesAPlayerWithActiveEffects

A player under a buff spawns with its effect list, whose entries carry
a token or a status byte by the skill's own shape. The world reads the
row through that shape: a player it cannot read never comes into
sight, and a leader waiting for that member never forms its group.
================
*/
func TestWorldSeesAPlayerWithActiveEffects(t *testing.T) {
	world := newBotWorld()
	world.addRefs([]refRow{{RefObjID: 1907, Codename: "CHAR_CH_MAN_ADVENTURER", Kind: refKindPlayer}})
	world.effects = func(id uint32) (bool, bool) { return id == 1201, id == 1201 }
	row := wire.PlayerSpawnRow{RefObjID: 1907, Name: "Arena07", Gid: 100007, ScaleDenom: 100,
		SpawnSkills: []wire.SpawnSkillEntry{{SkillID: 1201, Token: 5, HasToken: true, Status: 2, HasStatus: true}}}
	if err := world.applySpawn(row.Encode(), false); err != nil {
		t.Fatal(err)
	}
	if got := world.gidByName("Arena07"); got != 100007 {
		t.Fatalf("Arena07 in sight as gid %d, want 100007", got)
	}
}

/*
================
TestFlagBotHeadsForAFlagItMayTake

From every gate of every Flag world, a bot carrying nothing heads for
a pole that flies a flag at the start (the white centre's; the sides'
poles stand empty), and a carrier for its own side's empty pole. Once
it sees a pole in the other shape, it heads elsewhere.
================
*/
func TestFlagBotHeadsForAFlagItMayTake(t *testing.T) {
	worlds := 0
	for _, world := range battlearena.Worlds {
		if world.Rule != battlearena.RuleFlag {
			continue
		}
		worlds++
		poles := battlearena.PolesFor(world)
		flying := make([]bool, len(poles))
		for index, pole := range poles {
			flying[index] = pole.Flying
		}
		for side, gate := range world.Gates {
			from := botPos{Region: gate.RegionID, X: gate.X, Y: gate.Y, Z: gate.Z}
			takeOwners := []int{1 - side, battlearena.PoleOwnerNeutral}
			spot, ok := nearestPolePlace(poles, flying, from, takeOwners, true)
			if !ok {
				t.Fatalf("%s side %d: no flag to head for", world.CodeName, side)
			}
			if pole := poleAt(poles, spot); pole == nil || !pole.Flying || pole.Owner == side {
				t.Fatalf("%s side %d heads for %+v, which flies no flag it may take", world.CodeName, side, pole)
			}
			own, ok := nearestPolePlace(poles, flying, from, []int{side}, false)
			if pole := poleAt(poles, own); !ok || pole.Owner != side || pole.Flying {
				t.Fatalf("%s side %d carries to %+v, not its own empty pole", world.CodeName, side, pole)
			}

			// The centre pole seen empty (its flag taken) is no longer a
			// place to go; the other side's pole seen flying is.
			seen := append([]bool(nil), flying...)
			centre := poleAt(poles, spot)
			notePoleShapes(poles, seen, []botObject{{Codename: battlearena.PoleCodename(centre.Owner, false), Pos: spot}})
			enemy := -1
			for index, pole := range poles {
				if pole.Owner == 1-side {
					enemy = index
					notePoleShapes(poles, seen, []botObject{{Codename: battlearena.PoleCodename(pole.Owner, true), Pos: polePlace(pole)}})
					break
				}
			}
			next, ok := nearestPolePlace(poles, seen, from, takeOwners, true)
			if !ok || next == spot {
				t.Fatalf("%s side %d still heads for %+v after seeing it empty", world.CodeName, side, spot)
			}
			if pole := poleAt(poles, next); pole.Owner == battlearena.PoleOwnerNeutral && !seen[enemy] {
				t.Fatalf("%s side %d: the enemy pole was not noted flying", world.CodeName, side)
			}
		}
	}
	if worlds == 0 {
		t.Fatal("no Flag world")
	}
}

/*
================
poleAt
================
*/
func poleAt(poles []battlearena.PoleSpot, spot botPos) *battlearena.PoleSpot {
	for index := range poles {
		if polePlace(poles[index]) == spot {
			return &poles[index]
		}
	}
	return nil
}

/*
================
TestProbeStepsAgainUntilAcknowledged

A step sent while the scene loads is refused and answered by nothing:
the probe steps again and places the bot from the step that is
acknowledged.
================
*/
func TestProbeStepsAgainUntilAcknowledged(t *testing.T) {
	const gid = 7
	place := botPos{Region: 23088, X: 780, Y: 0, Z: 945}
	b := &arenaBot{world: newBotWorld(), probeEvery: 5 * time.Millisecond, changed: make(chan struct{}, 1)}
	b.world.setSelf(gid, nil)
	steps := 0
	var moved []transport.Frame
	b.sendFrame = func(frame transport.Frame) error {
		if frame.Opcode != opMovementRequest {
			return nil
		}
		if string(frame.Payload) == string(encodeAngularStep(0)) {
			steps++
			if steps == 3 {
				b.world.setSelf(0, &place)
			}
			return nil
		}
		moved = append(moved, frame)
		return nil
	}
	if err := b.probePosition(context.Background()); err != nil {
		t.Fatalf("probe: %v after %d steps", err, steps)
	}
	if steps != 3 || len(moved) != 1 || b.selfPos() != place {
		t.Fatalf("steps %d, moves %d, place %+v; want 3 steps, one stop click at %+v", steps, len(moved), b.selfPos(), place)
	}
}

/*
================
TestBotEnteringFallenRevivesFirst

A character that logged out dead enters with hp 0 and moves nowhere:
the bot asks for the rebirth before anything else, and places itself
once revived.
================
*/
func TestBotEnteringFallenRevivesFirst(t *testing.T) {
	const gid = 9
	place := botPos{Region: 23088, X: 780, Y: 862, Z: 945}
	b := &arenaBot{world: newBotWorld(), probeEvery: 5 * time.Millisecond, changed: make(chan struct{}, 1), ready: make(chan struct{}, 1)}
	if _, err := b.loadReferences([]byte(`{"v":1,"bootstrap":{"character":{"name":"Arena04","hp":0}}}`)); err != nil {
		t.Fatal(err)
	}
	b.world.setSelf(gid, nil)
	var order []uint16
	b.sendFrame = func(frame transport.Frame) error {
		order = append(order, frame.Opcode)
		switch {
		case frame.Opcode == wire.OpLocalRebirthRequest:
			b.world.applyLife(gid, false)
		case frame.Opcode == opMovementRequest && string(frame.Payload) == string(encodeAngularStep(0)):
			if _, _, dead := b.world.self(); !dead {
				b.world.setSelf(0, &place)
			}
		}
		return nil
	}
	if err := b.reviveOnEntry(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(order) < 2 || order[0] != wire.OpLocalRebirthRequest || b.selfPos() != place {
		t.Fatalf("sent %X, placed at %+v; want the rebirth first, then a place at %+v", order, b.selfPos(), place)
	}

	// An alive entry sends nothing.
	alive := &arenaBot{world: newBotWorld(), changed: make(chan struct{}, 1), ready: make(chan struct{}, 1)}
	if _, err := alive.loadReferences([]byte(`{"v":1,"bootstrap":{"character":{"name":"Arena03","hp":27391}}}`)); err != nil {
		t.Fatal(err)
	}
	alive.sendFrame = func(frame transport.Frame) error { t.Fatalf("an alive entry sent %X", frame.Opcode); return nil }
	if err := alive.reviveOnEntry(context.Background()); err != nil {
		t.Fatal(err)
	}
}
