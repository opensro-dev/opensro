/*
===========================================================================

stats.go - combat stat snapshots for players and monsters

Package combat owns immutable combat-stat snapshots and the port of the
reference server's damage formulas. It never owns live HP; simulation.MonsterState remains
the sole mutation authority.

===========================================================================
*/
package combat

import (
	"fmt"
	"math"
	"strconv"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/durability"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/paramkeeper"
	"opensro.online/server/internal/game/world/monster"
)

/*
==================
Stats

Stats is the ParamKeeper 1..16 subset read by the v1.188 damage helpers.
Values are a detached snapshot: formula evaluation cannot retain a live
character or monster pointer.
==================
*/
type Stats struct {
	PhysicalBasicRate, PhysicalSkillRate, MagicalBasicRate, MagicalSkillRate float64
	Berserk                                                                  bool // body-mode1 contributes native result flag4, not attack stats
	StealthStrike                                                            bool // command issued in body mode 6: hit flag 8 (set by the hit-outcome routine)
	// OneDamageHits is the defending monster's port-only rule: every hit
	// lands for exactly 1 (OneDamageCap, monster.MonsterRef.OneDamageHits).
	OneDamageHits bool
	// Unique marks a defending unique monster (its instance rarity), and
	// UniqueDamagePercent is the attacker's extra damage on one: the worn,
	// awake Devil's Spirit's stone option (port-only, UniqueDamage).
	Unique              bool
	UniqueDamagePercent uint32
	// Rarity is the attacking monster's rarity byte (population kind in
	// the high nibble, base grade in the low): the damage lane scales a
	// monster attacker's attack-power range by it. Only a monster
	// instance's projection sets it; a player's snapshot keeps zero,
	// which the scale reads as an ordinary monster anyway.
	Rarity uint8
	// Structure is the defending fortress structure: the hit-outcome
	// routine's target-side group replaces the lane formula for hits on
	// it (StructureHitDamage, monster.MonsterRef.Structure).
	Structure bool
	// Native B2..B5 final lane factors. Zero is the native no-modifier sentinel.
	PhysicalOutgoing, MagicalOutgoing, PhysicalIncoming, MagicalIncoming float32
	// Native AE..B1 received-damage factors by lane and attack kind (odar,
	// dara), the defender's counterpart of 80..83. Zero means no modifier.
	PhysicalBasicTaken, PhysicalSkillTaken, MagicalBasicTaken, MagicalSkillTaken float32
	// LevelClampAttackScale is the attacking monster's port-only attack
	// factor (SRO_MOB_LEVEL_CLAMP, monster.MonsterRef.LevelClampAttackScale).
	// Zero, every native monster and every player, leaves the range as is.
	// A float32 here fills the padding before masteries: the struct keeps
	// its size, and the tick's allocation budget with it.
	LevelClampAttackScale float32
	masteries             []domain.CharacterMastery       // private copied snapshot; never aliases live authority
	MotionState           uint8                           // live authority snapshot; native state 8 is knocked down
	AbnormalMask          uint32                          // character +0xD34, the published abnormal mask; the hit outcome's atca branch tests it
	SkillParameters       enterworld.SkillParameterValues // learned native dictionary; not displayed stats
	// StatusResistance is the learned status-resistance buckets real fills,
	// indexed like abnormal.Source.Resist, as the server's resistance lookup is.
	StatusResistance [17]abnormal.Resistance
	// DamageReturn is the enabled learned dmgr passive (+0x204) and
	// DamageReturnSkill its row; the runtime falls back to a live buff's
	// (+0x208) when it is absent.
	DamageReturn      enterworld.SkillDamageReturn
	DamageReturnSkill uint32
	// BlockReturn is the strongest worn socket stone's bldr and
	// BlockReturnSkill its row (#3911).
	BlockReturn      enterworld.SkillDamageReturn
	BlockReturnSkill uint32
	// StruckStatusSkill is the highest worn stone whose status blocks are
	// rolled on whoever hurts this player (#3911); 0 when none.
	StruckStatusSkill uint32
	// graph is the player's evaluated keeper; nil for monster snapshots. It is
	// built once per snapshot and never mutated afterwards.
	graph    *paramkeeper.Graph
	Level    uint8
	MaxLevel uint8
	// LentGoldPercent is the socket stones' gold bonus, never paid for a
	// unique (lentGoldDrop). It fits the padding, as the next does.
	LentGoldPercent uint16
	// MagicalAttackScale is an Enraged variant's magical attack factor
	// (monster.MonsterRef.MagicalAttackScale, port-only); zero lets
	// LevelClampAttackScale scale the magical lane too. It sits in the
	// padding after MaxLevel: the struct keeps its size, and the tick's
	// allocation budget with it.
	MagicalAttackScale float32
	// MaxHP is the snapshot's maximum hit points (keeper parameter 3
	// for a player, the reference row's ceiling for a creature): the
	// hit outcome's ratio arm measures its damage on it. A snapshot
	// that carries no ceiling leaves it zero and the arm inert.
	MaxHP int64

	Strength  float64
	Intellect float64

	PhysicalDefense float64 // Param 5
	MagicalDefense  float64 // Param 6
	ParryRate       float64 // Param 7
	MagicalParry    float64 // Param 8
	EvasionRate     float64 // Param 9
	BlockRate       float64 // Param 10
	HitRate         float64 // Param 11
	CriticalRate    float64 // Param 12

	PhysicalAttackMin float64 // Param 13
	PhysicalAttackMax float64 // Param 14
	MagicalAttackMin  float64 // Param 15
	MagicalAttackMax  float64 // Param 16
}

