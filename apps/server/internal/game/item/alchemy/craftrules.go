/*
===========================================================================

craftrules.go - which recipes can be crafted and who teaches them

Port-only, later-native (v1.696, #4575). Three settings each bring recipes of
their own: SRO_CRAFTING the socket stones', which NPCs teach;
SRO_JOB_EQUIPMENT the hunters' and thieves' gear's, which no NPC of the later
client teaches, so here everyone knows them (port choice); and
SRO_FORTRESS_SIEGE_ENGINES the catapult's and the battering ram's, which a
player learns by using the recipe scroll (#4982). The build
stages the later client's four tables with the recipes of the settings that
are on (scripts/content/craft_recipes_import.py):

  - refalchemy_mk_recipedata: a recipe, its level, its seconds per piece, up
    to three material groups and its result group;
  - refalchemy_mk_materialgroup and _resultgroup: the rows of those groups;
  - refalchemy_mk_recipeshopdata: which NPC teaches a recipe, and its price.

===========================================================================
*/
package alchemy

import (
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"

	"opensro.online/server/internal/game/enterworld"
)

// The settings, each "on" or "off"; the variant build reads them too.
const (
	EnvCrafting     = "SRO_CRAFTING"
	EnvJobEquipment = "SRO_JOB_EQUIPMENT"
	EnvSiegeEngines = "SRO_FORTRESS_SIEGE_ENGINES"
)

const (
	craftRecipeFile   = "refalchemy_mk_recipedata.txt"
	craftMaterialFile = "refalchemy_mk_materialgroup.txt"
	craftResultFile   = "refalchemy_mk_resultgroup.txt"
	craftTeacherFile  = "refalchemy_mk_recipeshopdata.txt"
	craftNameFile     = "textdataname.txt"
	inService         = "1"

	// Columns of refalchemy_mk_recipedata.
	recipeIDColumn      = 1
	recipeCodeColumn    = 2
	recipeNameColumn    = 4
	recipeMakesColumn   = 5
	recipeIconColumn    = 6
	recipeTabColumn     = 7
	recipeOrderColumn   = 8
	recipeLevelColumn   = 9
	recipeSecondsColumn = 12
	recipeWaitColumn    = 13
	recipeResultColumn  = 21
	recipeModeColumn    = 22
	recipeColumns       = 23

	// Columns of the group tables; a result's chance is its fifth.
	groupColumn       = 1
	groupItemColumn   = 2
	groupAmountColumn = 3
	groupChanceColumn = 4

	// Columns of refalchemy_mk_recipeshopdata.
	teacherNPCColumn    = 0
	teacherRecipeColumn = 1
	teacherPriceColumn  = 5

	// Columns of textdataname: the symbol and its English words.
	nameKeyColumn     = 1
	nameEnglishColumn = 8

	// Every material of a group is needed, or one of them (the client's
	// setter 0xee2ee0 reads the two values as two kinds of list).
	groupNeedsAll = 1
	groupNeedsOne = 2
	// Each result row rolls on its own, or one of them comes, their chances
	// adding up to 1. The later client's third mode belongs to recipes this
	// build does not stage.
	resultRowsRollAlone = 1
	resultIsOneRow      = 2
	resultChanceSlack   = 0.001

	// The later client's pages of recipes: the first holds the socket stones',
	// the last the siege engines', the ones between the job equipment's.
	socketStonePage = 1
	siegeEnginePage = 9

	// A recipe scroll is named after its recipe.
	recipeScrollPrefix = "ITEM_"

	// The domain of one alchemy roll.
	craftChanceWhole = 32768
)

// recipeGroupColumns are the material groups' name columns; the next column
// says how many of the group's items are needed.
var recipeGroupColumns = [...]int{15, 17, 19}

/*
================
CraftAmount
================
*/
type CraftAmount struct {
	RefObjID uint32
	Codename string
	Amount   uint32
}

/*
================
CraftGroup

Code is the group's own name. One takes any one of Items; otherwise all of
them are needed.
================
*/
type CraftGroup struct {
	Code  string
	One   bool
	Items []CraftAmount
}

/*
================
CraftResult

Chance is out of craftChanceWhole.
================
*/
type CraftResult struct {
	CraftAmount
	Chance uint32
}

