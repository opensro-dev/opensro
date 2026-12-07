/*
===========================================================================

equipment.go - immutable equipment class and weighted assignment selection

===========================================================================
*/

package loot

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"sort"
)

// Generated catalog: scripts/build/generate_loot_catalog.py. The backup's
// numeric identities never enter the runtime: every key exists in v1.150 media.
//
//go:embed .generated/equipment.json
var equipmentJSON []byte

/*
================
equipmentRef
================
*/
type equipmentRef struct {
	Count    uint16
	Codename string
	Country  uint8
	Group    int
	// OwnGroup is the class the item itself belongs to (its client
	// itemClass less one). It differs from Group only for a rare chest
	// piece the catalog generator rebound into the next class of its
	// degree (its required level outlives its own class window, audit
	// equipmentClassRebindings): the piece drops from Group's bucket
	// but IS OwnGroup's seal, which is what per-class accounting
	// (sealchance.go) must credit. Catalogs below version 3 record no
	// own class; every item then sits in its own class and the loader
	// copies Group (compileEquipment).
	OwnGroup int
	Rare     bool
	Type     string
	Weight   uint32
	Absolute uint32
	Level    uint8
}

/*
================
equipmentKey
================
*/
type equipmentKey struct {
	country uint8
	group   int
	rare    bool
}

/*
================
equipmentBucket
================
*/
type equipmentBucket struct {
	refs         []equipmentRef
	weights      []uint32
	alternatives map[string][]uint32
	// expansionOnly marks a bucket the native catalog leaves empty (degree 10
	// and up), filled only by the optional cap-110 data. Port-only, not native:
	// a monster at or below nativeMonsterLevelCap never reaches it, so the
	// native drop rolls of levels 1-90 step down exactly as before.
	expansionOnly bool
}

// nativeMonsterLevelCap is the highest monster level of the native world.
const nativeMonsterLevelCap uint8 = 90

/*
================
classThreshold
================
*/
type classThreshold struct {
	group     int
	threshold uint32
}

/*
================
equipmentCatalog

widths are each table's class count (normal, rare): a group is an index
below its table's width.
================
*/
type equipmentCatalog struct {
	buckets map[equipmentKey]*equipmentBucket
	classes [2][][]classThreshold
	widths  [2]int
}

const (
	// catalogLevels is the 180 level rows every class table carries.
	catalogLevels = 180
	// vsroEquipmentWidth is a version 1 catalog's class count (vSRO's
	// _RefDropClassSel_Equip and _RareEquip both carry 36).
	vsroEquipmentWidth = 36
	// thresholdScale turns a cumulative float32 probability into the
	// million-roll threshold (the server's class-for-level selection).
	thresholdScale = 1_000_000
	// negligibleProbability is a class too small to be rolled.
	negligibleProbability = 0.000001
)

var equipment = mustEquipmentCatalog()

// ownGroupCatalogVersion is the first equipment catalog version whose
// items record their own class (equipmentRef.OwnGroup).
const ownGroupCatalogVersion = 3

/*
================
equipmentSource

Version 1 is vSRO's fixed 36/36 layout; version 2 names each table's
width, which ISRO-R widens (its RareEquip table has 60 classes);
version 3 adds each item's own class (ownGroup).
================
*/
type equipmentSource struct {
	Version      int
	Widths       map[string]int
	Items        []equipmentRef
	Normal, Rare [][]float32
}

/*
================
mustEquipmentCatalog
================
*/
func mustEquipmentCatalog() equipmentCatalog {
	var source equipmentSource
	if err := json.Unmarshal(equipmentJSON, &source); err != nil {
		panic(err)
	}
	c, err := compileEquipment(source)
	if err != nil {
		panic(err)
	}
	return c
}

