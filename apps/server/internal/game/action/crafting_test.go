/*
===========================================================================

crafting_test.go - recipe lessons and crafting batches through their
request handlers (#4575)

===========================================================================
*/
package action

import (
	"bytes"
	"encoding/binary"
	"slices"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/wire"
)

const (
	craftTestRecipe  uint32 = 20101
	craftTestElement uint32 = 700
	craftTestStone   uint32 = 701
	craftTestResult  uint32 = 702
	craftTestOther   uint32 = 703

	craftTestDegree      = 3
	craftTestElementSlot = 21
	craftTestStoneSlot   = 22
	craftTestSeconds     = 2
	craftTestPrice       = 800
	// The fixture's materials last for this many pieces.
	craftTestPieces = 3
)

/*
================
craftRuntime

A character beside a teaching NPC, with materials for three pieces of a
recipe they have not learned.
================
*/
func craftRuntime() (*Runtime, *enterworld.Character) {
	c := testCharacter()
	rt := selectTestRuntime(c)
	rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true, AtPlayer: true}
	rt.AlchemyRoll = func() (uint32, error) { return 0, nil }
	rt.Alchemy = &alchemy.Catalog{Items: map[string]alchemy.Reference{}}
	flags := wire.PackTypeFlags(3, 3, 11, 5)
	for name, id := range map[string]uint32{"ELEMENT": craftTestElement, "OTHER": craftTestOther, "STONE": craftTestStone, "RESULT": craftTestResult} {
		rt.Alchemy.Items[name] = alchemy.Reference{ID: id, Name: name, Stack: 50}
	}
	element := rt.Alchemy.Items["ELEMENT"]
	element.Flags, element.Class = flags, craftTestDegree
	rt.Alchemy.Items["ELEMENT"] = element
	amount := func(id uint32, name string, count uint32) alchemy.CraftAmount {
		return alchemy.CraftAmount{RefObjID: id, Codename: name, Amount: count}
	}
	rt.Alchemy.Crafting = &alchemy.CraftRules{
		Recipes: map[uint32]alchemy.CraftRecipe{craftTestRecipe: {ID: craftTestRecipe, Code: "MK_TEST", Level: 1, Seconds: craftTestSeconds,
			Materials: []alchemy.CraftGroup{
				{One: true, Items: []alchemy.CraftAmount{amount(craftTestElement, "ELEMENT", 5), amount(craftTestOther, "OTHER", 10)}},
				{Items: []alchemy.CraftAmount{amount(craftTestStone, "STONE", 2)}},
			},
			Results: []alchemy.CraftResult{{CraftAmount: amount(craftTestResult, "RESULT", 1), Chance: 32768}},
		}},
		Lessons: map[string]map[uint32]uint64{rt.NpcRoster[0].Codename: {craftTestRecipe: craftTestPrice}},
	}
	c.MissionInventory = append(c.MissionInventory,
		enterworld.InventoryRow{Slot: craftTestElementSlot, RefObjID: craftTestElement, Codename: "ELEMENT", TypeFlags: flags, StackCount: 5 * craftTestPieces},
		enterworld.InventoryRow{Slot: craftTestStoneSlot, RefObjID: craftTestStone, Codename: "STONE", TypeFlags: flags, StackCount: 2 * craftTestPieces})
	return rt, c
}

/*
================
craftRecipeBytes
================
*/
func craftRecipeBytes(p []byte) []byte {
	p = binary.LittleEndian.AppendUint32(p, craftTestRecipe)
	return append(binary.LittleEndian.AppendUint16(p, uint16(len("MK_TEST"))), "MK_TEST"...)
}

/*
================
craftLesson
================
*/
func craftLesson(npc uint32) []byte {
	return craftRecipeBytes(binary.LittleEndian.AppendUint32(nil, npc))
}

/*
================
craftStart
================
*/
func craftStart(count uint8) []byte {
	return append(craftRecipeBytes([]byte{1}), 2, craftTestElementSlot, craftTestStoneSlot, count)
}

