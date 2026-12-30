/*
===========================================================================

generalorder_test.go - the General's Order chain and the guardian clock

Exercise QNO_TQ_GENERALORDER_1 and _4 against a catalog the test
stages itself: the shipped questdata/questcontentsdata with the later
client's tomb rows appended, exactly what the build's tomb import
(scripts/content/tomb_quest_tables.py) lays into the variant. Step 1
runs its delivery flow at Kushan; step 4 runs the travel gates in
native order, the once-a-day stamp, the four-guardian sequence on
its native timings, the battle clock's warnings and farewell, the
party wipe, and the East guardian's kill credit.

The doors (invitation, party facts, returns, frame pushes, spawn)
and the programme clock are stubs; definitions, inventory and
completion are the production ones.

===========================================================================
*/
package quest

import (
	"os"
	"path/filepath"
	"testing"
	"unicode/utf16"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/calendar"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const generalOrderTestDivision = "generalorder-test"

// The later client's rows for the chain's four quests, in the shipped
// layout (questdata's 11 columns; questcontentsdata's later 17 cut to
// the v1.150 layout's 13 by the import - the fixture writes the 13).
var generalOrderQuestRows = []string{
	"1\t291\tQNO_TQ_GENERALORDER_1\t98\tdesc\tSN_QNO_TQ_GENERALORDER_1\tSN_PAY_QNO_TQ_GENERALORDER_1\txxx\tSN_PAYCON_QNO_TQ_GENERALORDER_1\tSN_NN_QNO_TQ_GENERALORDER_1\tSN_NC_QNO_TQ_GENERALORDER_1",
	"1\t292\tQNO_TQ_GENERALORDER_2\t98\tdesc\tSN_QNO_TQ_GENERALORDER_2\tSN_PAY_QNO_TQ_GENERALORDER_2\txxx\tSN_PAYCON_QNO_TQ_GENERALORDER_2\tSN_NN_QNO_TQ_GENERALORDER_2\tSN_NC_QNO_TQ_GENERALORDER_2",
	"1\t293\tQNO_TQ_GENERALORDER_3\t99\tdesc\tSN_QNO_TQ_GENERALORDER_3\tSN_PAY_QNO_TQ_GENERALORDER_3\txxx\tSN_PAYCON_QNO_TQ_GENERALORDER_3\tSN_NN_QNO_TQ_GENERALORDER_3\tSN_NC_QNO_TQ_GENERALORDER_3",
	"1\t294\tQNO_TQ_GENERALORDER_4\t99\tdesc\tSN_QNO_TQ_GENERALORDER_4\tSN_PAY_QNO_TQ_GENERALORDER_4\txxx\tSN_PAYCON_QNO_TQ_GENERALORDER_4\tSN_NN_QNO_TQ_GENERALORDER_4\tSN_NC_QNO_TQ_GENERALORDER_4",
}

var generalOrderContentsRows = []string{
	"QNO_TQ_GENERALORDER_1\tname\t3\tQNO_TQ_GENERALORDER_2\t1\tSN_CON_QNO_TQ_GENERALORDER_1_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_GENERALORDER_2\tname\t3\tQNO_TQ_GENERALORDER_3\t1\tSN_CON_QNO_TQ_GENERALORDER_2_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_GENERALORDER_3\tname\t3\tQNO_TQ_GENERALORDER_4\t1\tSN_CON_QNO_TQ_GENERALORDER_3_01\tSN_CON_QNO_TQ_GENERALORDER_3_02\tSN_CON_QNO_TQ_GENERALORDER_3_03\txxx\txxx\txxx\txxx\txxx",
	"QNO_TQ_GENERALORDER_4\tname\t3\txxx\t0\tSN_CON_QNO_TQ_GENERALORDER_4_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
}

/*
================
generalOrderStagedDir

The shipped textdata with the tomb rows appended, in a scratch dir:
what the build's tomb import lays into the variant, staged by hand
so the test runs before any variant build carries the rows. Rows a
built tree already carries are not duplicated (the catalog keeps
the first of a codename).
================
*/
func generalOrderStagedDir(t *testing.T) string {
	t.Helper()
	source := gamedatatest.TextdataDir(t)
	dir := t.TempDir()
	appendRows := func(name string, rows []string) {
		raw, err := os.ReadFile(filepath.Join(source, name))
		if err != nil {
			t.Fatal(err)
		}
		out, err := os.Create(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		defer out.Close()
		if _, err := out.Write(raw); err != nil {
			t.Fatal(err)
		}
		for _, row := range rows {
			encoded, _ := utf16Encode(row + "\r\n")
			if _, err := out.Write(encoded); err != nil {
				t.Fatal(err)
			}
		}
	}
	appendRows("questdata.txt", generalOrderQuestRows)
	appendRows("questcontentsdata.txt", generalOrderContentsRows)
	// The captions a quest ships as text only (Catalog.ContentsTextShipped).
	appendRows("textquest.txt", nil)
	return dir
}

// utf16Encode renders one line as UTF-16LE bytes (the textdata
// encoding; the shipped file's own BOM already stands at its head).
func utf16Encode(text string) ([]byte, error) {
	units := utf16.Encode([]rune(text))
	out := make([]byte, 0, len(units)*2)
	for _, unit := range units {
		out = append(out, byte(unit), byte(unit>>8))
	}
	return out, nil
}

// generalOrderWorld is one fixture: the party door knobs (facts),
// captured door outcomes (invites, pushes, spawns, returns, closes)
// and both clocks.
type generalOrderWorld struct {
	rt       *Runtime
	def1     *Definition
	def4     *Definition
	deps     *enterworld.Deps
	day      *uint16
	nowMs    *int64
	lease    instance.Lease
	division enterworld.StaticCharacterSource
	facts    InstancePartyFacts
	invites  []InstanceInviteCall
	pushed   map[string][]wire.Frame
	spawned  []simulation.QuestMonsterSpawn
	returned []string
	closed   []instance.Lease
}

/*
================
newGeneralOrderWorld

A runtime on the staged catalog with the instanced-world doors
stubbed and a roster of characters in one division.
================
*/
func newGeneralOrderWorld(t *testing.T) *generalOrderWorld {
	t.Helper()
	staged := generalOrderStagedDir(t)
	items := enterworld.NewTextdataItems(gamedatatest.TextdataDir(t))
	defs, err := LoadDefinitions(NewCatalog(staged), items)
	if err != nil {
		t.Fatal(err)
	}
	division := enterworld.StaticCharacterSource{}
	deps := &enterworld.Deps{Items: items, Levels: enterworld.NewTextdataLevels(gamedatatest.TextdataDir(t)), Characters: division}
	rt, err := NewRuntime(deps, defs, progression.NewRuntime(deps).ExperienceUpdater(), progression.NewRuntime(deps).SkillPointsUpdater())
	if err != nil {
		t.Fatal(err)
	}
	rt.PlanInventory = action.NewRuntime(deps, nil).PlanQuestInventory
	rt.InSharingParty = func(*enterworld.Character) bool { return true }
	w := &generalOrderWorld{rt: rt, deps: deps, division: division, pushed: make(map[string][]wire.Frame)}
	w.day = new(uint16)
	*w.day = 10
	w.nowMs = new(int64)
	*w.nowMs = 1_000_000
	w.lease = instance.Lease{ID: instance.Pack(generalOrder4Definition, 2), Generation: 1}
	rt.CalendarNow = func() calendar.Value { return calendar.Value{Day: *w.day} }
	rt.NowMs = func() int64 { return *w.nowMs }
	rt.InstancePartyFacts = func(*enterworld.Character) InstancePartyFacts { return w.facts }
	rt.InstanceInvite = func(_ *enterworld.Character, call InstanceInviteCall) InstanceInviteOutcome {
		w.invites = append(w.invites, call)
		return InstanceInviteOutcome{Opened: true, LeaderIn: true, Lease: w.lease}
	}
	rt.InstanceReturn = func(c *enterworld.Character) bool { w.returned = append(w.returned, c.Name); return true }
	rt.InstanceClose = func(lease instance.Lease) { w.closed = append(w.closed, lease) }
	rt.PushCharacterFrames = func(name string, frames []wire.Frame) { w.pushed[name] = append(w.pushed[name], frames...) }
	rt.SpawnQuestMonster = func(_ *enterworld.Character, request simulation.QuestMonsterSpawn) bool {
		w.spawned = append(w.spawned, request)
		return true
	}
	def1, exists := rt.Defs.ByCodename(generalOrder1QuestCodename)
	if !exists {
		t.Fatal("General's Order 1 is not loaded")
	}
	def4, exists := rt.Defs.ByCodename(generalOrder4QuestCodename)
	if !exists {
		t.Fatal("General's Order 4 is not loaded")
	}
	w.def1, w.def4 = def1, def4
	rt.RegisterGeneralOrder4Programme()
	return w
}

/*
================
generalOrderCharacter

One fixture character standing in one division: level 100, the
chain before the step under test completed.
================
*/
func (w *generalOrderWorld) character(name string, completed ...uint32) *enterworld.Character {
	c := questCharacter()
	c.Name = name
	*c.Level = 100
	experience := int64(0)
	c.Experience = &experience
	c.CompletedQuestIds = append([]uint32(nil), completed...)
	w.division[generalOrderTestDivision] = append(w.division[generalOrderTestDivision], c)
	return c
}

/*
================
generalOrderAccept4

A fixture character that has accepted Removing the Danger (its
step-3 prerequisite completed).
================
*/
func (w *generalOrderWorld) accept4(t *testing.T, name string) *enterworld.Character {
	t.Helper()
	c := w.character(name, 291, 292, 293)
	if _, err := w.rt.StartQuest(c, generalOrder4QuestCodename); err != nil {
		t.Fatal(err)
	}
	return c
}

/*
================
generalOrderEvent

One instance lifecycle event on the fixture layer.
================
*/
func (w *generalOrderWorld) event(kind InstanceEventKind, name string) {
	w.rt.DispatchInstanceEvent(InstanceEvent{Kind: kind, Division: generalOrderTestDivision,
		Definition: generalOrder4Definition, World: w.lease.ID, Name: name})
}

/*
================
generalOrderEnterLayer

The invited party lands: setup, then leader and member inside,
their characters standing in the layer's world.
================
*/
func (w *generalOrderWorld) enterLayer(leader, member *enterworld.Character) {
	w.rt.generalorder4.rememberLease(w.lease, leader.Name)
	packed := uint32(w.lease.ID)
	for _, c := range []*enterworld.Character{leader, member} {
		world := packed
		c.World = &enterworld.CharacterWorld{PackedInstance: &world, InstanceReturn: &domain.InstanceReturnAnchor{}}
	}
	w.event(InstanceEventSetup, "")
	w.event(InstanceEventEnter, leader.Name)
	w.event(InstanceEventEnter, member.Name)
}

/*
================
TestGeneralOrderSpecsLoad

The staged specs: step 1 a delivery at Kushan behind no prerequisite,
step 4 the party kill of the East guardian behind the specced
step 3, each one completion, the advertised rewards on step 4.
================
*/
func TestGeneralOrderSpecsLoad(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newGeneralOrderWorld(t)
	if w.def1.RefID != 291 || w.def1.Level != 98 || len(w.def1.RequiredQuestIDs) != 0 ||
		w.def1.Objective != ObjectiveCollect || w.def1.CollectItemCodename != generalOrder1ItemCodename ||
		w.def1.DeliveryNpcCodename != generalOrder1EndNpcCodename || w.def1.RewardExp != 16000 {
		t.Fatalf("step 1 spec %+v", w.def1)
	}
	if w.def4.RefID != 294 || w.def4.Level != 99 || w.def4.Objective != ObjectiveKill ||
		len(w.def4.KillMonsterCodenames) != 1 || w.def4.KillMonsterCodenames[0] != generalOrder4EastGuardian ||
		w.def4.DivideType != 1 || w.def4.RewardExp != 2200000 || w.def4.RewardSkillExp != 80000 ||
		len(w.def4.RewardItems) != 1 || w.def4.RewardItems[0].ItemCodename != generalOrder4RewardItemCodename ||
		w.def4.RewardItems[0].Count != generalOrder4RewardItemCount {
		t.Fatalf("step 4 spec %+v", w.def4)
	}
	if len(w.def4.RequiredQuestIDs) != 1 || w.def4.RequiredQuestIDs[0] != 293 {
		t.Fatalf("step 4 prerequisite %v, want step 3's row id", w.def4.RequiredQuestIDs)
	}
	if _, loaded := w.rt.Defs.ByCodename("QNO_TQ_GENERALORDER_3"); !loaded {
		t.Fatal("step 3 carries no spec after the field slice")
	}
}

/*
================
TestGeneralOrder1DeliveryFlow

Sonhyeon offers step 1; Kushan's delivery row hands the incense
over; Sonhyeon's completion takes it and pays.
================
*/
func TestGeneralOrder1DeliveryFlow(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newGeneralOrderWorld(t)
	c := w.character("Courier")
	if _, err := w.rt.StartQuest(c, generalOrder1QuestCodename); err != nil {
		t.Fatal(err)
	}
	var delivery *NpcOption
	for i := range w.rt.OptionsForNpc(c, generalOrder1EndNpcCodename) {
		option := w.rt.OptionsForNpc(c, generalOrder1EndNpcCodename)[i]
		if option.Codename == generalOrder1QuestCodename && option.Complete {
			delivery = &option
		}
	}
	if delivery == nil || delivery.PromptSymbol != generalOrder1SymDelivery {
		t.Fatalf("Kushan's options carry no delivery row: %+v", delivery)
	}
	if _, err := w.rt.AdvanceNpcQuest(c, generalOrder1QuestCodename, generalOrder1EndNpcCodename); err != nil {
		t.Fatal(err)
	}
	if captureItemCount(c, generalOrder1ItemCodename) != 1 {
		t.Fatal("the delivery left the courier without the incense")
	}
	if _, err := w.rt.AdvanceNpcQuest(c, generalOrder1QuestCodename, generalOrderNpcCodename); err != nil {
		t.Fatal(err)
	}
	if captureItemCount(c, generalOrder1ItemCodename) != 0 {
		t.Fatal("the completion kept the incense")
	}
	done := false
	for _, id := range c.CompletedQuestIds {
		done = done || id == w.def1.RefID
	}
	if !done {
		t.Fatal("step 1 never completed")
	}
}

/*
================
TestGeneralOrder4TravelGates

Sonhyeon's secret-gate row offered while active; each gate answers
its own line in the native order; a good party opens the layer with
the native lifetime, entered members stamp the day, and the stamp
refuses a second entry until tomorrow.
================
*/
func TestGeneralOrder4TravelGates(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newGeneralOrderWorld(t)
	leader := w.accept4(t, "GateLeader")
	code := generalOrder4TravelPrefix + generalOrder4QuestCodename
	var row *NpcOption
	for i := range w.rt.OptionsForNpc(leader, generalOrderNpcCodename) {
		option := w.rt.OptionsForNpc(leader, generalOrderNpcCodename)[i]
		if option.Codename == code {
			row = &option
		}
	}
	if row == nil || row.TitleSymbol != generalOrder4SymTravelTitle || !row.Complete || row.PromptSymbol != generalOrder4SymTravelAsk {
		t.Fatalf("travel row %+v", row)
	}
	gates := []struct {
		name  string
		facts InstancePartyFacts
		want  string
	}{
		{"no party", InstancePartyFacts{Found: true}, generalOrder4SymNoParty},
		{"not leader", InstancePartyFacts{Found: true, InParty: true}, generalOrder4SymNotLeader},
		{"transport", InstancePartyFacts{Found: true, InParty: true, Leader: true, Transported: true, Shared: true}, generalOrder4SymTransport},
		{"unshared", InstancePartyFacts{Found: true, InParty: true, Leader: true}, generalOrder4SymNoParty},
	}
	for _, gate := range gates {
		w.facts = gate.facts
		if _, err := w.rt.AdvanceNpcQuest(leader, code, generalOrderNpcCodename); refusalSymbol(err) != gate.want {
			t.Fatalf("%s: err %v, want %s", gate.name, err, gate.want)
		}
	}
	if len(w.invites) != 0 {
		t.Fatalf("a refused gate opened a layer: %v", w.invites)
	}
	w.facts = InstancePartyFacts{Found: true, InParty: true, Leader: true, Shared: true}
	if _, err := w.rt.AdvanceNpcQuest(leader, code, generalOrderNpcCodename); err != nil {
		t.Fatal(err)
	}
	if len(w.invites) != 1 || w.invites[0].Definition != generalOrder4Definition ||
		w.invites[0].Entry != generalOrder4EntrySpawn ||
		w.invites[0].DeadlineMs != *w.nowMs+generalOrder4LayerLifetimeMs {
		t.Fatalf("invites %+v", w.invites)
	}
	// Inside and back out the same day: the stamp now refuses.
	member := w.accept4(t, "GateMember")
	w.enterLayer(leader, member)
	w.event(InstanceEventLeave, leader.Name)
	w.event(InstanceEventLeave, member.Name)
	if _, err := w.rt.AdvanceNpcQuest(leader, code, generalOrderNpcCodename); refusalSymbol(err) != generalOrder4SymEnteredDay {
		t.Fatalf("second entry same day: err %v, want %s", err, generalOrder4SymEnteredDay)
	}
	*w.day++
	if _, err := w.rt.AdvanceNpcQuest(leader, code, generalOrderNpcCodename); err != nil {
		t.Fatalf("entry next day: %v", err)
	}
}

/*
================
TestGeneralOrder4EncounterTimeline

The native sequence on its own timings: the North guardian at 30 s
(radius 190, its speech, the battle begun at +5 s), each later
guardian 10 s after the last kill at radius 90, death lines in
order, the East guardian's fall crediting the kill mission, and the
60 s grace returning the party.
================
*/
func TestGeneralOrder4EncounterTimeline(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newGeneralOrderWorld(t)
	leader := w.accept4(t, "WarLeader")
	member := w.accept4(t, "WarMember")
	w.enterLayer(leader, member)
	tick := func() { w.event(InstanceEventUpdate, "") }

	*w.nowMs += generalOrder4SpawnDelayMs - 1
	tick()
	if len(w.spawned) != 0 {
		t.Fatal("a guardian appeared before 30 s")
	}
	*w.nowMs++
	tick()
	if len(w.spawned) != 1 || w.spawned[0].Codename != generalOrder4NorthGuardian ||
		w.spawned[0].RadiusMin != generalOrder4RadiusFirst || !w.spawned[0].FixedPosition ||
		w.spawned[0].Population != w.lease {
		t.Fatalf("first spawn %+v", w.spawned)
	}
	if !hasNotice(w.pushed["WarLeader"], generalOrder4SpeechLines[0]) {
		t.Fatal("the North guardian never spoke")
	}
	*w.nowMs += generalOrder4SpeechMs
	tick()
	if !hasNotice(w.pushed["WarMember"], generalOrder4SymBattleBegun) {
		t.Fatal("the battle never began")
	}
	for i, guardian := range generalOrder4Guardians {
		if frames, _ := w.rt.KillUpdater()(leader, guardian, 0); len(frames) == 0 && guardian == generalOrder4EastGuardian {
			t.Fatal("the East guardian's kill produced no credit frames")
		}
		if !hasNotice(w.pushed["WarLeader"], generalOrder4DeathLines[i]) {
			t.Fatalf("guardian %d never spoke its death line", i)
		}
		if guardian == generalOrder4EastGuardian {
			break
		}
		*w.nowMs += generalOrder4RespawnDelayMs
		tick()
		if len(w.spawned) != i+2 || w.spawned[i+1].Codename != generalOrder4Guardians[i+1] ||
			w.spawned[i+1].RadiusMin != generalOrder4RadiusNext {
			t.Fatalf("spawn %d %+v", i+1, w.spawned)
		}
		if !hasNotice(w.pushed["WarLeader"], generalOrder4SpeechLines[i+1]) {
			t.Fatalf("guardian %d never spoke", i+1)
		}
		*w.nowMs += generalOrder4SpeechMs
		tick()
	}
	at := activeQuestIndex(leader, w.def4.RefID)
	if at < 0 || !objectiveMet(leader, w.def4, leader.ActiveQuests[at]) {
		t.Fatal("the East guardian's fall left the mission unachieved")
	}
	tick()
	if len(w.returned) != 0 || len(w.closed) != 0 {
		t.Fatalf("returned %v closed %v before the grace ran out", w.returned, w.closed)
	}
	*w.nowMs += generalOrder4KillGraceMs
	tick()
	if len(w.returned) != 2 || len(w.closed) != 1 {
		t.Fatalf("returned %v closed %v, want everyone home and one close", w.returned, w.closed)
	}
}

/*
================
TestGeneralOrder4BattleClockEndsLayer

No kills: the battle clock warns at 10 and 5 minutes left, the
standing guardian speaks the farewell, and 10 s later the party is
returned and the layer closed.
================
*/
func TestGeneralOrder4BattleClockEndsLayer(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newGeneralOrderWorld(t)
	leader := w.accept4(t, "ClockLeader")
	member := w.accept4(t, "ClockMember")
	w.enterLayer(leader, member)
	tick := func() { w.event(InstanceEventUpdate, "") }
	*w.nowMs += generalOrder4SpawnDelayMs
	tick()
	*w.nowMs += generalOrder4SpeechMs
	tick()
	*w.nowMs += generalOrder4BattleMs
	tick()
	if !hasNotice(w.pushed["ClockLeader"], generalOrder4SymWarn10) {
		t.Fatal("the 10-minutes warning never arrived")
	}
	*w.nowMs += generalOrder4WarningStepMs
	tick()
	if !hasNotice(w.pushed["ClockLeader"], generalOrder4SymWarn5) {
		t.Fatal("the 5-minutes warning never arrived")
	}
	*w.nowMs += generalOrder4WarningStepMs
	tick()
	if !hasNotice(w.pushed["ClockLeader"], generalOrder4FarewellLines[0]) {
		t.Fatal("the farewell never arrived")
	}
	if len(w.returned) != 0 || len(w.closed) != 0 {
		t.Fatalf("returned %v closed %v before the farewell tail ran out", w.returned, w.closed)
	}
	*w.nowMs += generalOrder4FarewellTailMs
	tick()
	if len(w.returned) != 2 || len(w.closed) != 1 {
		t.Fatalf("returned %v closed %v, want everyone home and one close", w.returned, w.closed)
	}
}

/*
================
TestGeneralOrder4WipeEndsLayer

Every resident dead: the room hears the instance-condition line and
the layer closes over them.
================
*/
func TestGeneralOrder4WipeEndsLayer(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newGeneralOrderWorld(t)
	leader := w.accept4(t, "WipeLeader")
	member := w.accept4(t, "WipeMember")
	w.enterLayer(leader, member)
	*w.nowMs += generalOrder4SpawnDelayMs
	w.event(InstanceEventUpdate, "")
	if len(w.spawned) != 1 {
		t.Fatal("the guardian never appeared")
	}
	for _, c := range []*enterworld.Character{leader, member} {
		hp := int64(0)
		c.CurrentHP = &hp
	}
	w.event(InstanceEventUpdate, "")
	if !hasNotice(w.pushed["WipeLeader"], generalOrder4SymCondition) {
		t.Fatal("the wipe never spoke the instance-condition line")
	}
	if len(w.closed) != 1 {
		t.Fatalf("closed %v, want the wiped layer closed", w.closed)
	}
}

/*
================
TestGeneralOrder4ActivatedEjectsStranger

A resident who is neither doing nor has finished the quest hears
the instance-condition line and is returned; a holder stays.
================
*/
func TestGeneralOrder4ActivatedEjectsStranger(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newGeneralOrderWorld(t)
	leader := w.accept4(t, "HostLeader")
	stranger := w.character("PasserBy")
	w.enterLayer(leader, stranger)
	w.event(InstanceEventActivated, stranger.Name)
	if !hasNotice(w.pushed["PasserBy"], generalOrder4SymCondition) {
		t.Fatal("the stranger never heard the instance-condition line")
	}
	if len(w.returned) != 1 || w.returned[0] != "PasserBy" {
		t.Fatalf("returned %v, want the stranger only", w.returned)
	}
	w.event(InstanceEventActivated, leader.Name)
	if len(w.returned) != 1 {
		t.Fatalf("returned %v, want the holder to stay", w.returned)
	}
}
