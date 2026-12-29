/*
===========================================================================

craftrules.go - which recipes can be crafted and who teaches them

Port-only, later-native (v1.696, #4575), on with SRO_CRAFTING. The build
stages the later client's four recipe tables with the socket stone recipes
an NPC teaches (scripts/content/craft_recipes_import.py):

  - refalchemy_mk_recipedata: a recipe, its level, its seconds per piece, up
    to three material groups and its result group;
  - refalchemy_mk_materialgroup and _resultgroup: the rows of those groups;
  - refalchemy_mk_recipeshopdata: which NPC teaches a recipe, and its price.

===========================================================================
*/
package alchemy

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strconv"

	"opensro.online/server/internal/game/enterworld"
)

// EnvCrafting names the setting, "on" or "off"; the variant build reads it too.
const EnvCrafting = "SRO_CRAFTING"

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
	recipeOrderColumn   = 8
	recipeLevelColumn   = 9
	recipeSecondsColumn = 12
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
	// Each result row rolls on its own. The later client's two other modes
	// belong to recipes this build does not stage.
	resultRowsRollAlone = 1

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

One takes any one of Items; otherwise all of them are needed.
================
*/
type CraftGroup struct {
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
================
*/
type CraftRecipe struct {
	ID        uint32
	Code      string
	Name      string
	Order     int64
	Level     int64
	Seconds   uint8
	Materials []CraftGroup
	Results   []CraftResult
}

/*
================
CraftRules

Lessons is the gold each NPC asks for a recipe, by the NPC's codename and the
recipe's id.
================
*/
type CraftRules struct {
	Recipes map[uint32]CraftRecipe
	Lessons map[string]map[uint32]uint64
}

/*
================
CraftingFromEnv
================
*/
func CraftingFromEnv() (bool, error) {
	value := os.Getenv(EnvCrafting)
	on, err := ParseAlchemyBox(value)
	if err != nil {
		return false, fmt.Errorf("%s: %q is not on or off", EnvCrafting, value)
	}
	return on, nil
}

/*
================
Catalog.LoadCraftRules

Refuses tables without a recipe and a recipe the shard could not serve: the
setting is on, so a build that staged neither would teach dead recipes.
================
*/
func (c *Catalog) LoadCraftRules(dir string) (*CraftRules, error) {
	rules := &CraftRules{Recipes: map[uint32]CraftRecipe{}, Lessons: map[string]map[uint32]uint64{}}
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
		recipe.Name = names[row[recipeNameColumn]]
		if recipe.Name == "" {
			return nil, fmt.Errorf("alchemy: recipe %s: no name for %s", recipe.Code, row[recipeNameColumn])
		}
		rules.Recipes[recipe.ID] = recipe
	}
	if len(rules.Recipes) == 0 {
		return nil, fmt.Errorf("alchemy: %s is on but the build has no recipe", EnvCrafting)
	}
	return rules, rules.loadLessons(filepath.Join(dir, craftTeacherFile))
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
	if len(r.Lessons) == 0 {
		return fmt.Errorf("alchemy: %s is on but no NPC teaches a recipe", EnvCrafting)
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
	recipe := CraftRecipe{Code: row[recipeCodeColumn]}
	id, idErr := strconv.ParseUint(row[recipeIDColumn], 10, 32)
	order, orderErr := strconv.ParseInt(row[recipeOrderColumn], 10, 32)
	level, levelErr := strconv.ParseInt(row[recipeLevelColumn], 10, 16)
	seconds, secondsErr := strconv.ParseUint(row[recipeSecondsColumn], 10, 8)
	if idErr != nil || orderErr != nil || levelErr != nil || secondsErr != nil || id == 0 || seconds == 0 {
		return recipe, fmt.Errorf("alchemy: recipe %s: invalid row", recipe.Code)
	}
	recipe.ID, recipe.Order, recipe.Level, recipe.Seconds = uint32(id), order, level, uint8(seconds)
	for _, column := range recipeGroupColumns {
		if row[column] == emptyCell {
			continue
		}
		group, err := c.craftGroup(row[column+1], materials[row[column]])
		if err != nil {
			return recipe, fmt.Errorf("alchemy: recipe %s: %s: %w", recipe.Code, row[column], err)
		}
		recipe.Materials = append(recipe.Materials, group)
	}
	var err error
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
	if kind, err := strconv.Atoi(mode); err != nil || kind != resultRowsRollAlone || len(rows) == 0 {
		return nil, fmt.Errorf("result mode %q with %d results", mode, len(rows))
	}
	results := make([]CraftResult, 0, len(rows))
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
		results = append(results, CraftResult{CraftAmount: item, Chance: uint32(math.Round(chance * craftChanceWhole))})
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
