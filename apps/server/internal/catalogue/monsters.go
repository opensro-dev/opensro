/*
===========================================================================

monsters.go - C4 monsters.json and droptables.json: who lives where, and
what a kill drops

The monsters are the server's population template (monster.LoadTemplate):
every monster with a nest, and every unique. A monster can spawn as more
than its authored grade (the server's spawn grade roll: a nest with champion tactics promotes to
champion or giant, an armed nest makes a party monster), so each row lists
the variants it can spawn as, each with the kill budget the planner uses
(loot.MonsterDropBudget) and its gold heap range.

The odds are exact counts over the planner's own tables (loot odds.go),
never sampled. A monster's assigned drops are on its row; the level tables
every monster of a level shares (equipment, consumables, a unique's
special picks) are in droptables.json, keyed by level and country, so the
same table is not repeated on hundreds of rows. Every chance is before
the kill's item capacity and before the level-gap admission (the server's drop admission),
which depends on the killer.

===========================================================================
*/
package catalogue

import (
	"fmt"
	"sort"
	"strings"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/quest"
	"opensro.online/server/internal/game/world/monster"
)

// Native grades (RefObjChar MonsterType, the spawn byte's low nibble) as
// the client's target window names them (target-status.ts).
const (
	gradeNormal   = 0
	gradeChampion = 1
	gradeUnique   = 3
	gradeGiant    = 4
	gradeParty    = 0x10
)

// questMonsterTypeID4 is TID4 4, the MOB_QT_* quest monsters, which never
// become party monsters, as the server's nest spawn makes them.
const questMonsterTypeID4 = 4

var gradeEnum = []string{"normal", "champion", "unique", "giant", "titan", "elite"}

var gradeNames = map[uint8]string{0: "normal", 1: "champion", 3: "unique", 4: "giant", 5: "titan", 6: "elite"}

/*
================
MonsterVariant

One way the monster can spawn: its grade, whether it is a party monster,
and what one kill of it rolls.
================
*/
type MonsterVariant struct {
	Grade string `json:"grade" enum:"grade"`
	Party bool   `json:"party,omitempty"`
	// Capacity is the most items one kill can leave; Passes the ordinary
	// drop passes; Attempts the tries each equipment or consumable draw
	// gets before it gives up.
	Capacity int `json:"capacity"`
	Passes   int `json:"passes"`
	Attempts int `json:"attempts"`
	// GearRate is the Pharaoh Tomb equipment multiplier (port-only)
	// the server applies to this variant's equipment rolls alone
	// (action.PharaohGearRate); gold heaps and consumable draws stay
	// at Passes. Absent at the native rate 1.
	GearRate int `json:"gearRate,omitempty"`
	// GoldMin and GoldMax bound one gold heap; a kill makes one per pass.
	GoldMin uint64 `json:"goldMin"`
	GoldMax uint64 `json:"goldMax"`
	// Extras are the drops this form's kill adds outside its loot tables
	// (killextras.go).
	Extras []KillExtra `json:"extras,omitempty" doc:"Port-only drops this form's kill adds outside its loot tables, the level gap and the drop cap: the wave 1 drop rows, a unique's lucky drops, the Ch'in Tomb keys and an event monster's own drop. Absent while none runs for it."`
	// ExtrasOnly says the kill leaves its extras and nothing else.
	ExtrasOnly bool `json:"extrasOnly,omitempty" doc:"The kill leaves its extras and nothing else: no item rolls, no gold, no assigned rows, no event box (the Snow Slave's flake)."`
	// LootGrade is the grade the kill's budget and gold read when it is
	// not the form's own (a balanced White Knight loots as a champion).
	LootGrade string `json:"lootGrade,omitempty" enum:"grade" doc:"The grade this form's loot budget, gold and own-row rounds read, when not its own: a White Knight under SRO_WINTER_SUMMON_BALANCE loots as a champion, so none of its rounds stands outside the drop cap."`
}

