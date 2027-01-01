/*
===========================================================================

pool.go - arena encounters chosen from the shipped combat references

Props, structures, job actors and rewardless references never enter the pool.

===========================================================================
*/
package sookarena

import (
	"opensro.online/server/internal/game/world/monster"
	"strings"
)

// The Roc fight's regular monsters whose codenames carry no ROC token. Each
// has about four times the HP of a field monster of its level.
var rocEscorts = map[string]bool{
	"MOB_RM_GUARDROCKY":        true, // Rocky Javanis, level 95
	"MOB_RM_GUARDROCKY_LEADER": true, // Rocky Malik, level 99
	"MOB_RM_WINGTRIBEDUKE":     true, // Wing Tribe Duke, level 100
}

/*
================
Pool
================
*/
type Pool struct{ Normal, Unique []monster.MonsterRef }

/*
================
Experience - same rule for player EXP, skill EXP and attack pets.
================
*/
func Experience(target monster.Instance, value int64) int64 {
	if !target.Arena || value <= 0 {
		return value
	}
	if target.ArenaBoss() {
		// Kill contribution already uses reduced HP. Divide first so even
		// the largest grant cannot overflow before applying the wave rate.
		const divisor = monster.ArenaBossDivisor
		return value/divisor*experienceFactor + value%divisor*experienceFactor/divisor
	}
	return Fivefold(value)
}

/*
================
BuildPool
================
*/
func BuildPool(refs []monster.MonsterRef) Pool {
	var p Pool
	for _, ref := range refs {
		// Exclude Roc and the curse encounters before selecting either waves or bosses.
		// Match ROC as a whole token so ordinary Rockies remain available.
		if ref.Codename == "MOB_AUTOMOB" || strings.HasSuffix(ref.Codename, "_ROC") || strings.Contains(ref.Codename, "_ROC_") ||
			rocEscorts[ref.Codename] ||
			strings.Contains(ref.Codename, "_CURSE") || strings.Contains(ref.Codename, "_CURSING_") {
			continue
		}
		// Port-only: ordinary tomb species only, never traps, egos or chain bosses.
		if strings.HasPrefix(ref.Codename, "MOB_TQ_") {
			family := strings.TrimSuffix(strings.TrimSuffix(strings.TrimPrefix(ref.Codename, "MOB_TQ_"), "_CLON2"), "_CLON")
			switch family {
			case "TOMBSOLDIER", "QINSHITOMBSTONE", "TOMBARCHER", "TOMBSTONEGHOST", "ROYALSOLDIER", "TOMBBUGGHOST", "SNAKESLAVE", "SNAKEWOMAN", "SNAKEDEMON", "SNAKEMAN":
			default:
				continue
			}
		}
		// Quest-only Rocky clones have inflated boss-like HP; use ordinary field variants.
		if strings.HasPrefix(ref.Codename, "MOB_QT_") {
			continue
		}
		// The CTF bracket family is listed in action/flagwar_match.go, not field encounters.
		switch ref.Codename {
		case "MOB_EV_WOLF", "MOB_EV_RAVEN", "MOB_EV_PENGUIN", "MOB_EV_KANGAROO", "MOB_EV_JINN":
			continue
		}
		// Port-only: event pets, reinforced variants and unique followers are not field encounters.
		if !strings.HasPrefix(ref.Codename, "MOB_") || strings.Contains(ref.Codename, "_STRONG_") || strings.Contains(ref.Codename, "_L2") || strings.Contains(ref.Codename, "_L3") || strings.Contains(ref.Codename, "_L4") {
			continue
		}
		// Port-only (SRO_STR_INT_UNIQUES): a build-locked copy is a field
		// unique's tuning, not an arena encounter, and its admission rule
		// could strand a wave no party member is allowed to finish.
		if ref.VariantOf != "" {
			continue
		}
		// Port-only: the Cave of Discipline's generals have a raid's HP.
		if monster.IsSiegeDungeonGeneral(ref.Codename) {
			continue
		}
		if ref.Scripted() || ref.Structure || ref.MaxHP == 0 || ref.ModelPath == "" || ref.DefaultSkillIDs == ([10]uint32{}) || !ref.CombatPinned || !ref.RewardActionPinned || ref.ExpToGive == 0 || ref.RunSpeed <= 0 || monster.TradeNpcMonster(ref) {
			continue
		}
		if ref.MonsterType == 0 {
			p.Normal = append(p.Normal, ref)
		}
		if ref.MonsterType == 3 {
			p.Unique = append(p.Unique, ref)
		}
	}
	return p
}

/*
================
Normals - nearest installed level at or below the requested encounter level.
================
*/
func (p Pool) Normals(level int) []monster.MonsterRef {
	best := 0
	for _, ref := range p.Normal {
		if int(ref.Level) <= level && int(ref.Level) > best {
			best = int(ref.Level)
		}
	}
	var refs []monster.MonsterRef
	for _, ref := range p.Normal {
		if int(ref.Level) == best {
			refs = append(refs, ref)
		}
	}
	return refs
}

/*
================
Boss - nearest unique no more than five levels above the player.
================
*/
func (p Pool) Boss(level int) (monster.MonsterRef, bool) {
	var best monster.MonsterRef
	for _, ref := range p.Unique {
		if int(ref.Level) <= level && ref.Level > best.Level {
			best = ref
		}
	}
	return best, best.RefObjID != 0
}

/*
================
StageNormals - five closed level bands, always within player -8 .. +4.
================
*/
func (p Pool) StageNormals(level, stage int) []monster.MonsterRef {
	low, high := StageBounds(level, stage)
	var refs []monster.MonsterRef
	for _, ref := range p.Normal {
		if int(ref.Level) >= low && int(ref.Level) <= high {
			refs = append(refs, ref)
		}
	}
	// Port-only: the native tomb ends at 100. Fill the missing upper
	// levels with copies of its last eligible species, never field edits.
	if level < 97 || level > 100 || high < 100 {
		return refs
	}
	last := p.Normals(high)
	if len(last) == 0 || last[0].Level < 99 {
		return refs
	}
	for next := max(low, int(last[0].Level)+1); next <= high; next++ {
		ref := last[(next-low)%len(last)]
		ref.Level = uint8(next)
		refs = append(refs, ref)
	}
	return refs
}

/*
================
StageBounds
================
*/
func StageBounds(level, stage int) (int, int) {
	i := max(0, min(4, stage))
	return max(1, level+[]int{-8, -6, -3, -1, 1}[i]), max(1, level+[]int{-5, -3, 0, 2, 4}[i])
}

// FirstScaledLevel is the first entrant level that can raise a stage boss.
const FirstScaledLevel = 91

/*
================
StageBoss - prefer an authored unique within the band.
================
*/
func (p Pool) StageBoss(level, stage int) (monster.MonsterRef, bool) {
	low, high := StageBounds(level, stage)
	boss, ok := p.Boss(high)
	// The native roster ends at the level-90 unique. Its arena copy
	// follows the stage ceiling when no later unique is installed.
	if level >= FirstScaledLevel && level <= 100 && ok && boss.Level >= 90 && int(boss.Level) < low {
		boss.Level = uint8(high)
	}
	return boss, ok && int(boss.Level) >= low
}
