/*
===========================================================================

wiring_servermission_test.go - the Server Mission Engine on the real
authority store, with the switch off and on

Off: nothing is installed, /MISSION answers off, a division that never
ran the engine is not written, and one that did is marked for the next
enabled boot's reset. On: the engine runs a test file, its notices leave
on the mission notice channel, /MISSION drives it, and a restart (a new
engine on the reopened store) resumes the same mission.

===========================================================================
*/
package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"opensro.online/server/internal/config"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/servermission/alchemychallenge"
	"opensro.online/server/internal/game/servermission/blacksmithblessing"
	"opensro.online/server/internal/game/servermission/enragedhunt"
	"opensro.online/server/internal/game/servermission/pvpchampionship"
	"opensro.online/server/internal/game/servermission/tradefestival"
	"opensro.online/server/internal/game/servermission/treasurerush"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	testMissionDivision = "test"
	// testMissionFile is a file of the test kinds only.
	testMissionFile = `{"missions":[{"id":"m1","kind":"test-counter","name":"Test Mission","target":2}],
		"events":[{"id":"e1","kind":"test-timer","name":"Test Event","params":{"durationSeconds":60}}]}`
	// testMissionStart is the first tick (2026-12-11 00:00 UTC).
	testMissionStart = int64(1_765_411_200_000)
	// notificationOpcode is wire.NotificationFrame's.
	notificationOpcode = 0x3667
)