/*
================
Loadout

Equipment identity used to admit an action beside its detached stat snapshot.
================
*/
type Loadout struct {
	WeaponKind  uint8
	ActionRange float64
	HasWeapon   bool
}

/*
================
Catalogs

Immutable reference sources read while reconstructing a player's keeper.
================
*/
type Catalogs struct {
	Items        enterworld.ItemRefSource
	Skills       enterworld.SkillDataSource
	MagicOptions enterworld.MagicOptionSource
	// Sets is the port-only equipment set catalogue (setbonus.go). It
	// is nil while SRO_CAP110_SET_BONUSES is off, and a nil source
	// skips every set path so the off snapshot stays byte-identical.
	Sets enterworld.SetCatalogueSource
	// JobGear counts the worn job gear (jobgear.go). It is false while
	// SRO_JOB_EQUIPMENT is off: a piece still worn then gives nothing.
	JobGear bool
}

// AttackRangeParameter is the attack-range keeper (the parameter the server's
// attack-range read returns): the weapon's reach plus every active ru.
const AttackRangeParameter uint16 = 0x21

/*
================
Param

Read the evaluated player keeper. Monster snapshots and parameters outside
the player closure read as absent.
================
*/
func (s Stats) Param(id uint16) (float32, bool) {
	if s.graph == nil {
		return 0, false
	}
	v, err := s.graph.Value(id)
	return v, err == nil
}

/*
==================
PlayerStats

PlayerStats snapshots a character's base ParamKeeper graph and every
equipped item's derived variance stats. The supplied character must already
be a Character.Snapshot taken under the authority read door.
==================
*/
func PlayerStats(character *domain.Character, catalogs Catalogs) (Stats, Loadout, error) {
	return PlayerStatsWithModifiers(character, catalogs, nil, nil)
}

/*
==================
PlayerStatsWithModifiers

PlayerStatsWithModifiers applies installation-time effect writes through the
same dependency graph as equipment and passives. The effect owner supplies
an immutable snapshot with independent source identities; this function does
not infer lifetimes, rebuild caps from current stats, or allocate identities.
While every input stands still the answer is shared from the content-keyed
memo (statscache.go) instead of rebuilt.

block carries the abnormal-state writes (source 5, or 0 for frostbite's 8C
base replacement), applied after every other owner as the callbacks write
into the live keeper.
==================
*/
func PlayerStatsWithModifiers(
	character *domain.Character,
	catalogs Catalogs,
	modifiers []paramkeeper.Write,
	block *abnormal.Block,
) (Stats, Loadout, error) {
	if stats, loadout, err, ok := playerStatsMemo.lookup(character, catalogs, modifiers, block); ok {
		return stats, loadout, err
	}
	stats, loadout, err := playerStatsWithModifiers(character, catalogs, modifiers, block)
	playerStatsMemo.insert(character, catalogs, modifiers, block, stats, loadout, err)
	return stats, loadout, err
}