/*
================
compileClassTable

One table's level rows as cumulative thresholds. Every row has exactly
width classes; each probability is finite and non-negative and a row sums
to at most 1. Classes below negligibleProbability are never rolled.
================
*/
func compileClassTable(rows [][]float32, width int) ([][]classThreshold, error) {
	if len(rows) != catalogLevels || width <= 0 {
		return nil, fmt.Errorf("class table needs %d level rows and a positive width", catalogLevels)
	}
	table := make([][]classThreshold, len(rows))
	for level, probabilities := range rows {
		if len(probabilities) != width {
			return nil, fmt.Errorf("level %d has %d classes, want %d", level+1, len(probabilities), width)
		}
		var sum, total float64
		var cumulative float32
		for group, p := range probabilities {
			if !probabilityValid(p) {
				return nil, fmt.Errorf("level %d class %d probability %v", level+1, group, p)
			}
			total += float64(p)
			if p <= negligibleProbability {
				continue
			}
			// float32 accumulation is the native one.
			cumulative += p
			sum = float64(cumulative)
			table[level] = append(table[level], classThreshold{group, uint32(sum * thresholdScale)})
		}
		if total > 1+negligibleProbability {
			return nil, fmt.Errorf("level %d probabilities sum to %v", level+1, total)
		}
	}
	return table, nil
}

/*
================
compileEquipment
================
*/
func compileEquipment(source equipmentSource) (equipmentCatalog, error) {
	c := equipmentCatalog{buckets: map[equipmentKey]*equipmentBucket{}}
	switch source.Version {
	case 1:
		c.widths = [2]int{vsroEquipmentWidth, vsroEquipmentWidth}
	case 2, ownGroupCatalogVersion:
		c.widths = [2]int{source.Widths["normal"], source.Widths["rare"]}
	default:
		return c, fmt.Errorf("equipment catalog version %d", source.Version)
	}
	for kind, rows := range [2][][]float32{source.Normal, source.Rare} {
		table, err := compileClassTable(rows, c.widths[kind])
		if err != nil {
			return c, fmt.Errorf("equipment table %d: %w", kind, err)
		}
		c.classes[kind] = table
	}
	seen := map[string]bool{}
	for _, r := range source.Items {
		width := c.widths[0]
		if r.Rare {
			width = c.widths[1]
		}
		if seen[r.Codename] || r.Codename == "" || r.Country > 1 || r.Group < 0 || r.Group >= width || r.Weight == 0 || r.Absolute > 100 {
			return c, fmt.Errorf("invalid equipment assignment: %+v", r)
		}
		// A rebound item keeps its own class within its bucket's
		// degree (the generator rebinds inside one degree); a wider
		// split is a broken catalog. Older catalogs record no own
		// class: the item sits in its own class by construction.
		if source.Version >= ownGroupCatalogVersion {
			if r.OwnGroup < 0 || r.OwnGroup >= width || r.OwnGroup/sealTiers != r.Group/sealTiers {
				return c, fmt.Errorf("invalid equipment own class: %+v", r)
			}
		} else {
			r.OwnGroup = r.Group
		}
		seen[r.Codename] = true
		key := equipmentKey{r.Country, r.Group, r.Rare}
		b := c.buckets[key]
		if b == nil {
			b = &equipmentBucket{alternatives: map[string][]uint32{}}
			c.buckets[key] = b
		}
		weight := r.Weight
		if len(b.weights) > 0 {
			weight += b.weights[len(b.weights)-1]
		}
		b.refs = append(b.refs, r)
		b.weights = append(b.weights, weight)
		b.alternatives[r.Type] = append(b.alternatives[r.Type], uint32(len(b.refs)-1))
	}
	if source.Version >= 2 {
		// selectEquipment walks down from an empty class, so a
		// class without a v1.150 item is kept when one below it holds items.
		// The v2 generator zeroes and logs a class with nothing at or below
		// it; one that reaches the runtime is a broken catalog.
		for kind := range c.classes {
			for level, row := range c.classes[kind] {
				for _, class := range row {
					if !c.anyAtOrBelow(class.group, kind == 1) {
						return c, fmt.Errorf("equipment table %d level %d class %d has no item at or below it", kind, level+1, class.group)
					}
				}
			}
		}
	}
	return c, nil
}

/*
================
equipmentClassStep

The native server sets the drop table's class-fallback stride (+0x30)
to 1 for ordinary equipment and 3 for rare equipment, because rare
classes are interleaved [Star, Moon, Sun] per degree (G = 3*(D-1) +
tier). The class fallback subtracts that stride both when a class
bucket holds no items and when a picked item's required level exceeds
the monster's level.
================
*/
func equipmentClassStep(rare bool) int {
	if rare {
		return 3
	}
	return 1
}