/*
================
craftAnswer

The payload of the one frame with op; nil without one.
================
*/
func craftAnswer(op uint16, frames []wire.Frame) []byte {
	at := slices.IndexFunc(frames, func(f wire.Frame) bool { return f.Opcode == op })
	if at < 0 {
		return nil
	}
	return frames[at].Payload
}

/*
================
refusedWith
================
*/
func refusedWith(code alchemy.CraftRefusal) []byte {
	return []byte{2, byte(code), byte(code >> 8)}
}

/*
================
craftTicks

The answers of the batch over seconds, one tick a second.
================
*/
func craftTicks(rt *Runtime, c *enterworld.Character, seconds int) [][]byte {
	var answers [][]byte
	start := rt.Now().UnixMilli()
	for second := 1; second <= seconds; second++ {
		frames := rt.advanceCompoundJob(compoundKey{testDivision, c.Name}, start+int64(second)*craftMsPerSecond)
		if answer := craftAnswer(alchemy.OpCraftResult, frames); answer != nil {
			answers = append(answers, answer)
		}
	}
	return answers
}

/*
================
craftStack
================
*/
func craftStack(c *enterworld.Character, id uint32) int64 {
	held := int64(0)
	for _, row := range c.MissionInventory {
		if row.RefObjID == id {
			held += row.StackCount
		}
	}
	return held
}

/*
================
TestCraftLessonTakesTheGoldOnce
================
*/
func TestCraftLessonTakesTheGoldOnce(t *testing.T) {
	rt, c := craftRuntime()
	npc, gold := rt.NpcRoster[0].ObjectID, goldOf(c)
	frames := rt.HandleCraftLesson(testDivision, c, craftLesson(npc))
	want := wire.GoldRefresh{Balance: gold - craftTestPrice}.Encode()
	if answer := craftAnswer(alchemy.OpCraftLessonResult, frames); len(answer) == 0 || answer[0] != 1 {
		t.Fatalf("lesson answered %x", answer)
	}
	if got := craftAnswer(wire.OpPointsUpdate, frames); !bytes.Equal(got, want) || goldOf(c) != gold-craftTestPrice {
		t.Fatalf("the lesson left %d gold and sent %x", goldOf(c), got)
	}
	again := craftAnswer(alchemy.OpCraftLessonResult, rt.HandleCraftLesson(testDivision, c, craftLesson(npc)))
	if !bytes.Equal(again, refusedWith(alchemy.CraftErrLearned)) || goldOf(c) != gold-craftTestPrice || !slices.Equal(c.Recipes(), []uint32{craftTestRecipe}) {
		t.Fatalf("a second lesson answered %x with %d gold left, recipes %v", again, goldOf(c), c.Recipes())
	}
}

/*
================
TestCraftLessonRefusals

A refused lesson keeps the gold and teaches nothing.
================
*/
func TestCraftLessonRefusals(t *testing.T) {
	cases := map[string]struct {
		spoil func(*Runtime, *enterworld.Character)
		code  alchemy.CraftRefusal
	}{
		"no NPC there":        {func(rt *Runtime, _ *enterworld.Character) { rt.NpcSpawn.Enabled = false }, alchemy.CraftErrCondition},
		"not its recipe":      {func(rt *Runtime, _ *enterworld.Character) { rt.Alchemy.Crafting.Lessons = nil }, alchemy.CraftErrNoRecipe},
		"too little gold":     {func(_ *Runtime, c *enterworld.Character) { setGold(c, craftTestPrice-1) }, alchemy.CraftErrGold},
		"a dead character":    {func(_ *Runtime, c *enterworld.Character) { c.CurrentHP = new(int64) }, alchemy.CraftErrCondition},
		"a deleted character": {func(_ *Runtime, c *enterworld.Character) { c.DeletePending = true }, alchemy.CraftErrCondition},
	}
	for name, test := range cases {
		t.Run(name, func(t *testing.T) {
			rt, c := craftRuntime()
			test.spoil(rt, c)
			gold := goldOf(c)
			answer := craftAnswer(alchemy.OpCraftLessonResult, rt.HandleCraftLesson(testDivision, c, craftLesson(rt.NpcRoster[0].ObjectID)))
			if !bytes.Equal(answer, refusedWith(test.code)) || goldOf(c) != gold || c.LearnedRecipes != nil {
				t.Fatalf("answered %x with %d of %d gold, recipes %v", answer, goldOf(c), gold, c.Recipes())
			}
		})
	}
}

