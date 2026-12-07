/*
===========================================================================

baekryoung1314_test.go - Baekryoung steps 13 and 14: the letter and the escort

The letter accepts with its item, Baekryong's gate opens the hall,
the Flame Master pays, and the escort begins on the pay's own tick.
Inside its world Sinmu rises on the thirty-minute clock, thieves
fall every minute, the clock warns and fails, the caves pay the
parting scene, and every losing end - the clock, Sinmu's death,
the give-up - reopens the letter step.

The doors (invitation, returns, frame pushes, the follower, the
live pose) and the programme clock are stubs; definitions and
completion are the production ones.

===========================================================================
*/
package quest

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// The fixture rows' identities for the two steps (baekryoungChainQuestRows).
const (
	baekryoung13RefID = 307
	baekryoung14RefID = 308
)

// baekryoung1314World is one fixture: captured door outcomes and
// the programme clock, with the escort doors stubbed.
type baekryoung1314World struct {
	rt        *Runtime
	nowMs     *int64
	lease13   instance.Lease
	lease14   instance.Lease
	division  enterworld.StaticCharacterSource
	invites   []InstanceInviteCall
	pushed    map[string][]wire.Frame
	returned  []string
	closed    []instance.Lease
	pose      simulation.Spawn
	spawned   []simulation.QuestMonsterSpawn
	raised    string
	dismissed int
}

/*
================
newBaekryoung1314World

A runtime on the staged chain catalog with both programmes
registered and their doors stubbed.
================
*/
func newBaekryoung1314World(t *testing.T) *baekryoung1314World {
	t.Helper()
	w := &baekryoung1314World{pushed: make(map[string][]wire.Frame)}
	w.division = enterworld.StaticCharacterSource{}
	staged := baekryoungChainStagedDir(t)
	items := baekryoungTestItems{enterworld.NewTextdataItems(gamedatatest.TextdataDir(t))}
	defs, err := LoadDefinitions(NewCatalog(staged), items)
	if err != nil {
		t.Fatal(err)
	}
	deps := &enterworld.Deps{Items: items, Levels: enterworld.NewTextdataLevels(gamedatatest.TextdataDir(t)), Characters: w.division}
	rt, err := NewRuntime(deps, defs, progression.NewRuntime(deps).ExperienceUpdater(), progression.NewRuntime(deps).SkillPointsUpdater())
	if err != nil {
		t.Fatal(err)
	}
	rt.PlanInventory = action.NewRuntime(deps, nil).PlanQuestInventory
	w.rt = rt
	w.nowMs = new(int64)
	*w.nowMs = 1_000_000
	w.lease13 = instance.Lease{ID: instance.Pack(baekryoung13Definition, 3), Generation: 1}
	w.lease14 = instance.Lease{ID: instance.Pack(baekryoung14Definition, 3), Generation: 1}
	rt.NowMs = func() int64 { return *w.nowMs }
	rt.InstanceInvite = func(_ *enterworld.Character, call InstanceInviteCall) InstanceInviteOutcome {
		w.invites = append(w.invites, call)
		lease := w.lease14
		if call.Definition == baekryoung13Definition {
			lease = w.lease13
		}
		return InstanceInviteOutcome{Opened: true, LeaderIn: true, Lease: lease}
	}
	rt.InstanceReturn = func(c *enterworld.Character) bool { w.returned = append(w.returned, c.Name); return true }
	rt.InstanceClose = func(lease instance.Lease) { w.closed = append(w.closed, lease) }
	rt.PushCharacterFrames = func(name string, frames []wire.Frame) { w.pushed[name] = append(w.pushed[name], frames...) }
	rt.CharacterPosition = func(*enterworld.Character) (simulation.Spawn, bool) { return w.pose, true }
	rt.SpawnQuestMonster = func(_ *enterworld.Character, request simulation.QuestMonsterSpawn) bool {
		w.spawned = append(w.spawned, request)
		return true
	}
	rt.RaiseCapturedFollower = func(c *enterworld.Character, codename string) []wire.Frame {
		w.raised = codename
		c.CapturedCOS = &domain.CharacterCOS{Codename: codename, Summoned: true}
		return []wire.Frame{{Opcode: wire.OpCosRecordCreate}}
	}
	rt.DismissCapturedFollower = func(c *enterworld.Character) []wire.Frame {
		w.dismissed++
		c.CapturedCOS = nil
		return []wire.Frame{{Opcode: wire.OpObjectDespawn}}
	}
	rt.RegisterBaekryoung13Programme()
	rt.RegisterBaekryoung14Programme()
	return w
}

