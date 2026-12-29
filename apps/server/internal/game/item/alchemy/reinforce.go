/*
===========================================================================

reinforce.go - elixir reinforcement and the shared alchemy plan types

Reinforce plans one +N attempt over a detached copy of the bag; the action
lane commits the plan. Roll, Outcome and Refusal are shared by every
alchemy owner in this package.

===========================================================================
*/

package alchemy

import (
	"fmt"
	"slices"
	"sort"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/nasrun"
)

/*
================
Roll

Roll returns the native CRT rand domain [0,32767]. Keeping draws explicit
allows failure/protection paths to be replayed without a mutable global RNG.
================
*/
type Roll func() (uint32, error)

/*
================
Outcome
================
*/
type Outcome struct {
	Items     []inventory.Item
	Target    uint8
	Success   bool
	Destroyed bool
	// From is the target's plus before the attempt (#2852): on a
	// failure the item's own plus is already reset, so an announcer
	// that wants to name the attempted plus (+From+1) reads it here.
	// Reinforce sets it; the stone and avatar outcomes leave it zero.
	From uint8
	// Chance is how many of the roll's 100 values succeeded, every bonus
	// included. Port-only: the attempt record reads it (action/
	// alchemy_audit.go); no frame carries it.
	Chance int
	// ImmortalSaved marks a failure whose destruction roll landed
	// but whose Immortal option kept the item (#2852): Destroyed is
	// false for it, exactly as for a failure that never rolled
	// destruction, so the save needs its own mark.
	ImmortalSaved bool
	// ProofSaved marks a destruction outcome a Magic Proof Stone in
	// the bag answered instead (#4573): Destroyed is false and the
	// item stands one plus below the attempt, not at the failure
	// reset. Mutually exclusive with ImmortalSaved, which is spent
	// first (proofstone.go).
	ProofSaved bool
	// CubeConsume records the elixir spent out of a Magic Cube's linked
	// storage so ResultFrames emits 0xB06D 0x29 instead of 0x3645 (#3906).
	CubeConsume *CubeConsumption
	// EventBonus is the event bonus (ReinforceBonus.Event) that was in
	// force for this equipment attempt, whether or not it moved the
	// chance (a 0% or 100% chance keeps its value). Zero when no event
	// ran, and for every path the event never touches (a Devil's
	// Spirit, a stone). Port-only, custom (SRO_SERVER_MISSIONS): the
	// event's statistics read it; no frame carries it.
	EventBonus int
}

/*
================
ReinforceBonus

The bonuses one reinforcement attempt adds to the elixir's chance.
Stat is the native alchemy bonus (the active skills' and the avatar's
luck values, alchemybonus.go): it joins the chance before the native
clamp. Event is a Server Mission
reward event's bonus in percentage points (port-only, custom,
SRO_SERVER_MISSIONS; Blacksmith's Blessing): it is added after the
complete native calculation and its clamp, never to a zero chance,
and the sum is held to ReinforceMaxChance.
================
*/
type ReinforceBonus struct {
	Stat  int
	Event int
}

/*
================
CubeConsumption

One elixir deduction from a Magic Cube's linked storage during Reinforce.
================
*/
type CubeConsumption struct {
	Slot     uint8
	RefObjID uint32
	Quantity uint16
	// Codename names the spent elixir. Port-only: the attempt record
	// reads it (action/alchemy_audit.go); no frame carries it.
	Codename string
}

/*
================
Refusal

An alchemy answer code; the low byte of the client's 0x54xx notice.
================
*/
type Refusal uint8

/*
================
Refusal.Error
================
*/
func (e Refusal) Error() string { return fmt.Sprintf("alchemy refusal 0x54%02x", uint8(e)) }

// The reinforcement rules around the authored chances (the server's
// material-consumption step): a Lucky
// option adds ReinforceLuckBonus, the result is clamped to
// ReinforceMinChance..ReinforceMaxChance, and a failure from
// ReinforceRiskPlus up destroys the item ReinforceDestroyPercent of the time
// (else curses it); a failure resets the plus to 0, or to
// ReinforceAstralFloor under an Astral charge.
const (
	ReinforceLuckBonus      = 5
	ReinforceMinChance      = 10
	ReinforceMaxChance      = 100
	ReinforceRiskPlus       = 5
	ReinforceDestroyPercent = 50
	ReinforceAstralFloor    = 4
)