/*
================
TestCraftRecipeEveryoneKnows

Nobody learned it, and it starts.
================
*/
func TestCraftRecipeEveryoneKnows(t *testing.T) {
	rt, c := craftRuntime()
	rt.Alchemy.Crafting.Untaught = []uint32{craftTestRecipe}
	if frames := rt.HandleCraft(testDivision, c, craftStart(1)); frames != nil {
		t.Fatalf("the start answered %+v", frames)
	}
	if answers := craftTicks(rt, c, craftTestSeconds); len(answers) != 1 || craftStack(c, craftTestResult) != 1 {
		t.Fatalf("answers %x, %d pieces", answers, craftStack(c, craftTestResult))
	}
}

/*
================
TestCraftBatchMakesEveryPiece

Each piece takes the recipe's seconds and spends its own materials.
================
*/
func TestCraftBatchMakesEveryPiece(t *testing.T) {
	rt, c := craftRuntime()
	c.LearnRecipe(craftTestRecipe)
	if frames := rt.HandleCraft(testDivision, c, craftStart(craftTestPieces)); frames != nil {
		t.Fatalf("the start answered %+v", frames)
	}
	if answers := craftTicks(rt, c, craftTestSeconds-1); answers != nil {
		t.Fatalf("a piece came early: %x", answers)
	}
	answers := craftTicks(rt, c, craftTestSeconds*craftTestPieces)
	if len(answers) != craftTestPieces || craftStack(c, craftTestResult) != craftTestPieces {
		t.Fatalf("%d answers, %d pieces", len(answers), craftStack(c, craftTestResult))
	}
	if craftStack(c, craftTestElement) != 0 || craftStack(c, craftTestStone) != 0 {
		t.Fatalf("materials left: %+v", c.MissionInventory)
	}
	if _, busy := rt.compoundJob(compoundKey{testDivision, c.Name}); busy {
		t.Fatal("the finished batch still runs")
	}
}

/*
================
TestCraftBatchEnds

What ends a batch keeps its finished piece and takes nothing for the next.
================
*/
func TestCraftBatchEnds(t *testing.T) {
	stopped := []byte{1, 2}
	cases := map[string]struct {
		end  func(*Runtime, *enterworld.Character) []wire.Frame
		want []byte
	}{
		"the stop button": {func(rt *Runtime, c *enterworld.Character) []wire.Frame {
			return rt.HandleCraft(testDivision, c, []byte{2})
		}, stopped},
		"a death": {func(rt *Runtime, c *enterworld.Character) []wire.Frame {
			c.CurrentHP = new(int64)
			return rt.advanceCompoundJob(compoundKey{testDivision, c.Name}, rt.Now().UnixMilli())
		}, stopped},
		"a material gone": {func(rt *Runtime, c *enterworld.Character) []wire.Frame {
			c.MissionInventory = slices.DeleteFunc(c.MissionInventory, func(row enterworld.InventoryRow) bool { return row.RefObjID == craftTestStone })
			return rt.advanceCompoundJob(compoundKey{testDivision, c.Name}, rt.Now().UnixMilli()+2*craftTestSeconds*craftMsPerSecond)
		}, refusedWith(alchemy.CraftErrCondition)},
		// The recipe takes the other element too, but the player did not choose it.
		"another material in its slot": {func(rt *Runtime, c *enterworld.Character) []wire.Frame {
			at := slices.IndexFunc(c.MissionInventory, func(row enterworld.InventoryRow) bool { return row.RefObjID == craftTestElement })
			c.MissionInventory[at].RefObjID, c.MissionInventory[at].Codename = craftTestOther, "OTHER"
			return rt.advanceCompoundJob(compoundKey{testDivision, c.Name}, rt.Now().UnixMilli()+2*craftTestSeconds*craftMsPerSecond)
		}, refusedWith(alchemy.CraftErrCondition)},
	}
	for name, test := range cases {
		t.Run(name, func(t *testing.T) {
			rt, c := craftRuntime()
			c.LearnRecipe(craftTestRecipe)
			rt.HandleCraft(testDivision, c, craftStart(craftTestPieces))
			craftTicks(rt, c, craftTestSeconds)
			answer := craftAnswer(alchemy.OpCraftResult, test.end(rt, c))
			if !bytes.Equal(answer, test.want) {
				t.Fatalf("answered %x, want %x", answer, test.want)
			}
			if more := craftTicks(rt, c, craftTestSeconds*craftTestPieces); more != nil {
				t.Fatalf("the batch went on: %x", more)
			}
			if craftStack(c, craftTestResult) != 1 || craftStack(c, craftTestElement)+craftStack(c, craftTestOther) != 5*(craftTestPieces-1) {
				t.Fatalf("bag after the end: %+v", c.MissionInventory)
			}
		})
	}
}

