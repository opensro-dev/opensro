/*
===========================================================================

baekryoung17_test.go - the Blood of the White Snake's three stages

Exercise QNO_TQ_BAEKRYOUNG_17 against a catalog the test stages
itself (baekryoungChainStagedDir): Moonshadow's passage row gates on the
shared party and its master, the three stage worlds spawn their
bosses on the native beats, each fall carries the party on with the
empty bottle handed out, the White Snake's fall fills it, and the
report pays the advertised EXP with the country's ring.

The doors (invitation, returns, frame pushes, spawns) and the
programme clock are stubs; definitions and completion are the
production ones.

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

// baekryoung17World is one fixture: captured door outcomes (invites,
// pushes, returns, closes, spawns) and the programme clock.
type baekryoung17World struct {
	rt       *Runtime
	def      *Definition
	nowMs    *int64
	facts    InstancePartyFacts
	division enterworld.StaticCharacterSource
	invites  []InstanceInviteCall
	leases   []instance.Lease
	pushed   map[string][]wire.Frame
	returned []string
	closed   []instance.Lease
	spawned  []simulation.QuestMonsterSpawn
}

/*
================
newBaekryoung17World

A runtime on the staged catalog with the instanced-world doors
stubbed and a roster of characters in one division.
================
*/
func newBaekryoung17World(t *testing.T) *baekryoung17World {
	t.Helper()
	staged := baekryoungChainStagedDir(t)
	items := baekryoungTestItems{enterworld.NewTextdataItems(gamedatatest.TextdataDir(t))}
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
	w := &baekryoung17World{rt: rt, division: division, pushed: make(map[string][]wire.Frame),
		facts: InstancePartyFacts{Found: true, InParty: true, Leader: true, Shared: true}}
	w.nowMs = new(int64)
	*w.nowMs = 1_000_000
	rt.NowMs = func() int64 { return *w.nowMs }
	rt.InstancePartyFacts = func(*enterworld.Character) InstancePartyFacts { return w.facts }
	rt.InstanceInvite = func(_ *enterworld.Character, call InstanceInviteCall) InstanceInviteOutcome {
		w.invites = append(w.invites, call)
		lease := instance.Lease{ID: instance.Pack(call.Definition, uint16(len(w.invites)+2)), Generation: 1}
		w.leases = append(w.leases, lease)
		return InstanceInviteOutcome{Opened: true, LeaderIn: true, Lease: lease}
	}
	rt.InstanceReturn = func(c *enterworld.Character) bool { w.returned = append(w.returned, c.Name); return true }
	rt.InstanceClose = func(lease instance.Lease) { w.closed = append(w.closed, lease) }
	rt.PushCharacterFrames = func(name string, frames []wire.Frame) { w.pushed[name] = append(w.pushed[name], frames...) }
	rt.SpawnQuestMonster = func(_ *enterworld.Character, request simulation.QuestMonsterSpawn) bool {
		w.spawned = append(w.spawned, request)
		return true
	}
	def, exists := rt.Defs.ByCodename(baekryoung17QuestCodename)
	if !exists {
		t.Fatal("Baekryoung 17 is not loaded")
	}
	w.def = def
	rt.RegisterBaekryoung17Programme()
	return w
}

/*
================
baekryoung17Character

One fixture character standing in one division: level 100, the
hunt's prerequisite (step 16, RefID 310) completed.
================
*/
func (w *baekryoung17World) character(name string) *enterworld.Character {
	c := questCharacter()
	c.Name = name
	*c.Level = 100
	experience := int64(0)
	c.Experience = &experience
	c.CompletedQuestIds = []uint32{310}
	w.division[baekryoungTestDivision] = append(w.division[baekryoungTestDivision], c)
	return c
}

/*
================
baekryoung17Accept

A fixture character that has accepted the Blood of the White Snake.
================
*/
func (w *baekryoung17World) accept(t *testing.T, name string) *enterworld.Character {
	t.Helper()
	c := w.character(name)
	if _, err := w.rt.StartQuest(c, baekryoung17QuestCodename); err != nil {
		t.Fatal(err)
	}
	return c
}

// baekryoung17Event dispatches one lifecycle event on the current
// (latest) lease's world of one definition.
func (w *baekryoung17World) event(kind InstanceEventKind, definition instance.DefinitionID, world instance.ID, name string) {
	w.rt.DispatchInstanceEvent(InstanceEvent{Kind: kind, Division: baekryoungTestDivision,
		Definition: definition, World: world, Name: name})
}