/*
================
character

One fixture character standing in the test division, the chain
complete through the given step's row.
================
*/
func (w *baekryoung1314World) character(name string, through uint32) *enterworld.Character {
	c := questCharacter()
	c.Name = name
	*c.Level = 100
	experience := int64(0)
	c.Experience = &experience
	for id := uint32(295); id <= through; id++ {
		c.CompletedQuestIds = append(c.CompletedQuestIds, id)
	}
	w.division[baekryoungTestDivision] = append(w.division[baekryoungTestDivision], c)
	return c
}

func (w *baekryoung1314World) event13(kind InstanceEventKind, name string) {
	w.rt.DispatchInstanceEvent(InstanceEvent{Kind: kind, Division: baekryoungTestDivision,
		Definition: baekryoung13Definition, World: w.lease13.ID, Name: name})
}

func (w *baekryoung1314World) event14(kind InstanceEventKind, name string) {
	w.rt.DispatchInstanceEvent(InstanceEvent{Kind: kind, Division: baekryoungTestDivision,
		Definition: baekryoung14Definition, World: w.lease14.ID, Name: name})
}

/*
================
escort

A traveller inside the escort world with Sinmu raised: through
the gate, the events, and the first update.
================
*/
func (w *baekryoung1314World) escort(t *testing.T, name string) *enterworld.Character {
	t.Helper()
	c := w.character(name, baekryoung13RefID)
	if _, err := w.rt.StartQuest(c, baekryoung14QuestCodename); err != nil {
		t.Fatal(err)
	}
	code := baekryoung14TravelPrefix + baekryoung14QuestCodename
	if _, err := w.rt.AdvanceNpcQuest(c, code, baekryoung10NpcCodename); err != nil {
		t.Fatal(err)
	}
	w.event14(InstanceEventSetup, "")
	w.event14(InstanceEventEnter, c.Name)
	w.event14(InstanceEventUpdate, "")
	if w.raised != baekryoung14CosCodename {
		t.Fatalf("raised %q, want Sinmu's escort kind", w.raised)
	}
	return c
}

/*
================
TestBaekryoung1314SpecsLoad

The staged specs: the letter behind step 12, the escort behind
the letter, both paying nothing once.
================
*/
func TestBaekryoung1314SpecsLoad(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoung1314World(t)
	def13, ok := w.rt.Defs.ByCodename(baekryoung13QuestCodename)
	if !ok {
		t.Fatal("step 13 is not loaded")
	}
	if def13.RefID != baekryoung13RefID || def13.Level != 99 || def13.Objective != ObjectiveDelivery ||
		def13.StartNpcCodename != baekryoung10NpcCodename || def13.EndNpcCodename != baekryoungNpcFlameMaster ||
		def13.RewardExp != 0 || def13.MaxCompletions != 1 || len(def13.DeliveryItems) != 1 ||
		def13.DeliveryItems[0].ItemCodename != baekryoungItemSinmuLetter || def13.DeliveryItems[0].Count != 1 {
		t.Fatalf("step 13 spec %+v", def13)
	}
	if len(def13.RequiredQuestIDs) != 1 || def13.RequiredQuestIDs[0] != 306 {
		t.Fatalf("step 13 prerequisite %v, want step 12's row id", def13.RequiredQuestIDs)
	}
	def14, ok := w.rt.Defs.ByCodename(baekryoung14QuestCodename)
	if !ok {
		t.Fatal("step 14 is not loaded")
	}
	if def14.RefID != baekryoung14RefID || def14.Level != 99 || def14.Objective != ObjectiveTalk ||
		def14.RewardExp != 0 || def14.MaxCompletions != 1 {
		t.Fatalf("step 14 spec %+v", def14)
	}
	if len(def14.RequiredQuestIDs) != 1 || def14.RequiredQuestIDs[0] != baekryoung13RefID {
		t.Fatalf("step 14 prerequisite %v, want step 13's row id", def14.RequiredQuestIDs)
	}
	if len(def14.GiveUpForgetsQuests) != 1 || def14.GiveUpForgetsQuests[0] != baekryoung13QuestCodename {
		t.Fatalf("step 14 give-up forgets %v, want the letter step", def14.GiveUpForgetsQuests)
	}
}