/*
================
playerStatsWithModifiers

The rebuild itself: every equipment, passive and magic-option write
through one fresh keeper graph. PlayerStatsWithModifiers memoises it
(statscache.go) while every input stands still.
================
*/
func playerStatsWithModifiers(
	character *domain.Character,
	catalogs Catalogs,
	modifiers []paramkeeper.Write,
	block *abnormal.Block,
) (Stats, Loadout, error) {
	items, skills := catalogs.Items, catalogs.Skills
	var out Stats
	var loadout Loadout
	if character == nil {
		return out, loadout, fmt.Errorf("combat: missing character snapshot")
	}
	level, maxLevel, strength, intellect, err := playerSnapshotCore(character)
	if err != nil {
		return out, loadout, err
	}

	out = Stats{
		Level:    level,
		MaxLevel: maxLevel,
		Berserk:  character.NativeBodyStatus == 1,
		// Native reads body mode 6 once per command, at its start; this reads it
		// per strike, which differs only for a command that outlives stealth.
		StealthStrike: character.NativeBodyStatus == 6,
	}
	if character.AvatarInventory != nil && character.AvatarInventory.Spirit != nil {
		out.UniqueDamagePercent = character.AvatarInventory.Spirit.UniqueDamagePercent
	}
	graph, writes, err := playerParameterGraph(level)
	if err != nil {
		return Stats{}, Loadout{}, err
	}
	writes = append(writes, paramkeeper.Write{Parameter: 0, Value: float32(level)},
		paramkeeper.Write{Parameter: 1, Value: float32(strength)}, paramkeeper.Write{Parameter: 2, Value: float32(intellect)})

	out.masteries = append([]domain.CharacterMastery(nil), character.Masteries...)
	if items == nil {
		return Stats{}, Loadout{}, fmt.Errorf("combat: item reference source is unavailable")
	}
	// Set pre-pass: worn counts and active tiers are resolved before
	// the stat loop because a broken piece counts toward its tier yet
	// derives nothing itself (setbonus.go). Nil under the off flag.
	var setByID map[int64]setGroupEffect
	var setEffects []setGroupEffect
	if catalogs.Sets != nil {
		setByID, setEffects = activeSetEffects(character, items, catalogs.Sets)
	}
	var passiveWeaponKind uint8
	var seenSlots [inventory.EquipmentSlotEnd]bool
	for i := range character.MissionInventory {
		row := &character.MissionInventory[i]
		if row.Slot < 0 || row.Slot >= int64(inventory.EquipmentSlotEnd) {
			continue
		}
		if seenSlots[row.Slot] {
			return Stats{}, Loadout{}, fmt.Errorf("combat: duplicate equipped slot %d", row.Slot)
		}
		seenSlots[row.Slot] = true
		ref, ok := items.ItemRefByCodename(row.Codename)
		if !ok || ref == nil {
			return Stats{}, Loadout{}, fmt.Errorf(
				"combat: equipped item %q has no v1.150 reference row",
				row.Codename,
			)
		}
		if ref.RefObjID != row.RefObjID {
			return Stats{}, Loadout{}, fmt.Errorf(
				"combat: equipped item %q ref id %d does not match itemdata id %d",
				row.Codename,
				row.RefObjID,
				ref.RefObjID,
			)
		}
		if row.TypeFlags != 0 && row.TypeFlags != ref.TypeFlags() {
			return Stats{}, Loadout{}, fmt.Errorf(
				"combat: equipped item %q type flags %#x do not match itemdata %#x",
				row.Codename,
				row.TypeFlags,
				ref.TypeFlags(),
			)
		}
		// The native socket map deliberately shares equipment socket 7
		// between shields (TID 3.1.4) and arrows/bolts (TID 3.3.4).
		// Ammunition is live equipment state but it contributes no ParamKeeper
		// stats; its presence/count is admitted by action at shot commit.
		if ref.TypeIDs[0] == 3 && ref.TypeIDs[1] == 3 && ref.TypeIDs[2] == 4 {
			continue
		}
		if durability.Worn(ref.TypeFlags(), row.Durability == 0) {
			continue
		}
		// reqi reads slot 6 through the inventory slot lookup and the player's +5D0 item.
		// Both reject item+190, whose durability writers mark depleted
		// durability. An unavailable/broken weapon must not activate a passive.
		if row.Slot == 6 && ref.TypeIDs[0] == 3 && ref.TypeIDs[1] == 1 && ref.TypeIDs[2] == 6 {
			passiveWeaponKind = uint8(ref.TypeIDs[3])
		}
		if ref.Combat == nil {
			return Stats{}, Loadout{}, fmt.Errorf(
				"combat: equipped item %q has an incomplete combat reference",
				row.Codename,
			)
		}
		varianceBits, parseErr := strconv.ParseUint(row.VarianceBits, 10, 64)
		if parseErr != nil {
			return Stats{}, Loadout{}, fmt.Errorf(
				"combat: equipped item %q has invalid variance bits: %w",
				row.Codename,
				parseErr,
			)
		}
		// Option 389: the active tier's value joins this piece's own plus
		// as one total opt level before derivation, so the piece's
		// derived ranges scale with it (setbonus.go).
		plus := uint8(min(max(row.Plus, 0), math.MaxUint8))
		if effect, worn := setByID[ref.SetID]; worn && effect.reinforce > 0 {
			plus = uint8(min(max(row.Plus+int64(effect.reinforce), 0), math.MaxUint8))
		}
		contribution, weapon, deriveErr := deriveItemStats(
			ref,
			varianceBits,
			plus,
		)
		if deriveErr != nil {
			return Stats{}, Loadout{}, deriveErr
		}
		options, err := resolveMagicOptions(row.Codename, row.MagicOptions, catalogs.MagicOptions)
		if err != nil {
			return Stats{}, Loadout{}, err
		}
		// The server's item refresh: base stats, then the magic options scale the
		// item's own HR (+1D8) and ER (+19C) before any keeper insertion.
		applyItemMagicOptions(&contribution, options)
		source := uint32(1024 + row.Slot)
		writes = append(writes, statWrites(contribution, source)...)
		writes = append(writes, equipmentReinforcementWrites(ref, varianceBits)...)
		writes = append(writes, equipmentResourceWrites(ref.TypeFlags(), source)...)
		optionWrites, err := magicOptionWrites(row.Codename, options, source)
		if err != nil {
			return Stats{}, Loadout{}, err
		}
		writes = append(writes, optionWrites...)
		if weapon {
			if loadout.HasWeapon {
				return Stats{}, Loadout{}, fmt.Errorf(
					"combat: more than one weapon-family item is equipped",
				)
			}
			loadout.HasWeapon = true
			loadout.WeaponKind = uint8(ref.TypeIDs[3])
			loadout.ActionRange = ref.Combat.ActionRange
			// Inferred: the weapon's range is the attack-range keeper (0x21).
			// The server's attack-range read takes it as the reach
			// of a skill without its own range, and a buff's ru (the effect
			// installer's ru case) adds to it.
			writes = append(writes, paramkeeper.Write{
				Parameter: AttackRangeParameter,
				Source:    source,
				Value:     float32(ref.Combat.ActionRange),
			})
		}
	}
	avatarWrites, err := avatarOptionWrites(character, items, catalogs.MagicOptions)
	if err != nil {
		return Stats{}, Loadout{}, err
	}
	writes = append(writes, avatarWrites...)
	gearWrites, err := jobGearWrites(character, catalogs)
	if err != nil {
		return Stats{}, Loadout{}, err
	}
	writes = append(writes, gearWrites...)
	// The worn title's magic option rides as its own keeper source
	// (titleoptions.go); untitled it writes nothing.
	writes = append(writes, titleOptionWrites(character, catalogs.MagicOptions)...)
	// Option 390's flat half rides the keeper like any other owner's
	// writes, under each group's own source (setbonus.go).
	for _, effect := range setEffects {
		writes = append(writes, setResistWrites(effect)...)
	}
	// The three learned projections are one pure function of the skill
	// list and the equipment (projectioncache.go): computed once per
	// content, shared by every stats call in between. Without learned
	// skills the answer is empty; without skill references it refuses,
	// exactly as the wrappers answered before.
	var passives []paramkeeper.Write
	var power enterworld.SkillParameterValues
	projection := learnedProjections(character, skills, catalogs.Items, passiveWeaponKind)
	passives, power, err = projection.writes, projection.power, projection.err
	if err != nil {
		return Stats{}, Loadout{}, err
	}
	out.LentGoldPercent = projection.goldDrop
	out.StatusResistance = projection.resistance
	out.DamageReturn, out.DamageReturnSkill = projection.damageReturn, projection.damageReturnSkill
	out.BlockReturn, out.BlockReturnSkill = projection.blockReturn, projection.blockReturnSkill
	out.StruckStatusSkill = projection.struckStatusSkill
	// Option 390's percent half lands in the same buckets the learned
	// real projection filed, after both rank branches converge.
	applySetStatusResistance(&out.StatusResistance, setEffects)
	// The worn title's status resistances land in the same buckets
	// (titleoptions.go).
	applyTitleStatusResistance(&out.StatusResistance, character)
	out.SkillParameters = power
	writes = append(writes, passives...)
	// Source identity belongs to an application, not a parameter number. A
	// modifier must not alias even a different parameter of a static owner.
	for _, m := range modifiers {
		if m.Source == 0 {
			return Stats{}, Loadout{}, fmt.Errorf("combat: effect source %d aliases a base/equipment/passive owner", m.Source)
		}
		for _, w := range writes {
			if m.Source == w.Source {
				return Stats{}, Loadout{}, fmt.Errorf("combat: effect source %d aliases a base/equipment/passive owner", m.Source)
			}
		}
	}
	writes = append(writes, modifiers...)
	// The graph is this call's fresh clone (playerParameterGraph) and is
	// dropped on any error below, so the batch applies in place instead
	// of paying ApplyBatch's second copy of the whole keeper state.
	if err = graph.ApplyBatchInPlace(writes); err != nil {
		return Stats{}, Loadout{}, err
	}
	if err = applyAbnormalModifiers(graph, block); err != nil {
		return Stats{}, Loadout{}, err
	}
	out.graph = graph
	if err = readParameterStats(graph, &out); err != nil {
		return Stats{}, Loadout{}, err
	}
	// Keeper parameter 3 is the gauge ceiling the ratio arm measures on.
	if hp, ok := out.Param(3); ok && hp > 0 {
		out.MaxHP = int64(hp)
	}
	return out, loadout, nil
}