/*
================
MonsterDrop

One assigned drop: the item, its chance per try, the tries a kill makes and
the chance a kill drops it at least once.
================
*/
type MonsterDrop struct {
	ItemID   uint32  `json:"itemId"`
	Plus     uint8   `json:"plus,omitempty"`
	Chance   float64 `json:"chance"`
	TriesMin int     `json:"triesMin"`
	TriesMax int     `json:"triesMax"`
	PerKill  float64 `json:"perKill"`
	// Group marks a member of a random group: one draw of the group picks
	// one member, so the members of one group exclude each other.
	Group bool `json:"group,omitempty"`
	// Talisman marks a Collection Book talisman rule: only a kill's first
	// assigned round rolls it (loot.AssignedRound).
	Talisman bool `json:"talisman,omitempty" doc:"A Collection Book talisman (the Forgotten World's): only the kill's first, native assigned round rolls it; the beta rate's extra rounds skip it."`
	// TalismanPerKill is PerKill on that round at the beta's talisman
	// factor, present while the factor runs.
	TalismanPerKill float64 `json:"talismanPerKill,omitempty" doc:"A talisman's chance per kill on its one round while the beta drop rate runs, which rolls it at progression.BetaTalismanFactor times its chance (capped at a sure roll). Absent at the native chance (perKill)."`
}

/*
================
UniqueBonus

What a unique drops before anything else (prepareUniqueDrops): special
equipment picks from droptables special[Table], Elixir recipes and return
scrolls, each a count range, and each equipment piece's chance per kill.
With SRO_UNIQUE_MAX_LEVEL_LOOT on, Table is the level-cap table every
unique rolls (action.UniqueTableLevel), not the unique's own level.
================
*/
type UniqueBonus struct {
	Table        string `json:"table" doc:"The level/country key of the tables the unique rolls: its prepass pick (special), and while unique.maxLevelLoot runs its ordinary equipment passes too (equipment and beta.rare). Its own level's key unless maxLevelLoot runs."`
	EquipmentMin int    `json:"equipmentMin"`
	EquipmentMax int    `json:"equipmentMax"`
	RecipesMin   int    `json:"recipesMin"`
	RecipesMax   int    `json:"recipesMax"`
	ScrollsMin   int    `json:"scrollsMin"`
	ScrollsMax   int    `json:"scrollsMax"`
	// Prepass is each equipment piece's chance per kill through the
	// prepass (action.UniquePrepassChances).
	// PrepassShare is the share of kills that run the prepass (a winter
	// summon's), absent at every kill.
	PrepassShare float64 `json:"prepassShare,omitempty" doc:"The share of kills that run the prepass at all (a winter summon under SRO_WINTER_SUMMON_BALANCE: a White Knight 0.1, a Princess 0.5); prepass already carries it. Absent: every kill."`
	// PopTickets is action.UniquePopTickets while SRO_UNIQUE_POP_TICKET runs.
	PopTickets int `json:"popTickets,omitempty" doc:"Port-only: the guaranteed Magic Pop cards one kill leaves (SRO_UNIQUE_POP_TICKET): two, a dungeon boss one. Absent while the rule is off."`
	// NativeOnly is a unique this server's own rules leave alone
	// (action.TakesUniqueRules).
	NativeOnly bool         `json:"nativeOnly,omitempty" doc:"None of the unique rules of droptables.json reach this one (a general of the Cave of Discipline): the level gap counts, its tables are its own level's, and a kill leaves no Magic Pop card, no guaranteed seal and no earn row."`
	Prepass    []DropChance `json:"prepass,omitempty" doc:"Port-published odds: each equipment piece's chance to leave one kill through the prepass picks (both batches, outside the beta drop cap), highest first."`
}

