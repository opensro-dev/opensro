/*
===========================================================================

baekryoung4_capture_test.go - Baekryoung step 4, Capturing Sarin Yeom

Accept at Yangyun (five Dream Powder land, and again a day while none
is held), spend the powder on the selected snake (refusals keep it,
the roll spends it either way), walk the captured snake back inside
sixty minutes, and lose it to the clock, to its death and to the
owner's. The action lane's doors stand stubbed exactly where the
composition root wires them (wiring_quests.go).

===========================================================================
*/
package quest

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/calendar"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
)

// baekryoung4Doors records the action lane's side of the capture.
type baekryoung4Doors struct {
	selected  string
	where     simulation.Spawn
	hasTarget bool
	retired   int
	raised    string
	dismissed int
}

/*
================
newBaekryoung4Runtime

A chain runtime with the capture doors stubbed and a winning roll.
================
*/
func newBaekryoung4Runtime(t *testing.T) (*Runtime, *enterworld.Character, *baekryoung4Doors) {
	t.Helper()
	rt, _ := newBaekryoungChainRuntime(t)
	c := baekryoungChainCharacter(295, 296, 297)
	doors := &baekryoung4Doors{selected: baekryoung4WildSnake, hasTarget: true}
	rt.SelectedMonster = func(*enterworld.Character) (string, simulation.Spawn, bool) {
		return doors.selected, doors.where, doors.hasTarget
	}
	rt.RetireSelectedMonster = func(*enterworld.Character) bool {
		doors.retired++
		return true
	}
	rt.RaiseCapturedFollower = func(c *enterworld.Character, codename string) []wire.Frame {
		doors.raised = codename
		c.CapturedCOS = &domain.CharacterCOS{Codename: codename, Summoned: true}
		return []wire.Frame{{Opcode: wire.OpCosRecordCreate}}
	}
	rt.DismissCapturedFollower = func(c *enterworld.Character) []wire.Frame {
		doors.dismissed++
		c.CapturedCOS = nil
		return []wire.Frame{{Opcode: wire.OpObjectDespawn}}
	}
	rt.CaptureRoll = func() (uint32, error) { return 0, nil }
	return rt, c, doors
}

// The fixture row's identity for the step (baekryoungChainQuestRows).
const baekryoung4RefID = 298

/*
================
baekryoung4Record

The step's active record, or a failed test.
================
*/
func baekryoung4Record(t *testing.T, c *enterworld.Character) enterworld.ActiveQuestRecord {
	t.Helper()
	for _, record := range c.ActiveQuests {
		if record.RefID == baekryoung4RefID {
			return record
		}
	}
	t.Fatal("step 4 is not active")
	return enterworld.ActiveQuestRecord{}
}

/*
================
baekryoung4Option

One of Yangyun's rows for the step, by prompt symbol.
================
*/
func baekryoung4Option(rt *Runtime, c *enterworld.Character, symbol string) (NpcOption, bool) {
	for _, option := range rt.OptionsForNpc(c, baekryoungNpcYangyun) {
		if option.PromptSymbol == symbol {
			return option, true
		}
	}
	return NpcOption{}, false
}