/*
==================
PlayerBaseStats

PlayerBaseStats projects the canonical ParamKeeper snapshot onto the eight
combat fields carried by 0x343C. CIFPlayerInfo shows Param 9 as the retail
"Parry Ratio" row; Param 7 is the accessory absorption input used by the
damage formula and is not that UI value.

The packet fields are integers. Native ParamKeeper-to-wire conversion
truncates positive fractional values, so this boundary saturates before
converting instead of allowing an overflowing Go cast to wrap.
==================
*/
func PlayerBaseStats(character *domain.Character, catalogs Catalogs) (wire.BaseStats, error) {
	return PlayerBaseStatsWithModifiers(character, catalogs, nil, nil)
}

/*
================
PlayerBaseStatsWithModifiers

Publish the effect-aware projection used by damage calculations. Packet
truncation stays at this boundary, after all equipment and effect owners.
================
*/
func PlayerBaseStatsWithModifiers(
	character *domain.Character,
	catalogs Catalogs,
	modifiers []paramkeeper.Write,
	block *abnormal.Block,
) (wire.BaseStats, error) {
	stats, _, err := PlayerStatsWithModifiers(character, catalogs, modifiers, block)
	if err != nil {
		return wire.BaseStats{}, err
	}
	hp, _ := stats.Param(3)
	mp, _ := stats.Param(4)
	return wire.BaseStats{
		PhysicalAttackMin: clampDisplayU32(stats.PhysicalAttackMin),
		PhysicalAttackMax: clampDisplayU32(stats.PhysicalAttackMax),
		MagicalAttackMin:  clampDisplayU32(stats.MagicalAttackMin),
		MagicalAttackMax:  clampDisplayU32(stats.MagicalAttackMax),
		PhysicalDefense:   clampDisplayU16(stats.PhysicalDefense),
		MagicalDefense:    clampDisplayU16(stats.MagicalDefense),
		HitRate:           clampDisplayU16(stats.HitRate),
		ParryRate:         clampDisplayU16(stats.EvasionRate),
		// Params 3 and 4 are the keeper maxima (the builder's gauge chains): item HP/MP options
		// and abnormal factors are already in the graph.
		MaxHP: clampDisplayU32(float64(hp)),
		MaxMP: clampDisplayU32(float64(mp)),
		// The client's base-stats handler (CPSMission_OnBaseStats0x343C 75BE90)
		// applies the final words on every refresh. They are the
		// keeper's params 1 and 2, buffs included, truncated as
		// the server's parameter-stats packet writes them: a stri/inti
		// effect (the premium tickets' APRU buff) raises the STR and INT
		// the client shows and its equip gates read.
		StrWord: clampDisplayU16(stats.Strength),
		IntWord: clampDisplayU16(stats.Intellect),
	}, nil
}