/*
================
Monster
================
*/
type Monster struct {
	ID       uint32 `json:"id"`
	Codename string `json:"codename"`
	Name     string `json:"name"`
	Level    int    `json:"level"`
	HP       uint32 `json:"hp"`
	Grade    string `json:"grade" enum:"grade"`
	// Country is the drop country (RefObjCommon.Country): 0 China, 1
	// Europe, 3 either at random.
	Country uint8  `json:"country"`
	Model   string `json:"model,omitempty"`
	// Portrait is filled by the Node stage's portrait pass.
	Portrait string `json:"portrait,omitempty" doc:"The monster's portrait, portraits/<id>.webp beside this file: a transparent still of its model from the game's own renderer (the viewer). Absent when the build drew none."`
	// FormerIDs is filled by the Node stage from the published-id pin
	// (scripts/build/catalogue/formerIds.mjs, #3994).
	FormerIDs []uint32 `json:"formerIds,omitempty" doc:"The ids this monster had in earlier releases, ascending. A monster moves only off a released id a player-held item also shipped on (#3994); a link to an old id names this monster. Absent when it never moved."`
	// Event is the events.json event whose run spawns the monster.
	Event string `json:"event,omitempty" doc:"The events.json id of the event that spawns this monster: it stands in the world only while that event runs. Absent: the world spawns it always."`
	// Regions are the world regions with a nest of this monster.
	Regions  []uint16         `json:"regions"`
	Variants []MonsterVariant `json:"variants"`
	// Table keys droptables equipment[] (level/country); the consumable
	// tables are keyed family/level.
	Table  string        `json:"table"`
	Drops  []MonsterDrop `json:"drops"`
	Unique *UniqueBonus  `json:"unique,omitempty"`
	Standing
}

/*
================
MonstersFile
================
*/
type MonstersFile struct {
	Header
	Monsters []Monster `json:"monsters"`
}

/*
================
MonsterSource
================
*/
type MonsterSource struct {
	Template monster.Template
	ItemID   func(codename string) uint32
	// Skills resolves the default skills whose summons a placed unique
	// brings into the world (enterworld.MonsterSummonClosure).
	Skills enterworld.SkillDataSource
	// UniqueTableLevel is the level every unique's tables roll at while
	// SRO_UNIQUE_MAX_LEVEL_LOOT runs (action.UniqueTableLevelFromEnv);
	// 0 is each unique's own level.
	UniqueTableLevel uint8
	// PrepassRefuses says whether the prepass constructor refuses a
	// codename (action.UniquePrepassRefuses); nil publishes no prepass odds.
	PrepassRefuses func(codename string) bool
	// KillExtras are the switches of the drops a kill adds outside its
	// loot tables (KillExtraRulesFromEnv); the zero value publishes none.
	KillExtras KillExtraRules
	// TalismanFactor scales a talisman's one roll while the beta drop
	// rate runs (TalismanFactorFromEnv); 0 and 1 are native.
	TalismanFactor int
	// Events are the switches of the events that spawn monsters
	// (EventMonsterRulesFromEnv); the zero value lists none.
	Events EventMonsterRules
}