/*
================
TestBaekryoung13LetterPays

Acceptance hands over the letter; the Flame Master's talk takes
it and pays nothing, his word riding the pay.
================
*/
func TestBaekryoung13LetterPays(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoung1314World(t)
	c := w.character("Carrier", 306)
	if _, err := w.rt.StartQuest(c, baekryoung13QuestCodename); err != nil {
		t.Fatal(err)
	}
	if held := baekryoungHeldCount(c, baekryoungItemSinmuLetter); held != 1 {
		t.Fatalf("acceptance granted %d letters, want 1", held)
	}
	row, found := baekryoungOptionAt(w.rt, c, baekryoungNpcFlameMaster, baekryoung13SymComplete)
	if !found || !row.Complete {
		t.Fatalf("the Flame Master's completion row: %+v", row)
	}
	if _, err := w.rt.AdvanceNpcQuest(c, baekryoung13QuestCodename, baekryoungNpcFlameMaster); err != nil {
		t.Fatal(err)
	}
	if !questCompleted(c, baekryoung13RefID) {
		t.Fatal("step 13 never completed")
	}
	if held := baekryoungHeldCount(c, baekryoungItemSinmuLetter); held != 0 {
		t.Fatalf("the letter stayed after the pay: %d", held)
	}
	if *c.Experience != 0 {
		t.Fatalf("experience = %d, want the advertised none", *c.Experience)
	}
}

/*
================
TestBaekryoung13GateStartsEscort

The gate opens the hall alone; after the pay the programme starts
the escort on its own tick, returns the traveller and closes.
================
*/
func TestBaekryoung13GateStartsEscort(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoung1314World(t)
	c := w.character("Envoy", 306)
	if _, err := w.rt.StartQuest(c, baekryoung13QuestCodename); err != nil {
		t.Fatal(err)
	}
	code := baekryoung13TravelPrefix + baekryoung13QuestCodename
	row, found := baekryoungOptionAt(w.rt, c, baekryoung10NpcCodename, baekryoung10SymTravelAsk)
	if !found || row.Codename != code || !row.Complete {
		t.Fatalf("Baekryong's gate row: %+v", row)
	}
	if _, err := w.rt.AdvanceNpcQuest(c, code, baekryoung10NpcCodename); err != nil {
		t.Fatal(err)
	}
	if len(w.invites) != 1 || w.invites[0].Definition != baekryoung13Definition || !w.invites[0].Solo ||
		w.invites[0].Entry != baekryoung13EntrySpawn {
		t.Fatalf("invites %+v", w.invites)
	}
	w.event13(InstanceEventSetup, "")
	w.event13(InstanceEventEnter, c.Name)
	w.event13(InstanceEventUpdate, "")
	if _, err := w.rt.AdvanceNpcQuest(c, baekryoung13QuestCodename, baekryoungNpcFlameMaster); err != nil {
		t.Fatal(err)
	}
	def14, _ := w.rt.Defs.ByCodename(baekryoung14QuestCodename)
	if activeQuestIndex(c, def14.RefID) >= 0 {
		t.Fatal("the escort started before the programme's tick")
	}
	w.event13(InstanceEventUpdate, "")
	if activeQuestIndex(c, def14.RefID) < 0 {
		t.Fatal("the escort never started on the pay")
	}
	if len(w.returned) != 1 || w.returned[0] != c.Name || len(w.closed) != 1 || w.closed[0] != w.lease13 {
		t.Fatalf("returned %v closed %v", w.returned, w.closed)
	}
}