/*
================
TestBaekryoung4CaptureAndPay
================
*/
func TestBaekryoung4CaptureAndPay(t *testing.T) {
	clientdata.RequireGameData(t)
	rt, c, doors := newBaekryoung4Runtime(t)
	if _, err := rt.StartQuest(c, baekryoung4QuestCodename); err != nil {
		t.Fatal(err)
	}
	if held := baekryoungHeldCount(c, baekryoungItemDreamPowder); held != 5 {
		t.Fatalf("acceptance granted %d Dream Powder, want 5", held)
	}
	if _, err := rt.AdvanceNpcQuest(c, baekryoung4QuestCodename, baekryoungNpcYangyun); err == nil {
		t.Fatal("Yangyun paid before any capture")
	}
	if _, found := baekryoung4Option(rt, c, baekryoung4SymComplete); found {
		t.Fatal("the completion row opened before the capture")
	}
	if option, found := baekryoung4Option(rt, c, baekryoung4SymNotAchieved); !found || !option.Informational {
		t.Fatal("Yangyun does not answer the not-achieved line while the snake is free")
	}
	at := simulation.Spawn{}
	doors.hasTarget = false
	if frames, used := rt.BeginItemUse(c, baekryoungItemDreamPowder, at, 0); used || !notifiedWith(frames, noSelectedTarget) {
		t.Fatal("the powder worked with nothing selected")
	}
	doors.hasTarget = true
	doors.selected = "MOB_TQ_TOMBARCHER"
	if frames, used := rt.BeginItemUse(c, baekryoungItemDreamPowder, at, 0); used || !notifiedWith(frames, baekryoung4SymWrongTarget) {
		t.Fatal("the powder worked on another monster")
	}
	doors.selected = baekryoung4WildSnake
	doors.where = simulation.Spawn{X: 10000}
	if frames, used := rt.BeginItemUse(c, baekryoungItemDreamPowder, at, 0); used || !notifiedWith(frames, "UIIT_MSG_QUEST_ERR_TOO_FAR_FROM_CATCH_MONSTER") {
		t.Fatal("the powder worked from too far away")
	}
	doors.where = simulation.Spawn{}
	rt.CaptureRoll = func() (uint32, error) { return 99, nil }
	if frames, used := rt.BeginItemUse(c, baekryoungItemDreamPowder, at, 0); !used || !notifiedWith(frames, baekryoung4SymCaptureFailed) {
		t.Fatal("a failed roll did not spend the powder and say so")
	}
	if doors.retired != 0 || doors.raised != "" {
		t.Fatal("a failed roll retired or raised something")
	}
	rt.CaptureRoll = func() (uint32, error) { return 0, nil }
	frames, used := rt.BeginItemUse(c, baekryoungItemDreamPowder, at, 0)
	if !used || !notifiedWith(frames, baekryoung4SymAchievedNow) {
		t.Fatal("the capture did not land")
	}
	if doors.retired != 1 || doors.raised != baekryoung4CapturedSnake {
		t.Fatalf("retired %d, raised %q", doors.retired, doors.raised)
	}
	if record := baekryoung4Record(t, c); record.RemainingMinutes != baekryoung4CaptureMinutes {
		t.Fatalf("escort clock %d, want %d", record.RemainingMinutes, baekryoung4CaptureMinutes)
	}
	if frames, used := rt.BeginItemUse(c, baekryoungItemDreamPowder, at, 0); used || !notifiedWith(frames, baekryoung4SymAlready) {
		t.Fatal("a second capture started over the first")
	}
	if option, found := baekryoung4Option(rt, c, baekryoung4SymComplete); !found || !option.Complete {
		t.Fatal("the completion row did not open with the snake beside the player")
	}
	if _, err := rt.AdvanceNpcQuest(c, baekryoung4QuestCodename, baekryoungNpcYangyun); err != nil {
		t.Fatal(err)
	}
	if *c.Experience != baekryoung4RewardExp {
		t.Fatalf("paid %d EXP, want %d", *c.Experience, baekryoung4RewardExp)
	}
	if doors.dismissed != 1 || c.CapturedCOS != nil {
		t.Fatal("the pay did not retire the snake")
	}
	if held := baekryoungHeldCount(c, baekryoungItemDreamPowder); held != 0 {
		t.Fatalf("completion left %d Dream Powder", held)
	}
}