/*
================
clampDisplayU32

Saturate before converting the keeper's resource and attack values to wire.
================
*/
func clampDisplayU32(value float64) uint32 {
	if math.IsNaN(value) || value <= 0 {
		return 0
	}
	if value >= math.MaxUint32 {
		return math.MaxUint32
	}
	return uint32(math.Trunc(value))
}

/*
================
clampDisplayU16

Keep defense and ratio fields inside their narrower packet representation.
================
*/
func clampDisplayU16(value float64) uint16 {
	if math.IsNaN(value) || value <= 0 {
		return 0
	}
	if value >= math.MaxUint16 {
		return math.MaxUint16
	}
	return uint16(math.Trunc(value))
}

/*
================
MonsterStats

Translate a pinned RefObjChar row into the monster's combat parameters.
An incomplete catalog row must not silently create a defenseless monster.
================
*/
func MonsterStats(ref monster.MonsterRef) (Stats, error) {
	if !ref.CombatPinned {
		return Stats{}, fmt.Errorf(
			"combat: monster %q has no pinned RefObjChar combat tail",
			ref.Codename,
		)
	}
	return Stats{
		OneDamageHits:   ref.OneDamageHits,
		Structure:       ref.Structure,
		Level:           ref.Level,
		MaxLevel:        ref.Level,
		PhysicalDefense: ref.PhysicalDefense,
		MagicalDefense:  ref.MagicalDefense,
		ParryRate:       ref.ParryRate,
		MagicalParry:    ref.MagicalParry,
		EvasionRate:     ref.EvasionRate,
		BlockRate:       ref.BlockRate,
		HitRate:         ref.HitRate,
		CriticalRate:    ref.CriticalRate,
		// Port-only, not native: zero unless SRO_MOB_LEVEL_CLAMP rewrote the row.
		LevelClampAttackScale: ref.LevelClampAttackScale,
		// Port-only: zero unless the row is an Enraged variant.
		MagicalAttackScale: ref.MagicalAttackScale,
	}, nil
}

/*
================
requiredLevel

Validate persisted levels before narrowing them to the native byte field.
================
*/
func requiredLevel(name string, value *int64) (uint8, error) {
	if value == nil || *value < 1 || *value > math.MaxUint8 {
		return 0, fmt.Errorf("combat: %s is absent or outside 1..255", name)
	}
	return uint8(*value), nil
}

/*
================
requiredStat

Missing persisted attributes are load failures, not zero-valued characters.
================
*/
func requiredStat(name string, value *int64) (float64, error) {
	if value == nil || *value < 0 || *value > math.MaxUint16 {
		return 0, fmt.Errorf("combat: %s is absent or outside 0..65535", name)
	}
	return float64(*value), nil
}