/*
================
openMissionStore
================
*/
func openMissionStore(t *testing.T, dir string) *store.Store {
	t.Helper()
	authority, err := store.Open(dir, store.Options{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(authority.Close)
	return authority
}

/*
================
TestServerMissionsOff
================
*/
func TestServerMissionsOff(t *testing.T) {
	t.Setenv(servermission.EnvEnabled, "off")
	authority := openMissionStore(t, t.TempDir())
	items := &action.Runtime{}
	missions := openServerMissions(testMissionDivision, authority, items, serverMissionWorlds{})
	if rule := missions.publicRule(); rule.On || rule.Flag != servermission.EnvEnabled {
		t.Fatalf("disabled engine advertised to the guide: %+v", rule)
	}
	if missions != nil || len(serverMissionHooks(missions)) != 0 || items.ReinforceObserver != nil || items.PvpMatchObserver != nil || items.TradeDeliveryObserver != nil ||
		items.ReinforceEvent != nil {
		t.Fatal("the engine or an observer was installed with the switch off")
	}
	if got := authority.ServerMissions(testMissionDivision); got.State.Enabled || got.State.Revision != 0 {
		t.Fatalf("a never-run division was written: %+v", got.State)
	}
	if reply, ok := (gmLaneOwner{}).ServerMissionGM(testMissionDivision, "Gm", "status"); ok || !strings.Contains(reply, "off") {
		t.Fatalf("/MISSION with the switch off = %q, %v", reply, ok)
	}
	if err := authority.SaveServerMissionState(testMissionDivision, domain.ServerMissionState{Enabled: true, Generation: 1}); err != nil {
		t.Fatal(err)
	}
	openServerMissions(testMissionDivision, authority, items, serverMissionWorlds{})
	if got := authority.ServerMissions(testMissionDivision); got.State.Enabled {
		t.Fatal("a division that ran the engine was not marked disabled")
	}
}

/*
================
TestServerMissionsOn
================
*/
func TestServerMissionsOn(t *testing.T) {
	file := filepath.Join(t.TempDir(), "servermissions.json")
	if err := os.WriteFile(file, []byte(testMissionFile), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(servermission.EnvEnabled, "on")
	t.Setenv(servermission.EnvFile, file)
	dir := t.TempDir()
	authority := openMissionStore(t, dir)
	items := &action.Runtime{}
	missions := openServerMissions(testMissionDivision, authority, items, serverMissionWorlds{})
	if rule := missions.publicRule(); !rule.On || rule.Flag != servermission.EnvEnabled || rule.Now == rule.Native {
		t.Fatalf("configured missions missing from guide: %+v", rule)
	}
	if items.ReinforceObserver == nil || items.PvpMatchObserver == nil || items.TradeDeliveryObserver == nil || items.ReinforceEvent == nil {
		t.Fatal("an observer was not installed with the switch on")
	}
	hooks := serverMissionHooks(missions)
	if len(hooks) != 1 || hooks[0].Name != serverMissionHookName {
		t.Fatalf("hooks = %+v", hooks)
	}
	frames := hooks[0].Hook(testMissionStart)
	notices, syncs := missionFramesByOpcode(frames, notificationOpcode), missionFramesByOpcode(frames, wire.OpServerMission)
	if len(notices) != 1 || notices[0].Payload[0] != wire.MissionNoticeChannel || len(syncs) != 1 ||
		!strings.Contains(string(syncs[0].Payload), `"kind":"state"`) {
		t.Fatalf("the mission start frames = %+v", frames)
	}
	owner := gmLaneOwner{missions: missions}
	if _, ok := owner.ServerMissionGM("elsewhere", "Gm", "status"); ok {
		t.Fatal("another division's /MISSION was answered")
	}
	reply, ok := owner.ServerMissionGM(testMissionDivision, "Gm", "status")
	if !ok || !strings.Contains(reply, "mission 1 m1 active 0/2") {
		t.Fatalf("status = %q, %v", reply, ok)
	}
	if _, err := authority.AppendServerMissionContribution(testMissionDivision, domain.ServerMissionContribution{
		Instance: 1, Kind: servermission.KindTestCounter, Key: "a", Amount: 1, AtMs: testMissionStart + 1}); err != nil {
		t.Fatal(err)
	}
	hooks[0].Hook(testMissionStart + 1000)
	authority.Close()

	reopened := openMissionStore(t, dir)
	restarted := openServerMissions(testMissionDivision, reopened, nil, serverMissionWorlds{})
	frames = serverMissionHooks(restarted)[0].Hook(testMissionStart + 2000)
	if notices := missionFramesByOpcode(frames, notificationOpcode); len(notices) != 0 {
		t.Fatalf("a restart sent %d notice(s)", len(notices))
	}
	m := reopened.ServerMissions(testMissionDivision).State.Mission
	if m == nil || m.Instance != 1 || m.Progress != 1 {
		t.Fatalf("after the restart: %+v", m)
	}
}

// serverMissionEnragedLocalTestFile is the Enraged Unique Hunt's in-game
// test file: a one-step test mission (/mission complete or progress 1),
// a one-minute cooldown and preparation, and a short hunt of the field
// uniques. A shard runs it only when SRO_SERVER_MISSIONS_FILE names it.
const serverMissionEnragedLocalTestFile = "config/servermissions/servermissions.enraged-local-test.json"

// huntFieldUniques are the native field uniques of Jangan, Donwhang,
// Hotan, Samarkand and Constantinople (owner, 2026-12-13); the hunts now
// draw their points in the fields' hunting grounds (2026-12-21).
var huntFieldUniques = []string{"MOB_CH_TIGERWOMAN", "MOB_OA_URUCHI", "MOB_KK_ISYUTARU", "MOB_TK_BONELORD",
	"MOB_RM_TAHOMET", "MOB_EU_KERBEROS", "MOB_AM_IVY"}

// localTestPool is the hunt's pool: the field uniques and Qin-Shi's four
// guardians, placed in the five fields' hunting grounds. Roc, the tomb's White
// Snake and its Flame Master are left out (owner, 2026-12-13).
var localTestPool = append(slices.Clone(huntFieldUniques),
	"MOB_TQ_NORTHGUARDIAN", "MOB_TQ_SOUTHGUARDIAN", "MOB_TQ_WESTGUARDIAN", "MOB_TQ_EASTGUARDIAN")

/*
================
TestServerMissionsLocalTestFile

The Enraged local test file loads, with the development file's scaling
(one boot builds one set of references), a one-step test mission, a
one-minute cooldown and preparation, and the field uniques' hunt.
================
*/
func TestServerMissionsEnragedLocalTestFile(t *testing.T) {
	root, err := config.FindModuleRoot()
	if err != nil {
		t.Fatal(err)
	}
	local, err := os.ReadFile(filepath.Join(root, serverMissionEnragedLocalTestFile))
	if err != nil {
		t.Fatal(err)
	}
	dev, err := os.ReadFile(filepath.Join(root, serverMissionDevFile))
	if err != nil {
		t.Fatal(err)
	}
	scaling, err := enragedhunt.BootScaling(local)
	devScaling, devErr := enragedhunt.BootScaling(dev)
	if err != nil || devErr != nil || scaling == nil || !reflect.DeepEqual(scaling, devScaling) {
		t.Fatalf("local test scaling = %+v (%v), development %+v (%v)", scaling, err, devScaling, devErr)
	}
	parsed, err := servermission.ParseConfig(local, serverMissionHandlers(serverMissionWorlds{enraged: devEnragedWorld{scaling: scaling}}, blacksmithblessing.NewBoard()))
	if err != nil {
		t.Fatal(err)
	}
	if parsed.CooldownMinutes != 1 || len(parsed.Missions) != 1 || parsed.Missions[0].Target != 1 || len(parsed.Events) != 1 ||
		parsed.Events[0].Kind != enragedhunt.Kind || serverMissionEnragedLocalTestFile == servermission.DefaultFile {
		t.Fatalf("local test file = %+v", parsed)
	}
	checkLocalTestHunt(t, parsed.Events[0].Params)
}

/*
================
checkLocalTestHunt

The local test's hunt is the nominal one, shortened: the owner's
schedule (four uniques two minutes apart), a 15 minute lifetime,
the field uniques and Qin-Shi's guardians as pools, placed in the five
fields' hunting grounds. Every one of them summons,
so the raised summons (F40.1) show in a local run.
================
*/
func checkLocalTestHunt(t *testing.T, raw json.RawMessage) {
	t.Helper()
	var params enragedhunt.Params
	if err := json.Unmarshal(raw, &params); err != nil {
		t.Fatal(err)
	}
	if !ownersSchedule(params) || params.LifetimeMinutes != 15 {
		t.Fatalf("local test schedule = %+v, waves %+v, lifetime %d", params.Schedule, params.Waves, params.LifetimeMinutes)
	}
	if !slices.Equal(params.StrPool, localTestPool) || !slices.Equal(params.IntPool, localTestPool) ||
		params.HuntingGrounds == nil || !slices.Equal(params.HuntingGrounds.Fields, shippedHuntingFields) {
		t.Fatalf("local test pools = %v / %v, grounds %+v, want %v", params.StrPool, params.IntPool, params.HuntingGrounds, localTestPool)
	}
	for _, codename := range append(append([]string(nil), params.StrPool...), params.IntPool...) {
		if monster.UniqueSummonPolicy(codename) == monster.NoSummonPolicy {
			t.Fatalf("the local test pools %s, which never summons", codename)
		}
	}
}

/*
================
ownersSchedule

The owner's schedule (Phase 4 review, 2026-12-22): four uniques, one
every two minutes, and no waves.
================
*/
func ownersSchedule(params enragedhunt.Params) bool {
	return len(params.Waves) == 0 && params.Schedule != nil && *params.Schedule == (enragedhunt.ScheduleParams{Spawns: 4, EveryMinutes: 2})
}

/*
================
checkDevelopmentHunt

The development hunt is the owner's (Phase 4 review, 2026-12-22): four
uniques two minutes apart, STR and INT in turn, each alive two hours,
the field uniques and Qin-Shi's guardians as pools, placed in the five
fields' hunting grounds (2026-12-21).
================
*/
func checkDevelopmentHunt(t *testing.T, events []servermission.EventDef) {
	t.Helper()
	for _, event := range events {
		if event.Kind != enragedhunt.Kind {
			continue
		}
		var params enragedhunt.Params
		if err := json.Unmarshal(event.Params, &params); err != nil {
			t.Fatal(err)
		}
		if !ownersSchedule(params) || params.LifetimeMinutes != 120 ||
			!slices.Equal(params.StrPool, localTestPool) || !slices.Equal(params.IntPool, localTestPool) ||
			params.HuntingGrounds == nil || !slices.Equal(params.HuntingGrounds.Fields, shippedHuntingFields) {
			t.Fatalf("development hunt = %+v", params)
		}
		return
	}
	t.Fatal("the development file has no Enraged Unique Hunt")
}

/*
================
missionFramesByOpcode

The frames of out with opcode, every division's, in order.
================
*/
func missionFramesByOpcode(out []simulation.DivisionFrames, opcode uint16) []simulation.Frame {
	var frames []simulation.Frame
	for _, division := range out {
		if division.DivisionID != testMissionDivision {
			continue
		}
		for _, frame := range division.Frames {
			if frame.Opcode == opcode {
				frames = append(frames, frame)
			}
		}
	}
	return frames
}

/*
================
TestServerMissionSyncPacing

A state sync leaves at the next flush and drops a waiting count; counts
leave at most once a second, the latest one.
================
*/
func TestServerMissionSyncPacing(t *testing.T) {
	m := &serverMissions{division: testMissionDivision}
	progress := func(n byte) servermission.Sync {
		return servermission.Sync{Division: testMissionDivision, Progress: true, Payload: []byte{n}}
	}
	m.queueSync(progress(1))
	if out := m.flush(5000); len(out) != 1 || out[0].Frames[0].Payload[0] != 1 {
		t.Fatalf("first count = %+v", out)
	}
	m.queueSync(progress(2))
	m.queueSync(progress(3))
	if out := m.flush(5500); len(out) != 0 {
		t.Fatalf("a count left within the second: %+v", out)
	}
	if out := m.flush(6000); len(out) != 1 || out[0].Frames[0].Payload[0] != 3 {
		t.Fatalf("the latest count = %+v", out)
	}
	m.queueSync(progress(4))
	m.queueSync(servermission.Sync{Division: testMissionDivision, Payload: []byte{9}})
	out := m.flush(6100)
	if len(out) != 1 || out[0].Frames[0].Opcode != wire.OpServerMission || out[0].Frames[0].Payload[0] != 9 {
		t.Fatalf("state sync = %+v", out)
	}
	if out := m.flush(8000); len(out) != 0 {
		t.Fatalf("the replaced count still left: %+v", out)
	}
}

const (
	// serverMissionPvpLocalTestFile is the PvP Championship's in-game test
	// file: two matches, a one-minute preparation and cooldown, the short
	// test event. A shard runs it only when SRO_SERVER_MISSIONS_FILE
	// names it.
	serverMissionPvpLocalTestFile = "config/servermissions/servermissions.pvp-local-test.json"
	// pvpChampionshipTarget and pvpLocalTestTarget are the nominal and
	// the local test file's match counts.
	pvpChampionshipTarget = 50
	pvpLocalTestTarget    = 2
	// serverMissionTradeLocalTestFile is the Trade Festival's in-game test
	// file: two 5-star deliveries, a one-minute preparation and cooldown,
	// the short test event. A shard runs it only when
	// SRO_SERVER_MISSIONS_FILE names it.
	serverMissionTradeLocalTestFile = "config/servermissions/servermissions.trade-local-test.json"
	// tradeFestivalTarget and tradeLocalTestTarget are the nominal and the
	// local test file's delivery counts; tradeFestivalStars both files'
	// required stars.
	tradeFestivalTarget  = 20
	tradeLocalTestTarget = 2
	tradeFestivalStars   = 5
)

/*
================
TestServerMissionsTradeLocalTestFile

The local test file loads with the shard's kinds: the Trade Festival of
two 5-star deliveries, one-minute preparation and cooldown; never the
default.
================
*/
func TestServerMissionsTradeLocalTestFile(t *testing.T) {
	root, err := config.FindModuleRoot()
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(root, serverMissionTradeLocalTestFile))
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := servermission.ParseConfig(data, serverMissionHandlers(serverMissionWorlds{}, blacksmithblessing.NewBoard()))
	if err != nil {
		t.Fatal(err)
	}
	if len(parsed.Missions) != 1 || parsed.Missions[0].Kind != tradefestival.Kind || parsed.Missions[0].Target != tradeLocalTestTarget ||
		missionStars(t, parsed.Missions[0]) != tradeFestivalStars {
		t.Fatalf("local test missions = %+v", parsed.Missions)
	}
	if parsed.CooldownMinutes != 1 || len(parsed.Events) != 1 ||
		parsed.Events[0].PreparationMinutes == nil || *parsed.Events[0].PreparationMinutes != 1 || serverMissionTradeLocalTestFile == servermission.DefaultFile {
		t.Fatalf("local test file = %+v", parsed)
	}
}

/*
================
missionStars

A trade-delivery mission's params.stars.
================
*/
func missionStars(t *testing.T, mission servermission.MissionDef) int {
	t.Helper()
	var params tradefestival.Params
	if err := servermission.DecodeStrict(mission.Params, &params); err != nil {
		t.Fatal(err)
	}
	return params.Stars
}

/*
================
TestServerMissionsPvpLocalTestFile

The local test file loads with the shard's kinds: PvP Championship of
two matches, one-minute preparation and cooldown; never the default.
================
*/
func TestServerMissionsPvpLocalTestFile(t *testing.T) {
	root, err := config.FindModuleRoot()
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(root, serverMissionPvpLocalTestFile))
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := servermission.ParseConfig(data, serverMissionHandlers(serverMissionWorlds{}, blacksmithblessing.NewBoard()))
	if err != nil {
		t.Fatal(err)
	}
	if len(parsed.Missions) != 1 || parsed.Missions[0].Kind != pvpchampionship.Kind || parsed.Missions[0].Target != pvpLocalTestTarget {
		t.Fatalf("local test missions = %+v", parsed.Missions)
	}
	if parsed.CooldownMinutes != 1 || len(parsed.Events) != 1 ||
		parsed.Events[0].PreparationMinutes == nil || *parsed.Events[0].PreparationMinutes != 1 || serverMissionPvpLocalTestFile == servermission.DefaultFile {
		t.Fatalf("local test file = %+v", parsed)
	}
}

/*
================
TestServerMissionsPvpKindFollowsTheQueue

The registry's PvP kind is available only with SRO_PVP_QUEUE on.
================
*/
func TestServerMissionsPvpKindFollowsTheQueue(t *testing.T) {
	for value, want := range map[string]bool{"on": true, "": false, "off": false} {
		t.Setenv(action.EnvPvpQueue, value)
		mission, ok := serverMissionHandlers(serverMissionWorlds{}, blacksmithblessing.NewBoard()).Missions[pvpchampionship.Kind].(pvpchampionship.Mission)
		if !ok || mission.Available() != want {
			t.Fatalf("SRO_PVP_QUEUE=%q: %+v registered %v, want available %v", value, mission, ok, want)
		}
	}
}

/*
================
TestServerMissionsLocalTestFile

The local test file loads: Legendary Blacksmith for one item to +3, a
one-minute cooldown and preparation, and a short test event.
================
*/
func TestServerMissionsLocalTestFile(t *testing.T) {
	root, err := config.FindModuleRoot()
	if err != nil {
		t.Fatal(err)
	}
	local, err := os.ReadFile(filepath.Join(root, serverMissionLocalTestFile))
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := servermission.ParseConfig(local, serverMissionHandlers(serverMissionWorlds{}, blacksmithblessing.NewBoard()))
	if err != nil {
		t.Fatal(err)
	}
	if parsed.CooldownMinutes != 1 || len(parsed.Missions) != 1 || len(parsed.Events) != 1 ||
		parsed.Events[0].PreparationMinutes == nil || *parsed.Events[0].PreparationMinutes != 1 || serverMissionLocalTestFile == servermission.DefaultFile {
		t.Fatalf("local test file = %+v", parsed)
	}
	if mission := parsed.Missions[0]; mission.ID != "legendary-blacksmith" || mission.Kind != alchemychallenge.Kind ||
		mission.Target != 1 || missionTargetPlus(t, mission) != 3 {
		t.Fatalf("local test mission = %+v", mission)
	}
}

/*
================
missionTargetPlus

An alchemy-success mission's params.targetPlus.
================
*/
func missionTargetPlus(t *testing.T, mission servermission.MissionDef) int {
	t.Helper()
	var params alchemychallenge.Params
	if err := servermission.DecodeStrict(mission.Params, &params); err != nil {
		t.Fatal(err)
	}
	return params.TargetPlus
}

/*
================
TestServerMissionsDevelopmentFile

The development file loads with the shard's kinds and runs the nominal
Legendary Blacksmith (20 distinct items to +9 or higher in the engine's mission
day), the nominal PvP Championship and Trade Festival (20 5-star
deliveries) with the test events and the Enraged Unique Hunt. It is never the default: a shard that
turns the switch on without naming a file does not run it, and a default
file, once one ships, names no test kind.
================
*/
func TestServerMissionsDevelopmentFile(t *testing.T) {
	root, err := config.FindModuleRoot()
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(root, serverMissionDevFile))
	if err != nil {
		t.Fatal(err)
	}
	scaling, err := enragedhunt.BootScaling(data)
	if err != nil || scaling == nil {
		t.Fatalf("development file scaling = %v, %v", scaling, err)
	}
	parsed, err := servermission.ParseConfig(data, serverMissionHandlers(serverMissionWorlds{enraged: devEnragedWorld{scaling: scaling}, treasure: devTreasureWorldOf(t, data)}, blacksmithblessing.NewBoard()))
	if err != nil {
		t.Fatal(err)
	}
	if len(parsed.Missions) != 3 || len(parsed.Events) != 5 {
		t.Fatalf("development file = %+v", parsed)
	}
	if mission := parsed.Missions[0]; mission.ID != "legendary-blacksmith" || mission.Kind != alchemychallenge.Kind ||
		mission.Target != 20 || missionTargetPlus(t, mission) != 9 {
		t.Fatalf("development mission = %+v", mission)
	}
	if pvp := parsed.Missions[1]; pvp.ID != "pvp-championship" || pvp.Kind != pvpchampionship.Kind || pvp.Name != "PvP Championship" || pvp.Target != pvpChampionshipTarget {
		t.Fatalf("development file's PvP Championship = %+v", pvp)
	}
	if trade := parsed.Missions[2]; trade.ID != "trade-festival" || trade.Kind != tradefestival.Kind || trade.Name != "Trade Festival" ||
		trade.Target != tradeFestivalTarget || missionStars(t, trade) != tradeFestivalStars {
		t.Fatalf("development file's Trade Festival = %+v", trade)
	}
	checkDevelopmentHunt(t, parsed.Events)
	checkDevelopmentBlessing(t, parsed.Events)
	if serverMissionDevFile == servermission.DefaultFile {
		t.Fatal("the development file is the default file")
	}
	data, err = os.ReadFile(filepath.Join(root, servermission.DefaultFile))
	if os.IsNotExist(err) {
		return
	}
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), `"test-`) {
		t.Fatalf("the default file %s names a test kind", servermission.DefaultFile)
	}
}