/*
================
baekryoung17EnterWorld

The invited party lands in one stage world: their characters stand
in it, then setup and enters land.
================
*/
func (w *baekryoung17World) enterWorld(lease instance.Lease, stage int, members ...*enterworld.Character) {
	packed := uint32(lease.ID)
	for _, c := range members {
		world := packed
		c.World = &enterworld.CharacterWorld{PackedInstance: &world, InstanceReturn: &domain.InstanceReturnAnchor{}}
	}
	w.event(InstanceEventSetup, baekryoung17Definitions[stage], lease.ID, "")
	for _, c := range members {
		w.event(InstanceEventEnter, baekryoung17Definitions[stage], lease.ID, c.Name)
	}
}

/*
================
TestBaekryoung17SpecLoads

The staged spec: a White Snake kill at Moonshadow behind step 16
(external until its slice), one completion, the advertised EXP and
the country-checked ring choice.
================
*/
func TestBaekryoung17SpecLoads(t *testing.T) {
	clientdata.RequireGameData(t)
	_, defs := newBaekryoungChainRuntime(t)
	def, exists := defs.ByCodename(baekryoung17QuestCodename)
	if !exists {
		t.Fatal("Baekryoung 17 is not loaded")
	}
	if def.RefID != 311 || def.Objective != ObjectiveKill || def.KillCount != 1 ||
		len(def.KillMonsterCodenames) != 1 || def.KillMonsterCodenames[0] != baekryoung17MonsterCodename ||
		def.StartNpcCodename != baekryoungNpcMoonshadow || def.EndNpcCodename != baekryoungNpcMoonshadow ||
		def.RewardExp != baekryoung17RewardExp || def.MaxCompletions != 1 {
		t.Fatalf("Baekryoung 17 spec: %+v", def)
	}
	if len(def.RequiredQuestIDs) != 1 || def.RequiredQuestIDs[0] != 310 {
		t.Fatalf("Baekryoung 17 prerequisite: %v", def.RequiredQuestIDs)
	}
	// The advertised ring: one pick of the two staged degree-10
	// rings (#6011), gated on the completer's own country.
	if len(def.RewardChoices) != 2 || def.RewardSelectionCount != 1 || !def.RewardChoiceCheckCountry {
		t.Fatalf("Baekryoung 17 reward choices: %d pick %d country %v",
			len(def.RewardChoices), def.RewardSelectionCount, def.RewardChoiceCheckCountry)
	}
	if def.RewardChoices[0].Items[0].ItemCodename != baekryoungItemChineseRing ||
		def.RewardChoices[1].Items[0].ItemCodename != baekryoungItemEuropeanRing {
		t.Fatalf("Baekryoung 17 ring choices: %+v", def.RewardChoices)
	}
}

