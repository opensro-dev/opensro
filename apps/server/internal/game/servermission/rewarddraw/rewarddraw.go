/*
===========================================================================

rewarddraw.go - a weighted reward table and its draw

Port-only, custom (SRO_SERVER_MISSIONS). The one draw the Server Mission
events share, so Treasure Rush's chests and the Enraged Bonus Loot
(owner, 2026-12-22) pick the same way without either event depending on
the other: an entry names an item or a pool, a quantity and a weight;
a draw takes distinct entries, each with probability proportional to its
weight among those left (no replacement); a pool entry then hands out
one of its models, uniformly, at the entry's quantity. A pool weighs its
entry's weight whatever its size, so adding a model never changes how
often the category comes out (owner, 2026-12-22).

The item checks (does it exist, may it drop, may it be picked up) need
the world and stay with each event; this package checks only the
table's shape.

===========================================================================
*/
package rewarddraw

import "fmt"

const (
	// MaxQuantity bounds one entry's quantity.
	MaxQuantity = 9999
	// MaxWeight bounds one entry's weight.
	MaxWeight = 1000000
	// MaxPools bounds the named pools of one params block.
	MaxPools = 8
	// MaxPoolItems bounds the models of one pool.
	MaxPoolItems = 32
)

/*
================
Entry

One reward a table may hand out: the item's codename, or a pool whose
models it hands out one of, uniformly; how many; and its weight in the
draw.
================
*/
type Entry struct {
	Codename string `json:"codename,omitempty"`
	Pool     string `json:"pool,omitempty"`
	Quantity int    `json:"quantity"`
	Weight   int    `json:"weight"`
}

/*
================
Reward

One drawn item and how many.
================
*/
type Reward struct {
	Codename string
	Quantity int
}

/*
================
Entry.Name

The entry's identity in its table: its codename, or "pool <name>".
================
*/
func (e Entry) Name() string {
	if e.Pool != "" {
		return "pool " + e.Pool
	}
	return e.Codename
}

/*
================
Entry.Models

The items the entry may hand out: its codename, or its pool's models.
================
*/
func (e Entry) Models(pools map[string][]string) []string {
	if e.Pool != "" {
		return pools[e.Pool]
	}
	return []string{e.Codename}
}

/*
================
Draw

Draws distinct entries of the table, each chosen with probability
proportional to its weight among the entries not yet chosen; a pool
entry then hands out one of its models, uniformly, at its quantity.
Fewer than draws when the table holds fewer. The caller validated every
weight > 0 and every pool (ValidateTable, ValidatePools).
================
*/
func Draw(table []Entry, pools map[string][]string, draws int, random func(int) int) []Reward {
	left := append([]Entry(nil), table...)
	out := make([]Reward, 0, min(draws, len(left)))
	for range draws {
		if len(left) == 0 {
			break
		}
		index := pickWeighted(left, random)
		models := left[index].Models(pools)
		out = append(out, Reward{Codename: models[random(len(models))], Quantity: left[index].Quantity})
		left = append(left[:index], left[index+1:]...)
	}
	return out
}

/*
================
pickWeighted

The index of one entry, chosen in proportion to its weight.
================
*/
func pickWeighted(entries []Entry, random func(int) int) int {
	total := 0
	for _, entry := range entries {
		total += entry.Weight
	}
	roll := random(total)
	index := 0
	for ; index < len(entries)-1; index++ {
		if roll < entries[index].Weight {
			break
		}
		roll -= entries[index].Weight
	}
	return index
}

/*
================
ValidateTable

Every entry names a codename or a known pool (not both), each item or
pool once, a quantity of 1..MaxQuantity and a weight of 1..MaxWeight.
path names the table in the messages ("chests.bronze.loot").
================
*/
func ValidateTable(path string, entries []Entry, pools map[string][]string) error {
	seen := map[string]bool{}
	for i, entry := range entries {
		if (entry.Codename == "") == (entry.Pool == "") {
			return fmt.Errorf("%s[%d] names a codename or a pool, not both and not neither", path, i)
		}
		if _, known := pools[entry.Pool]; entry.Pool != "" && !known {
			return fmt.Errorf("%s[%d] names no pool %q", path, i, entry.Pool)
		}
		name := entry.Name()
		if seen[name] {
			return fmt.Errorf("%s[%d] names %q twice or empty", path, i, name)
		}
		seen[name] = true
		if entry.Quantity < 1 || entry.Quantity > MaxQuantity || entry.Weight < 1 || entry.Weight > MaxWeight {
			return fmt.Errorf("%s[%d] (%s): quantity 1..%d and weight 1..%d", path, i, name, MaxQuantity, MaxWeight)
		}
	}
	return nil
}

/*
================
ValidatePools

At most MaxPools pools, each named and holding 1 to MaxPoolItems
distinct, non-empty models.
================
*/
func ValidatePools(pools map[string][]string) error {
	if len(pools) > MaxPools {
		return fmt.Errorf("pools holds %d pools; at most %d", len(pools), MaxPools)
	}
	for name, models := range pools {
		if name == "" || len(models) < 1 || len(models) > MaxPoolItems {
			return fmt.Errorf("pools.%s holds %d items; a named pool holds 1 to %d", name, len(models), MaxPoolItems)
		}
		if err := validatePoolModels(name, models); err != nil {
			return err
		}
	}
	return nil
}

/*
================
validatePoolModels
================
*/
func validatePoolModels(name string, models []string) error {
	seen := map[string]bool{}
	for _, model := range models {
		if model == "" || seen[model] {
			return fmt.Errorf("pools.%s names %q twice or empty", name, model)
		}
		seen[model] = true
	}
	return nil
}
