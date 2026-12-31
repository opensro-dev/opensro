/*
===========================================================================

monsterloot.go - monster reward selection and publication order

===========================================================================
*/

package action

import (
	"math"
	"time"

	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/jobgear"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// v1.188 _RefDropGold GoldMax, levels 1..140. The table is keyed by level,
// so unlike RefObj numeric identities it is safe mechanism/content evidence
// across the server-dump boundary. GoldMin follows the table's exact
// ceil(3.5*level+24.5) progression and is calculated below.
var monsterGoldMaxByLevel = [...]uint16{
	59, 66, 74, 81, 88, 96, 103, 110, 118, 125,
	132, 140, 147, 154, 162, 169, 176, 184, 191, 198,
	206, 213, 221, 228, 235, 243, 250, 257, 265, 272,
	279, 287, 294, 301, 309, 316, 323, 331, 338, 345,
	353, 360, 368, 375, 382, 390, 397, 404, 412, 419,
	426, 434, 441, 448, 456, 463, 470, 478, 485, 492,
	500, 507, 515, 522, 529, 537, 544, 551, 559, 566,
	573, 581, 588, 595, 603, 610, 617, 625, 632, 639,
	647, 654, 662, 669, 676, 684, 691, 698, 706, 713,
	720, 728, 735, 742, 750, 757, 764, 772, 779, 786,
	794, 801, 809, 816, 823, 831, 838, 845, 853, 860,
	867, 875, 882, 889, 897, 904, 911, 919, 926, 933,
	941, 948, 956, 963, 970, 978, 985, 992, 1000, 1007,
	1014, 1022, 1029, 1036, 1044, 1051, 1058, 1066, 1073, 1080,
}

/*
================
monsterGoldRange
================
*/
func monsterGoldRange(level uint8) (uint32, uint32, bool) {
	if level == 0 || int(level) > len(monsterGoldMaxByLevel) {
		return 0, 0, false
	}
	minimum := uint32(7*uint32(level)+50) / 2
	return minimum, uint32(monsterGoldMaxByLevel[level-1]), true
}

// rollMonsterGoldAmount ports the two reference-table draws that construct
// the gold heap. Player/monster-level admission belongs to the later common
// prepared-drop publication boundary, just as it does in the native path.
/*
================
rollMonsterGoldAmount
================
*/
func (rt *Runtime) rollMonsterGoldAmount(monster monster.Instance) (uint32, bool) {
	minimum, maximum, ok := monsterGoldRange(monster.Ref.Level)
	if !ok || rt.DropRoll == nil {
		return 0, false
	}

	// _RefDropGold probability is 0.0001 in the backup and is scaled by the
	// loader to the runtime threshold 100. The draw is still consumed: it is
	// part of the native RNG order even though every 0..100 value succeeds.
	referenceChance, err := rt.DropRoll()
	if err != nil || referenceChance%101 > 100 {
		return 0, false
	}
	amountRoll, err := rt.DropRoll()
	if err != nil {
		return 0, false
	}
	span := maximum - minimum
	amount := minimum + uint32(float32(amountRoll)/float32(32767)*float32(span))

	scaled := uint64(amount) * monsterGoldMultiplier(rt.dropGrade(monster))
	if scaled == 0 || scaled > math.MaxInt32 {
		return 0, false
	}
	// The beta gold rate is port-only and applies after the native heap is
	// built, so it never changes the RNG order; it clamps instead of refusing.
	if rt.GoldRate > 1 {
		scaled = min(scaled*uint64(rt.GoldRate), math.MaxInt32)
	}
	return uint32(scaled), true
}

/*
================
monsterGoldMultiplier

The reference server's monster gold heap rarity multipliers: a party
monster's heap is nine times over, a unique's thirty, a giant's four.
================
*/
func monsterGoldMultiplier(rarity uint8) uint64 {
	multiplier := uint64(1)
	if rarity>>4 == 1 {
		multiplier *= 9
	}
	switch rarity & 0x0f {
	case 3, 8:
		multiplier *= 30
	case 4, 7:
		multiplier *= 4
	}
	return multiplier
}

/*
================
MonsterGoldHeapRange

The native amounts one gold heap of a monster of this level and spawn
grade can hold, before the beta gold rate. The website's catalogue reads it.
================
*/
func MonsterGoldHeapRange(level, rarity uint8) (uint64, uint64, bool) {
	minimum, maximum, ok := monsterGoldRange(level)
	if !ok {
		return 0, 0, false
	}
	multiplier := monsterGoldMultiplier(rarity)
	return uint64(minimum) * multiplier, uint64(maximum) * multiplier, true
}

/*
================
rollCombinedMillion
================
*/
func (rt *Runtime) rollCombinedMillion() (uint32, bool) {
	if rt.DropRoll == nil {
		return 0, false
	}
	first, err := rt.DropRoll()
	if err != nil {
		return 0, false
	}
	second, err := rt.DropRoll()
	if err != nil {
		return 0, false
	}
	return ((second << 15) | first) % 1_000_000, true
}

// Class probabilities are compiled once from the version-joined native tables.
/*
================
resolveMonsterDropCountry
================
*/
func (rt *Runtime) resolveMonsterDropCountry(country uint8) (uint8, bool) {
	if country != 3 {
		return country, loot.HasEquipmentCountry(country)
	}
	if rt.DropRoll == nil {
		return 0, false
	}
	roll, err := rt.DropRoll()
	if err != nil {
		return 0, false
	}
	return uint8(roll & 1), true
}

var droppedEquipmentPlusCumulative = []float32{
	0.88333303, 0.96666598, 0.99047601, 0.99727899,
	0.99922299, 0.99977797, 0.999937, 0.999982,
	0.99999499, 0.99999899, 1.0,
}

/*
================
rollDroppedEquipmentPlus
================
*/
func (rt *Runtime) rollDroppedEquipmentPlus() (uint8, bool) {
	roll, ok := rt.rollCombinedMillion()
	if !ok {
		return 0, false
	}
	for optLevel, probability := range droppedEquipmentPlusCumulative {
		threshold := uint32(float64(probability) * 1_000_000)
		if roll <= threshold {
			if optLevel >= 7 {
				return 7, true
			}
			return uint8(optLevel), true
		}
	}
	return 0, true
}

/*
================
equipmentVarianceFieldCount

Job gear rolls as the equipment whose stats it has.
================
*/
func equipmentVarianceFieldCount(ref *enterworld.ItemRef) int {
	if ref == nil {
		return 0
	}
	switch jobgear.StatFlags(ref.TypeFlags()) >> 7 & 15 {
	case 6: // weapons
		return 7
	case 5, 12: // CH/EU accessories
		return 2
	case 1, 2, 3, 4, 9, 10, 11: // armor and shields
		return 6
	default:
		return 0
	}
}

/*
================
rollLowBiasedVarianceField
================
*/
func (rt *Runtime) rollLowBiasedVarianceField() (uint8, bool) {
	if rt.DropRoll == nil {
		return 0, false
	}
	minimum := float32(1)
	for i := 0; i < 3; i++ {
		roll, err := rt.DropRoll()
		if err != nil {
			return 0, false
		}
		candidate := float32(roll) / float32(32767)
		if candidate < minimum {
			minimum = candidate
		}
	}
	return uint8(float64(minimum) * 31), true
}

/*
================
rollDroppedEquipmentVariance
================
*/
func (rt *Runtime) rollDroppedEquipmentVariance(ref *enterworld.ItemRef) (uint64, uint32, bool) {
	fieldCount := equipmentVarianceFieldCount(ref)
	var bits uint64
	var first uint8
	for field := 0; field < fieldCount; field++ {
		value, ok := rt.rollLowBiasedVarianceField()
		if !ok {
			return 0, 0, false
		}
		if field == 0 {
			first = value
		}
		bits |= uint64(value&0x1f) << (field * 5)
	}

	return bits, combat.DurabilityFromVariance(ref, first), true
}

/*
================
prepareEquipmentDrop
================
*/
func (rt *Runtime) prepareEquipmentDrop(
	monster monster.Instance,
	at simulation.Spawn,
	droppedBy string,
	now time.Time,
) (grounditem.Item, bool) {
	if rt.DropRoll == nil {
		return grounditem.Item{}, false
	}
	rarityRoll, err := rt.DropRoll()
	if err != nil {
		return grounditem.Item{}, false
	}
	rare := rareEquipmentRoll(rarityRoll, rt.rareWindow())
	_, _, attempts := loot.MonsterDropBudget(rt.dropGrade(monster), monster.Ref.BaseCodename())
	for attempt := 0; attempt < attempts; attempt++ {
		if item, ok := rt.prepareEquipmentDropKind(monster, at, droppedBy, now, rare); ok {
			return item, true
		}
	}
	return grounditem.Item{}, false
}

/*
================
equipmentGroup

The class an equipment pick rolls from. Native, and for every ordinary
monster, the level row's own weighted class, including the beta cave rule. With
SRO_UNIQUE_MAX_LEVEL_LOOT on, every unique draws its ordinary (non-seal)
equipment from that level's highest class instead, because the strength
tiers of one degree differ by required level and a unique reward should be
the top one; the seal tiers picked by prepareUniqueSeals keep their own
selection.
================
*/
func (rt *Runtime) equipmentGroup(monster monster.Instance, level uint8, rare bool) (int, bool) {
	if !rare && rt.UniqueRules.MaxLevelLoot && TakesUniqueRules(monster.Rarity(), monster.Ref.BaseCodename()) {
		return loot.SpecialEquipmentGroup(level)
	}
	roll, ok := rt.rollCombinedMillion()
	if !ok {
		return 0, false
	}
	if rare && (rt.SealRates.Enabled() || rt.SunRate.Active() || rt.SunCurveFix) {
		return rt.rareRules(&monster).Group(level, roll)
	}
	return loot.EquipmentGroup(level, rare, roll)
}

// rareEquipmentDomain is the native rare roll's modulus: rand() % 1000 == 1.
const rareEquipmentDomain = 1000

/*
================
rareWindow

The residues the rarity roll admits: RareRate, widened by the seal rates'
largest multiplier when they are on (port-only, not native, beta balance;
owner 2026-10-13). keepSeal then thins each seal back to its own
multiplier. Off, this is RareRate itself, so the roll is unchanged.
================
*/
func (rt *Runtime) rareWindow() int {
	if !rt.SealRates.Enabled() {
		return rt.RareRate
	}
	return max(rt.RareRate, 1) * rt.SealRates.Widening()
}

/*
================
keepSeal

Whether a chosen rare item stays rare under the seal rates: with
probability multiplier / widening, drawn exactly from DropRoll by
rejecting its uneven top. Off, or at the largest multiplier, every rare
stays and nothing is drawn. The seal and degree are the item's ItemClass,
as the client names them (progression/sealrates.go). false, false is a
failed draw.
================
*/
func (rt *Runtime) keepSeal(codename string) (kept, ok bool) {
	widening := rt.SealRates.Widening()
	if widening <= 1 {
		return true, true
	}
	itemClass := 0
	if items := rt.deps.ItemReferences(); items != nil {
		if ref, found := items.ItemRefByCodename(codename); found {
			class, _ := ref.NativeFields.Lookup("itemClass")
			itemClass = int(class)
		}
	}
	multiplier := rt.SealRates.Multiplier(itemClass)
	if multiplier >= widening {
		return true, true
	}
	limit := uint32(dropRollDomain / widening * widening)
	for range maxCapRejections {
		roll, err := rt.DropRoll()
		if err != nil {
			return false, false
		}
		if roll < limit {
			return int(roll)%widening < multiplier, true
		}
	}
	return false, false
}

/*
================
rareEquipmentRoll

Native: one rand() % 1000 == 1. The beta rate (port-only, not native) admits
the residues 1..rate instead, from the same single roll, so the RNG order is
unchanged and a rate of 0 or 1 is exactly native. At the domain limit every
residue is admitted, including zero.
================
*/
func rareEquipmentRoll(roll uint32, rate int) bool {
	if rate >= rareEquipmentDomain {
		return true
	}
	residue := int(roll % rareEquipmentDomain)
	return residue >= 1 && residue <= max(rate, 1)
}

/*
================
RareEquipmentChance

The chance one pass's rarity roll is rare at this beta rate (0 or 1 is
native: 33 of the 32768 draws leave residue 1), counted through
rareEquipmentRoll itself. The website's catalogue reads it.
================
*/
func RareEquipmentChance(rate int) float64 {
	rare := 0
	for roll := uint32(0); roll < dropRollDomain; roll++ {
		if rareEquipmentRoll(roll, rate) {
			rare++
		}
	}
	return float64(rare) / dropRollDomain
}

/*
================
prepareGoldHeap

One drop pass's gold: the rolled amount as the heap of its tier.
================
*/
func (rt *Runtime) prepareGoldHeap(items enterworld.ItemRefSource, monster monster.Instance, at simulation.Spawn, droppedBy string, now time.Time) (grounditem.Item, bool) {
	amount, ok := rt.rollMonsterGoldAmount(monster)
	if !ok {
		return grounditem.Item{}, false
	}
	ref, found := items.ItemRefByCodename(inventory.GoldHeapTier(amount))
	if !found || ref == nil {
		return grounditem.Item{}, false
	}
	return PlanGoldDrop(GoldHeapRef{
		RefObjID: ref.RefObjID,
		Codename: ref.Codename,
		Tid1:     uint8(ref.TypeIDs[0]),
		Tid2:     uint8(ref.TypeIDs[1]),
		Tid3:     uint8(ref.TypeIDs[2]),
		Tid4:     uint8(ref.TypeIDs[3]),
	}, amount, at, droppedBy, now), true
}

/*
================
prepareEquipmentDropKind
================
*/
func (rt *Runtime) prepareEquipmentDropKind(monster monster.Instance, at simulation.Spawn, droppedBy string, now time.Time, rare bool) (grounditem.Item, bool) {
	level := rt.uniqueDropTableLevel(monster)
	group, selected := rt.equipmentGroup(monster, level, rare)
	if !selected {
		return grounditem.Item{}, false
	}
	dropCountry, ok := rt.resolveMonsterDropCountry(monster.Ref.Country)
	if !ok {
		return grounditem.Item{}, false
	}
	chosen, ok := loot.SelectEquipment(dropCountry, group, rare, level, rt.DropRoll)
	if !ok {
		return grounditem.Item{}, false
	}
	if rare {
		kept, ok := rt.keepSeal(chosen.Codename)
		if !ok {
			return grounditem.Item{}, false
		}
		if !kept {
			return rt.prepareEquipmentDropKind(monster, at, droppedBy, now, false)
		}
	}
	plus, ok := rt.rollDroppedEquipmentPlus()
	if !ok {
		return grounditem.Item{}, false
	}
	return rt.prepareSelectedDrop(loot.DropItem{
		Codename:   chosen.Codename,
		Count:      1,
		Plus:       plus,
		FromUnique: RollsUniqueDrops(monster.Rarity()),
	}, at, droppedBy, now)
}

// The guaranteed Magic Pop tickets of one unique kill (port-only, not
// native): two for a unique the shard is told of (owner 2026-12-01, raised
// from the one of 2026-10-20), one for a dungeon boss (owner 2026-12-24:
// they stand in every party's own copy and left half of all the tickets).
const (
	uniquePopTicketCount      = 2
	dungeonBossPopTicketCount = 1
)

/*
================
UniquePopTickets

The tickets SRO_UNIQUE_POP_TICKET leaves for one kill of a unique. A
dungeon boss is one the shard is never told of: the unannounced grade 8,
or any unique of the Forgotten World's species, whose worlds keep their
notices to themselves (temple.SilencesUniqueNotices). The Cave of
Discipline's generals leave none (monster.IsSiegeDungeonGeneral). The
catalogue publishes the same count.
================
*/
func UniquePopTickets(rarity uint8, codename string) int {
	if monster.IsSiegeDungeonGeneral(codename) {
		return 0
	}
	if !monster.RarityAnnounces(rarity) || monster.IsTempleSpecies(codename) {
		return dungeonBossPopTicketCount
	}
	return uniquePopTicketCount
}

/*
================
nativeDropsOnly

Whether the monster wears a boss's grade but its kill leaves the native
drops only: this server's own extras for a unique (the Magic Pop ticket, the
guaranteed seals with their pet gear, the stone and scroll rows) are not for
the helpers a Forgotten World boss calls to its side, nor for the Cave of
Discipline's generals.
================
*/
func nativeDropsOnly(mob monster.Instance) bool {
	codename := mob.Ref.BaseCodename()
	return mob.SummonerGID != 0 && monster.IsTempleSpecies(codename) || monster.IsSiegeDungeonGeneral(codename)
}

// consumableMixNames are the drop mix's names for the planner's seven
// consumable categories (loot.ConsumableFamilies order).
var consumableMixNames = [7]string{"potion", "cure", "scroll", "elixir", "ammo", "stone", "tablet"}

// planMonsterKillLoot resolves and rolls the drop before entering the commit
// door. The caller commits this value together with progression, so a crash
// cannot persist only one half of a kill reward. The second result is the
// seal pity counter delta (sealpity.go), committed with the loot.
/*
================
planMonsterKillLoot
================
*/
func (rt *Runtime) planMonsterKillLoot(
	snapshot *enterworld.Character,
	monster monster.Instance,
	pose monster.Pose,
	nowMs int64,
) ([]grounditem.Item, sealPityDelta) {
	return rt.planKillLoot(snapshot, monster, pose, nowMs, lootPlanMode{})
}

/*
================
planKillLoot

planMonsterKillLoot under a mode (enraged_loot.go); the zero mode is the
native plan.
================
*/
func (rt *Runtime) planKillLoot(
	snapshot *enterworld.Character,
	monster monster.Instance,
	pose monster.Pose,
	nowMs int64,
	mode lootPlanMode,
) ([]grounditem.Item, sealPityDelta) {
	if snapshot == nil || snapshot.Level == nil {
		return nil, sealPityDelta{}
	}
	at := simulation.Spawn{
		RegionID: pose.RegionID,
		X:        pose.X,
		Y:        pose.Y,
		Z:        pose.Z,
		Angle:    pose.Heading,
	}
	now := time.UnixMilli(nowMs)
	// The winter event's drop hook (SRO_CHRISTMAS_EVENT): a Snow Slave
	// leaves its snow flake (natively half the time, here always) and
	// nothing else (christmas_loot.go).
	if flakes, only := rt.christmasSnowflakeOnly(snapshot, monster, at, now); only {
		return flakes, sealPityDelta{}
	}
	// Port-only (SRO_WINTER_SUMMON_BALANCE, winter_balance.go): a White
	// Knight loots at a champion's grade plus its extra pass; dropGrade is
	// the monster's own grade for everything else.
	grade := rt.dropGrade(monster)
	capacity, passes, _ := loot.MonsterDropBudget(grade, monster.Ref.BaseCodename())
	passes += rt.WinterBalance.Loot(monster.Ref.Codename).ExtraPasses
	// Port-only, not native: the beta rate scales a kill's drops, its
	// assigned rewards and ordinary passes and the capacity bounding them, so
	// testers see every item family (equipment to upgrade, alchemy materials)
	// far more often. 1 is native. The unique prepass runs once: a unique
	// already drops 5-8 items (a Roc 50-80), and twenty rounds of that would
	// put over a thousand items on the ground in one burst.
	rate := max(1, rt.DropPassRate)
	// Port-only, not native: the beta drop mix (progression/dropmix.go)
	// gives named families their own rate; every family runs its native
	// passes times its rate, so a family at rate 1 drops as often as native.
	// Nil mix: every family at the uniform rate, the same draws as before.
	familyRate := func(family string) int {
		return rt.DropMix.Rate(family, rate)
	}
	widest := rate
	for _, family := range progression.DropMixFamilies {
		widest = max(widest, familyRate(family))
	}
	// Port-only, not native: a Pharaoh Tomb elite or unique rolls equipment
	// gearRate times as often (SRO_PHARAOH_TOMB_GEAR_RATE); 1 everywhere else.
	gearRate := rt.pharaohGearRate(monster)
	widest = max(widest, familyRate("equipment")*gearRate)
	// Gold keeps its native heap count: the beta gold rate already scales
	// each heap, and a heap per scaled pass would only litter the ground.
	nativePasses := passes
	passes *= widest
	capacity *= rate
	// Port-only (winter_balance.go): a winter summon runs the unique
	// prepass on its chance; its knights' flakes ride the protected round.
	var prepared []grounditem.Item
	if rt.winterPrepassRuns(monster) {
		prepared = rt.prepareUniqueDrops(uniqueDropContext{mob: monster, at: at, owner: snapshot.Name, now: now})
	}
	prepared = append(prepared, rt.winterKnightFlakes(snapshot, monster, at, now)...)
	uniqueRound := len(prepared)
	unique := RollsUniqueDrops(grade)
	// Port-only, not native, beta balance: while the beta drop rate is on,
	// a Forgotten World treasure box or boss rolls its talismans once at
	// three times the authored chance; at rate 1 the roll is native.
	talismanFactor := 1
	if rate > 1 {
		talismanFactor = progression.BetaTalismanFactor
	}
	for round := 0; round < familyRate("assigned") && len(prepared) < capacity; round++ {
		// A build-locked copy keeps its base's assigned rows (SRO_STR_INT_UNIQUES):
		// the native table is keyed by the shipped codename.
		// Port-only, not native: the beta's extra rounds leave the Forgotten
		// World's Collection Book talismans at the kill's one roll, which
		// the beta makes talismanFactor times as likely (loot.AssignedRound).
		pass := loot.AssignedPass{Monster: monster.Ref.BaseCodename(), Round: round, Limit: capacity - len(prepared), TalismanFactor: talismanFactor}
		for _, chosen := range loot.AssignedRound(pass, rt.DropRoll) {
			chosen.FromUnique = unique
			if item, ok := rt.prepareSelectedDrop(chosen, at, snapshot.Name, now); ok {
				prepared = append(prepared, item)
			}
		}
		// Port-only, not native (decision record on #2538): a unique's
		// first assigned round is the native round - the monster's own
		// rows at their native chances (traced native) - so the beta
		// drop cap keeps it outside, like the prepass above, and brakes
		// only what the beta rate added: the extra rounds here and the
		// scaled passes below. Without this the cap cut a unique's own
		// 100% rows in most kills (census:
		// unique_drop_cap_census_test.go).
		if round == 0 && unique {
			uniqueRound = len(prepared)
		}
	}
	items := rt.deps.ItemReferences()
	for pass := 0; pass < passes && len(prepared) < capacity; pass++ {
		// A lower Enraged rank's draw leaves the gold to rank 1.
		if pass < nativePasses && items != nil && !mode.ordinaryOnly {
			if heap, ok := rt.prepareGoldHeap(items, monster, at, snapshot.Name, now); ok {
				prepared = append(prepared, heap)
			}
		}
		if len(prepared) >= capacity {
			break
		}
		if pass < nativePasses*familyRate("equipment")*gearRate {
			if equipment, ok := rt.prepareEquipmentDrop(monster, at, snapshot.Name, now); ok {
				prepared = append(prepared, equipment)
			}
		}
		for category := 0; category < 7 && len(prepared) < capacity; category++ {
			if pass >= nativePasses*familyRate(consumableMixNames[category]) {
				continue
			}
			family := [...]int{2, 3, 6, 10, 4, 8, 7}[category]
			// Reconstruction: family 7 follows the native categories so its
			// authored speed-tablet table is reachable in v1.150.
			if category == 4 || category == 5 {
				if rt.DropRoll == nil {
					return nil, sealPityDelta{}
				}
				choice, err := rt.DropRoll()
				if err != nil {
					return nil, sealPityDelta{}
				}
				family += int(choice & 1)
			}
			if item, ok := rt.prepareConsumableDrop(monster, family, at, snapshot.Name, now); ok {
				prepared = append(prepared, item)
			}
		}
	}

	// Before admission, so the per-item level check cannot lower the cap.
	prepared, ok := capKillDrops(prepared, uniqueRound, rt.DropCap, rt.DropRoll)
	if !ok {
		return nil, sealPityDelta{}
	}

	ownerJID := enterworld.ObjectIDForCharacter(snapshot)
	admitted := make([]grounditem.Item, 0, len(prepared))
	for _, planned := range prepared {
		if !rt.admitMonsterDrop(uint8(*snapshot.Level), monster) {
			continue
		}
		planned.OwnerJID = ownerJID
		planned = rt.scatterMonsterDrop(planned, at, monster.Rarity())
		admitted = append(admitted, planned)
	}
	// Port-only, custom (enraged_loot.go): a lower Enraged rank's draw
	// is the ordinary families alone, with no once-per-kill hook; with
	// the Enraged seals table the native Moon and Sun stand aside.
	if mode.ordinaryOnly {
		return rt.ordinaryEnragedDraw(admitted), sealPityDelta{}
	}
	if mode.enragedSeals {
		admitted = rt.withoutMoonAndSun(admitted)
	}
	// Port-only, not native (#1690): the seal pity counters settle
	// against the admitted list, and a reached threshold appends its
	// forced drop here, before the pet-gear and pop-ticket appends
	// (sealpity.go). Off and shadow draw no extra roll. The Enraged
	// seals table keeps every counter still (owner, Phase 4).
	var pity sealPityDelta
	if !mode.enragedSeals {
		admitted, pity = rt.planSealPity(snapshot, monster, at, admitted, now)
	}
	// Port-only: derive pet loot from actual admitted equipment, preserving
	// native monster tables, degrees, ranks, beta rates, capacity and level gaps.
	for _, parent := range admitted {
		if gear, ok := rt.preparePetGearDrop(snapshot, parent, at, now); ok {
			gear.OwnerJID = ownerJID
			admitted = append(admitted, rt.scatterMonsterDrop(gear, at, monster.Rarity()))
		}
	}

	if rt.FellowLoadout {
		for _, parent := range admitted {
			if parentRef, ok := rt.deps.ItemReferences().ItemRefByID(parent.RefObjID); ok && parentRef != nil &&
				parentRef.TypeIDs[0] == 3 && parentRef.TypeIDs[1] == 1 {
				if item, won := rt.prepareFellowLoot(snapshot, monster.Ref.Level, at, now); won {
					item.OwnerJID = ownerJID
					admitted = append(admitted, rt.scatterMonsterDrop(item, at, monster.Rarity()))
				}
				break
			}
		}
	}

	// Port-only, not native (owner 2026-10-20): with
	// SRO_UNIQUE_POP_TICKET a unique kill leaves exactly the Magic Pop
	// tickets UniquePopTickets names. The native assigned rows already
	// carry the card at probability 1.0 (two for the Bone Lord and the
	// Roc), so every admitted native card is retired and the guaranteed
	// ones replace them. They are appended after admission
	// and the drop cap, like the unique prepass, so neither can take
	// them; a plan is one kill (reward_group.go plans once per kill), so
	// a party kill leaves no more. Off, the native rows flow as
	// generated. If a guaranteed ticket cannot be prepared the native
	// cards stay, rather than retiring them for a partial guarantee.
	if rt.UniqueRules.PopTicket && RollsUniqueDrops(monster.Rarity()) {
		count := UniquePopTickets(monster.Rarity(), monster.Ref.BaseCodename())
		if nativeDropsOnly(monster) {
			count = 0
		}
		tickets := make([]grounditem.Item, 0, count)
		for range count {
			ticket, ok := rt.prepareSelectedDrop(loot.DropItem{Codename: gacha.CardCodename, Count: 1, Assigned: true}, at, snapshot.Name, now)
			if !ok {
				tickets = nil
				break
			}
			ticket.OwnerJID = ownerJID
			ticket.UniqueGacha = true
			tickets = append(tickets, rt.scatterMonsterDrop(ticket, at, monster.Rarity()))
		}
		if tickets != nil {
			kept := admitted[:0]
			for _, planned := range admitted {
				if planned.Codename != gacha.CardCodename {
					kept = append(kept, planned)
				}
			}
			admitted = append(kept, tickets...)
		}
	}
	// Port-only, not native (owner 2026-10-25, rates 2026-12-01 and
	// 2026-11-30): SRO_UNIQUE_SEAL_DROPS is the unique kill's guarantee —
	// one Seal of Star every kill, a Moon one in five and a Sun at the
	// unique's own chance (prepareUniqueSeals), at the highest degree the
	// drop level offers. Appended after admission and the drop cap like the
	// ticket, so neither can take it; the ordinary rare rolls may still add
	// seals on top.
	if rt.UniqueRules.SealDrops && !nativeDropsOnly(monster) {
		ctx := uniqueDropContext{mob: monster, at: at, owner: snapshot.Name, now: now}
		seals := rt.prepareUniqueSeals(ctx)
		if mode.enragedSeals {
			seals = rt.withoutMoonAndSun(seals)
		}
		for _, reward := range rt.withUniquePetGear(snapshot, seals, ctx) {
			reward.OwnerJID = ownerJID
			admitted = append(admitted, rt.scatterMonsterDrop(reward, at, monster.Rarity()))
		}
	}
	// Port-only, not native: while the Halloween window runs, an
	// ordinary kill can leave one jewelry box (halloween.go). Appended
	// after admission and the drop cap like the ticket above; the
	// helper itself is inert outside the window.
	if box, ok := rt.halloweenBoxDrop(snapshot, monster, at, snapshot.Name, now); ok {
		box.OwnerJID = ownerJID
		admitted = append(admitted, rt.scatterMonsterDrop(box, at, monster.Rarity()))
	}
	// Port-only, not native: while So-Ok's Christmas Gift runs, an
	// ordinary kill can leave one Jewel Box (sook_christmas.go), after
	// admission and the drop cap like the Halloween box above.
	if box, ok := rt.sookChristmasBoxDrop(snapshot, monster, at, now); ok {
		box.OwnerJID = ownerJID
		admitted = append(admitted, rt.scatterMonsterDrop(box, at, monster.Rarity()))
	}
	// Port-only, custom (SRO_FIELD_SUN_KILLS): an ordinary degree-10 monster
	// can leave a Seal of Sun (fieldsun.go), after admission and the drop cap
	// like the event boxes above.
	if sun, ok := rt.fieldSunDrop(snapshot, monster, at, now); ok {
		sun.OwnerJID = ownerJID
		admitted = append(admitted, rt.scatterMonsterDrop(sun, at, monster.Rarity()))
	}
	// Port-only switch, native rule (#4810): with the Ch'in Tomb boxes on,
	// a tomb monster's death rolls each box's key (tombbox.go), after
	// admission and the drop cap like the event boxes above.
	for _, key := range rt.tombKeyDrops(monster, at, snapshot.Name, now) {
		key.OwnerJID = ownerJID
		admitted = append(admitted, rt.scatterMonsterDrop(key, at, monster.Rarity()))
	}
	// Port-only, custom (SRO_EARN_DROP_ROWS, wave 1): the stone and rune
	// rows, after admission and the drop cap (earn_drops.go).
	admitted = rt.applyEarnDrops(admitted, uniqueDropContext{mob: monster, at: at, owner: snapshot.Name, now: now}, snapshot)
	return rt.withoutArenaSuns(snapshot, admitted), pity
}

// dropRollDomain is DropRoll's range: 0..32767, as combat.Roll32767.
const dropRollDomain = 32768

// maxCapRejections bounds the redraws of one cap index. A draw is rejected
// with probability below n/32768 (under 0.5% at a 160-item kill), so a real
// source never comes near it; a constant or broken one fails the plan
// instead of spinning the game tick.
const maxCapRejections = 64

/*
================
capKillDrops

Port-only, not native: bounds the ordinary items one kill leaves to dropCap
once the beta rate has grown its capacity. The first uniqueRound items (a
unique's own prepass and its first, native, assigned round) and every gold heap are kept; of
the rest a uniform random subset of dropCap survives, in planned order, so
no item family is favoured by the planner's fill order. A partial
Fisher-Yates draws each index by rejection sampling on the 15-bit roll, so
no index is likelier than another. 0 keeps every item. False when a roll
fails or leaves its domain, as the planner's other rolls do, or when one
index is rejected maxCapRejections times in a row.
================
*/
func capKillDrops(prepared []grounditem.Item, uniqueRound, dropCap int, roll func() (uint32, error)) ([]grounditem.Item, bool) {
	if dropCap <= 0 {
		return prepared, true
	}
	var ordinary []int
	for i := uniqueRound; i < len(prepared); i++ {
		if !prepared[i].IsGold() {
			ordinary = append(ordinary, i)
		}
	}
	if len(ordinary) <= dropCap {
		return prepared, true
	}
	if roll == nil {
		return nil, false
	}
	for k := 0; k < dropCap; k++ {
		n := uint32(len(ordinary) - k)
		limit := dropRollDomain - dropRollDomain%n
		r, drawn := uint32(0), false
		for attempt := 0; attempt < maxCapRejections && !drawn; attempt++ {
			value, err := roll()
			if err != nil || value >= dropRollDomain {
				return nil, false
			}
			r, drawn = value, value < limit
		}
		if !drawn {
			return nil, false
		}
		j := k + int(r%n)
		ordinary[k], ordinary[j] = ordinary[j], ordinary[k]
	}
	dropped := make(map[int]bool, len(ordinary)-dropCap)
	for _, i := range ordinary[dropCap:] {
		dropped[i] = true
	}
	kept := make([]grounditem.Item, 0, len(prepared)-len(dropped))
	for i, item := range prepared {
		if !dropped[i] {
			kept = append(kept, item)
		}
	}
	return kept, true
}
