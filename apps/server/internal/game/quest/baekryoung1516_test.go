/*
===========================================================================

baekryoung1516_test.go - Baekryoung steps 15 and 16: the truth scenes

The Truth 1 holds its 202-second confrontation inside the hall
and pays in the world while The Truth 2 starts on the same
traveller; Baekryong's own talk keeps the claim behind the scene's
latch. The Truth 2 walks Moonshadow to the hall on the
thirty-minute clock - Sarin Cheon every minute, the two warnings,
the reunion's latch - and her thanks in Jangan pays the five
potions; the clock, her death, and the give-up all reopen The
Truth 1.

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
	baekryoung15RefID = 309
	baekryoung16RefID = 310
)

// baekryoung1516World is one fixture: captured door outcomes and
// the programme clock, with the escort doors stubbed.
type baekryoung1516World struct {
	rt        *Runtime
	nowMs     *int64
	lease15   instance.Lease
	lease16   instance.Lease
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
newBaekryoung1516World

A runtime on the staged chain catalog with both programmes
registered and their doors stubbed.
================
*/
func newBaekryoung1516World(t *testing.T) *baekryoung1516World {
	t.Helper()
	w := &baekryoung1516World{pushed: make(map[string][]wire.Frame)}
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
	w.lease15 = instance.Lease{ID: instance.Pack(baekryoung15Definition, 3), Generation: 1}
	w.lease16 = instance.Lease{ID: instance.Pack(baekryoung16Definition, 3), Generation: 1}
	rt.NowMs = func() int64 { return *w.nowMs }
	rt.InstanceInvite = func(_ *enterworld.Character, call InstanceInviteCall) InstanceInviteOutcome {
		w.invites = append(w.invites, call)
		lease := w.lease16
		if call.Definition == baekryoung15Definition {
			lease = w.lease15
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
	rt.RegisterBaekryoung15Programme()
	rt.RegisterBaekryoung16Programme()
	return w
}

/*
================
character

One fixture character standing in the test division, the chain
complete through the given step's row.
================
*/
func (w *baekryoung1516World) character(name string, through uint32) *enterworld.Character {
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

func (w *baekryoung1516World) event15(kind InstanceEventKind, name string) {
	w.rt.DispatchInstanceEvent(InstanceEvent{Kind: kind, Division: baekryoungTestDivision,
		Definition: baekryoung15Definition, World: w.lease15.ID, Name: name})
}

func (w *baekryoung1516World) event16(kind InstanceEventKind, name string) {
	w.rt.DispatchInstanceEvent(InstanceEvent{Kind: kind, Division: baekryoungTestDivision,
		Definition: baekryoung16Definition, World: w.lease16.ID, Name: name})
}

/*
================
promptSeen

Whether an option with the given prompt symbol stands in the
list: completion rows carry their prompt there (the title stays
the quest's own name).
================
*/
func promptSeen(options []NpcOption, symbol string) bool {
	for _, option := range options {
		if option.PromptSymbol == symbol {
			return true
		}
	}
	return false
}

/*
================
TestBaekryoung1516SpecsLoad

The staged specs: the truth behind step 14, Moonshadow's escort
behind the truth, five potions advertised, one running each.
================
*/
func TestBaekryoung1516SpecsLoad(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoung1516World(t)
	def15, ok := w.rt.Defs.ByCodename(baekryoung15QuestCodename)
	if !ok {
		t.Fatal("step 15 is not loaded")
	}
	if def15.RefID != baekryoung15RefID || def15.Level != 99 || def15.Objective != ObjectiveTalk ||
		def15.StartNpcCodename != baekryoung10NpcCodename || def15.EndNpcCodename != baekryoung10NpcCodename ||
		def15.RewardExp != 0 || def15.MaxCompletions != 1 {
		t.Fatalf("step 15 spec %+v", def15)
	}
	if len(def15.RequiredQuestIDs) != 1 || def15.RequiredQuestIDs[0] != baekryoung14RefID {
		t.Fatalf("step 15 prerequisite %v, want step 14's row id", def15.RequiredQuestIDs)
	}
	def16, ok := w.rt.Defs.ByCodename(baekryoung16QuestCodename)
	if !ok {
		t.Fatal("step 16 is not loaded")
	}
	if def16.RefID != baekryoung16RefID || def16.EndNpcCodename != baekryoungNpcMoonshadow || def16.StartNpcCodename != "" ||
		def16.RewardExp != 0 || def16.MaxCompletions != 1 ||
		len(def16.RewardItems) != 1 || def16.RewardItems[0].ItemCodename != baekryoungItemRecoveryPotion ||
		def16.RewardItems[0].Count != baekryoung16PotionCount {
		t.Fatalf("step 16 spec %+v", def16)
	}
	if len(def16.RequiredQuestIDs) != 1 || def16.RequiredQuestIDs[0] != baekryoung15RefID {
		t.Fatalf("step 16 prerequisite %v, want step 15's row id", def16.RequiredQuestIDs)
	}
	if len(def16.GiveUpForgetsQuests) != 1 || def16.GiveUpForgetsQuests[0] != baekryoung15QuestCodename {
		t.Fatalf("step 16 give-up forgets %v, want The Truth 1", def16.GiveUpForgetsQuests)
	}
}

/*
================
TestBaekryoung15ScenePaysInTheHall

The follow-me row opens the hall; the scene speaks, holds its
202 seconds, then pays the step and starts Moonshadow's escort
on the same traveller, who is returned.
================
*/
func TestBaekryoung15ScenePaysInTheHall(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoung1516World(t)
	c := w.character("Confronter", baekryoung14RefID)
	if _, err := w.rt.StartQuest(c, baekryoung15QuestCodename); err != nil {
		t.Fatal(err)
	}
	options := w.rt.OptionsForNpc(c, baekryoung10NpcCodename)
	travelled := false
	for _, option := range options {
		if option.Codename == baekryoung15TravelPrefix+baekryoung15QuestCodename {
			travelled = true
		}
	}
	if !travelled {
		t.Fatal("Baekryong shows no follow-me row while the truth runs")
	}
	code := baekryoung15TravelPrefix + baekryoung15QuestCodename
	if _, err := w.rt.AdvanceNpcQuest(c, code, baekryoung10NpcCodename); err != nil {
		t.Fatal(err)
	}
	if len(w.invites) != 1 || w.invites[0].Definition != baekryoung15Definition || !w.invites[0].Solo {
		t.Fatalf("invites %+v, want one solo hall invite", w.invites)
	}
	w.event15(InstanceEventSetup, "")
	w.event15(InstanceEventEnter, c.Name)
	w.event15(InstanceEventUpdate, "")
	if !hasNotice(w.pushed[c.Name], baekryoung15SceneLines[4]) {
		t.Fatal("the confrontation never spoke")
	}
	if questCompleted(c, baekryoung15RefID) {
		t.Fatal("the truth paid at the scene's open")
	}
	*w.nowMs += 201_000
	w.event15(InstanceEventUpdate, "")
	if questCompleted(c, baekryoung15RefID) {
		t.Fatal("the truth paid before its 202 seconds ran")
	}
	*w.nowMs += 1_000
	w.event15(InstanceEventUpdate, "")
	if !questCompleted(c, baekryoung15RefID) {
		t.Fatal("the truth did not pay as the scene ended")
	}
	def16, _ := w.rt.Defs.ByCodename(baekryoung16QuestCodename)
	if activeQuestIndex(c, def16.RefID) < 0 {
		t.Fatal("Moonshadow's escort did not start in the hall")
	}
	if len(w.returned) != 1 || w.returned[0] != c.Name || len(w.closed) != 1 {
		t.Fatalf("returned %v closed %v, want the traveller home and the layer shut", w.returned, w.closed)
	}
	if *c.Experience != 0 {
		t.Fatalf("the truth paid %d EXP, want none", *c.Experience)
	}
}

/*
================
TestBaekryoung15ClaimWaitsForTheScene

Baekryong's completion row stands shut until the scene's latch
lands (the talk gate), then pays.
================
*/
func TestBaekryoung15ClaimWaitsForTheScene(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoung1516World(t)
	c := w.character("Claimant", baekryoung14RefID)
	if _, err := w.rt.StartQuest(c, baekryoung15QuestCodename); err != nil {
		t.Fatal(err)
	}
	if promptSeen(w.rt.OptionsForNpc(c, baekryoung10NpcCodename), baekryoung15SymComplete) {
		t.Fatal("Baekryong offers the truth's completion before its scene")
	}
	index := activeQuestIndex(c, baekryoung15RefID)
	c.ActiveQuests[index].Progress = 1 // the scene's latch
	if !promptSeen(w.rt.OptionsForNpc(c, baekryoung10NpcCodename), baekryoung15SymComplete) {
		t.Fatal("Baekryong withholds the truth's completion after its scene")
	}
	if _, err := w.rt.AdvanceNpcQuest(c, baekryoung15QuestCodename, baekryoung10NpcCodename); err != nil {
		t.Fatal(err)
	}
	if !questCompleted(c, baekryoung15RefID) {
		t.Fatal("the truth did not pay at Baekryong after its scene")
	}
}

/*
================
escort16

A traveller inside the escort world with Moonshadow raised: the
passage row, the events, and the first update.
================
*/
func (w *baekryoung1516World) escort16(t *testing.T, name string) *enterworld.Character {
	t.Helper()
	c := w.character(name, baekryoung15RefID)
	if _, err := w.rt.StartQuest(c, baekryoung16QuestCodename); err != nil {
		t.Fatal(err)
	}
	code := baekryoung16TravelPrefix + baekryoung16QuestCodename
	if _, err := w.rt.AdvanceNpcQuest(c, code, baekryoungNpcMoonshadow); err != nil {
		t.Fatal(err)
	}
	w.event16(InstanceEventSetup, "")
	w.event16(InstanceEventEnter, c.Name)
	w.event16(InstanceEventUpdate, "")
	if w.raised != baekryoung16CosCodename {
		t.Fatalf("raised %q, want Moonshadow's escort kind", w.raised)
	}
	return c
}

/*
================
TestBaekryoung16EscortLatchesAndPays

Moonshadow rises on her thirty minutes, Sarin Cheon fall by the
minute, the clock warns; the hall latches the arrival and her
thanks in Jangan pays the five potions.
================
*/
func TestBaekryoung16EscortLatchesAndPays(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoung1516World(t)
	c := w.escort16(t, "Guide")
	def16, _ := w.rt.Defs.ByCodename(baekryoung16QuestCodename)
	index := activeQuestIndex(c, def16.RefID)
	if index < 0 || c.ActiveQuests[index].RemainingMinutes != baekryoung16EscortMinutes {
		t.Fatalf("the escort record %+v, want thirty minutes on the clock", c.ActiveQuests)
	}
	*w.nowMs += 61_000
	w.event16(InstanceEventUpdate, "")
	if len(w.spawned) != baekryoung16ThiefCount {
		t.Fatalf("spawned %d Sarin Cheon, want the pair", len(w.spawned))
	}
	for _, spawn := range w.spawned {
		if spawn.Codename != baekryoung16ThiefCodename || spawn.RadiusMin != baekryoung16ThiefRadiusMin {
			t.Fatalf("spawned %+v, want Sarin Cheon on the ring", spawn)
		}
	}
	*w.nowMs += 19 * 60_000 // twenty minutes and one gone
	w.event16(InstanceEventUpdate, "")
	if !hasNotice(w.pushed[c.Name], baekryoung16SymTenMinutes) {
		t.Fatal("the ten-minute warning never reached the traveller")
	}
	*w.nowMs += 5 * 60_000
	w.event16(InstanceEventUpdate, "")
	if !hasNotice(w.pushed[c.Name], baekryoung16SymFiveMinutes) {
		t.Fatal("the five-minute warning never reached the traveller")
	}
	w.pose = baekryoung16Exit
	w.event16(InstanceEventUpdate, "")
	if !hasNotice(w.pushed[c.Name], baekryoung16ReunionBeats[0].Symbol) {
		t.Fatal("the reunion never spoke")
	}
	if w.dismissed != 0 {
		t.Fatal("Moonshadow left before her words were done")
	}
	*w.nowMs += baekryoung16ReunionLatchMs
	w.event16(InstanceEventUpdate, "")
	index = activeQuestIndex(c, def16.RefID)
	if index < 0 || c.ActiveQuests[index].Progress != 1 {
		t.Fatalf("the arrival never latched: %+v", c.ActiveQuests)
	}
	if w.dismissed != 1 || c.CapturedCOS != nil {
		t.Fatalf("Moonshadow still walks after the reunion: dismissed %d", w.dismissed)
	}
	if len(w.returned) != 1 || len(w.closed) != 1 {
		t.Fatalf("returned %v closed %v, want home and shut", w.returned, w.closed)
	}
	if !promptSeen(w.rt.OptionsForNpc(c, baekryoungNpcMoonshadow), baekryoung16SymComplete) {
		t.Fatal("Moonshadow withholds her thanks after the arrival")
	}
	if _, err := w.rt.AdvanceNpcQuest(c, baekryoung16QuestCodename, baekryoungNpcMoonshadow); err != nil {
		t.Fatal(err)
	}
	if !questCompleted(c, baekryoung16RefID) {
		t.Fatal("the escort did not pay at Moonshadow's thanks")
	}
	if held := baekryoungHeldCount(c, baekryoungItemRecoveryPotion); held != baekryoung16PotionCount {
		t.Fatalf("the traveller holds %d potions, want the advertised five", held)
	}
	if *c.Experience != 0 {
		t.Fatalf("the escort paid %d EXP, want none", *c.Experience)
	}
}

/*
================
TestBaekryoung16ClockFailsAndReopensTruth

The clock runs out: the step fails, The Truth 1 un-completes,
and Baekryong offers the truth again.
================
*/
func TestBaekryoung16ClockFailsAndReopensTruth(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoung1516World(t)
	c := w.escort16(t, "Daunted")
	*w.nowMs += (baekryoung16EscortMinutes + 1) * 60_000
	w.event16(InstanceEventUpdate, "")
	def16, _ := w.rt.Defs.ByCodename(baekryoung16QuestCodename)
	if activeQuestIndex(c, def16.RefID) >= 0 {
		t.Fatal("the escort survived its own clock")
	}
	if questCompleted(c, baekryoung15RefID) {
		t.Fatal("The Truth 1 stayed complete after the escort failed")
	}
	if !hasNotice(w.pushed[c.Name], baekryoung16SymFailed) {
		t.Fatal("the failure line never reached the traveller")
	}
	if _, err := w.rt.StartQuest(c, baekryoung15QuestCodename); err != nil {
		t.Fatalf("the truth did not reopen: %v", err)
	}
}

/*
================
TestBaekryoung16EscortDeathFails

Moonshadow falls: the step fails the same way and The Truth 1
reopens.
================
*/
func TestBaekryoung16EscortDeathFails(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoung1516World(t)
	c := w.escort16(t, "Widowed")
	w.rt.NoteCapturedFollowerDeath(c)
	def16, _ := w.rt.Defs.ByCodename(baekryoung16QuestCodename)
	if activeQuestIndex(c, def16.RefID) >= 0 {
		t.Fatal("the escort survived Moonshadow's death")
	}
	if questCompleted(c, baekryoung15RefID) {
		t.Fatal("The Truth 1 stayed complete after Moonshadow fell")
	}
	if w.dismissed < 1 {
		t.Fatal("the fallen follower was never retired")
	}
}

/*
================
TestBaekryoung14PassageRowRenders

A quest no NPC offers still talks at its end NPC: step 14's
passage row stands at Baekryong while the escort runs. The
dialogue pass once skipped such quests whole, and both escort
steps' rows with them.
================
*/
func TestBaekryoung14PassageRowRenders(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoung1516World(t)
	c := w.character("Escort", baekryoung13RefID)
	if _, err := w.rt.StartQuest(c, baekryoung14QuestCodename); err != nil {
		t.Fatal(err)
	}
	seen := false
	for _, option := range w.rt.OptionsForNpc(c, baekryoung10NpcCodename) {
		if option.Codename == baekryoung14TravelPrefix+baekryoung14QuestCodename {
			seen = true
		}
	}
	if !seen {
		t.Fatal("Baekryong shows no passage row while the escort runs")
	}
}

/*
================
TestBaekryoung16GiveUpReopensTruth

Giving the escort up retires Moonshadow and forgets The Truth 1.
================
*/
func TestBaekryoung16GiveUpReopensTruth(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoung1516World(t)
	c := w.character("Quitter", baekryoung15RefID)
	if _, err := w.rt.StartQuest(c, baekryoung16QuestCodename); err != nil {
		t.Fatal(err)
	}
	c.CapturedCOS = &domain.CharacterCOS{Codename: baekryoung16CosCodename, Summoned: true}
	if _, err := w.rt.HandleGiveUp(c, u32le(baekryoung16RefID)); err != nil {
		t.Fatal(err)
	}
	if questCompleted(c, baekryoung15RefID) {
		t.Fatal("The Truth 1 stayed completed after the give-up")
	}
	if w.dismissed != 1 || c.CapturedCOS != nil {
		t.Fatalf("Moonshadow stands after the give-up: dismissed %d", w.dismissed)
	}
}