/*
================
TestServerMissionsDefaultFile

The shipped default file is the one a shard runs when it turns the
switch on without naming a file (the live profile). It loads with the
shard's kinds and holds the development file's nominal missions and
reward events, without its test events.
================
*/
func TestServerMissionsDefaultFile(t *testing.T) {
	// Nomad runs the binary without the source tree or config directory.
	t.Chdir(t.TempDir())
	t.Setenv(servermission.EnvFile, "")
	data, err := servermission.ReadConfigFile()
	if err != nil {
		t.Fatal(err)
	}
	scaling, err := enragedhunt.BootScaling(data)
	if err != nil || scaling == nil {
		t.Fatalf("default file scaling = %v, %v", scaling, err)
	}
	parsed, err := servermission.ParseConfig(data, serverMissionHandlers(serverMissionWorlds{enraged: devEnragedWorld{scaling: scaling}, treasure: devTreasureWorldOf(t, data)}, blacksmithblessing.NewBoard()))
	if err != nil {
		t.Fatal(err)
	}
	missions := []string{alchemychallenge.Kind, pvpchampionship.Kind, tradefestival.Kind}
	events := []string{blacksmithblessing.Kind, enragedhunt.Kind, treasurerush.Kind}
	if len(parsed.Missions) != len(missions) || len(parsed.Events) != len(events) {
		t.Fatalf("default file = %+v", parsed)
	}
	for i, kind := range missions {
		if parsed.Missions[i].Kind != kind {
			t.Fatalf("default mission %d = %+v, want kind %s", i, parsed.Missions[i], kind)
		}
	}
	for i, kind := range events {
		if parsed.Events[i].Kind != kind {
			t.Fatalf("default event %d = %+v, want kind %s", i, parsed.Events[i], kind)
		}
	}
	checkTreasureMapZone(t, treasureParamsOf(t, parsed.Events))
	checkDevelopmentHunt(t, parsed.Events)
	checkDevelopmentBlessing(t, parsed.Events)
}