/*
================
CraftResult.Odds

The chance out of 1.
================
*/
func (r CraftResult) Odds() float64 { return float64(r.Chance) / craftChanceWhole }

/*
================
CraftRecipe

Tab is the later client's page of recipes, 1 the socket stones'. OneResult
makes exactly one of Results; Makes and Icon are what the later client shows
for it. Wait is the seconds before a player can craft the recipe again.
================
*/
type CraftRecipe struct {
	ID        uint32
	Code      string
	Name      string
	Tab       int64
	OneResult bool
	Makes     string
	Icon      string
	Order     int64
	Level     int64
	Seconds   uint8
	Wait      uint32
	Materials []CraftGroup
	Results   []CraftResult
}

/*
================
CraftRules

Lessons is the gold each NPC asks for a recipe, by the NPC's codename and the
recipe's id. Untaught are the recipes no NPC teaches, which everyone knows.
Scrolls are the recipes learned from an item, by the item's codename.
================
*/
type CraftRules struct {
	Recipes  map[uint32]CraftRecipe
	Lessons  map[string]map[uint32]uint64
	Untaught []uint32
	Scrolls  map[string]uint32
}

/*
================
CraftSources

Whose recipes the shard runs.
================
*/
type CraftSources struct {
	SocketStones bool
	JobEquipment bool
	SiegeEngines bool
}

/*
================
CraftSourcesFromEnv
================
*/
func CraftSourcesFromEnv() (CraftSources, error) {
	stones, err := craftSwitch(EnvCrafting)
	if err != nil {
		return CraftSources{}, err
	}
	jobs, err := craftSwitch(EnvJobEquipment)
	if err != nil {
		return CraftSources{}, err
	}
	engines, err := craftSwitch(EnvSiegeEngines)
	return CraftSources{SocketStones: stones, JobEquipment: jobs, SiegeEngines: engines}, err
}

/*
================
CraftSources.Any
================
*/
func (s CraftSources) Any() bool { return s.SocketStones || s.JobEquipment || s.SiegeEngines }

/*
================
CraftSources.runs

Whether the setting a page of recipes belongs to is on.
================
*/
func (s CraftSources) runs(page int64) bool {
	switch page {
	case socketStonePage:
		return s.SocketStones
	case siegeEnginePage:
		return s.SiegeEngines
	}
	return s.JobEquipment
}

/*
================
craftSwitch
================
*/
func craftSwitch(name string) (bool, error) {
	value := os.Getenv(name)
	on, err := ParseAlchemyBox(value)
	if err != nil {
		return false, fmt.Errorf("%s: %q is not on or off", name, value)
	}
	return on, nil
}

/*
================
Catalog.LoadCraftRules

Refuses a recipe the shard could not serve, and a setting that is on without
a recipe in the build. A build may hold recipes of a setting that is off here.
================
*/
func (c *Catalog) LoadCraftRules(dir string, sources CraftSources) (*CraftRules, error) {
	rules := &CraftRules{Recipes: map[uint32]CraftRecipe{}, Lessons: map[string]map[uint32]uint64{}, Scrolls: map[string]uint32{}}
	materials := craftGroups(filepath.Join(dir, craftMaterialFile))
	results := craftGroups(filepath.Join(dir, craftResultFile))
	names := craftRecipeNames(filepath.Join(dir, craftNameFile))
	for _, row := range enterworld.ReadTextdataFile(filepath.Join(dir, craftRecipeFile)) {
		if len(row) < recipeColumns || row[0] != inService {
			continue
		}
		recipe, err := c.craftRecipe(row, materials, results)
		if err != nil {
			return nil, err
		}
		recipe.Name, recipe.Makes = names[row[recipeNameColumn]], names[row[recipeMakesColumn]]
		if recipe.Name == "" || recipe.OneResult && recipe.Makes == "" {
			return nil, fmt.Errorf("alchemy: recipe %s: no name for %s or %s", recipe.Code, row[recipeNameColumn], row[recipeMakesColumn])
		}
		rules.Recipes[recipe.ID] = recipe
	}
	if err := rules.loadLessons(filepath.Join(dir, craftTeacherFile)); err != nil {
		return nil, err
	}
	return rules, rules.keep(sources)
}