// The magic option tags reinforcement reads (magicoption.txt, the option's
// four-character tag as a big-endian word): MATTR_LUCK adds to the chance,
// MATTR_ATHANASIA saves an item from destruction, MATTR_SOLID from a curse,
// MATTR_ASTRAL keeps +4; each spends one charge. MagicTagAlchemyBonus
// ("luca") is the avatar option the server's magic-option application
// adds to every attempt.
const (
	MagicTagLuck         uint32 = 0x6c75636b
	MagicTagImmortal     uint32 = 0x61746861
	MagicTagSteady       uint32 = 0x736f6c69
	MagicTagAstral       uint32 = 0x61737472
	MagicTagAlchemyBonus uint32 = 0x6c756361
)

// equipmentFlagsBase is TID1 3 / TID2 1 packed, the equipment band that
// category reads; an elixir parameter byte supplies the TID3.
const equipmentFlagsBase = 0x2c

/*
================
elixirClasses

The item classes (TID3) an elixir admits: the non-zero bytes of its first
and last parameters. Reinforce refuses any other item (0x09); the
catalogue names the families from the same list.
================
*/
func elixirClasses(recipe Reference) []uint16 {
	return packedClasses(recipe.Params[0], recipe.Params[4])
}

/*
================
packedClasses

The item classes (TID3) a material's parameters name, one in each byte that
is not zero.
================
*/
func packedClasses(params ...uint32) []uint16 {
	var classes []uint16
	for _, p := range params {
		for shift := uint(0); shift < 32; shift += 8 {
			if class := uint16(p >> shift & 255); class != 0 {
				classes = append(classes, class)
			}
		}
	}
	return classes
}

/*
================
elixirKinds

The equipment families of an elixir's classes (elixirClasses), sorted.
================
*/
func elixirKinds(recipe Reference) []string {
	var kinds []string
	seen := map[string]bool{}
	for _, class := range elixirClasses(recipe) {
		kind := category(equipmentFlagsBase | class<<7)
		if kind == "" || seen[kind] {
			continue
		}
		seen[kind] = true
		kinds = append(kinds, kind)
	}
	sort.Strings(kinds)
	return kinds
}

// reinforceMaxDegree bounds a powder's authored degree (item classes run
// to degree 16 in the widest catalog).
const reinforceMaxDegree = 16

// reinforceChanceLevels is the plus levels probability distinguishes:
// +0..+10 each, and +11 for every level beyond.
const reinforceChanceLevels = 12

/*
================
ReinforceTable

One elixir's or powder's authored chance at each plus (+0..+11; +11 holds
for every higher plus). Degree is a powder's equipment degree.
================
*/
type ReinforceTable struct {
	Codename string
	Degree   int
	Chances  [reinforceChanceLevels]int
	// Kinds are the equipment families an elixir accepts (weapon, shield,
	// armor, accessory), from the classes its first and last parameters
	// list; Reinforce refuses any other item with 0x09.
	Kinds []string
}

/*
================
Catalog.ReinforceTables

The elixirs (3/3/10/1) and lucky powders (3/3/10/2) Reinforce reads, by
codename. The website's catalogue publishes them.
================
*/
func (c *Catalog) ReinforceTables() (elixirs, powders []ReinforceTable) {
	for codename, ref := range c.Items {
		var table ReinforceTable
		table.Codename = codename
		for plus := range table.Chances {
			table.Chances[plus] = probability(ref, uint8(plus))
		}
		switch ref.Flags {
		case wire.PackTypeFlags(3, 3, 10, 1):
			table.Kinds = elixirKinds(ref)
			elixirs = append(elixirs, table)
		case wire.PackTypeFlags(3, 3, 10, 2):
			// A powder's first parameter is its equipment degree; a value
			// past any degree is authoring damage and publishes none.
			if degree := ref.Params[0]; degree <= reinforceMaxDegree {
				table.Degree = int(degree)
			}
			powders = append(powders, table)
		}
	}
	sort.Slice(elixirs, func(i, j int) bool { return elixirs[i].Codename < elixirs[j].Codename })
	sort.Slice(powders, func(i, j int) bool { return powders[i].Codename < powders[j].Codename })
	return elixirs, powders
}

