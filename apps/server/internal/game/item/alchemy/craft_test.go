/*
===========================================================================

craft_test.go - recipes: loading, learning and crafting a piece (#4575)

===========================================================================
*/
package alchemy

import (
	"encoding/hex"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

const (
	craftEarth uint32 = iota + 1
	craftEarthBig
	craftFire
	craftMagicStone
	craftSocketStone
	craftPotion

	craftRecipeID    uint32 = 21
	craftJobRecipeID uint32 = 33
	craftTeacher            = "NPC_CH_ACCESSORY"
	craftBagEnd      uint8  = 45
	craftRecipeLevel        = 20
	craftStoneStack         = 50
)

var craftNames = map[uint32]string{
	craftEarth: "EARTH_1", craftEarthBig: "EARTH_2", craftFire: "FIRE_1",
	craftMagicStone: "MAGIC_STONE", craftSocketStone: "SOCKET_STONE", craftPotion: "POTION",
}

/*
================
craftTables

The tables of one recipe and its name: 5 or 10 of an element and 2 magic stones make
a stone, and a second in one of four.
================
*/
func craftTables() map[string][]string {
	recipe := slices.Repeat([]string{"xxx"}, 33)
	for column, cell := range map[int]string{0: "1", 1: "21", 2: "MK_RC_STONE_A", 4: "SN_MK_RC_STONE_A", 7: "1", 8: "3",
		9: "20", 12: "1", 13: "0", 14: "3", 15: "M1", 16: "2", 17: "M2", 18: "1", 20: "-1", 21: "R1", 22: "1"} {
		recipe[column] = cell
	}
	return map[string][]string{
		craftRecipeFile: {strings.Join(recipe, "\t")},
		craftMaterialFile: {"1\tM1\tEARTH_1\t5", "1\tM1\tEARTH_2\t10", "1\tM1\tFIRE_1\t5", "1\tM2\tMAGIC_STONE\t2",
			"0\tM1\tPOTION\t1"},
		craftResultFile:  {"1\tR1\tSOCKET_STONE\t1\t1.0", "1\tR1\tSOCKET_STONE\t1\t0.25"},
		craftNameFile:    {"1\tSN_MK_RC_STONE_A\tx\tx\tx\tx\tx\tx\tStone Recipe"},
		craftTeacherFile: {craftTeacher + "\t21\tMK_RC_STONE_A\t1\t21\t80000\tSN\tUI"},
	}
}

/*
================
jobCraftTables

craftTables and a recipe no NPC teaches: 10 magic stones make a potion, a fire
or an earth element.
================
*/
func jobCraftTables() map[string][]string {
	tables := craftTables()
	recipe := strings.Split(tables[craftRecipeFile][0], "\t")
	for column, cell := range map[int]string{1: "33", 2: "MK_RC_JOB", 4: "SN_MK_RC_JOB", 5: "SN_JOB_PIECE", 6: "job.ddj", 7: "3",
		9: "1", 15: "M3", 16: "1", 17: emptyCell, 21: "R3", 22: "2"} {
		recipe[column] = cell
	}
	tables[craftRecipeFile] = append(tables[craftRecipeFile], strings.Join(recipe, "\t"))
	tables[craftMaterialFile] = append(tables[craftMaterialFile], "1\tM3\tMAGIC_STONE\t10")
	tables[craftResultFile] = append(tables[craftResultFile], "1\tR3\tPOTION\t1\t0.5", "1\tR3\tFIRE_1\t1\t0.25", "1\tR3\tEARTH_1\t1\t0.25")
	tables[craftNameFile] = append(tables[craftNameFile], "1\tSN_MK_RC_JOB\tx\tx\tx\tx\tx\tx\tJob Recipe", "1\tSN_JOB_PIECE\tx\tx\tx\tx\tx\tx\tJob Piece")
	return tables
}

/*
================
craftDirectory
================
*/
func craftDirectory(t *testing.T, tables map[string][]string) string {
	t.Helper()
	dir := t.TempDir()
	for name, rows := range tables {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(strings.Join(rows, "\r\n")), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

/*
================
craftCatalog
================
*/
func craftCatalog() *Catalog {
	c := &Catalog{Items: map[string]Reference{}}
	for id, name := range craftNames {
		c.Items[name] = Reference{ID: id, Name: name, Flags: wire.PackTypeFlags(3, 3, 11, 5), Stack: craftStoneStack}
	}
	return c
}

/*
================
craftRules
================
*/
func craftRules(t *testing.T) (*Catalog, *CraftRules) {
	t.Helper()
	c := craftCatalog()
	rules, err := c.LoadCraftRules(craftDirectory(t, craftTables()), CraftSources{SocketStones: true})
	if err != nil {
		t.Fatal(err)
	}
	return c, rules
}

/*
================
craftBag

Items by id and count, from the first bag slot on.
================
*/
func craftBag(pairs ...[2]uint32) []inventory.Item {
	items := make([]inventory.Item, 0, len(pairs))
	for i, pair := range pairs {
		items = append(items, inventory.Item{RefObjID: pair[0], Codename: craftNames[pair[0]],
			TypeFlags: wire.PackTypeFlags(3, 3, 11, 5), Slot: inventory.EquipmentSlotEnd + uint8(i), Quantity: uint16(pair[1])})
	}
	return items
}

/*
================
bagCounts
================
*/
func bagCounts(items []inventory.Item) map[uint8][2]uint32 {
	counts := map[uint8][2]uint32{}
	for _, item := range items {
		counts[item.Slot] = [2]uint32{item.RefObjID, uint32(item.Quantity)}
	}
	return counts
}

/*
================
always
================
*/
func always(value uint32) Roll { return func() (uint32, error) { return value, nil } }

/*
================
TestCraftRulesReadTheTables
================
*/
func TestCraftRulesReadTheTables(t *testing.T) {
	_, rules := craftRules(t)
	recipe := rules.Recipes[craftRecipeID]
	if len(rules.Recipes) != 1 || recipe.Code != "MK_RC_STONE_A" || recipe.Name != "Stone Recipe" ||
		recipe.Level != craftRecipeLevel || recipe.Seconds != 1 || recipe.Order != 3 {
		t.Fatalf("recipe = %+v", rules.Recipes)
	}
	if len(recipe.Materials) != 2 || !recipe.Materials[0].One || recipe.Materials[1].One || len(recipe.Materials[0].Items) != 3 {
		t.Fatalf("materials = %+v", recipe.Materials)
	}
	if want := (CraftAmount{RefObjID: craftEarthBig, Codename: "EARTH_2", Amount: 10}); recipe.Materials[0].Items[1] != want {
		t.Fatalf("second element = %+v", recipe.Materials[0].Items[1])
	}
	if len(recipe.Results) != 2 || recipe.Results[0].Chance != 32768 || recipe.Results[1].Chance != 8192 {
		t.Fatalf("results = %+v", recipe.Results)
	}
	if price := rules.Lessons[craftTeacher][craftRecipeID]; price != 80000 {
		t.Fatalf("lesson costs %d", price)
	}
}

/*
================
TestCraftRulesRefuseDeadTables
================
*/
func TestCraftRulesRefuseDeadTables(t *testing.T) {
	cases := map[string]func(map[string][]string){
		"no name":           func(tables map[string][]string) { delete(tables, craftNameFile) },
		"no recipe":         func(tables map[string][]string) { delete(tables, craftRecipeFile) },
		"no teacher":        func(tables map[string][]string) { delete(tables, craftTeacherFile) },
		"unknown teaching":  func(tables map[string][]string) { tables[craftTeacherFile] = []string{"NPC\t99\tX\t1\t1\t0"} },
		"no material group": func(tables map[string][]string) { delete(tables, craftMaterialFile) },
		"no result group":   func(tables map[string][]string) { delete(tables, craftResultFile) },
		"unstaged item":     func(tables map[string][]string) { tables[craftResultFile][0] = "1\tR1\tMISSING\t1\t1.0" },
		"impossible chance": func(tables map[string][]string) { tables[craftResultFile][0] = "1\tR1\tSOCKET_STONE\t1\t1.5" },
		"another result mode": func(tables map[string][]string) {
			tables[craftRecipeFile][0] = strings.Replace(tables[craftRecipeFile][0], "R1\t1", "R1\t3", 1)
		},
		"another group kind": func(tables map[string][]string) {
			tables[craftRecipeFile][0] = strings.Replace(tables[craftRecipeFile][0], "M1\t2", "M1\t3", 1)
		},
	}
	for name, change := range cases {
		tables := craftTables()
		change(tables)
		if _, err := craftCatalog().LoadCraftRules(craftDirectory(t, tables), CraftSources{SocketStones: true}); err == nil {
			t.Errorf("%s: loaded", name)
		}
	}
}

/*
================
TestCraftRulesKeepTheRecipesOfTheirSettings

A build may hold both settings' recipes; the shard runs its own. Everyone
knows the ones no NPC teaches.
================
*/
func TestCraftRulesKeepTheRecipesOfTheirSettings(t *testing.T) {
	dir := craftDirectory(t, jobCraftTables())
	cases := []struct {
		sources CraftSources
		known   []uint32
		lessons int
	}{
		{CraftSources{SocketStones: true}, []uint32{craftRecipeID}, 1},
		{CraftSources{JobEquipment: true}, []uint32{craftRecipeID, craftJobRecipeID}, 0},
		{CraftSources{SocketStones: true, JobEquipment: true}, []uint32{craftRecipeID, craftJobRecipeID}, 1},
	}
	for _, test := range cases {
		rules, err := craftCatalog().LoadCraftRules(dir, test.sources)
		if err != nil {
			t.Fatalf("%+v: %v", test.sources, err)
		}
		_, stone := rules.Recipes[craftRecipeID]
		job, piece := rules.Recipes[craftJobRecipeID]
		if stone != test.sources.SocketStones || piece != test.sources.JobEquipment || len(rules.Lessons) != test.lessons {
			t.Errorf("%+v: recipes %+v, lessons %v", test.sources, rules.Recipes, rules.Lessons)
		}
		if piece && (!job.OneResult || job.Tab != 3 || job.Makes != "Job Piece" || job.Icon != "job.ddj") {
			t.Errorf("job recipe %+v", job)
		}
		if known := rules.Known([]uint32{craftRecipeID}); !slices.Equal(known, test.known) {
			t.Errorf("%+v: known %v", test.sources, known)
		}
	}
	if _, err := craftCatalog().LoadCraftRules(craftDirectory(t, craftTables()), CraftSources{JobEquipment: true}); err == nil {
		t.Error("loaded job equipment without a recipe of it")
	}
}

/*
================
TestOneResultRecipesRefuseBadTables
================
*/
func TestOneResultRecipesRefuseBadTables(t *testing.T) {
	for name, change := range map[string]func(map[string][]string){
		"no such page": func(tables map[string][]string) {
			tables[craftRecipeFile][1] = strings.Replace(tables[craftRecipeFile][1], "job.ddj\t3", "job.ddj\t9", 1)
		},
		"a lesson for it": func(tables map[string][]string) {
			tables[craftTeacherFile] = append(tables[craftTeacherFile], craftTeacher+"\t33\tMK_RC_JOB\t1\t1\t0\tSN\tUI")
		},
		"a socket stone recipe without its lesson": func(tables map[string][]string) { delete(tables, craftTeacherFile) },
		"chances short of 1":                       func(tables map[string][]string) { tables[craftResultFile] = tables[craftResultFile][:4] },
		"no word for it":                           func(tables map[string][]string) { tables[craftNameFile] = tables[craftNameFile][:2] },
	} {
		tables := jobCraftTables()
		change(tables)
		if _, err := craftCatalog().LoadCraftRules(craftDirectory(t, tables), CraftSources{JobEquipment: true}); err == nil {
			t.Errorf("%s: loaded", name)
		}
	}
}

/*
================
TestCraftPieceMakesOneOfItsResults
================
*/
func TestCraftPieceMakesOneOfItsResults(t *testing.T) {
	c := craftCatalog()
	rules, err := c.LoadCraftRules(craftDirectory(t, jobCraftTables()), CraftSources{JobEquipment: true})
	if err != nil {
		t.Fatal(err)
	}
	bag := craftBag([2]uint32{craftMagicStone, 12})
	for roll, made := range map[uint32]uint32{0: craftPotion, 16383: craftPotion, 16384: craftFire, 24575: craftFire, 24576: craftEarth, 32767: craftEarth} {
		out, err := craftPiece(c, bag, rules.Recipes[craftJobRecipeID], []uint8{13}, craftBagEnd, always(roll))
		if err != nil {
			t.Fatal(err)
		}
		if got, want := bagCounts(out.Items), (map[uint8][2]uint32{13: {craftMagicStone, 2}, 14: {made, 1}}); !maps.Equal(got, want) {
			t.Errorf("roll %d: bag %v, want %v", roll, got, want)
		}
	}
}

/*
================
TestOneResultSharesFillTheWhole

The nine kinds of a piece at the later client's chances. Rounded one by one
they come to 32769, one more than a roll can reach.
================
*/
func TestOneResultSharesFillTheWhole(t *testing.T) {
	chances := []string{"0.27000001", "0.27000001", "5.9999999E-2", "0.13500001", "0.13500001", "2.9999999E-2",
		"4.5000002E-2", "4.5000002E-2", "9.9999998E-3"}
	want := []uint32{8847, 8848, 1966, 4423, 4424, 983, 1475, 1474, 328}
	rows := make([][]string, 0, len(chances))
	for _, chance := range chances {
		rows = append(rows, []string{"1", "R3", "POTION", "1", chance})
	}
	results, err := craftCatalog().craftResults("2", rows)
	if err != nil {
		t.Fatal(err)
	}
	whole := uint32(0)
	for i, result := range results {
		if result.Chance != want[i] {
			t.Errorf("share %d is %d, want %d", i, result.Chance, want[i])
		}
		whole += result.Chance
	}
	if whole != craftChanceWhole {
		t.Fatalf("the shares come to %d, want %d", whole, craftChanceWhole)
	}
}

/*
================
TestCraftLesson
================
*/
func TestCraftLesson(t *testing.T) {
	_, rules := craftRules(t)
	cases := []struct {
		name    string
		npc     string
		level   int64
		gold    uint64
		learned []uint32
		want    error
	}{
		{"taught", craftTeacher, craftRecipeLevel, 80000, nil, nil},
		{"another NPC", "NPC_CH_SMITH", craftRecipeLevel, 80000, nil, CraftErrNoRecipe},
		{"learned", craftTeacher, craftRecipeLevel, 80000, []uint32{craftRecipeID}, CraftErrLearned},
		{"low level", craftTeacher, craftRecipeLevel - 1, 80000, nil, CraftErrLevel},
		{"poor", craftTeacher, craftRecipeLevel, 79999, nil, CraftErrGold},
	}
	for _, test := range cases {
		price, err := rules.Lesson(test.npc, craftRecipeID, test.level, test.gold, test.learned)
		if !errors.Is(err, test.want) || (err == nil) != (price == 80000) {
			t.Errorf("%s: %d, %v", test.name, price, err)
		}
	}
}

/*
================
craftPiece

One piece from what lies in slots now.
================
*/
func craftPiece(c *Catalog, bag []inventory.Item, recipe CraftRecipe, slots []uint8, end uint8, roll Roll) (CraftOutcome, error) {
	stacks, err := recipe.PinMaterials(bag, slots)
	if err != nil {
		return CraftOutcome{}, err
	}
	return c.CraftPiece(bag, recipe, stacks, end, roll)
}

/*
================
TestCraftPieceSpendsOneOfAGroup

Each piece takes one element's amount and the magic stones; a lucky roll
makes a second stone in the same stack.
================
*/
func TestCraftPieceSpendsOneOfAGroup(t *testing.T) {
	c, rules := craftRules(t)
	bag := craftBag([2]uint32{craftEarthBig, 25}, [2]uint32{craftMagicStone, 7})
	for roll, stones := range map[uint32]uint32{8191: 2, 8192: 1} {
		out, err := craftPiece(c, bag, rules.Recipes[craftRecipeID], []uint8{14, 13}, craftBagEnd, always(roll))
		if err != nil {
			t.Fatal(err)
		}
		want := map[uint8][2]uint32{13: {craftEarthBig, 15}, 14: {craftMagicStone, 5}, 15: {craftSocketStone, stones}}
		if got := bagCounts(out.Items); !maps.Equal(got, want) || !slices.Equal(out.Made, []uint8{15}) {
			t.Errorf("roll %d: bag %v, made %v", roll, got, out.Made)
		}
	}
	if bag[0].Quantity != 25 || bag[1].Quantity != 7 {
		t.Error("the bag it was given changed")
	}
}

/*
================
TestCraftPieceReusesAFreedSlot

A full bag still has room when the piece uses a stack up, and the client is
told to empty the slot before it is filled again.
================
*/
func TestCraftPieceReusesAFreedSlot(t *testing.T) {
	c, rules := craftRules(t)
	bag := craftBag([2]uint32{craftFire, 5}, [2]uint32{craftMagicStone, 4})
	out, err := craftPiece(c, bag, rules.Recipes[craftRecipeID], []uint8{13, 14}, 15, always(32767))
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(out.Made, []uint8{13}) || bagCounts(out.Items)[13] != [2]uint32{craftSocketStone, 1} {
		t.Fatalf("made %v, bag %v", out.Made, bagCounts(out.Items))
	}
	var opcodes []uint16
	for _, frame := range CraftPieceFrames(bag, out) {
		opcodes = append(opcodes, frame.Opcode)
	}
	if !slices.Equal(opcodes, []uint16{0x3645, 0x3645, 0xb06d, OpCraftResult}) {
		t.Fatalf("frames %x", opcodes)
	}
}

/*
================
TestCraftPieceRefusals
================
*/
func TestCraftPieceRefusals(t *testing.T) {
	c, rules := craftRules(t)
	element, stones := [2]uint32{craftEarth, 6}, [2]uint32{craftMagicStone, 3}
	cases := []struct {
		name  string
		bag   []inventory.Item
		slots []uint8
		end   uint8
		want  error
	}{
		{"too few of the element", craftBag([2]uint32{craftEarth, 4}, stones), []uint8{13, 14}, craftBagEnd, CraftErrCondition},
		{"two elements", craftBag(element, [2]uint32{craftFire, 6}, stones), []uint8{13, 14, 15}, craftBagEnd, CraftErrCondition},
		{"two stacks of one element", craftBag(element, element, stones), []uint8{13, 14, 15}, craftBagEnd, CraftErrCondition},
		{"no magic stone", craftBag(element, stones), []uint8{13}, craftBagEnd, CraftErrCondition},
		{"an item of no group", craftBag(element, stones, [2]uint32{craftPotion, 1}), []uint8{13, 14, 15}, craftBagEnd, CraftErrCondition},
		{"one slot twice", craftBag(element, stones), []uint8{13, 14, 13}, craftBagEnd, CraftErrCondition},
		{"an empty slot", craftBag(element, stones), []uint8{13, 14, 20}, craftBagEnd, CraftErrCondition},
		{"a full bag", craftBag(element, stones), []uint8{13, 14}, 15, CraftErrRoom},
	}
	for _, test := range cases {
		if out, err := craftPiece(c, test.bag, rules.Recipes[craftRecipeID], test.slots, test.end, always(0)); !errors.Is(err, test.want) {
			t.Errorf("%s: %+v, %v", test.name, out, err)
		}
	}
}

/*
================
TestCraftPieceKeepsToItsMaterials

The slot holds another element the recipe takes, but not the one the batch
began with.
================
*/
func TestCraftPieceKeepsToItsMaterials(t *testing.T) {
	c, rules := craftRules(t)
	recipe, stones := rules.Recipes[craftRecipeID], [2]uint32{craftMagicStone, 7}
	stacks, err := recipe.PinMaterials(craftBag([2]uint32{craftEarth, 10}, stones), []uint8{13, 14})
	if err != nil {
		t.Fatal(err)
	}
	swapped := craftBag([2]uint32{craftFire, 10}, stones)
	if _, err := recipe.PinMaterials(swapped, []uint8{13, 14}); err != nil {
		t.Fatalf("the other element makes a piece of its own: %v", err)
	}
	if out, err := c.CraftPiece(swapped, recipe, stacks, craftBagEnd, always(0)); !errors.Is(err, CraftErrCondition) {
		t.Fatalf("the swapped material made %+v, %v", out, err)
	}
}

/*
================
TestCraftGroupNeedsEveryItem

No shipped recipe has such a group of more than one item yet.
================
*/
func TestCraftGroupNeedsEveryItem(t *testing.T) {
	both := CraftRecipe{Materials: []CraftGroup{{Items: []CraftAmount{{RefObjID: craftEarth, Amount: 1}, {RefObjID: craftFire, Amount: 2}}}}}
	bag := craftBag([2]uint32{craftEarth, 5}, [2]uint32{craftEarth, 5}, [2]uint32{craftFire, 5})
	for _, slots := range [][]uint8{{13}, {13, 14}, {13, 14, 15}} {
		if stacks, err := both.PinMaterials(bag, slots); !errors.Is(err, CraftErrCondition) {
			t.Errorf("slots %v: %v, %v", slots, stacks, err)
		}
	}
	if _, err := both.PinMaterials(bag, []uint8{14, 15}); err != nil {
		t.Errorf("both items: %v", err)
	}
}

/*
================
TestCraftRequests
================
*/
func TestCraftRequests(t *testing.T) {
	const code = "15000000" + "0200" + "4d4b"
	lesson, err := DecodeCraftLesson(unhex(t, "07000000"+code))
	if err != nil || lesson != (CraftLessonRequest{NPC: 7, Recipe: craftRecipeID}) {
		t.Fatalf("lesson = %+v, %v", lesson, err)
	}
	craft, err := DecodeCraft(unhex(t, "01"+code+"020d0e"+"03"))
	if err != nil || craft.Recipe != craftRecipeID || !slices.Equal(craft.Slots, []uint8{13, 14}) || craft.Count != 3 || craft.Stop {
		t.Fatalf("craft = %+v, %v", craft, err)
	}
	if most, err := DecodeCraft(unhex(t, "01"+code+"010dfa")); err != nil || most.Count != CraftMostPieces {
		t.Fatalf("the longest batch = %+v, %v", most, err)
	}
	if stop, err := DecodeCraft([]byte{2}); err != nil || !stop.Stop {
		t.Fatalf("stop = %+v, %v", stop, err)
	}
	for name, text := range map[string]string{
		"empty":           "",
		"start alone":     "01",
		"another kind":    "03" + code + "010d01",
		"no material":     "01" + code + "0001",
		"seven materials": "01" + code + "070d0e0f1011121301",
		"no count":        "01" + code + "010d",
		"zero pieces":     "01" + code + "010d00",
		"251 pieces":      "01" + code + "010dfb",
		"255 pieces":      "01" + code + "010dff",
		"trailing byte":   "01" + code + "010d0100",
		"endless name":    "0115000000ffff4d4b010d01",
	} {
		if request, err := DecodeCraft(unhex(t, text)); err == nil {
			t.Errorf("%s: %+v", name, request)
		}
	}
	for _, text := range []string{"", "0700000015", "07000000" + code + "00"} {
		if request, err := DecodeCraftLesson(unhex(t, text)); err == nil {
			t.Errorf("lesson %q: %+v", text, request)
		}
	}
}

/*
================
TestCraftAnswers
================
*/
func TestCraftAnswers(t *testing.T) {
	c, rules := craftRules(t)
	bag := craftBag([2]uint32{craftEarth, 6}, [2]uint32{craftMagicStone, 3}, [2]uint32{craftSocketStone, 300})
	c.Items["SOCKET_STONE"] = Reference{ID: craftSocketStone, Name: "SOCKET_STONE", Flags: wire.PackTypeFlags(3, 3, 11, 5), Stack: 500}
	out, err := craftPiece(c, bag, rules.Recipes[craftRecipeID], []uint8{13, 14}, craftBagEnd, always(0))
	if err != nil {
		t.Fatal(err)
	}
	frames := CraftPieceFrames(bag, out)
	for name, test := range map[string]struct {
		frame wire.Frame
		op    uint16
		want  string
	}{
		"piece":   {frames[len(frames)-1], 0xb538, "010101010f2e0100"},
		"failed":  {CraftPieceFrames(bag, CraftOutcome{Items: bag})[0], 0xb538, "0101000000"},
		"stopped": {CraftStoppedFrame(), 0xb538, "0102"},
		"refused": {CraftRefusedFrame(OpCraftResult, CraftErrRoom), 0xb538, "021088"},
		"learned": {CraftLearnedFrame(CraftRecipe{ID: 21, Code: "MK"}), 0xb534, "0115000000" + "0200" + "4d4b"},
		"list":    {CraftListFrame([]uint32{21, 22}, map[uint32]uint32{22: 10}), 0x3535, "02" + "1500000000000000" + "160000000a000000"},
	} {
		if got := hex.EncodeToString(test.frame.Payload); test.frame.Opcode != test.op || got != test.want {
			t.Errorf("%s: %04x %s", name, test.frame.Opcode, got)
		}
	}
}

/*
================
unhex
================
*/
func unhex(t *testing.T, text string) []byte {
	t.Helper()
	raw, err := hex.DecodeString(text)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}
