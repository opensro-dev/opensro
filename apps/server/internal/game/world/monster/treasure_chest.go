/*
===========================================================================

treasure_chest.go - the Treasure Rush chests' references

Port-only, custom (SRO_SERVER_MISSIONS, Treasure Rush). A chest is a
destructible target, not a monster: one synthetic reference per rarity
(Bronze, Silver, Golden), built at boot from the operator file
(servermission/treasurerush.BootChests) while the switch is on and the
file names a Treasure Rush. Each reference:

  - wears a native model by borrowing a characterdata monster row
    (TreasureLook.ModelRefObjID, published like an Enraged unique's
    base model), at its own size and with its own ground ring;
  - stands still and never acts: no speed, no skill, no recovery, and
    Scripted (jobwar.go) keeps the monster AI, knockdowns and the
    native kill rewards away from it;
  - takes exactly one damage per hit: OneDamageHits caps the formula as
    the Snow Slave's does (combat.OneDamageCap), and the population caps
    the HP debit too (simulation, applyDamageLocked), so no modifier
    applied after the formula can land more than one.

Native rows, nests and the Snow Slave are untouched: the references live
in their own band, no nest names them, and only the event spawns them.

===========================================================================
*/
package monster

import (
	"fmt"
	"maps"
	"strings"
)

// TreasureChestRefBase is the band of the chest references: the rarity is
// added to it (5004001 Bronze, 5004002 Silver, 5004003 Golden), above the
// Enraged raised summons' band (enraged_summons.go), below nothing shipped.
const TreasureChestRefBase uint32 = 5004000

// treasureChestLevel is the chests' level: they fight no one, and level 1
// keeps every level-gap rule (pets' auto-attack, penalties) out of the way.
const treasureChestLevel = 1

// treasureCodenamePrefix names the synthetic references.
const treasureCodenamePrefix = "MOB_TREASURE_RUSH_"

/*
================
TreasureRarity
================
*/
type TreasureRarity uint8

// The rarities. Zero is not a chest.
const (
	TreasureNone TreasureRarity = iota
	TreasureBronze
	TreasureSilver
	TreasureGolden
)

// TreasureRarities lists the rarities in their order.
var TreasureRarities = []TreasureRarity{TreasureBronze, TreasureSilver, TreasureGolden}

/*
================
TreasureRarity.Key

The operator file's key of the rarity.
================
*/
func (r TreasureRarity) Key() string {
	switch r {
	case TreasureBronze:
		return "bronze"
	case TreasureSilver:
		return "silver"
	case TreasureGolden:
		return "golden"
	}
	return ""
}

/*
================
TreasureRarity.Label

The rarity as players read it in the panel.
================
*/
func (r TreasureRarity) Label() string {
	switch r {
	case TreasureBronze:
		return "Bronze"
	case TreasureSilver:
		return "Silver"
	case TreasureGolden:
		return "Gold"
	}
	return ""
}

/*
================
TreasureRing

A chest's ground ring: a native selection ring slot and an RGB tint,
drawn by the client as the Enraged ring is (RefObjRow.groundRing).
================
*/
type TreasureRing struct {
	Shown bool
	Slot  uint8
	Tint  [3]float64
}

/*
================
TreasureChestSpec

One rarity's chest as the boot builds it. Model is the codename of the
characterdata monster row whose model the chest wears.
================
*/
type TreasureChestSpec struct {
	Rarity     TreasureRarity
	Name       string
	MaxHP      uint32
	Model      string
	ModelScale float64
	Ring       TreasureRing
}

/*
================
TreasureLook

What the client draws for a chest reference: the borrowed model, its
size factor and the ground ring. A side map on the template, never a
MonsterRef field (every Instance copies its Ref).
================
*/
type TreasureLook struct {
	ModelRefObjID uint32
	ModelScale    float32
	Ring          TreasureRing
}

/*
================
TreasureChestRefID
================
*/
func TreasureChestRefID(rarity TreasureRarity) uint32 {
	return TreasureChestRefBase + uint32(rarity)
}

/*
================
AppendTreasureChests

Adds one chest reference per spec. A model the template does not hold,
a reference id already taken, or a spec that cannot be drawn refuses
the whole set: nothing is half-built.
================
*/
func AppendTreasureChests(template Template, specs []TreasureChestSpec) (Template, error) {
	if len(specs) == 0 {
		return template, nil
	}
	refs := maps.Clone(template.Refs)
	looks := make(map[uint32]TreasureLook, len(specs))
	for _, spec := range specs {
		ref, look, err := treasureChestRef(template.Refs, spec)
		if err != nil {
			return Template{}, err
		}
		if existing, taken := refs[ref.RefObjID]; taken {
			return Template{}, fmt.Errorf("treasure chest: reference %d is already %s", ref.RefObjID, existing.Codename)
		}
		refs[ref.RefObjID] = ref
		looks[ref.RefObjID] = look
	}
	result := TemplateFromParts(refs, template.Nests).withTempleEntry(template)
	result.EvidenceMatches = template.EvidenceMatches
	result.SummonRefs = append([]uint32(nil), template.SummonRefs...)
	result.TreasureLooks = looks
	return result, nil
}

/*
================
treasureChestRef

The chest reference of one spec: the model row's body (its radius
scaled with the model), and nothing of its fight.
================
*/
func treasureChestRef(refs map[uint32]MonsterRef, spec TreasureChestSpec) (MonsterRef, TreasureLook, error) {
	if spec.Rarity == TreasureNone || spec.Rarity > TreasureGolden {
		return MonsterRef{}, TreasureLook{}, fmt.Errorf("treasure chest: rarity %d", spec.Rarity)
	}
	if spec.MaxHP == 0 || spec.ModelScale <= 0 || spec.Name == "" {
		return MonsterRef{}, TreasureLook{}, fmt.Errorf("treasure chest %s: HP, scale and name are required", spec.Rarity.Key())
	}
	modelID, ok := refIDByCodename(refs, spec.Model)
	if !ok {
		return MonsterRef{}, TreasureLook{}, fmt.Errorf("treasure chest %s: model %s is not a monster reference of this data build", spec.Rarity.Key(), spec.Model)
	}
	model := refs[modelID]
	ref := MonsterRef{
		RefObjID: TreasureChestRefID(spec.Rarity),
		TidWord:  model.TidWord,
		Codename: treasureCodenamePrefix + strings.ToUpper(spec.Rarity.Key()),
		// The client refuses a bootstrap whose monster row has no name
		// symbol (unique-notices.ts); no notice ever names a chest.
		NameStrID:     "SN_" + treasureCodenamePrefix + strings.ToUpper(spec.Rarity.Key()),
		Name:          spec.Name,
		ModelPath:     model.ModelPath,
		Level:         treasureChestLevel,
		MaxHP:         spec.MaxHP,
		CombatPinned:  true,
		BodyRadius:    model.BodyRadius * spec.ModelScale,
		ScaleDenom:    model.ScaleDenom,
		OneDamageHits: true,
		TreasureChest: spec.Rarity,
	}
	look := TreasureLook{ModelRefObjID: modelID, ModelScale: float32(spec.ModelScale), Ring: spec.Ring}
	return ref, look, nil
}

/*
================
Template.TreasureLook

The look of a chest reference; false for any other reference.
================
*/
func (t Template) TreasureLook(refObjID uint32) (TreasureLook, bool) {
	look, ok := t.TreasureLooks[refObjID]
	return look, ok
}