/*
================
withEventBonus

The final chance with a reward event's bonus (ReinforceBonus.Event):
chance is the complete native result, already clamped. A zero chance
stays zero (the event never makes a refused roll possible), and the sum
is held to ReinforceMaxChance. Integer percentage points, as the native
roll (draw(roll, 100)) reads the chance.
================
*/
func withEventBonus(chance, event int) int {
	if chance <= 0 || event <= 0 {
		return chance
	}
	return min(chance+event, ReinforceMaxChance)
}

/*
================
draw
================
*/
func draw(roll Roll, modulus uint32) (uint32, error) {
	if roll == nil || modulus == 0 {
		return 0, fmt.Errorf("alchemy: missing random source or domain")
	}
	n, err := roll()
	if err != nil {
		return 0, err
	}
	if n > 32767 {
		return 0, fmt.Errorf("alchemy: random draw outside CRT domain")
	}
	return n % modulus, nil
}

/*
================
clone
================
*/
func clone(items []inventory.Item) []inventory.Item {
	out := append([]inventory.Item(nil), items...)
	for i := range out {
		out[i].MagicOptions = append([]uint64(nil), out[i].MagicOptions...)
		out[i].LinkedStorage = domain.CloneCOSContainer(out[i].LinkedStorage)
	}
	return out
}

/*
================
cubeElixirIndex

Index in storage.Rows of the lowest-slot stored elixir with StackCount > 0.
Matches the reference server's lowest-slot linked-storage selection.
================
*/
func cubeElixirIndex(storage *domain.COSContainer) (int, bool) {
	if storage == nil {
		return -1, false
	}
	best := -1
	for i, row := range storage.Rows {
		if row.StackCount < 1 {
			continue
		}
		if best < 0 || row.Slot < storage.Rows[best].Slot {
			best = i
		}
	}
	return best, best >= 0
}

/*
================
probability

The reference server's elixir probability field: three packed groups, high
byte first. Beyond +11 the final byte remains authoritative (it is not a
guessed exponential).
================
*/
func probability(r Reference, plus uint8) int {
	i := int(plus)
	if i > 11 {
		i = 11
	}
	return int(r.Params[1+i/4] >> uint((3-i%4)*8) & 255)
}

/*
================
charge

Spends one charge of the item's tag option, dropping it at zero.
================
*/
func (c *Catalog) charge(item *inventory.Item, tag uint32) bool {
	for i, v := range item.MagicOptions {
		m, ok := c.Magic[uint16(v)]
		if !ok || m.Tag != tag {
			continue
		}
		value := uint32(v >> 32)
		if value <= 1 {
			item.MagicOptions = append(item.MagicOptions[:i], item.MagicOptions[i+1:]...)
		} else {
			item.MagicOptions[i] = uint64(value-1)<<32 | uint64(uint16(v))
		}
		return true
	}
	return false
}

/*
================
curse

A failed +5 attempt adds the level-3 durability curse, stacking onto an
existing one and clamped to 1..99.
================
*/
func (c *Catalog) curse(item *inventory.Item, roll Roll) error {
	m, ok := c.Option("MATTR_DEC_MAXDUR", 3)
	if !ok {
		return fmt.Errorf("alchemy: missing durability curse")
	}
	if !m.Allows(item.TypeFlags) {
		return nil
	}
	value, err := RollSingleRange(m, roll)
	if err != nil {
		return err
	}
	index := -1
	for i, v := range item.MagicOptions {
		if old, ok := c.Magic[uint16(v)]; ok && old.Tag == 0x64757261 {
			index = i
			value += uint32(v >> 32)
			m = old
			break
		}
	}
	if value < 1 {
		value = 1
	}
	if value > 99 {
		value = 99
	}
	v := uint64(value)<<32 | uint64(m.ID)
	if index >= 0 {
		item.MagicOptions[index] = v
	} else {
		if len(item.MagicOptions) >= wire.MaxMagicOptionsPerItem {
			return fmt.Errorf("alchemy: no room for durability option")
		}
		item.MagicOptions = append(item.MagicOptions, v)
	}
	return nil
}