/*
================
TestServerMissionSyncAtEntryAndReentry

On, the state sync rides every login and every re-entered scene (a
teleport: a sync sent while its scene loaded never reached the client),
for the engine's division only; the reentry sync carries the latest
revision. Off, neither hook is installed: the client never hears of the
engine.
================
*/
func TestServerMissionSyncAtEntryAndReentry(t *testing.T) {
	off := &gameplayPlane{items: &action.Runtime{}, deps: &enterworld.Deps{}}
	off.wireServerMissionEntry()
	if off.deps.EntryEventFrames != nil || off.deps.SceneReentryFrames != nil {
		t.Fatal("the engine's syncs were wired with the switch off")
	}

	file := filepath.Join(t.TempDir(), "servermissions.json")
	if err := os.WriteFile(file, []byte(testMissionFile), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(servermission.EnvEnabled, "on")
	t.Setenv(servermission.EnvFile, file)
	missions := openServerMissions(testMissionDivision, openMissionStore(t, t.TempDir()), nil, serverMissionWorlds{})
	clock := func() time.Time { return time.UnixMilli(testMissionStart + 1000) }
	game := &gameplayPlane{items: &action.Runtime{Now: clock}, deps: &enterworld.Deps{}, serverMissions: missions}
	game.wireServerMissionEntry()
	serverMissionHooks(missions)[0].Hook(testMissionStart)

	entry := game.deps.EntryEventFrames(testMissionDivision, nil)
	if len(entry) != 1 || entry[0].NativeOpcode != wire.OpServerMission ||
		!strings.Contains(string(entry[0].Payload), `"kind":"state"`) {
		t.Fatalf("login frames = %+v", entry)
	}
	reentry := game.deps.SceneReentryFrames(testMissionDivision, nil)
	if len(reentry) != 1 || reentry[0].Opcode != wire.OpServerMission ||
		!strings.Contains(string(reentry[0].Payload), `"revision":`) {
		t.Fatalf("reentry frames = %+v", reentry)
	}
	if len(game.deps.EntryEventFrames("elsewhere", nil)) != 0 || len(game.deps.SceneReentryFrames("elsewhere", nil)) != 0 {
		t.Fatal("another division got the engine's state")
	}
}

/*
================
devEnragedWorld

A world whose boot built every Enraged variant with the file's own
scaling, each base its own unique: the development file's hunt must
load on a shard whose boot read that file.
================
*/
type devEnragedWorld struct {
	enragedhunt.World
	scaling *monster.EnragedScaling
}

/*
================
devEnragedWorld.Variant
================
*/
func (w devEnragedWorld) Variant(base, _ string) (enragedhunt.Variant, bool) {
	return enragedhunt.Variant{RefObjID: 1, Name: base}, true
}

/*
================
devEnragedWorld.BootScaling
================
*/
func (w devEnragedWorld) BootScaling() *monster.EnragedScaling { return w.scaling }

/*
================
devEnragedWorld.SpawnPoints

Every base stands somewhere on the shard's open world.
================
*/
func (w devEnragedWorld) SpawnPoints(string) int { return 1 }

/*
================
devEnragedWorld.CheckItem

The shipped items are checked against the game data on their own
(TestEnragedRewardFilesNameShippedData).
================
*/
func (w devEnragedWorld) CheckItem(string, int) error { return nil }

/*
================
devEnragedWorld.FieldKnown / HuntingGrounds

Every field is known and holds grounds.
================
*/
func (w devEnragedWorld) FieldKnown(string) bool { return true }

func (w devEnragedWorld) HuntingGrounds(fields []string) int { return len(fields) }

/*
================
TestShippedPanelCopy

The default and development files give every mission a counter unit
and write each description as short bullet lines (one per line break,
at most panelBulletsMax of panelBulletRunesMax runes) for the panel.
================
*/
func TestShippedPanelCopy(t *testing.T) {
	const panelBulletsMax, panelBulletRunesMax = 4, 80
	root, err := config.FindModuleRoot()
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{servermission.DefaultFile, serverMissionDevFile} {
		data, err := os.ReadFile(filepath.Join(root, name))
		if err != nil {
			t.Fatal(err)
		}
		var file servermission.Config
		if err := json.Unmarshal(data, &file); err != nil {
			t.Fatal(err)
		}
		descriptions := map[string]string{}
		for _, m := range file.Missions {
			if m.Unit == "" {
				t.Errorf("%s: mission %s has no unit", name, m.ID)
			}
			descriptions[m.ID] = m.Description
		}
		for _, e := range file.Events {
			descriptions[e.ID] = e.Description
		}
		for id, text := range descriptions {
			lines := strings.Split(text, "\n")
			if len(lines) > panelBulletsMax || slices.ContainsFunc(lines, func(line string) bool {
				return utf8.RuneCountInString(line) > panelBulletRunesMax
			}) {
				t.Errorf("%s: %s description is not short bullet lines: %q", name, id, text)
			}
		}
	}
}

/*
================
TestShippedEnragedHuntsUseHuntingGrounds

Every shipped, dev and local-test Enraged hunt draws in the five
fields' hunting grounds, never on the field uniques' spawn points
(owner, 2026-12-21).
================
*/
func TestShippedEnragedHuntsUseHuntingGrounds(t *testing.T) {
	root, err := config.FindModuleRoot()
	if err != nil {
		t.Fatal(err)
	}
	files := []string{servermission.DefaultFile, serverMissionDevFile, "config/servermissions/servermissions.enraged-local-test.json"}
	for _, name := range files {
		data, err := os.ReadFile(filepath.Join(root, name))
		if err != nil {
			t.Fatal(err)
		}
		var file servermission.Config
		if err := json.Unmarshal(data, &file); err != nil {
			t.Fatal(err)
		}
		for _, e := range file.Events {
			if e.Kind != enragedhunt.Kind {
				continue
			}
			var params enragedhunt.Params
			if err := json.Unmarshal(e.Params, &params); err != nil {
				t.Fatal(err)
			}
			if params.HuntingGrounds == nil || !slices.Equal(params.HuntingGrounds.Fields, shippedHuntingFields) ||
				len(params.SpawnPoints) != 0 {
				t.Errorf("%s: %s draws from %+v and %v", name, e.ID, params.HuntingGrounds, params.SpawnPoints)
			}
		}
	}
}

/*
================
TestServerMissionLogNoticeSkipsTheBanner

A notice presented in the message log alone (an Enraged kill's ranking)
rides the guide channel, never the mission banner; every other notice
keeps the mission channel.
================
*/
func TestServerMissionLogNoticeSkipsTheBanner(t *testing.T) {
	m := &serverMissions{}
	m.queueNotice(servermission.Notice{Division: testMissionDivision, Text: "1. Rebrax's Party — 42.6%", Presentation: servermission.Presentation{Log: true}})
	m.queueNotice(servermission.Notice{Division: testMissionDivision, Text: "Enraged Unique Hunt has ended.", Presentation: servermission.Presentation{Chat: true}})
	if len(m.outbox) != 2 || m.outbox[0].Frames[0].Payload[0] != wire.GuideNoticeChannel || m.outbox[1].Frames[0].Payload[0] != wire.MissionNoticeChannel {
		t.Fatalf("outbox = %+v, want the log line on the guide channel, the other on the mission channel", m.outbox)
	}
}