/*
================
TestBaekryoung14EscortPaysInTheCaves

Sinmu rises on the clock, thieves fall by the minute, the clock
warns, and a cave mouth ends it: his four lines, then the pay.
================
*/
func TestBaekryoung14EscortPaysInTheCaves(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoung1314World(t)
	c := w.escort(t, "Guide")
	record := baekryoung14Record(t, c)
	if record.RemainingMinutes != baekryoung14EscortMinutes {
		t.Fatalf("the escort clock stands at %d minutes, want %d", record.RemainingMinutes, baekryoung14EscortMinutes)
	}
	if !hasNotice(w.pushed[c.Name], baekryoung14SymEscort) {
		t.Fatal("the escort line never arrived at the raise")
	}
	for _, option := range w.rt.OptionsForNpc(c, baekryoung10NpcCodename) {
		if option.Codename == baekryoung14QuestCodename && option.Complete {
			t.Fatalf("Baekryong offers a completion row mid-escort: %+v", option)
		}
	}
	*w.nowMs += baekryoung14ThiefPeriodMs
	w.event14(InstanceEventUpdate, "")
	if len(w.spawned) != baekryoung14ThiefCount {
		t.Fatalf("the first sweep spawned %v", w.spawned)
	}
	for _, spawn := range w.spawned {
		if spawn.Codename != baekryoung14ThiefCodename || spawn.RadiusMin != baekryoung14ThiefRadiusMin {
			t.Fatalf("thief spawn %+v", spawn)
		}
	}
	*w.nowMs = 1_000_000 + 20*baekryoung14MinuteMs
	w.event14(InstanceEventUpdate, "")
	if !hasNotice(w.pushed[c.Name], baekryoung14SymTenMinutes) {
		t.Fatal("the ten-minute warning never arrived")
	}
	*w.nowMs += 5 * baekryoung14MinuteMs
	w.event14(InstanceEventUpdate, "")
	if !hasNotice(w.pushed[c.Name], baekryoung14SymFiveMinutes) {
		t.Fatal("the five-minute warning never arrived")
	}
	w.pose = simulation.Spawn{RegionID: 0x8005, X: 15685, Z: -19136}
	w.event14(InstanceEventUpdate, "")
	for _, symbol := range []string{baekryoung14SymGone} {
		if !hasNotice(w.pushed[c.Name], symbol) {
			t.Fatalf("the parting scene never spoke %s", symbol)
		}
	}
	*w.nowMs += baekryoung14CeremonyPayMs
	w.event14(InstanceEventUpdate, "")
	for _, symbol := range []string{baekryoung14SymAsk, baekryoung14SymAskMore, baekryoung14SymReturn} {
		if !hasNotice(w.pushed[c.Name], symbol) {
			t.Fatalf("the parting scene never spoke %s", symbol)
		}
	}
	if !questCompleted(c, baekryoung14RefID) {
		t.Fatal("step 14 never completed in the caves")
	}
	if w.dismissed != 1 || c.CapturedCOS != nil {
		t.Fatalf("Sinmu stands after the pay: dismissed %d", w.dismissed)
	}
	if *c.Experience != 0 {
		t.Fatalf("experience = %d, want the advertised none", *c.Experience)
	}
	if len(w.returned) == 0 || len(w.closed) != 1 || w.closed[0] != w.lease14 {
		t.Fatalf("returned %v closed %v", w.returned, w.closed)
	}
}