/*
================
BuildMonsters

Every monster the shard can put into the world (producibleMonsters), in id
order. A retail row nothing spawns (a unique's other incarnations, the
_L2/_L3 rows the client mirror carries only so it could draw them) is not
listed: the site describes this shard, not the reference tables.
================
*/
func BuildMonsters(source MonsterSource) ([]Monster, error) {
	produced, err := producibleMonsters(source)
	if err != nil {
		return nil, err
	}
	regions := map[uint32]map[uint16]bool{}
	promotes := map[uint32]bool{}
	for _, nest := range source.Template.Nests {
		// A nest with no instance cap never spawns (Template.SpawnableRefs),
		// unless the TombChain owns it: the chain spawns at the nest point,
		// so the nest still names where the species stands (#2856).
		if nest.InstanceLimit() == 0 && !chainOwnedNest(source.Template, nest) {
			continue
		}
		if regions[nest.RefObjID] == nil {
			regions[nest.RefObjID] = map[uint16]bool{}
		}
		regions[nest.RefObjID][nest.RegionID] = true
		if nest.HasChampionTactics && nest.ChampionGenPercentage > 0 {
			promotes[nest.RefObjID] = true
		}
	}
	events := admitEventMonsters(source, produced)
	var monsters []Monster
	for id, ref := range source.Template.Refs {
		if ref.Structure || produced[id] == "" {
			continue
		}
		m := Monster{ID: id, Codename: ref.Codename, Name: ref.Name, Level: int(ref.Level), HP: ref.MaxHP,
			Grade: gradeName(ref.MonsterType), Country: ref.Country, Model: strings.ToLower(strings.ReplaceAll(ref.ModelPath, "\\", "/")), Regions: sortedRegions(regions[id]),
			Variants: monsterVariants(ref, promotes[id], source), Table: equipmentTableKey(ref.Level, ref.Country), Drops: []MonsterDrop{}}
		if m.Name == "" {
			m.Name = ref.Codename
		}
		drops, err := assignedDrops(ref.BaseCodename(), source.ItemID, source.TalismanFactor)
		if err != nil {
			return nil, err
		}
		m.Drops = drops
		m.Unique = uniqueBonus(ref, source)
		if event, ok := events[id]; ok {
			m.Event = event.event
			m.Regions = append(m.Regions, event.regions...)
			shapeEventLoot(&m, ref, source.Events, source.ItemID)
		}
		m.Standing = applyGaps("monster", id, Standing{Status: StatusImplemented})
		monsters = append(monsters, m)
	}
	sort.Slice(monsters, func(i, j int) bool { return monsters[i].ID < monsters[j].ID })
	return monsters, nil
}

/*
================
producibleMonsters

The world monsters the server itself creates, from its own spawn sources:
  - a nest with an instance cap (the population's nests);
  - a nest the Qin-Shi TombChain owns: its cap is pinned to zero for the
    chain (#2372, #2373), but the chain spawns the species at that nest;
  - a quest script's monster (quest.ScriptMonsterCodenames);
  - a summon child of a placed unique's default skills, transitively, as the
    unique encounter roster resolves it (enterworld.MonsterSummonClosure),
    seeded only with uniques one of the sources above produces.

Two creators are left out on purpose. A GM's LOADMONSTER can create any row
and is not a player-facing source. Caravan bandits (the caravan ambush) are the four
job families MOB_THIEF_NPC, MOB_HUNTER_NPC and their EU kin, 1250 level
rows each: real, but a list of them is a site design question, not a
monster page per row, and the catalogue never listed them.
Each reference maps to the first source that admits it, in that order.
================
*/
func producibleMonsters(source MonsterSource) (map[uint32]string, error) {
	template := source.Template
	produced := map[uint32]string{}
	admit := func(id uint32, from string) {
		if produced[id] == "" {
			produced[id] = from
		}
	}
	for _, nest := range template.Nests {
		if nest.InstanceLimit() > 0 {
			admit(nest.RefObjID, SourceNest)
		} else if chainOwnedNest(template, nest) {
			admit(nest.RefObjID, SourceChain)
		}
	}
	byCodename := map[string]uint32{}
	for id, ref := range template.Refs {
		byCodename[ref.Codename] = id
	}
	for _, codename := range quest.ScriptMonsterCodenames() {
		id, ok := byCodename[codename]
		if !ok {
			return nil, fmt.Errorf("quest script monster %s has no reference", codename)
		}
		admit(id, SourceQuest)
	}
	// v1.188 claim 1.3: the kill hook, not a nest, produces pillars.
	for id, ref := range template.Refs {
		if monster.IsTemplePillar(ref.Codename) {
			admit(id, "temple-pillar-trigger")
		}
	}
	var summoners []uint32
	for id := range produced {
		ref := template.Refs[id]
		if monster.UniqueSummonPolicy(ref.BaseCodename()) != monster.NoSummonPolicy ||
			monster.IsTemplePillar(ref.BaseCodename()) || monster.CallsHelpers(ref) {
			summoners = append(summoners, id)
		}
	}
	summoned, err := enterworld.MonsterSummonClosure(template, source.Skills, summoners)
	if err != nil {
		return nil, err
	}
	for _, id := range summoned {
		admit(id, SourceSummon)
	}
	return produced, nil
}