/*
================
CraftRules.keep

Drops the recipes of a setting that is off. The page says whose a recipe is.
An NPC teaches every socket stone recipe and none of the others, and tables
that say otherwise refuse: a recipe that lost its lesson must not become one
everyone knows.
================
*/
func (r *CraftRules) keep(sources CraftSources) error {
	taught := map[uint32]bool{}
	for _, prices := range r.Lessons {
		for id := range prices {
			taught[id] = true
		}
	}
	for id, recipe := range r.Recipes {
		stone := recipe.Tab == socketStonePage
		if stone != taught[id] {
			return fmt.Errorf("alchemy: recipe %s of page %d: taught by an NPC is %t", recipe.Code, recipe.Tab, taught[id])
		}
		switch {
		case !sources.runs(recipe.Tab):
			delete(r.Recipes, id)
		case recipe.Tab == siegeEnginePage:
			r.Scrolls[recipeScrollPrefix+recipe.Code] = id
		case !stone:
			r.Untaught = append(r.Untaught, id)
		}
	}
	slices.Sort(r.Untaught)
	if sources.SocketStones && len(taught) == 0 {
		return fmt.Errorf("alchemy: %s is on but the build has no recipe of it", EnvCrafting)
	}
	if sources.JobEquipment && len(r.Untaught) == 0 {
		return fmt.Errorf("alchemy: %s is on but the build has no recipe of it", EnvJobEquipment)
	}
	if sources.SiegeEngines && len(r.Scrolls) == 0 {
		return fmt.Errorf("alchemy: %s is on but the build has no recipe of it", EnvSiegeEngines)
	}
	if !sources.SocketStones {
		r.Lessons = map[string]map[uint32]uint64{}
	}
	return nil
}

/*
================
CraftRules.loadLessons
================
*/
func (r *CraftRules) loadLessons(path string) error {
	for _, row := range enterworld.ReadTextdataFile(path) {
		if len(row) <= teacherPriceColumn {
			continue
		}
		id, idErr := strconv.ParseUint(row[teacherRecipeColumn], 10, 32)
		price, priceErr := strconv.ParseUint(row[teacherPriceColumn], 10, 63)
		if _, known := r.Recipes[uint32(id)]; idErr != nil || priceErr != nil || !known {
			return fmt.Errorf("alchemy: %s teaches recipe %q for %q", row[teacherNPCColumn], row[teacherRecipeColumn], row[teacherPriceColumn])
		}
		npc := row[teacherNPCColumn]
		if r.Lessons[npc] == nil {
			r.Lessons[npc] = map[uint32]uint64{}
		}
		r.Lessons[npc][uint32(id)] = price
	}
	return nil
}

/*
================
craftGroups

A group table's rows by group name.
================
*/
func craftGroups(path string) map[string][][]string {
	groups := map[string][][]string{}
	for _, row := range enterworld.ReadTextdataFile(path) {
		if len(row) > groupAmountColumn && row[0] == inService {
			groups[row[groupColumn]] = append(groups[row[groupColumn]], row)
		}
	}
	return groups
}

/*
================
craftRecipeNames
================
*/
func craftRecipeNames(path string) map[string]string {
	names := map[string]string{}
	for _, row := range enterworld.ReadTextdataFile(path) {
		if len(row) > nameEnglishColumn {
			names[row[nameKeyColumn]] = row[nameEnglishColumn]
		}
	}
	return names
}

