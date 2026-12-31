/*
===========================================================================

fellow_gear.go - Fellow equipment stats, special gear and hunting drops

Port-only, later-native (v1.696; SRO_FELLOW_LOADOUT, #4797). A Fellow's
eight equipment positions (v1.696's window: claw, talisman, saddle,
scale, amulet, necklace and two tattoos) add their authored stats to the
Fellow while it fights beside its owner. v1.696 names the pieces, their
role and level requirements and the special skills they carry; it does
not reach the v1.150 data with formulas, so the scaling, the tattoo
bonuses, the absorption cap, the stored-SP cap and the drop roll are the
port's own (port-only, custom; each constant below says so).

===========================================================================
*/
package action

import (
	"errors"
	"math"
	"slices"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// The equipment positions, in v1.696's window order
// (UIIT_STT_PET2_ITEM_TOOLTIP_1..7; both tattoo positions take tooltip 7).
const (
	fellowPosClaw byte = iota
	fellowPosTalisman
	fellowPosSaddle
	fellowPosScale
	fellowPosAmulet
	fellowPosNecklace
	fellowPosTattoo
	fellowPosTattooSecond
)

// The item columns a piece's stats are read from (RefObjItem, by the
// native field names the item reference keeps).
const (
	fellowColHitRate    = "varianceIntMax28c"
	fellowColPhyDefense = "varianceFloatMax1cc"
	fellowColMagDefense = "varianceFloatMax1f8"
	fellowColEvasion    = "varianceIntMax1d8"
	fellowColCritical   = "varianceIntMax298"
	fellowColBlock      = "varianceIntMax1f0"
	fellowColPhyAbsorb  = "varianceFloatMax1e4"
	fellowColMagAbsorb  = "varianceFloatMax204"
	fellowColPhyAttack  = "varianceIntMax24c"
	fellowColMagAttack  = "varianceIntMax260"
	// fellowColRole is reqGender, which the later items reuse for the
	// Fellow role they fit (companion.FellowAssault..FellowEnchantment).
	fellowColRole       = "reqGender"
	fellowColDurability = "varianceIntMin1c0"
)

// The special skills a piece names in its ParamDescriptions (v1.696
// _RefSkill 33737-33739).
const (
	fellowSpecialSPSave = "P2SKILL_SPECIAL_SP_SAVE_A"
	fellowSpecialSPGet  = "P2SKILL_SPECIAL_SP_GET_A"
	fellowSpecialHwan   = "P2SKILL_SPECIAL_HWAN_ACTIVE_A"
)

const (
	// fellowPercent turns a percent value into a fraction.
	fellowPercent = 100
	// fellowSPCap bounds the skill EXP one Fellow holds (port-only,
	// custom: the SP save row names the share, not a ceiling; the cap
	// keeps a parked amulet from banking levels of skill EXP).
	fellowSPCap = 400_000
	// fellowLootChance is the chance a kill that drops equipment also
	// drops a Fellow piece (port-only, custom: v1.696's drop tables never
	// reach the v1.150 data, so the port's roll stands in for them).
	fellowLootChance = .10
	// fellowLootLevelBand: a dropped piece's required level sits at most
	// this many levels under the monster's (port-only, custom).
	fellowLootLevelBand = 10
	// fellowLootEquipmentType is TID2 1: a dropped piece of equipment
	// carries durability, a dropped book does not.
	fellowLootEquipmentType = 1
	// fellowLevelScaleDivisor: a scaled piece gains 1% of its authored
	// value per Fellow level past 1 (port-only, custom).
	fellowLevelScaleDivisor = 100
	// fellowAbsorbCapPercent bounds the amulet's damage absorption
	// (port-only, custom).
	fellowAbsorbCapPercent = 50
	// fellowTattooTierLevels: a tattoo's role bonus grows by one per this
	// many required levels (port-only, custom; tattoo rows carry only
	// durability).
	fellowTattooTierLevels = 30
	// fellowHwanAttackFactor multiplies a Fellow strike's percent while
	// its owner is in Berserk and the necklace carries the Hwan special
	// (port-only, custom).
	fellowHwanAttackFactor = 2
	// skillAttackMagical is a skill row's magical-attack flag (as
	// petpenguin.go and pettrained.go read it).
	skillAttackMagical = 8
	// bodyStatusHwan is a character's Berserk (Hwan) body status.
	bodyStatusHwan = 1
)

var errFellowSPUnavailable = errors.New("equip an SP recovery amulet and hunt to store skill experience")

/*
================
fellowCombatAllowed

Whether a Fellow's loadout works for owner now: the switch is on, the pet
is a grown Fellow, and its owner fights in the expansion world, out of a
job suit and out of free battle.
================
*/
func (rt *Runtime) fellowCombatAllowed(owner *enterworld.Character, pet *domain.CharacterCOS) bool {
	return rt.FellowLoadout && owner != nil && pet != nil && pet.Fellow != nil && pet.BroodStage == 0 &&
		petExpansionWorld(owner) && enterworld.DressedJob(owner) == 0 && !rt.inFreeBattle(owner)
}

/*
================
fellowGearRef

The reference of the piece worn at pos, or nil when the position is
empty, worn out, or holds a piece that no longer fits the Fellow.
================
*/
func (rt *Runtime) fellowGearRef(pet *domain.CharacterCOS, pos byte) *enterworld.ItemRef {
	if pet == nil || pet.Fellow == nil || pos >= domain.FellowGearSlots || rt.deps.ItemReferences() == nil {
		return nil
	}
	row := pet.Fellow.Equipment[pos]
	if row == nil || row.Durability <= 0 {
		return nil
	}
	ref, _ := rt.deps.ItemReferences().ItemRefByID(row.RefObjID)
	if !fellowGearPosition(ref, pos) || !fellowLoadoutRequirement(ref, pet) {
		return nil
	}
	return ref
}

/*
================
fellowGearStats

The Fellow's reference with its worn gear and its own readied effects
added. Fixed pieces add their authored upper value; scaled pieces grow
from it with the Fellow's level (fellowEquipmentScale).
================
*/
func (rt *Runtime) fellowGearStats(ref *enterworld.CharacterRef, pet *domain.CharacterCOS, owner *enterworld.Character) *enterworld.CharacterRef {
	if owner == nil || !rt.fellowCombatAllowed(owner, pet) {
		return ref
	}
	next := *ref
	for pos := byte(0); pos < domain.FellowGearSlots; pos++ {
		if gear := rt.fellowGearRef(pet, pos); gear != nil {
			addFellowGearStats(&next.Parameters, gear, pos, pet.Level)
		}
	}
	rt.addFellowPetEffects(&next.Parameters, pet)
	return &next
}

/*
================
addFellowGearStats

One worn piece's stats: the claw and talisman aim, the saddle and scale
defend, the necklace guards, and a tattoo adds its role's bonus.
================
*/
func addFellowGearStats(p *monster.MonsterRef, gear *enterworld.ItemRef, pos, level byte) {
	scale := fellowEquipmentScale(pos, level)
	n := gear.NativeFields.Get
	switch pos {
	case fellowPosClaw, fellowPosTalisman:
		p.HitRate += n(fellowColHitRate) * scale
	case fellowPosSaddle, fellowPosScale:
		p.PhysicalDefense += n(fellowColPhyDefense) * scale
		p.MagicalDefense += n(fellowColMagDefense) * scale
		p.EvasionRate += n(fellowColEvasion) * scale
	case fellowPosNecklace:
		p.CriticalRate += n(fellowColCritical) * scale
		p.BlockRate += n(fellowColBlock) * scale
	case fellowPosTattoo, fellowPosTattooSecond:
		addFellowTattooStats(p, gear)
	}
}

/*
================
addFellowTattooStats

An assault tattoo aims, a protection tattoo evades; an enchantment
tattoo works on magical strikes instead (fellowTattooAttack).
================
*/
func addFellowTattooStats(p *monster.MonsterRef, gear *enterworld.ItemRef) {
	switch companion.FellowRole(gear.NativeFields.Get(fellowColRole)) {
	case companion.FellowAssault:
		p.HitRate += fellowTattooBonus(gear)
	case companion.FellowProtection:
		p.EvasionRate += fellowTattooBonus(gear)
	}
}

/*
================
addFellowPetEffects

The readied effects the Fellow cast on itself, while they last.
================
*/
func (rt *Runtime) addFellowPetEffects(p *monster.MonsterRef, pet *domain.CharacterCOS) {
	now := rt.Now().UnixMilli()
	for _, effect := range pet.Fellow.Effects {
		if !effect.Pet || effect.Until <= now {
			continue
		}
		program, ok := rt.fellowProgram(effect.ID)
		if !ok {
			continue
		}
		p.PhysicalDefense += float64(program.PhysicalDefense)
		p.PhysicalDefense *= 1 + float64(program.PhysicalDefensePercent)/fellowPercent
		p.MagicalDefense += float64(program.MagicalDefense)
		p.EvasionRate *= 1 + float64(program.Evasion)/fellowPercent
	}
}

/*
================
fellowEquipmentScale

The claw, saddle, amulet and necklace grow with the Fellow's level
(port-only, custom); the other positions add their value as authored.
================
*/
func fellowEquipmentScale(pos, level byte) float64 {
	switch pos {
	case fellowPosClaw, fellowPosSaddle, fellowPosAmulet, fellowPosNecklace:
		return 1 + float64(max(1, level)-1)/fellowLevelScaleDivisor
	}
	return 1
}

/*
================
fellowTattooBonus

Tattoo rows carry durability only; a small role bonus by the piece's
level tier is the port's support effect for those positions.
================
*/
func fellowTattooBonus(ref *enterworld.ItemRef) float64 {
	return float64(1 + ref.ReqQuadValues[0]/fellowTattooTierLevels)
}

/*
================
applyFellowAbsorption

The amulet absorbs a share of the damage the Fellow takes, per lane,
up to fellowAbsorbCapPercent.
================
*/
func (rt *Runtime) applyFellowAbsorption(stats *combat.Stats, owner *enterworld.Character, pet *domain.CharacterCOS) {
	if !rt.fellowCombatAllowed(owner, pet) {
		return
	}
	gear := rt.fellowGearRef(pet, fellowPosAmulet)
	if gear == nil {
		return
	}
	scale := fellowEquipmentScale(fellowPosAmulet, pet.Level)
	for _, lane := range [...]struct {
		incoming *float32
		column   string
	}{
		{&stats.PhysicalIncoming, fellowColPhyAbsorb},
		{&stats.MagicalIncoming, fellowColMagAbsorb},
	} {
		absorb := min(fellowAbsorbCapPercent, gear.NativeFields.Get(lane.column)*scale)
		if absorb <= 0 {
			continue
		}
		if *lane.incoming == 0 {
			*lane.incoming = 1
		}
		*lane.incoming *= float32(1 - absorb/fellowPercent)
	}
}

/*
================
fellowGearSpecial

Whether the piece worn at pos carries the special skill code.
================
*/
func (rt *Runtime) fellowGearSpecial(pet *domain.CharacterCOS, pos byte, skill string) bool {
	ref := rt.fellowGearRef(pet, pos)
	return ref != nil && slices.Contains(ref.ParamDescriptions[:], skill)
}

/*
================
EscrowFellowSkillExperience

Diverts the SP save amulet's share of a hunt's skill EXP into the
summoned Fellow, and returns what the player keeps. The share is the
row's own (fellowSPSaveShare); an amulet never mints SP, and what passes
fellowSPCap stays in the player's award.
================
*/
func (rt *Runtime) EscrowFellowSkillExperience(c *enterworld.Character, amount int64) int64 {
	if amount <= 0 || !rt.FellowLoadout {
		return amount
	}
	share := rt.fellowSPSaveShare()
	if share == 0 {
		return amount
	}
	for _, pet := range c.Companions() {
		if !rt.fellowSavesSP(c, pet) {
			continue
		}
		stored := min(max(0, fellowSPCap-int64(pet.Fellow.StoredSP)), fellowShareOf(amount, share))
		next := *pet.Fellow
		next.StoredSP += uint32(stored)
		pet.Fellow = &next
		return amount - stored
	}
	return amount
}

/*
================
fellowSavesSP

Whether pet is a living, summoned Fellow that fights for c with the SP
save amulet worn.
================
*/
func (rt *Runtime) fellowSavesSP(c *enterworld.Character, pet *domain.CharacterCOS) bool {
	return pet.Summoned && pet.CurrentHP > 0 && rt.fellowCombatAllowed(c, pet) &&
		rt.fellowGearSpecial(pet, fellowPosAmulet, fellowSpecialSPSave)
}

/*
================
fellowSPSaveShare

The percent of a hunt's skill EXP the SP save amulet stores: pet2's
share on P2SKILL_SPECIAL_SP_SAVE_A (v1.696 _RefSkill 33737: 80). 0 when
the row is not loaded, so a data gap stores nothing.
================
*/
func (rt *Runtime) fellowSPSaveShare() int64 {
	row, ok := rt.skillByCodename(fellowSpecialSPSave)
	if !ok {
		return 0
	}
	program, ok := rt.fellowProgram(row.ID)
	if !ok {
		return 0
	}
	return int64(min(program.Share, fellowPercent))
}

/*
================
fellowShareOf

share percent of amount, split so a large award cannot overflow.
================
*/
func fellowShareOf(amount, share int64) int64 {
	return amount/fellowPercent*share + amount%fellowPercent*share/fellowPercent
}

/*
================
withdrawFellowSP

Pays the stored skill EXP back to the owner through the SP get amulet,
and empties the store.
================
*/
func (rt *Runtime) withdrawFellowSP(c *enterworld.Character, pet *domain.CharacterCOS, loadout *domain.FellowLoadout) ([]wire.Frame, error) {
	if loadout.StoredSP == 0 || rt.GrantFixedSkillExperience == nil || !rt.fellowCombatAllowed(c, pet) ||
		!rt.fellowGearSpecial(pet, fellowPosAmulet, fellowSpecialSPGet) {
		return nil, errFellowSPUnavailable
	}
	frames, ok := rt.GrantFixedSkillExperience(c, int64(loadout.StoredSP))
	if !ok {
		return nil, errFellowSPUnavailable
	}
	loadout.StoredSP = 0
	pet.Fellow = loadout
	return append(frames, rt.fellowLoadoutFrame(pet)), nil
}

/*
================
prepareFellowLoot

A Fellow piece or book dropped beside a kill's equipment, at
fellowLootChance, from the pieces whose required level sits within
fellowLootLevelBand under the monster's.
================
*/
func (rt *Runtime) prepareFellowLoot(killer *enterworld.Character, level byte, at simulation.Spawn, now time.Time) (grounditem.Item, bool) {
	catalogue, ok := rt.deps.ItemReferences().(interface{ FellowItemReferences() []*enterworld.ItemRef })
	if !rt.FellowLoadout || !ok || (dropRoller{rt}).Float() >= fellowLootChance {
		return grounditem.Item{}, false
	}
	candidates := fellowLootCandidates(catalogue.FellowItemReferences(), level)
	if len(candidates) == 0 {
		return grounditem.Item{}, false
	}
	i := int(math.Floor((dropRoller{rt}).Float() * float64(len(candidates))))
	if i >= len(candidates) {
		return grounditem.Item{}, false
	}
	ref := candidates[i]
	item := inventory.Item{RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), Quantity: 1}
	if ref.TypeIDs[1] == fellowLootEquipmentType {
		item.Durability = fellowItemDurability(ref)
	}
	return PlanItemDrop(item, 1, at, killer.Name, now), true
}