/*
================
TestCraftStartRefusals
================
*/
func TestCraftStartRefusals(t *testing.T) {
	cases := map[string]struct {
		spoil func(*enterworld.Character)
		code  alchemy.CraftRefusal
	}{
		"not learned": {func(c *enterworld.Character) { c.LearnedRecipes = nil }, alchemy.CraftErrNoRecipe},
		"too few materials": {func(c *enterworld.Character) {
			c.MissionInventory = slices.DeleteFunc(c.MissionInventory, func(row enterworld.InventoryRow) bool { return row.RefObjID == craftTestElement })
		}, alchemy.CraftErrCondition},
		"a dead character": {func(c *enterworld.Character) { c.CurrentHP = new(int64) }, alchemy.CraftErrCondition},
	}
	for name, test := range cases {
		t.Run(name, func(t *testing.T) {
			rt, c := craftRuntime()
			c.LearnRecipe(craftTestRecipe)
			test.spoil(c)
			answer := craftAnswer(alchemy.OpCraftResult, rt.HandleCraft(testDivision, c, craftStart(1)))
			if _, busy := rt.compoundJob(compoundKey{testDivision, c.Name}); busy || !bytes.Equal(answer, refusedWith(test.code)) {
				t.Fatalf("answered %x, running %v", answer, busy)
			}
		})
	}
}

/*
================
TestCraftSharesTheAlchemySlot

A compound's cancel leaves a batch running, and a batch's stop leaves another
alchemy alone.
================
*/
func TestCraftSharesTheAlchemySlot(t *testing.T) {
	rt, c := craftRuntime()
	key := compoundKey{testDivision, c.Name}
	c.LearnRecipe(craftTestRecipe)
	rt.HandleCraft(testDivision, c, craftStart(1))
	rt.HandleAlchemyProcess(testDivision, c, alchemy.OpCompound, []byte{1})
	if job, busy := rt.compoundJob(key); !busy || job.craft == nil {
		t.Fatal("a compound's cancel ended the batch")
	}
	if frames := rt.HandleCraft(testDivision, c, craftStart(1)); frames != nil {
		t.Fatalf("a second batch answered %+v", frames)
	}
	rt.storeCompoundJob(key, compoundJob{character: c, socket: &alchemy.SocketRequest{}})
	if frames := rt.HandleCraft(testDivision, c, []byte{2}); frames != nil {
		t.Fatalf("stopping another alchemy answered %+v", frames)
	}
	if _, busy := rt.compoundJob(key); !busy {
		t.Fatal("the batch's stop ended another alchemy")
	}
}

/*
================
TestCraftingOffAnswersNothing

Native: the v1.150 server knows neither packet.
================
*/
func TestCraftingOffAnswersNothing(t *testing.T) {
	rt, c := craftRuntime()
	c.LearnRecipe(craftTestRecipe)
	rt.Alchemy.Crafting = nil
	if frames := rt.HandleCraftLesson(testDivision, c, craftLesson(rt.NpcRoster[0].ObjectID)); frames != nil {
		t.Fatalf("a lesson answered %+v", frames)
	}
	if frames := rt.HandleCraft(testDivision, c, craftStart(1)); frames != nil {
		t.Fatalf("a craft answered %+v", frames)
	}
}