/*
================
TestBaekryoung4SupplyRefill
================
*/
func TestBaekryoung4SupplyRefill(t *testing.T) {
	clientdata.RequireGameData(t)
	rt, c, _ := newBaekryoung4Runtime(t)
	day := uint16(10)
	rt.CalendarNow = func() calendar.Value { return calendar.Value{Day: day} }
	if _, err := rt.StartQuest(c, baekryoung4QuestCodename); err != nil {
		t.Fatal(err)
	}
	spendPowder := func() {
		t.Helper()
		rows := c.MissionInventory[:0]
		for _, row := range c.MissionInventory {
			if row.Codename != baekryoungItemDreamPowder {
				rows = append(rows, row)
			}
		}
		c.MissionInventory = rows
	}
	// The acceptance grant is the day's grant: spent powder is not
	// replaced until tomorrow (the talk's exhausted line, _08).
	spendPowder()
	if option, found := baekryoung4Option(rt, c, baekryoung4SymSupplyExhausted); !found || !option.Informational {
		t.Fatal("a same-day refill was not refused with the exhausted line")
	}
	if _, err := rt.PrepareNpcQuest(c, captureSupplyPrefix+baekryoung4QuestCodename, baekryoungNpcYangyun); err == nil {
		t.Fatal("a same-day refill prepared")
	}
	day++
	token, err := rt.PrepareNpcQuest(c, captureSupplyPrefix+baekryoung4QuestCodename, baekryoungNpcYangyun)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := rt.AdvanceNpcQuest(c, token, baekryoungNpcYangyun); err != nil {
		t.Fatal(err)
	}
	if held := baekryoungHeldCount(c, baekryoungItemDreamPowder); held != 5 {
		t.Fatalf("the next day's refill granted %d Dream Powder, want 5", held)
	}
}

/*
================
TestBaekryoung4ClockAndDeaths
================
*/
func TestBaekryoung4ClockAndDeaths(t *testing.T) {
	clientdata.RequireGameData(t)
	rt, c, doors := newBaekryoung4Runtime(t)
	if _, err := rt.StartQuest(c, baekryoung4QuestCodename); err != nil {
		t.Fatal(err)
	}
	capture := func() {
		t.Helper()
		if _, used := rt.BeginItemUse(c, baekryoungItemDreamPowder, simulation.Spawn{}, 0); !used {
			t.Fatal("the capture did not land")
		}
	}
	capture()
	var frames []wire.Frame
	for minute := 0; minute < 50; minute++ {
		frames = rt.AdvanceMinute(c)
	}
	if record := baekryoung4Record(t, c); record.RemainingMinutes != 10 {
		t.Fatalf("clock %d after fifty minutes, want 10", record.RemainingMinutes)
	}
	if !notifiedWith(frames, baekryoung4SymTenMinutes) {
		t.Fatal("the ten-minute warning never came")
	}
	for minute := 0; minute < 5; minute++ {
		frames = rt.AdvanceMinute(c)
	}
	if !notifiedWith(frames, baekryoung4SymFiveMinutes) {
		t.Fatal("the five-minute warning never came")
	}
	for minute := 0; minute < 5; minute++ {
		frames = rt.AdvanceMinute(c)
	}
	if !notifiedWith(frames, baekryoung4SymEscaped) {
		t.Fatal("the expiry never said the snake escaped")
	}
	if record := baekryoung4Record(t, c); record.RemainingMinutes != 0 {
		t.Fatal("the clock survived its expiry")
	}
	if doors.dismissed != 1 || c.CapturedCOS != nil {
		t.Fatal("the expiry did not retire the snake")
	}
	// The snake's own death: the action lane clears the record
	// first (cosdeath.go), then the quest hears it.
	capture()
	c.CapturedCOS = nil
	if frames := rt.NoteCapturedFollowerDeath(c); !notifiedWith(frames, baekryoung4SymSnakeDied) {
		t.Fatal("the snake's death went unanswered")
	}
	if record := baekryoung4Record(t, c); record.RemainingMinutes != 0 {
		t.Fatal("the clock survived the snake's death")
	}
	// The owner's death releases through the shared fatal path.
	capture()
	if frames, changed := rt.ReleaseCapturesOnDeath(c); !changed || !notifiedWith(frames, baekryoung4SymOwnerDied) {
		t.Fatal("the owner's death did not release the snake")
	}
	if doors.dismissed != 2 || c.CapturedCOS != nil {
		t.Fatal("the owner's death left the snake standing")
	}
	// A relog loses the runtime-only follower: the saved clock
	// clears silently on the next minute pulse.
	capture()
	c.CapturedCOS = nil
	frames = rt.AdvanceMinute(c)
	if notifiedWith(frames, baekryoung4SymEscaped) {
		t.Fatal("a relog loss announced an escape")
	}
	if record := baekryoung4Record(t, c); record.RemainingMinutes != 0 {
		t.Fatal("the relogged clock kept counting")
	}
}