/*
================
fellowLootCandidates

The Fellow rows a monster of level may drop.
================
*/
func fellowLootCandidates(rows []*enterworld.ItemRef, level byte) []*enterworld.ItemRef {
	var candidates []*enterworld.ItemRef
	for _, ref := range rows {
		required := ref.ReqQuadValues[0]
		if required < 1 || required > int64(level) || required < int64(level)-fellowLootLevelBand {
			continue
		}
		candidates = append(candidates, ref)
	}
	return candidates
}

/*
================
fellowGearAttack

A Fellow strike's row with the worn attack added to the creature skill's
own authored range: the claw and talisman for every strike, an
enchantment tattoo for a magical one. Berserk doubles the percent when
the necklace carries the Hwan special.
================
*/
func (rt *Runtime) fellowGearAttack(owner *enterworld.Character, pet *domain.CharacterCOS, row enterworld.SkillRow) enterworld.SkillRow {
	if !row.Attack.Present || !rt.fellowCombatAllowed(owner, pet) {
		return row
	}
	magical := row.Attack.Flags&skillAttackMagical != 0
	add := rt.fellowWeaponAttack(pet, magical) + rt.fellowTattooAttack(pet, magical)
	row.Attack.Min += int64(add)
	row.Attack.Max += int64(add)
	if owner.NativeBodyStatus == bodyStatusHwan && rt.fellowGearSpecial(pet, fellowPosNecklace, fellowSpecialHwan) {
		row.Attack.Percent *= fellowHwanAttackFactor
	}
	return row
}

/*
================
fellowWeaponAttack

The claw's and talisman's attack for a physical or magical strike.
================
*/
func (rt *Runtime) fellowWeaponAttack(pet *domain.CharacterCOS, magical bool) float64 {
	column := fellowColPhyAttack
	if magical {
		column = fellowColMagAttack
	}
	var add float64
	for _, pos := range [...]byte{fellowPosClaw, fellowPosTalisman} {
		if gear := rt.fellowGearRef(pet, pos); gear != nil {
			add += gear.NativeFields.Get(column) * fellowEquipmentScale(pos, pet.Level)
		}
	}
	return add
}

/*
================
fellowTattooAttack

The enchantment tattoos' bonus, on a magical strike only.
================
*/
func (rt *Runtime) fellowTattooAttack(pet *domain.CharacterCOS, magical bool) float64 {
	if !magical {
		return 0
	}
	var add float64
	for _, pos := range [...]byte{fellowPosTattoo, fellowPosTattooSecond} {
		gear := rt.fellowGearRef(pet, pos)
		if gear != nil && companion.FellowRole(gear.NativeFields.Get(fellowColRole)) == companion.FellowEnchantment {
			add += fellowTattooBonus(gear)
		}
	}
	return add
}