/*
================
anyAtOrBelow

Whether either country holds an item of the class or of a lower class in the
same tier stride: the classes selectEquipment can reach from it.
================
*/
func (c equipmentCatalog) anyAtOrBelow(group int, rare bool) bool {
	step := equipmentClassStep(rare)
	for ; group >= 0; group -= step {
		if c.buckets[equipmentKey{0, group, rare}] != nil || c.buckets[equipmentKey{1, group, rare}] != nil {
			return true
		}
	}
	return false
}

// EquipmentGroup preserves float32 accumulation and native lower_bound
// inclusivity. No per-kill table allocation or sorting.
/*
================
EquipmentGroup
================
*/
func EquipmentGroup(level uint8, rare bool, roll uint32) (int, bool) {
	return equipment.equipmentGroup(level, rare, roll)
}

/*
================
equipmentGroup

EquipmentGroup against one catalog.
================
*/
func (c equipmentCatalog) equipmentGroup(level uint8, rare bool, roll uint32) (int, bool) {
	kind := 0
	if rare {
		kind = 1
	}
	if level == 0 || int(level) > len(c.classes[kind]) || roll >= thresholdScale {
		return 0, false
	}
	return groupAt(c.classes[kind][level-1], roll)
}

/*
================
groupAt

The class a combined roll lands in: the first threshold at or above it.
================
*/
func groupAt(row []classThreshold, roll uint32) (int, bool) {
	i := sort.Search(len(row), func(i int) bool { return row[i].threshold >= roll })
	if i == len(row) {
		return 0, false
	}
	return row[i].group, true
}

/*
================
SpecialEquipmentGroup

The server's special-group selection uses a deterministic level/class map
rather than the ordinary chance.
Reconstruction: the v1.150-compatible ordinary class row supplies that class;
selectEquipment retains the native lower-class fallback for unavailable tiers.
================
*/
func SpecialEquipmentGroup(level uint8) (int, bool) {
	return EquipmentGroup(level, false, 0)
}

// SelectEquipment implements the server's assigned-item selection:
// weighted assignment, required-level fallback preserving the native type,
// then inclusive absolute admission. A fallback that steps past the last
// class keeps the last drawn piece even though it is still too high; the
// absolute admission decides for it like for any other survivor.
// Missing version-specific content is never replaced by an invented item ID.
/*
================
SelectEquipment
================
*/
func SelectEquipment(country uint8, group int, rare bool, level uint8, roll func() (uint32, error)) (equipmentRef, bool) {
	return equipment.selectEquipment(country, group, rare, level, roll)
}

/*
================
selectEquipment
================
*/
func (c equipmentCatalog) selectEquipment(country uint8, group int, rare bool, level uint8, roll func() (uint32, error)) (equipmentRef, bool) {
	width := c.widths[0]
	if rare {
		width = c.widths[1]
	}
	if country > 1 || group < 0 || group >= width || level == 0 || roll == nil {
		return equipmentRef{}, false
	}
	typeKey := ""
	step := equipmentClassStep(rare)
	var last equipmentRef
	drew := false
	for ; group >= 0; group -= step {
		b := c.buckets[equipmentKey{country, group, rare}]
		if b == nil || (b.expansionOnly && level <= nativeMonsterLevelCap) {
			continue
		}
		var chosen equipmentRef
		if typeKey == "" {
			r, err := roll()
			if err != nil {
				return equipmentRef{}, false
			}
			wanted := r % b.weights[len(b.weights)-1]
			i := sort.Search(len(b.weights), func(i int) bool { return b.weights[i] >= wanted })
			chosen = b.refs[i]
		} else {
			alternatives := b.alternatives[typeKey]
			if len(alternatives) == 0 {
				return equipmentRef{}, false
			}
			r, err := roll()
			if err != nil {
				return equipmentRef{}, false
			}
			chosen = b.refs[alternatives[r%uint32(len(alternatives))]]
		}
		last, drew = chosen, true
		if chosen.Level > level {
			typeKey = chosen.Type
			continue
		}
		r, err := roll()
		return chosen, err == nil && r%100 <= chosen.Absolute
	}
	if !drew {
		return equipmentRef{}, false
	}
	// Past the last class: the last drawn piece is kept even though it
	// is too high, and the absolute admission still decides.
	r, err := roll()
	return last, err == nil && r%100 <= last.Absolute
}