/*
================
Reinforce

Plans one attempt over detached inventory. Validation and random source
errors return no plan; failures are committed outcomes that consume the
elixir/powder and, when applicable, protection charges.
================
*/
func (c *Catalog) Reinforce(items []inventory.Item, slots []uint8, bonus ReinforceBonus, roll Roll) (Outcome, error) {
	var zero Outcome
	if len(slots) < 2 || len(slots) > 3 {
		return zero, Refusal(0x10)
	}
	out := clone(items)
	indices := map[uint8]int{}
	for i, item := range out {
		if _, exists := indices[item.Slot]; exists {
			return zero, fmt.Errorf("alchemy: duplicate inventory slot")
		}
		indices[item.Slot] = i
	}
	target, elixir, powder := -1, -1, -1
	seen := map[uint8]bool{}
	for _, slot := range slots {
		// items holds the character's bag only: a slot past its capacity
		// has no row and is refused below.
		if slot < inventory.EquipmentSlotEnd || slot >= inventory.MaxBagEnd || seen[slot] {
			return zero, Refusal(0x12)
		}
		seen[slot] = true
		i, ok := indices[slot]
		if !ok {
			return zero, Refusal(6)
		}
		item := out[i]
		ref, ok := c.Items[item.Codename]
		if !ok || ref.ID != item.RefObjID || ref.Flags != item.TypeFlags || item.Quantity == 0 {
			return zero, Refusal(0x10)
		}
		for _, v := range item.MagicOptions {
			if _, ok := c.Magic[uint16(v)]; !ok {
				return zero, fmt.Errorf("alchemy: unknown magic option %d", uint16(v))
			}
		}
		switch {
		case category(ref.Flags) != "" || c.Nasrun && nasrun.IsSpirit(ref.Flags):
			if target >= 0 {
				return zero, Refusal(0x12)
			}
			target = i
		case ref.Flags == wire.PackTypeFlags(3, 3, 10, 1):
			if elixir >= 0 {
				return zero, Refusal(0x12)
			}
			elixir = i
		case c.MagicCube && wire.IsMagicCube(ref.Flags):
			// Port-only, not native (#3906): the v1.188 reference server admits
			// a Magic Cube in the reinforce elixir slot when StoredItemCount >= 1
			// and refuses an empty cube with 0x5407.
			if elixir >= 0 {
				return zero, Refusal(0x12)
			}
			if item.Data == 0 {
				return zero, Refusal(7)
			}
			if _, ok := cubeElixirIndex(item.LinkedStorage); !ok {
				return zero, Refusal(7)
			}
			elixir = i
		case ref.Flags == wire.PackTypeFlags(3, 3, 10, 2):
			if powder >= 0 {
				return zero, Refusal(0x12)
			}
			powder = i
		default:
			return zero, Refusal(0x10)
		}
	}
	if target < 0 {
		return zero, Refusal(6)
	}
	if elixir < 0 {
		return zero, Refusal(7)
	}
	item := &out[target]
	ref := c.Items[item.Codename]
	usingCube := wire.IsMagicCube(out[elixir].TypeFlags)
	cubeRowIdx := -1
	var recipe Reference
	if usingCube {
		var ok bool
		cubeRowIdx, ok = cubeElixirIndex(out[elixir].LinkedStorage)
		if !ok {
			return zero, Refusal(7)
		}
		stored := out[elixir].LinkedStorage.Rows[cubeRowIdx]
		recipe, ok = c.Items[stored.Codename]
		if !ok || recipe.Flags != wire.PackTypeFlags(3, 3, 10, 1) {
			return zero, Refusal(7)
		}
	} else {
		recipe = c.Items[out[elixir].Codename]
	}
	if nasrun.IsSpirit(ref.Flags) {
		if usingCube {
			return zero, Refusal(9)
		}
		return c.reinforceSpirit(out, target, elixir, powder, roll)
	}
	if item.Plus >= NativeReinforceCeiling {
		return zero, Refusal(0x0f)
	}
	// Port-only, not native: the shard's cap (maxplus.go) refuses with the
	// native ceiling's own code.
	if c.MaxPlus > 0 && item.Plus >= c.MaxPlus {
		return zero, Refusal(0x0f)
	}
	if !slices.Contains(elixirClasses(recipe), item.TypeFlags>>7&15) {
		return zero, Refusal(9)
	}
	chance, floor := probability(recipe, item.Plus), ReinforceMinChance
	if c.Rates != nil {
		// Port-only, not native: the shard's table (rates.go) replaces the
		// elixir's authored chance and is its own floor.
		chance, floor = c.Rates.chance(item.Plus), 0
	}
	if powder >= 0 {
		p := c.Items[out[powder].Codename]
		if int(p.Params[0]) != ref.Degree() {
			return zero, Refusal(0x0a)
		}
		if chance < ReinforceMaxChance {
			chance += probability(p, item.Plus)
		}
	}
	if chance < ReinforceMaxChance && c.charge(item, MagicTagLuck) {
		chance += ReinforceLuckBonus
	}
	chance += bonus.Stat
	if chance < floor {
		chance = floor
	}
	if chance > ReinforceMaxChance {
		chance = ReinforceMaxChance
	}
	chance = withEventBonus(chance, bonus.Event)
	n, err := draw(roll, 100)
	if err != nil {
		return zero, err
	}
	result := Outcome{Target: item.Slot, Success: int(n) < chance, Chance: chance, From: item.Plus, EventBonus: max(bonus.Event, 0)}
	if result.Success {
		item.Plus++
	} else {
		if item.Plus >= ReinforceRiskPlus {
			n, err = draw(roll, 100)
			if err != nil {
				return zero, err
			}
			if n < ReinforceDestroyPercent {
				// The server's failure application destroys only when its
				// cash-item test is false: !(w&2), TID1 3 and bit 0, CashItem.
				// A reinforce target is always equipment, so only the cash
				// flag decides; the port's word leaves bit 0 clear, so the
				// reference's Cash is read instead.
				result.Destroyed = !ref.Cash
				if result.Destroyed && c.charge(item, MagicTagImmortal) {
					result.Destroyed = false
					result.ImmortalSaved = true
				}
				// The stone answers only the destruction the Immortal
				// charge did not (proofstone.go).
				c.saveWithProofStone(&result, out, item, ref)
			} else if !c.charge(item, MagicTagSteady) {
				if err = c.curse(item, roll); err != nil {
					return zero, err
				}
			}
		}
		// A proof save already set the kept plus (-1); the reset below
		// is for the failures no protection answered.
		if !result.Destroyed && !result.ProofSaved {
			if item.Plus >= ReinforceAstralFloor && c.charge(item, MagicTagAstral) {
				item.Plus = ReinforceAstralFloor
			} else {
				item.Plus = 0
			}
		}
	}
	// The server's consumption step: consume one of each staged material,
	// and the target only when the destruction bit survives the
	// protection branch. A Magic Cube deducts one stored elixir from its
	// linked storage and stays in the bag (v1.188 reference server).
	if usingCube {
		storage := out[elixir].LinkedStorage
		stored := storage.Rows[cubeRowIdx]
		if stored.StackCount > 1 {
			storage.Rows[cubeRowIdx].StackCount--
		} else {
			storage.Rows = append(storage.Rows[:cubeRowIdx], storage.Rows[cubeRowIdx+1:]...)
		}
		var total uint32
		for _, row := range storage.Rows {
			if row.StackCount > 0 {
				total += uint32(row.StackCount)
			}
		}
		out[elixir].Data = total
		result.CubeConsume = &CubeConsumption{
			Slot:     out[elixir].Slot,
			RefObjID: stored.RefObjID,
			Quantity: 1,
			Codename: stored.Codename,
		}
	} else {
		out[elixir].Quantity--
	}
	if powder >= 0 {
		out[powder].Quantity--
	}
	if result.Destroyed {
		item.Quantity = 0
	}
	for _, row := range out {
		if row.Quantity > 0 {
			result.Items = append(result.Items, row)
		}
	}
	return result, nil
}
