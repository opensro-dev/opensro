/*
===========================================================================

formula.go - hit damage (the reference server's damage formulas)

===========================================================================
*/

package combat

import (
	"crypto/rand"
	"encoding/binary"
	"fmt"
	"math"
	"opensro.online/server/internal/game/abnormal"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

const (
	physicalAttackFlag uint32 = 0x04
	magicalAttackFlag  uint32 = 0x08
	normalResultFlag   uint8  = 0x01
	// IgnoreDefenseResultFlag is the hit-record flag byte bit (0x20) set when
	// MATTR_AVATAR_MDIA procs, skipping parry and defense in every lane.
	IgnoreDefenseResultFlag uint8 = 0x20
	// partyMonsterAttackScale is the attack-power multiplier routine's
	// float32 1.2 for a party monster (population kind 1).
	partyMonsterAttackScale = float32(1.2)
	// monsterAttackPowerCap is the ceiling the native range getters
	// hold each scaled range end to (their double 999999).
	monsterAttackPowerCap = 999999.0
)

// Roll32767 returns one value in the same inclusive 0..32767 domain as the
// CRT rand() calls in the v1.188 helpers.
/*
================
Roll32767
================
*/
type Roll32767 func() (uint32, error)

// SecureRoll32767 is the production RNG. Formula tests inject a deterministic
// sequence; production does not share a mutable pseudo-random generator.
/*
================
SecureRoll32767
================
*/
func SecureRoll32767() (uint32, error) {
	var bytes [2]byte
	for {
		if _, err := rand.Read(bytes[:]); err != nil {
			return 0, err
		}
		value := uint32(binary.LittleEndian.Uint16(bytes[:]))
		if value < 65536-(65536%32768) {
			return value % 32768, nil
		}
	}
}

// Result is one formula evaluation before the monster HP mutation door.
/*
================
Result
================
*/
type Result struct {
	// Imbue is the active weapon imbue's abnormal authority (its bu block),
	// rolled per impact after the skill's own statuses (the imbue roll
	// follows the status rolls).
	Imbue  abnormal.SkillParams
	Damage uint32
	// MagicalDamage retains the lane accumulator before total-damage
	// scaling. The server releases Root only when this accumulator is nonzero.
	MagicalDamage uint32
	// PhysicalDamage is the physical lane accumulator (+0x28; the imbue's
	// physical word joins it in the hit-outcome routine). The server's
	// damage return reads it.
	PhysicalDamage uint32
	ResultFlags    uint8
	// Blocked is a type-2 record: no damage, no imbue share, no status
	// roll, no knockdown (the defender's +0xD2C is never set).
	Blocked bool
	// BlockedMagical and BlockedPhysical are the lanes a block stopped, kept
	// only for a defender whose socket stone returns part of them (#3911).
	BlockedMagical, BlockedPhysical uint32
	// Slain is a ck kill, record 0x86: no damage, and the defender dies
	// outright.
	Slain bool
}

/*
==================
Resolve

Resolve ports the reference server's normal-result physical and magical
damage lanes.
Attack.Flags selects either or both helpers, exactly like the retail
attack-block gate. The learned E2SA channel is consumed only by its physical
getv branch. Other unimplemented modifier planes retain neutral inputs.
==================
*/
func Resolve(
	attacker Stats,
	defender Stats,
	attack enterworld.SkillAttack,
	roll Roll32767,
) (Result, error) {
	return ResolveOutcome(attacker, defender, attack, roll, true, false)
}

/*
==================
ResolveMonster

ResolveMonster evaluates the non-player attacker branch of the same
reference server's damage formulas. Monster default-skill `att` rows already carry
their authored attack interval; unlike a CICPlayer they do not multiply
that interval by the STR/INT balance helpers. Keeping this entry point
separate prevents a synthetic zero-STR monster from collapsing to minimum
damage and prevents callers from fabricating player stats to compensate.
==================
*/
func ResolveMonster(
	attacker Stats,
	defender Stats,
	attack enterworld.SkillAttack,
	roll Roll32767,
) (Result, error) {
	return ResolveOutcome(attacker, defender, attack, roll, false, false)
}

/*
================
AttackCalculation

Keep the authored effect and initiating attack separate from the selected
damage lanes. The server's defense-absorption classifier reads both RefSkill
rows; a wall or chained recipient can suppress a lane without rewriting
either authored row.
================
*/
type AttackCalculation struct {
	Attack        enterworld.SkillAttack
	OriginalFlags uint32
	Lanes         uint32
	Player        bool
	Critical      bool
	// IgnoreDefense is the 0x20 MATTR_AVATAR_MDIA proc from the reference
	// server's hit-outcome routine.
	IgnoreDefense bool
	wall          bool
}

/*
================
ResolveCalculation
================
*/
func ResolveCalculation(attacker, defender Stats, calculation AttackCalculation, roll Roll32767) (Result, error) {
	attack := calculation.Attack
	critical := calculation.Critical
	if !attack.Present {
		return Result{}, fmt.Errorf("combat: skill has no pinned primary attack block")
	}
	if roll == nil {
		return Result{}, fmt.Errorf("combat: random source is unavailable")
	}
	if attack.Percent < 0 || attack.Min < 0 || attack.Max < 0 {
		return Result{}, fmt.Errorf("combat: attack block contains a negative damage input")
	}
	if calculation.Lanes&(physicalAttackFlag|magicalAttackFlag) == 0 {
		return Result{}, fmt.Errorf(
			"combat: attack flags %#x select neither damage lane",
			attack.Flags,
		)
	}

	var total uint64
	var physicalDamage, magicalDamage uint32
	if calculation.Lanes&physicalAttackFlag != 0 {
		damage, err := resolveLane(attacker, defender, calculation, laneRoll{roll: roll, critical: critical})
		if err != nil {
			return Result{}, err
		}
		physicalDamage = downAttackDamage(damage, defender.MotionState, attack.DownAttack)
		total += uint64(physicalDamage)
	}
	if calculation.Lanes&magicalAttackFlag != 0 {
		damage, err := resolveLane(attacker, defender, calculation, laneRoll{roll: roll, magical: true})
		if err != nil {
			return Result{}, err
		}
		magicalDamage = downAttackDamage(damage, defender.MotionState, attack.DownAttack)
		total += uint64(magicalDamage)
	}
	// The hit-outcome routine's atca step scales the summed lane dword by
	// (1 + percent/100) when its mask shares a bit with the target's
	// abnormal mask (+0xD34).
	if attack.Atca && defender.AbnormalMask&attack.AtcaMask != 0 {
		total = uint64(fistpLow(float64(uint32(total)) * (1 + float64(attack.AtcaPercent)/100)))
	}
	// The Spirit stone's extra damage on a unique scales the summed dword
	// as the atca step does; the lane split stays the formula's.
	total = uint64(UniqueDamage(attacker, defender, uint32(total)))
	if total > uint64(wire.MaxSkillActionDamage) {
		total = uint64(wire.MaxSkillActionDamage)
	}
	if defender.OneDamageHits && total > 0 {
		// One lane keeps the single point, so the lane split still sums
		// to the hit.
		total = uint64(OneDamageCap(defender, uint32(total)))
		if physicalDamage > 0 {
			physicalDamage, magicalDamage = 1, 0
		} else {
			magicalDamage = 1
		}
	}
	return Result{
		Damage:         uint32(total),
		MagicalDamage:  magicalDamage,
		PhysicalDamage: physicalDamage,
		ResultFlags:    resultFlags(attacker, calculation),
	}, nil
}

/*
================
UniqueDamage

The Devil's Spirit stone's extra damage (port-only, not native; owner
2026-11-27, enterworld/nasrunoption.go): a hit on a unique grows by the
attacker's UniqueDamagePercent, rounded down. Inferred: the later
client's tooltip says only "extra damage on unique monsters"; it scales
the summed lanes after their own factors, as the atca step does, and
before the action's damage cap. Any other target, or no option, keeps
the damage.
================
*/
func UniqueDamage(attacker, defender Stats, damage uint32) uint32 {
	if !defender.Unique || attacker.UniqueDamagePercent == 0 {
		return damage
	}
	return scaleLane(damage, attacker.UniqueDamagePercent)
}

/*
================
scaleLane

damage * (100 + percent) / 100, rounded down, saturating at the dword.
================
*/
func scaleLane(damage, percent uint32) uint32 {
	return uint32(min(uint64(damage)*uint64(100+percent)/100, uint64(^uint32(0))))
}

/*
================
OneDamageCap

A defender marked OneDamageHits (the winter Snow Slave,
monster.oneDamageHitCodenames) takes exactly 1 from any hit that deals
damage; a zero stays zero. The v1.188 server keeps a table of special
targets, each with a fixed damage word, and its winter event registers
MOB_EV_WINTER_SNOWMAN there with damage 1; a hit on a listed monster,
direct or periodic, takes that word in place of the formula's. Every
damage formula a monster defender meets ends here: the att lanes
(ResolveCalculation), the fixed pdmg hit, the life steal and the hawk's
periodic hit (HawkDamage). The row exists only in a root the winter
import built from the v1.696 client, and only SRO_CHRISTMAS_EVENT spawns
it (#4925), so a native game never meets it.
================
*/
func OneDamageCap(defender Stats, damage uint32) uint32 {
	if defender.OneDamageHits && damage > 0 {
		return 1
	}
	return damage
}

/*
================
resultFlags
================
*/
func resultFlags(attacker Stats, calculation AttackCalculation) uint8 {
	flags := normalResultFlag
	if calculation.Critical && calculation.Attack.Flags&physicalAttackFlag != 0 {
		flags = 2
	}
	if attacker.Berserk {
		flags |= 4
	}
	if calculation.IgnoreDefense {
		flags |= IgnoreDefenseResultFlag
	}
	return flags
}

/*
================
laneRoll
================
*/
type laneRoll struct {
	roll     Roll32767
	magical  bool
	critical bool
}

/*
================
defenseAbsorption

The wall damage lanes never call the defense-absorption classifier: a Force
wall has its own damage pool, so the protected character's absorption does
not reduce the wall's damage.
================
*/
func defenseAbsorption(defender Stats, calculation AttackCalculation) float32 {
	if calculation.wall {
		return 0
	}
	effect, original := calculation.Attack.Flags, calculation.OriginalFlags
	if effect&physicalAttackFlag != 0 {
		if original&1 != 0 {
			return defender.PhysicalBasicTaken
		}
		if original&2 != 0 {
			return defender.PhysicalSkillTaken
		}
	} else if effect&magicalAttackFlag != 0 {
		if original&1 != 0 {
			return defender.MagicalBasicTaken
		}
		if original&2 != 0 {
			return defender.MagicalSkillTaken
		}
	}
	return 0
}

/*
================
MonsterAttackPowerScale

The monster attack-power multiplier the native range getters apply
to a monster attacker's range ends: a party monster (population kind
1) attacks at the float32 1.2, and a grade-6 elite at 1.5 more (the
double 1.5 on the float32 base, stored back as a float32). Every
other population kind keeps 1, and grades other than 6 keep the base:
giants and titans scale in the damage tail instead
(MonsterDamageScale).
================
*/
func MonsterAttackPowerScale(rarity uint8) float32 {
	base := float32(1)
	if rarity>>4 == populationKindParty {
		base = partyMonsterAttackScale
	}
	if rarity&0x0f == gradeElite {
		return float32(float64(base) * largeMonsterDamageFactor)
	}
	return base
}

/*
================
monsterAttackPowerEnd

One end of a monster attacker's range after the multiplier: the
scaled sum held to the native getters' 0..999,999.
================
*/
func monsterAttackPowerEnd(value float64, scale float32) float64 {
	scaled := value * float64(scale)
	if scaled < 0 {
		return 0
	}
	if scaled > monsterAttackPowerCap {
		return monsterAttackPowerCap
	}
	return scaled
}

/*
================
levelClampedAttack

Port-only, not native (SRO_MOB_LEVEL_CLAMP): one end of a clamped
monster's stat-plus-skill range, taken down by its attack factor before
the grade multiplier, so a champion or party copy scales from the
clamped range as it does from an authored one. Zero is native.
================
*/
func levelClampedAttack(value float64, factor float32) float64 {
	if factor == 0 {
		return value
	}
	return value * float64(factor)
}

/*
================
laneAttackScale

A monster's port-only attack factor for one lane: an Enraged variant's
magical factor on the magical lane when it has one, the shared factor
otherwise (monster/enraged.go). Zero is native.
================
*/
func laneAttackScale(attacker Stats, magical bool) float32 {
	if magical && attacker.MagicalAttackScale != 0 {
		return attacker.MagicalAttackScale
	}
	return attacker.LevelClampAttackScale
}

/*
================
resolveLane
================
*/
func resolveLane(attacker, defender Stats, calculation AttackCalculation, lane laneRoll) (uint32, error) {
	attack, roll := calculation.Attack, lane.roll
	magical, critical := lane.magical, lane.critical
	applyPlayerBalance := calculation.Player
	attackMin := attacker.PhysicalAttackMin
	attackMax := attacker.PhysicalAttackMax
	defense := defender.PhysicalDefense
	parry := defender.ParryRate
	if magical {
		attackMin = attacker.MagicalAttackMin
		attackMax = attacker.MagicalAttackMax
		defense = defender.MagicalDefense
		parry = defender.MagicalParry
	}
	attackMin += float64(attack.Min)
	attackMax += float64(attack.Max)
	// A monster attacker's range ends are the stat-plus-skill sum the
	// native range getters scale by the attacker's kind and hold to
	// their cap (#5283); a player's ends never pass through the
	// monster multiplier.
	if !calculation.Player {
		scale := MonsterAttackPowerScale(attacker.Rarity)
		factor := laneAttackScale(attacker, magical)
		attackMin = monsterAttackPowerEnd(levelClampedAttack(attackMin, factor), scale)
		attackMax = monsterAttackPowerEnd(levelClampedAttack(attackMax, factor), scale)
	}

	// Mastery enhancement: absent MAAT is zero; each absent mastery ID
	// contributes one, otherwise consume the learned level, and choose the
	// larger slot.
	enhancement := float64(masteryEnhancement(attacker.masteries, attack))
	attackMin *= 1 + enhancement/100
	attackMax *= 1 + enhancement/100
	if attackMax < attackMin {
		return 0, fmt.Errorf(
			"combat: attack interval %.3f..%.3f is inverted",
			attackMin,
			attackMax,
		)
	}

	center := hitCenter(attacker, defender)
	spread, err := minimumOfThreePercentRolls(roll)
	if err != nil {
		return 0, err
	}
	direction, err := roll()
	if err != nil {
		return 0, err
	}
	percentile := center + spread
	if direction%2 == 0 {
		percentile = center - spread
	}
	percentile = parameterPercentile(percentile, attacker.SkillParameters, attack.Parameters, magical)
	percentile = clamp(percentile, 0, 100)
	attackPoint := attackMin + (attackMax-attackMin)*percentile/100
	attackPoint = parameterAttackPoint(attackPoint, attacker.SkillParameters, attack.Parameters, magical)
	attackPoint = stealthStrikePoint(attackPoint, attacker, attack.Parameters, magical)

	// In both damage lanes the 0x20 proc skips the parry division and the
	// defense subtraction; both paths then share the same clamp at zero.
	damage := attackPoint
	if !calculation.IgnoreDefense {
		damage = attackPoint/(parry/100+1) - defense
	}
	if damage < 0 {
		damage = 0
	}
	damage *= float64(attack.Percent) / 100
	// Both lanes (physical and magical) select 80..83 after defense
	// subtraction and attack-percent scaling. This is not attack-stat scaling.
	rate := float64(0)
	if attack.Flags&1 != 0 {
		if magical {
			rate = attacker.MagicalBasicRate
		} else {
			rate = attacker.PhysicalBasicRate
		}
	} else if attack.Flags&2 != 0 {
		if magical {
			rate = attacker.MagicalSkillRate
		} else {
			rate = attacker.PhysicalSkillRate
		}
	}
	if rate != 0 {
		damage = float64(float32(damage * (1 + rate/100)))
	}
	// The defense-absorption classifier uses the current effect's physical
	// bit before its magical bit, then the ORIGINAL attack's basic/skill
	// bit (the hit-outcome routine passes both rows).
	taken := defenseAbsorption(defender, calculation)
	if taken != 0 {
		damage = float64(float32(damage * float64(taken)))
	}
	// The hit-outcome routine's first body sets result bit4; both lanes
	// multiply by 2 before level, balance and minimum-damage fallback.
	if attacker.Berserk {
		damage = float64(float32(damage * 2))
	}
	if critical {
		damage *= 2
	}
	damage *= 1 + levelAdvantage(attacker.Level, defender.Level)
	if applyPlayerBalance {
		if magical {
			damage *= magicalBalance(attacker)
		} else {
			damage *= physicalBalance(attacker)
		}
	}

	// The retail guard compares against 5% of the rolled attack point. If
	// under it, the replacement is uniform from one through a 10% ceiling.
	if damage < attackPoint*0.05 {
		ceiling := attackPoint * 0.10
		if magical {
			ceiling = math.Ceil(ceiling)
		}
		if ceiling < 1 {
			ceiling = 1
		}
		floorRoll, rollErr := normalizedRoll(roll)
		if rollErr != nil {
			return 0, rollErr
		}
		damage = 1 + (ceiling-1)*floorRoll
	}
	// In both lanes, modifiers follow the minimum-damage fallback.
	outgoing, incoming := attacker.PhysicalOutgoing, defender.PhysicalIncoming
	if magical {
		outgoing, incoming = attacker.MagicalOutgoing, defender.MagicalIncoming
	}
	for _, factor := range []float32{outgoing, incoming} {
		if factor != 0 {
			damage = float64(float32(damage * float64(factor)))
		}
	}
	damage = clamp(damage, 0, float64(wire.MaxSkillActionDamage))
	return uint32(math.Trunc(damage)), nil
}

/*
================
hitCenter
================
*/
func hitCenter(attacker, defender Stats) float64 {
	ratio := 0.0
	if defender.EvasionRate > 0 {
		ratio = attacker.HitRate / defender.EvasionRate
	} else if attacker.HitRate > 0 {
		ratio = math.Inf(1)
	}
	center := (ratio*0.5 + levelAdvantage(attacker.Level, defender.Level)) * 100
	return clamp(center, 10, 90)
}

/*
================
levelAdvantage
================
*/
func levelAdvantage(attacker, defender uint8) float64 {
	if attacker <= defender {
		return 0
	}
	return math.Min(float64(attacker-defender)*0.03, 0.30)
}

/*
================
physicalBalance
================
*/
func physicalBalance(stats Stats) float64 {
	levelOffset := float64(stats.MaxLevel) - 1
	numerator := stats.Strength + 16 + 2*levelOffset
	denominator := (7*levelOffset + 56) * (6.0 / 7.0)
	if denominator <= 0 {
		return 0
	}
	return clamp(numerator/denominator, 0, 1.2)
}

/*
================
magicalBalance
================
*/
func magicalBalance(stats Stats) float64 {
	levelOffset := float64(stats.MaxLevel) - 1
	denominator := (5*levelOffset + 40) * 0.8
	if denominator <= 0 {
		return 0
	}
	return clamp(stats.Intellect/denominator, 0, 1.2)
}

/*
================
minimumOfThreePercentRolls
================
*/
func minimumOfThreePercentRolls(roll Roll32767) (float64, error) {
	minimum := 100.0
	for range 3 {
		value, err := normalizedRoll(roll)
		if err != nil {
			return 0, err
		}
		value *= 100
		if value < minimum {
			minimum = value
		}
	}
	return minimum, nil
}

/*
================
normalizedRoll
================
*/
func normalizedRoll(roll Roll32767) (float64, error) {
	value, err := roll()
	if err != nil {
		return 0, fmt.Errorf("combat: random source failed: %w", err)
	}
	if value > 32767 {
		return 0, fmt.Errorf("combat: random source returned %d outside 0..32767", value)
	}
	return float64(value) / 32767, nil
}

/*
================
clamp
================
*/
func clamp(value, minimum, maximum float64) float64 {
	if value < minimum {
		return minimum
	}
	if value > maximum {
		return maximum
	}
	return value
}
