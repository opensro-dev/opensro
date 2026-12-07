/*
===========================================================================

baekryoung_test.go - the Baekryoung chain's first authored step

Exercise QNO_TQ_BAEKRYOUNG_10 against a catalog the test stages
itself: the shipped questdata/questcontentsdata with the later
client's tomb rows appended, exactly what the build's tomb import
(scripts/content/tomb_quest_tables.py) lays into the variant.
Baekryong's talk gates the completion on the scene (no report row
before it, the secret-gate row in its place), the gate opens the
solo hall, Sinmu's scene holds its native 39 s, the latch lands,
and the report pays the advertised EXP. Leaving early keeps
nothing, and a stranger inside is shown the door.

The doors (invitation, returns, frame pushes) and the programme
clock are stubs; definitions and completion are the production
ones.

===========================================================================
*/
package quest

import (
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const baekryoungTestDivision = "baekryoung-test"

// The later client's rows around the chain's tenth step, in the
// shipped layout (questdata's 11 columns; questcontentsdata's later
// 17 cut to the v1.150 layout's 13 by the import - the fixture
// writes the 13). Steps 9 and 11 stand as rows the tenth step's
// prerequisite and contents name; neither carries a spec yet.
var baekryoungQuestRows = []string{
	"1\t303\tQNO_TQ_BAEKRYOUNG_9\t98\tdesc\tSN_QNO_TQ_BAEKRYOUNG_9\tSN_PAY_QNO_TQ_BAEKRYOUNG_9\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_9\tSN_NN_QNO_TQ_BAEKRYOUNG_9\tSN_NC_QNO_TQ_BAEKRYOUNG_9",
	"1\t304\tQNO_TQ_BAEKRYOUNG_10\t98\tdesc\tSN_QNO_TQ_BAEKRYOUNG_10\tSN_PAY_QNO_TQ_BAEKRYOUNG_10\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_10\tSN_NN_QNO_TQ_BAEKRYOUNG_10\tSN_NC_QNO_TQ_BAEKRYOUNG_10",
	"1\t305\tQNO_TQ_BAEKRYOUNG_11\t98\tdesc\tSN_QNO_TQ_BAEKRYOUNG_11\tSN_PAY_QNO_TQ_BAEKRYOUNG_11\txxx\tSN_PAYCON_QNO_TQ_BAEKRYOUNG_11\tSN_NN_QNO_TQ_BAEKRYOUNG_11\tSN_NC_QNO_TQ_BAEKRYOUNG_11",
}

var baekryoungContentsRows = []string{
	"QNO_TQ_BAEKRYOUNG_10\tname\t3\tQNO_TQ_BAEKRYOUNG_11\t1\tSN_CON_QNO_TQ_BAEKRYOUNG_10_01\txxx\txxx\txxx\txxx\txxx\txxx\txxx",
}

/*
================
baekryoungStagedDir

The shipped textdata with the tomb rows appended, in a scratch dir:
what the build's tomb import lays into the variant, staged by hand
so the test runs before any variant build carries the rows.
================
*/
func baekryoungStagedDir(t *testing.T) string {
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
	appendRows("questdata.txt", baekryoungQuestRows)
	appendRows("questcontentsdata.txt", baekryoungContentsRows)
	return dir
}

// baekryoungWorld is one fixture: captured door outcomes (invites,
// pushes, returns, closes) and the programme clock.
type baekryoungWorld struct {
	rt       *Runtime
	def      *Definition
	nowMs    *int64
	lease    instance.Lease
	division enterworld.StaticCharacterSource
	invites  []InstanceInviteCall
	pushed   map[string][]wire.Frame
	returned []string
	closed   []instance.Lease
}

/*
================
newBaekryoungWorld

A runtime on the staged catalog with the instanced-world doors
stubbed and a roster of characters in one division.
================
*/
func newBaekryoungWorld(t *testing.T) *baekryoungWorld {
	t.Helper()
	staged := baekryoungStagedDir(t)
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
	w := &baekryoungWorld{rt: rt, division: division, pushed: make(map[string][]wire.Frame)}
	w.nowMs = new(int64)
	*w.nowMs = 1_000_000
	w.lease = instance.Lease{ID: instance.Pack(baekryoung10Definition, 3), Generation: 1}
	rt.NowMs = func() int64 { return *w.nowMs }
	rt.InstanceInvite = func(_ *enterworld.Character, call InstanceInviteCall) InstanceInviteOutcome {
		w.invites = append(w.invites, call)
		return InstanceInviteOutcome{Opened: true, LeaderIn: true, Lease: w.lease}
	}
	rt.InstanceReturn = func(c *enterworld.Character) bool { w.returned = append(w.returned, c.Name); return true }
	rt.InstanceClose = func(lease instance.Lease) { w.closed = append(w.closed, lease) }
	rt.PushCharacterFrames = func(name string, frames []wire.Frame) { w.pushed[name] = append(w.pushed[name], frames...) }
	def, exists := rt.Defs.ByCodename(baekryoung10QuestCodename)
	if !exists {
		t.Fatal("Baekryoung 10 is not loaded")
	}
	w.def = def
	rt.RegisterBaekryoung10Programme()
	return w
}

/*
================
baekryoungCharacter

One fixture character standing in one division: level 100, the
chain's ninth step completed.
================
*/
func (w *baekryoungWorld) character(name string) *enterworld.Character {
	c := questCharacter()
	c.Name = name
	*c.Level = 100
	experience := int64(0)
	c.Experience = &experience
	c.CompletedQuestIds = []uint32{303}
	w.division[baekryoungTestDivision] = append(w.division[baekryoungTestDivision], c)
	return c
}

/*
================
baekryoungAccept

A fixture character that has accepted In Search of the White Snake.
================
*/
func (w *baekryoungWorld) accept(t *testing.T, name string) *enterworld.Character {
	t.Helper()
	c := w.character(name)
	if _, err := w.rt.StartQuest(c, baekryoung10QuestCodename); err != nil {
		t.Fatal(err)
	}
	return c
}

/*
================
baekryoungEvent

One instance lifecycle event on the fixture layer.
================
*/
func (w *baekryoungWorld) event(kind InstanceEventKind, name string) {
	w.rt.DispatchInstanceEvent(InstanceEvent{Kind: kind, Division: baekryoungTestDivision,
		Definition: baekryoung10Definition, World: w.lease.ID, Name: name})
}

/*
================
baekryoungOption

The one talk row of a kind at Baekryong: the completion row for the
quest codename, the travel row for its travel token (kind names
which). Nil when the talk carries neither.
================
*/
func (w *baekryoungWorld) option(c *enterworld.Character, codename string) *NpcOption {
	for i := range w.rt.OptionsForNpc(c, baekryoung10NpcCodename) {
		option := w.rt.OptionsForNpc(c, baekryoung10NpcCodename)[i]
		if option.Codename == codename {
			return &option
		}
	}
	return nil
}

/*
================
TestBaekryoung10SpecLoads

The staged spec: a talk at Baekryong behind step 9 (external until
its own spec lands), one completion, the advertised EXP.
================
*/
func TestBaekryoung10SpecLoads(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoungWorld(t)
	if w.def.RefID != 304 || w.def.Level != 98 || w.def.Objective != ObjectiveTalk ||
		w.def.StartNpcCodename != baekryoung10NpcCodename || w.def.EndNpcCodename != baekryoung10NpcCodename ||
		w.def.RewardExp != baekryoung10RewardExp || len(w.def.RewardItems) != 0 {
		t.Fatalf("step 10 spec %+v", w.def)
	}
	if len(w.def.RequiredQuestIDs) != 1 || w.def.RequiredQuestIDs[0] != 303 {
		t.Fatalf("step 10 prerequisite %v, want step 9's row id", w.def.RequiredQuestIDs)
	}
	if _, loaded := w.rt.Defs.ByCodename(baekryoung9QuestCodename); loaded {
		t.Fatal("step 9 carries a spec before its slice lands")
	}
}

/*
================
TestBaekryoung10SceneFlow

Baekryong offers no report before the scene - the secret-gate row
stands in its place. The gate opens the solo hall on the native
deadline; Sinmu speaks at the open; before 39 s nothing is earned;
at 39 s the latch lands with the parting line, the traveller is
returned, the layer closes, and the report at Baekryong pays.
================
*/
func TestBaekryoung10SceneFlow(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoungWorld(t)
	c := w.accept(t, "Traveller")
	if row := w.option(c, baekryoung10QuestCodename); row != nil && row.Complete {
		t.Fatalf("the report is offered before the scene: %+v", row)
	}
	code := baekryoung10TravelPrefix + baekryoung10QuestCodename
	row := w.option(c, code)
	if row == nil || row.TitleSymbol != baekryoung10SymTravelTitle || !row.Complete || row.PromptSymbol != baekryoung10SymTravelAsk {
		t.Fatalf("travel row %+v", row)
	}
	if _, err := w.rt.AdvanceNpcQuest(c, code, baekryoung10NpcCodename); err != nil {
		t.Fatal(err)
	}
	if len(w.invites) != 1 || w.invites[0].Definition != baekryoung10Definition || !w.invites[0].Solo ||
		w.invites[0].Entry != baekryoung10EntrySpawn ||
		w.invites[0].DeadlineMs != *w.nowMs+baekryoung10LayerLifetimeMs {
		t.Fatalf("invites %+v", w.invites)
	}
	w.event(InstanceEventSetup, "")
	w.event(InstanceEventEnter, c.Name)
	w.event(InstanceEventUpdate, "")
	for _, line := range baekryoung10SceneLines {
		if !hasNotice(w.pushed[c.Name], line) {
			t.Fatalf("Sinmu never spoke %s; pushed %v", line, w.pushed[c.Name])
		}
	}
	*w.nowMs += baekryoung10SceneMs - 1
	w.event(InstanceEventUpdate, "")
	if w.rt.baekryoung10SceneSeen(c, w.def) {
		t.Fatal("the latch landed before the scene's 39 s")
	}
	*w.nowMs++
	w.event(InstanceEventUpdate, "")
	if !w.rt.baekryoung10SceneSeen(c, w.def) {
		t.Fatal("the latch never landed at the scene's end")
	}
	if !hasNotice(w.pushed[c.Name], baekryoung10SymParting) {
		t.Fatal("Sinmu's parting line never arrived")
	}
	if len(w.returned) != 1 || w.returned[0] != c.Name || len(w.closed) != 1 || w.closed[0] != w.lease {
		t.Fatalf("returned %v closed %v", w.returned, w.closed)
	}
	done := w.option(c, baekryoung10QuestCodename)
	if done == nil || !done.Complete || done.PromptSymbol != baekryoung10SymComplete {
		t.Fatalf("the report row after the scene: %+v", done)
	}
	if _, err := w.rt.AdvanceNpcQuest(c, baekryoung10QuestCodename, baekryoung10NpcCodename); err != nil {
		t.Fatal(err)
	}
	completed := false
	for _, id := range c.CompletedQuestIds {
		completed = completed || id == w.def.RefID
	}
	if !completed {
		t.Fatal("step 10 never completed")
	}
	if *c.Experience != baekryoung10RewardExp {
		t.Fatalf("experience = %d, want the advertised %d", *c.Experience, baekryoung10RewardExp)
	}
}

/*
================
TestBaekryoung10LeaveEarlyKeepsNothing

Out of the hall before the scene ends: the layer closes behind the
traveller, no latch is kept, and the gate offers itself again.
================
*/
func TestBaekryoung10LeaveEarlyKeepsNothing(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoungWorld(t)
	c := w.accept(t, "EarlyLeaver")
	code := baekryoung10TravelPrefix + baekryoung10QuestCodename
	if _, err := w.rt.AdvanceNpcQuest(c, code, baekryoung10NpcCodename); err != nil {
		t.Fatal(err)
	}
	w.event(InstanceEventSetup, "")
	w.event(InstanceEventEnter, c.Name)
	w.event(InstanceEventUpdate, "")
	w.event(InstanceEventLeave, c.Name)
	if len(w.closed) != 1 || w.closed[0] != w.lease {
		t.Fatalf("the emptied hall never closed: %v", w.closed)
	}
	if w.rt.baekryoung10SceneSeen(c, w.def) {
		t.Fatal("leaving early kept the scene's latch")
	}
	if _, err := w.rt.AdvanceNpcQuest(c, code, baekryoung10NpcCodename); err != nil {
		t.Fatalf("the gate refuses a second entry: %v", err)
	}
	if len(w.invites) != 2 {
		t.Fatalf("invites %+v", w.invites)
	}
}

/*
================
TestBaekryoung10ActivatedEjectsStranger

A resident who is neither doing nor has finished this quest hears
the instance-condition line and is returned.
================
*/
func TestBaekryoung10ActivatedEjectsStranger(t *testing.T) {
	clientdata.RequireGameData(t)
	w := newBaekryoungWorld(t)
	stranger := w.character("Stranger")
	stranger.CompletedQuestIds = nil
	packed := uint32(w.lease.ID)
	stranger.World = &enterworld.CharacterWorld{PackedInstance: &packed, InstanceReturn: &domain.InstanceReturnAnchor{}}
	w.event(InstanceEventActivated, stranger.Name)
	if !hasNotice(w.pushed[stranger.Name], baekryoung10SymCondition) {
		t.Fatal("the stranger never heard the condition line")
	}
	if len(w.returned) != 1 || w.returned[0] != stranger.Name {
		t.Fatalf("returned %v", w.returned)
	}
}