/*
================
TestBaekryoung17ThreeStages

The hunt end to end: the passage row refuses an unshared party,
the master's passage opens stage one, each boss falls on his beat
and the party is carried on with the empty bottle handed out, the
White Snake's fall fills it, and the report at Moonshadow pays the
advertised EXP with the country's ring.
================
*/
func TestBaekryoung17ThreeStages(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoung17World(t)
	leader := w.accept(t, "leader")
	member := w.accept(t, "member")
	token := baekryoung17TravelPrefix + baekryoung17QuestCodename
	travelOffered := false
	for i := range w.rt.OptionsForNpc(leader, baekryoungNpcMoonshadow) {
		if w.rt.OptionsForNpc(leader, baekryoungNpcMoonshadow)[i].Codename == token {
			travelOffered = true
		}
	}
	if !travelOffered {
		t.Fatal("Moonshadow does not offer the secret passage")
	}
	w.facts.Shared = false
	if _, err := w.rt.AdvanceNpcQuest(leader, token, baekryoungNpcMoonshadow); err == nil {
		t.Fatal("the passage opened for an unshared party")
	}
	w.facts.Shared = true
	if _, err := w.rt.AdvanceNpcQuest(leader, token, baekryoungNpcMoonshadow); err != nil {
		t.Fatal(err)
	}
	if len(w.invites) != 1 || w.invites[0].Definition != baekryoung17Stage1Definition {
		t.Fatalf("invites: %+v", w.invites)
	}
	kill := w.rt.KillUpdater()
	runStage := func(lease instance.Lease, stage int, boss string) {
		t.Helper()
		w.enterWorld(lease, stage, leader, member)
		*w.nowMs += baekryoung17SpawnDelayMs
		w.event(InstanceEventUpdate, baekryoung17Definitions[stage], lease.ID, "")
		if len(w.spawned) != stage+1 || w.spawned[stage].Codename != boss {
			t.Fatalf("stage %d spawns: %+v", stage, w.spawned)
		}
		*w.nowMs += baekryoung17SpeechMs
		w.event(InstanceEventUpdate, baekryoung17Definitions[stage], lease.ID, "")
		kill(leader, boss, 0)
		*w.nowMs += baekryoung17PassageGraceMs
		w.event(InstanceEventUpdate, baekryoung17Definitions[stage], lease.ID, "")
	}
	runStage(w.leases[0], 0, baekryoung17BossFlameMaster)
	if len(w.invites) != 2 || w.invites[1].Definition != baekryoung17Stage2Definition {
		t.Fatalf("passage invites: %+v", w.invites)
	}
	if captureItemCount(leader, baekryoungItemEmptyBottle) != 1 || captureItemCount(member, baekryoungItemEmptyBottle) != 1 {
		t.Fatal("the first passage did not hand out the empty bottles")
	}
	runStage(w.leases[1], 1, baekryoung17BossBlackSnake)
	if len(w.invites) != 3 || w.invites[2].Definition != baekryoung17Stage3Definition {
		t.Fatalf("passage invites: %+v", w.invites)
	}
	if captureItemCount(leader, baekryoungItemEmptyBottle) != 1 {
		t.Fatal("the second passage duplicated the bottle")
	}
	runStage(w.leases[2], 2, baekryoung17BossWhiteSnake)
	if captureItemCount(leader, baekryoungItemWhiteSnakeBlood) != 1 || captureItemCount(leader, baekryoungItemEmptyBottle) != 0 {
		t.Fatal("the White Snake's fall did not fill the bottle")
	}
	if len(w.returned) != 2 || len(w.closed) != 3 {
		t.Fatalf("the hunt's end: returned %v closed %v", w.returned, w.closed)
	}
	// A selection quest claims in the reward window, never at the
	// NPC: Moonshadow offers the leader no completion row.
	for _, option := range w.rt.OptionsForNpc(leader, baekryoungNpcMoonshadow) {
		if option.Codename == baekryoung17QuestCodename && option.Complete {
			t.Fatal("Moonshadow offers a completion row for a selection quest")
		}
	}
	// The Chinese leader gets the Chinese ring; the European ring is
	// refused him.
	european := -1
	for i, choice := range w.def.RewardChoices {
		if choice.Items[0].ItemCodename == baekryoungItemEuropeanRing {
			european = i
		}
	}
	if _, err := w.rt.completeRewardPicks(leader, w.def, []int{european}); err == nil {
		t.Fatal("the European ring was paid to a Chinese character")
	}
	// With one ring for each country there is nothing to choose, so the
	// window claims without a pick.
	if claim, err := w.rt.HandleRewardSelect(leader, u32le(w.def.RefID)); err != nil || len(claim.Frames) == 1 {
		t.Fatalf("the claim without a pick: %+v, %v", claim, err)
	}
	if len(leader.CompletedQuestIds) != 2 || leader.CompletedQuestIds[1] != 311 ||
		*leader.Experience != baekryoung17RewardExp {
		t.Fatalf("completion: quests %v exp %d", leader.CompletedQuestIds, *leader.Experience)
	}
	if captureItemCount(leader, baekryoungItemChineseRing) != 1 {
		t.Fatal("the report did not pay the country's ring")
	}
	if captureItemCount(leader, baekryoungItemWhiteSnakeBlood) != 1 {
		t.Fatal("the report did not keep the blood for step 18")
	}
}