/*
================
Catalog.craftRecipe
================
*/
func (c *Catalog) craftRecipe(row []string, materials, results map[string][][]string) (CraftRecipe, error) {
	recipe := CraftRecipe{Code: row[recipeCodeColumn], Icon: row[recipeIconColumn]}
	id, idErr := strconv.ParseUint(row[recipeIDColumn], 10, 32)
	order, orderErr := strconv.ParseInt(row[recipeOrderColumn], 10, 32)
	tab, tabErr := strconv.ParseInt(row[recipeTabColumn], 10, 8)
	level, levelErr := strconv.ParseInt(row[recipeLevelColumn], 10, 16)
	seconds, secondsErr := strconv.ParseUint(row[recipeSecondsColumn], 10, 8)
	wait, waitErr := strconv.ParseUint(row[recipeWaitColumn], 10, 32)
	if errors.Join(idErr, orderErr, tabErr, levelErr, secondsErr, waitErr) != nil || id == 0 || seconds == 0 ||
		tab < socketStonePage || tab > siegeEnginePage {
		return recipe, fmt.Errorf("alchemy: recipe %s: invalid row", recipe.Code)
	}
	recipe.ID, recipe.Tab, recipe.Order, recipe.Level = uint32(id), tab, order, level
	recipe.Seconds, recipe.Wait = uint8(seconds), uint32(wait)
	for _, column := range recipeGroupColumns {
		if row[column] == emptyCell {
			continue
		}
		group, err := c.craftGroup(row[column+1], materials[row[column]])
		if err != nil {
			return recipe, fmt.Errorf("alchemy: recipe %s: %s: %w", recipe.Code, row[column], err)
		}
		group.Code = row[column]
		recipe.Materials = append(recipe.Materials, group)
	}
	var err error
	recipe.OneResult = row[recipeModeColumn] == strconv.Itoa(resultIsOneRow)
	recipe.Results, err = c.craftResults(row[recipeModeColumn], results[row[recipeResultColumn]])
	if err == nil && len(recipe.Materials) == 0 {
		err = fmt.Errorf("no material")
	}
	if err != nil {
		return recipe, fmt.Errorf("alchemy: recipe %s: %w", recipe.Code, err)
	}
	return recipe, nil
}

/*
================
Catalog.craftGroup
================
*/
func (c *Catalog) craftGroup(needs string, rows [][]string) (CraftGroup, error) {
	kind, err := strconv.Atoi(needs)
	if err != nil || kind != groupNeedsAll && kind != groupNeedsOne || len(rows) == 0 {
		return CraftGroup{}, fmt.Errorf("kind %q with %d materials", needs, len(rows))
	}
	group := CraftGroup{One: kind == groupNeedsOne}
	for _, row := range rows {
		item, err := c.craftAmount(row)
		if err != nil {
			return CraftGroup{}, err
		}
		group.Items = append(group.Items, item)
	}
	return group, nil
}

/*
================
Catalog.craftResults
================
*/
func (c *Catalog) craftResults(mode string, rows [][]string) ([]CraftResult, error) {
	kind, err := strconv.Atoi(mode)
	if err != nil || kind != resultRowsRollAlone && kind != resultIsOneRow || len(rows) == 0 {
		return nil, fmt.Errorf("result mode %q with %d results", mode, len(rows))
	}
	results, sum := make([]CraftResult, 0, len(rows)), 0.0
	taken := uint32(0)
	for _, row := range rows {
		item, err := c.craftAmount(row)
		if err != nil {
			return nil, err
		}
		if len(row) <= groupChanceColumn {
			return nil, fmt.Errorf("result %s has no chance", item.Codename)
		}
		chance, err := strconv.ParseFloat(row[groupChanceColumn], 64)
		if err != nil || !(chance > 0 && chance <= 1) {
			return nil, fmt.Errorf("result %s has chance %q", item.Codename, row[groupChanceColumn])
		}
		sum += chance
		share := uint32(math.Round(chance * craftChanceWhole))
		if kind == resultIsOneRow {
			// Rounded as running totals: the shares then fill the whole exactly.
			share = uint32(math.Round(sum*craftChanceWhole)) - taken
			taken += share
		}
		results = append(results, CraftResult{CraftAmount: item, Chance: share})
	}
	if kind == resultIsOneRow && math.Abs(sum-1) > resultChanceSlack {
		return nil, fmt.Errorf("the chances of one of %d results add up to %g", len(rows), sum)
	}
	return results, nil
}

/*
================
Catalog.craftAmount
================
*/
func (c *Catalog) craftAmount(row []string) (CraftAmount, error) {
	name := row[groupItemColumn]
	ref, known := c.Items[name]
	amount, err := strconv.ParseUint(row[groupAmountColumn], 10, 16)
	if !known || err != nil || amount == 0 {
		return CraftAmount{}, fmt.Errorf("item %s x %q is not in the build", name, row[groupAmountColumn])
	}
	return CraftAmount{RefObjID: ref.ID, Codename: name, Amount: uint32(amount)}, nil
}