/*
================
TestBaekryoung14ClockFailsAndReopensLetter

The thirty minutes run out: the step fails unsung, its record
goes, Sinmu is dismissed, and the letter step offers itself
again.
================
*/
func TestBaekryoung14ClockFailsAndReopensLetter(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoung1314World(t)
	c := w.escort(t, "Slowcoach")
	*w.nowMs += baekryoung14EscortMinutes * baekryoung14MinuteMs
	w.event14(InstanceEventUpdate, "")
	def14, _ := w.rt.Defs.ByCodename(baekryoung14QuestCodename)
	if activeQuestIndex(c, def14.RefID) >= 0 || questCompleted(c, baekryoung14RefID) {
		t.Fatal("the failed step kept a record")
	}
	if questCompleted(c, baekryoung13RefID) {
		t.Fatal("the letter step stayed completed after the failure")
	}
	if !hasNotice(w.pushed[c.Name], baekryoung14SymFailed) {
		t.Fatal("the failure line never arrived")
	}
	if w.dismissed != 1 {
		t.Fatalf("Sinmu stands after the failure: dismissed %d", w.dismissed)
	}
	if _, err := w.rt.StartQuest(c, baekryoung13QuestCodename); err != nil {
		t.Fatalf("the letter step refuses to start again: %v", err)
	}
}

/*
================
TestBaekryoung14EscortDeathFails

Sinmu falls: the death settle's own hook fails the step and
reopens the letter, with the failure line.
================
*/
func TestBaekryoung14EscortDeathFails(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoung1314World(t)
	c := w.escort(t, "Widower")
	frames := w.rt.NoteCapturedFollowerDeath(c)
	if !notifiedWith(frames, baekryoung14SymFailed) {
		t.Fatalf("Sinmu's death answered %v, want the failure line", frames)
	}
	def14, _ := w.rt.Defs.ByCodename(baekryoung14QuestCodename)
	if activeQuestIndex(c, def14.RefID) >= 0 || questCompleted(c, baekryoung13RefID) {
		t.Fatal("the step survived its escort's death")
	}
}

/*
================
TestBaekryoung14GiveUpReopensLetter

The journal give-up: the step goes, Sinmu is dismissed in the
same transaction, and the letter step's history is forgotten.
================
*/
func TestBaekryoung14GiveUpReopensLetter(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoung1314World(t)
	c := w.character("Quitter", baekryoung13RefID)
	if _, err := w.rt.StartQuest(c, baekryoung14QuestCodename); err != nil {
		t.Fatal(err)
	}
	c.CapturedCOS = &domain.CharacterCOS{Codename: baekryoung14CosCodename, Summoned: true}
	if _, err := w.rt.HandleGiveUp(c, u32le(baekryoung14RefID)); err != nil {
		t.Fatal(err)
	}
	if questCompleted(c, baekryoung13RefID) {
		t.Fatal("the letter step stayed completed after the give-up")
	}
	if w.dismissed != 1 || c.CapturedCOS != nil {
		t.Fatalf("Sinmu stands after the give-up: dismissed %d", w.dismissed)
	}
	if _, err := w.rt.StartQuest(c, baekryoung13QuestCodename); err != nil {
		t.Fatalf("the letter step refuses to start again: %v", err)
	}
}

/*
================
baekryoung14Record

The step's active record, or a failed test.
================
*/
func baekryoung14Record(t *testing.T, c *enterworld.Character) enterworld.ActiveQuestRecord {
	t.Helper()
	for _, record := range c.ActiveQuests {
		if record.RefID == baekryoung14RefID {
			return record
		}
	}
	t.Fatal("step 14 is not active")
	return enterworld.ActiveQuestRecord{}
}

/*
================
baekryoungOptionAt

One NPC's row for a quest, by prompt symbol.
================
*/
func baekryoungOptionAt(rt *Runtime, c *enterworld.Character, npc, symbol string) (NpcOption, bool) {
	for _, option := range rt.OptionsForNpc(c, npc) {
		if option.PromptSymbol == symbol {
			return option, true
		}
	}
	return NpcOption{}, false
}