// The spawn sources producibleMonsters reads, as its result names them.
const (
	SourceEvent  = "event"
	SourceNest   = "nest"
	SourceChain  = "chain"
	SourceQuest  = "quest"
	SourceSummon = "summon"
)

/*
================
chainOwnedNest

Whether this nest's species is spawned by the Qin-Shi TombChain at this
nest instead of by the nest lifecycle: the chain owns the nest exactly
when monster says so for its region and codename (#2372, #2373). A
codename the chain owns on one floor may nest normally on another.
================
*/
func chainOwnedNest(template monster.Template, nest monster.NestRow) bool {
	ref, ok := template.Refs[nest.RefObjID]
	return ok && monster.QinShiTombChainOwned(nest.RegionID, ref.Codename)
}

/*
================
gradeName
================
*/
func gradeName(grade uint8) string {
	if name, ok := gradeNames[grade&0x0f]; ok {
		return name
	}
	return "normal"
}

/*
================
monsterVariants

The spawn grade roll: an authored grade spawns as itself; an ordinary monster spawns
normal, as a champion or giant from a nest with champion tactics, and as a
party monster from an armed nest unless it is a quest monster. A nest
that forces its own grade (RarityOverride) is per position, not per
reference, so it is not listed here.
================
*/
func monsterVariants(ref monster.MonsterRef, promotes bool, source MonsterSource) []MonsterVariant {
	grades := []uint8{ref.MonsterType}
	if ref.MonsterType == gradeNormal {
		if promotes {
			grades = append(grades, gradeChampion, gradeGiant)
		}
		if ref.TypeID4 != questMonsterTypeID4 {
			grades = append(grades, gradeParty)
		}
	}
	out := make([]MonsterVariant, 0, len(grades))
	for _, grade := range grades {
		capacity, passes, attempts := loot.MonsterDropBudget(grade, ref.BaseCodename())
		goldMin, goldMax, _ := action.MonsterGoldHeapRange(ref.Level, grade)
		variant := MonsterVariant{Grade: gradeName(grade), Party: grade>>4 == 1, Capacity: capacity, Passes: passes,
			Attempts: attempts, GoldMin: goldMin, GoldMax: goldMax,
			Extras: killExtras(ref, grade, source.KillExtras, source.ItemID)}
		// Port-only, not native: the Pharaoh Tomb gear rate the tomb
		// stamped on the reference (monster.EnvPharaohGearRate) rides on
		// its own field. The runtime (monsterloot.go) spends it on the
		// equipment family alone: gold heaps stay at the native passes
		// and consumables at theirs, so the passes above stay native.
		if gearRate := action.PharaohGearRate(grade, int(ref.PharaohGearRate)); gearRate > 1 {
			variant.GearRate = gearRate
		}
		out = append(out, variant)
	}
	return out
}

/*
================
assignedDrops
================
*/
func assignedDrops(codename string, itemID func(string) uint32, talismanFactor int) ([]MonsterDrop, error) {
	rows, err := loot.AssignedDropChancesAt(codename, talismanFactor)
	if err != nil {
		return nil, err
	}
	out := []MonsterDrop{}
	for _, row := range rows {
		id := itemID(row.Codename)
		if id == 0 {
			continue
		}
		drop := MonsterDrop{ItemID: id, Plus: row.Plus, Chance: row.Chance, TriesMin: int(row.Min), TriesMax: int(row.Max),
			PerKill: row.PerKill, Group: row.Group, Talisman: row.Talisman}
		if row.Talisman && talismanFactor > 1 {
			drop.TalismanPerKill = row.FactorPerKill
		}
		out = append(out, drop)
	}
	return out, nil
}