/*
================
TestBaekryoung17PassageClosesSource

A successful invitation leaves the old room open for consent. Close it
when the last member leaves or the inclusive answer window has passed.
================
*/
func TestBaekryoung17PassageClosesSource(t *testing.T) {
	for _, mode := range []string{"accepted", "expired", "no prompts"} {
		t.Run(mode, func(t *testing.T) {
			leader := questCharacter()
			leader.Name = "Leader"
			const division = baekryoungTestDivision
			now := int64(1000)
			source := instance.Lease{ID: instance.Pack(25, 1), Generation: 3}
			dest := instance.Lease{ID: instance.Pack(26, 1), Generation: 4}
			rt := &Runtime{Defs: &Definitions{}, deps: &enterworld.Deps{Characters: enterworld.StaticCharacterSource{division: {leader}}}}
			rt.NowMs = func() int64 { return now }
			rt.baekryoung17.rememberLease(source, leader.Name)
			event := InstanceEvent{Division: division, World: source.ID, Definition: 25, Name: leader.Name}
			rt.baekryoung17Enter(event)
			event.Name = "Member"
			rt.baekryoung17Enter(event)
			layer := rt.baekryoung17LayerFor(event)
			layer.completed = true
			deadline := now + 30_000
			rt.InstanceInvite = func(c *enterworld.Character, call InstanceInviteCall) InstanceInviteOutcome {
				if c != leader || call.FromStage != source || call.Definition != 26 {
					t.Fatalf("wrong passage: %+v", call)
				}
				out := InstanceInviteOutcome{Opened: true, LeaderIn: true, Lease: dest}
				if mode != "no prompts" {
					out.Prompted = []string{"Member"}
					out.AnswerByMs = deadline
				}
				return out
			}
			var closed []instance.Lease
			rt.InstanceClose = func(l instance.Lease) { closed = append(closed, l) }
			rt.InstanceReturn = func(*enterworld.Character) bool { t.Fatal("returned an advanced player by name"); return false }
			rt.baekryoung17Update(event)
			event.Name = leader.Name
			rt.baekryoung17Leave(event)
			if mode != "no prompts" {
				now = deadline
				rt.baekryoung17Update(event)
				if len(closed) != 0 {
					t.Fatal("source closed while consent was still valid")
				}
				if mode == "accepted" {
					event.Name = "Member"
					rt.baekryoung17Leave(event)
				} else {
					now++
					rt.baekryoung17Update(event)
				}
			}
			rt.baekryoung17Update(event) // queued before the last leave was delivered
			if rt.baekryoung17.layers[source.ID] != nil {
				t.Fatal("late update restarted a closed encounter")
			}
			if len(closed) != 1 || closed[0] != source || !rt.baekryoung17.leaderHasLayer(leader.Name) {
				t.Fatalf("closed %v, want only the source with the next stage still registered", closed)
			}
		})
	}
}

/*
================
TestBaekryoung17DeadLeaderWaitsForParty

A leader who died to a boss's last blow stands dead and alone in the
next room until a member accepts. The room waits for them; once the
boss is out, a party that is still all dead is a wipe.
================
*/
func TestBaekryoung17DeadLeaderWaitsForParty(t *testing.T) {
	for _, joined := range []bool{true, false} {
		dead, full := int64(0), int64(100)
		leader, member := questCharacter(), questCharacter()
		leader.Name, leader.CurrentHP = "Leader", &dead
		member.Name, member.CurrentHP = "Member", &full
		now := int64(1000)
		room := instance.Lease{ID: instance.Pack(26, 1), Generation: 4}
		rt := &Runtime{Defs: &Definitions{}, deps: &enterworld.Deps{Characters: enterworld.StaticCharacterSource{
			baekryoungTestDivision: {leader, member}}}}
		rt.NowMs = func() int64 { return now }
		rt.baekryoung17.rememberLease(room, leader.Name)
		event := InstanceEvent{Division: baekryoungTestDivision, World: room.ID, Definition: 26, Name: leader.Name}
		rt.baekryoung17Enter(event)
		layer := rt.baekryoung17LayerFor(event)
		rt.baekryoung17Update(event)
		if layer.phase != baekryoung17PhaseAwaitSpawn {
			t.Fatalf("a dead leader ended the room before the party could answer: phase %d", layer.phase)
		}
		now += baekryoung17SpawnDelayMs
		if joined {
			event.Name = member.Name
			rt.baekryoung17Enter(event)
		}
		rt.baekryoung17Update(event)
		rt.baekryoung17Update(event)
		want := baekryoung17PhaseFarewell
		if joined {
			want = baekryoung17PhaseSpeech
		}
		if layer.phase != want {
			t.Fatalf("member joined %v: phase %d, want %d", joined, layer.phase, want)
		}
	}
}