/*
================
uniqueBonus

The counts prepareUniqueDrops rolls for a monster whose grade runs the
prepass (action.RollsUniqueDrops, UniqueDropCounts); its two equipment
batches are added together. The table and the prepass odds are those of
the level the unique really rolls at (source.UniqueTableLevel).
================
*/
func uniqueBonus(ref monster.MonsterRef, source MonsterSource) *UniqueBonus {
	if !action.RollsUniqueDrops(ref.MonsterType) {
		return nil
	}
	// The runtime reads the grade's low nibble (Instance.Rarity), so
	// a party nibble on the authored byte changes none of its counts;
	// the published counts read the same nibble.
	grade := ref.MonsterType & 0x0f
	c := action.UniqueDropCounts(grade, ref.BaseCodename())
	level := uniqueTableLevel(ref.BaseCodename(), ref.Level, source.UniqueTableLevel)
	bonus := &UniqueBonus{Table: equipmentTableKey(level, ref.Country),
		EquipmentMin: c[0].Min + c[1].Min, EquipmentMax: c[0].Max + c[1].Max,
		RecipesMin: c[2].Min, RecipesMax: c[2].Max, ScrollsMin: c[3].Min, ScrollsMax: c[3].Max,
		NativeOnly: !action.TakesUniqueRules(grade, ref.BaseCodename())}
	if progression.UniqueRulesFromEnv().PopTicket {
		bonus.PopTickets = action.UniquePopTickets(grade, ref.BaseCodename())
	}
	// Port-only, not native: the same tomb gear rate multiplies the
	// prepass equipment count of a tomb unique. The prepass admission
	// above (action.RollsUniqueDrops, grades 3 and 8) is wider than the
	// gear rate's own gate (action.PharaohGearRate, grades 6 and 8), so
	// of the prepass grades only the grade-8 tomb uniques take it.
	rate := action.PharaohGearRate(grade, int(ref.PharaohGearRate))
	if rate > 1 {
		bonus.EquipmentMin *= rate
		bonus.EquipmentMax *= rate
	}
	if source.PrepassRefuses != nil {
		odds := action.UniquePrepassOdds{Rarity: grade, Codename: ref.BaseCodename(), Level: level, Country: ref.Country,
			GearRate: rate, Refuses: source.PrepassRefuses}
		bonus.Prepass = dropChances(action.UniquePrepassChances(odds), source.ItemID)
	}
	return bonus
}

/*
================
equipmentTableKey
================
*/
func equipmentTableKey(level, country uint8) string {
	return fmt.Sprintf("%d/%d", level, country)
}

/*
================
sortedRegions
================
*/
func sortedRegions(set map[uint16]bool) []uint16 {
	out := make([]uint16, 0, len(set))
	for region := range set {
		out = append(out, region)
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out
}

/*
================
MonsterStandings
================
*/
func MonsterStandings(monsters []Monster) []Standing {
	out := make([]Standing, len(monsters))
	for i, m := range monsters {
		out[i] = m.Standing
	}
	return out
}

/*
================
admitEventMonsters

The event monsters (eventmonsters.go) no other source already produces,
admitted as SourceEvent: a monster a nest also places stands in the world
whatever the event does, so it is listed as any other.
================
*/
func admitEventMonsters(source MonsterSource, produced map[uint32]string) map[uint32]eventMonster {
	byCodename := map[string]uint32{}
	for id, ref := range source.Template.Refs {
		byCodename[ref.Codename] = id
	}
	events := eventMonsters(source.Events, byCodename)
	for id := range events {
		if produced[id] != "" {
			delete(events, id)
			continue
		}
		produced[id] = SourceEvent
	}
	return events
}

/*
================
TalismanFactorFromEnv

The talisman factor the planner rolls with (monsterloot.go): the beta's
while its drop rate is above 1, native otherwise.
================
*/
func TalismanFactorFromEnv() int {
	if beta := progression.BetaGrowthFromEnv(); beta.Enabled && beta.DropRate > 1 {
		return progression.BetaTalismanFactor
	}
	return 1
}
