/*
===========================================================================

levelgap.go - the level-gap drop admission

Retail admits each planned drop of a kill with one roll against the
killer's level gap: a hunter up to six levels above the monster keeps
every drop; past that each level takes four points off a hundred, until
nothing is kept (vtable +0x634). Retail runs it only after the complete
prepared-drop list has been generated; keeping it out of the gold builder
is what preserves RNG order and permits more than one row. The catalogue
publishes the same thresholds (LevelGapKeptChance), so the site states
the rule the server rolls.

===========================================================================
*/
package action

import "opensro.online/server/internal/game/world/monster"

// LevelGapFreeLevels is how far above the monster a killer keeps every
// drop: the gap test is gap > 6.
const LevelGapFreeLevels = 6

// levelGapStep is the share one level past the free ones takes, as the
// float32 0.04f retail multiplies by.
const levelGapStep = float32(0.04)

// admissionScale is the threshold's scale: 100 admits every roll.
const admissionScale = 100

// admissionRolls is the roll's span: rand() % 101.
const admissionRolls = 101

// dropGradeSeven is the grade whose timer flag (+0x1CF4) quadruples the drop admission.
const dropGradeSeven = 7

// gradeSevenFactor is that quadrupling.
const gradeSevenFactor = 4

// gradeNibble masks a rarity byte down to its grade (the party flag is above it).
const gradeNibble = 0x0f

/*
================
levelGapThreshold

The admission threshold for a gap and a rarity: 100, or past six levels
above the monster ftol((1 - gap * 0.04f) * 100), times the killer's
fatigue factor (+0x2280; 1.0 outside the anti-addiction service the port
does not run), four times for a grade-7 monster (+0x1CF4), capped at 100.
A negative threshold admits nothing: rand() % 101 is never below zero.
================
*/
func levelGapThreshold(gap int32, rarity uint8) int32 {
	threshold := int32(admissionScale)
	if gap > LevelGapFreeLevels {
		threshold = int32((1 - float64(gap)*float64(levelGapStep)) * admissionScale)
	}
	if rarity&gradeNibble == dropGradeSeven {
		threshold *= gradeSevenFactor
	}
	return min(threshold, admissionScale)
}

/*
================
thresholdChance

The chance a rand() % 101 roll falls at or under the threshold.
================
*/
func thresholdChance(threshold int32) float64 {
	return min(max(float64(threshold+1)/admissionRolls, 0), 1)
}

/*
================
LevelGapKeptChance

The chance one planned drop of an ordinary-grade monster survives a
killer this many levels above it (gap = killer level - monster level).
================
*/
func LevelGapKeptChance(gap int) float64 {
	return thresholdChance(levelGapThreshold(int32(gap), 0))
}

/*
================
admitMonsterDrop

The reference server's drop admission roll over levelGapThreshold.
================
*/
func (rt *Runtime) admitMonsterDrop(playerLevel uint8, monster monster.Instance) bool {
	if rt.DropRoll == nil {
		return false
	}
	// Port-only, not native (owner 2026-10-20): with SRO_UNIQUE_GAP_EXEMPT
	// a unique's drops ignore the gap threshold, so a capped hunter still
	// loots Tiger Girl. Off, this branch never runs: byte-native admission.
	if rt.UniqueRules.GapExempt && TakesUniqueRules(monster.Rarity(), monster.Ref.BaseCodename()) {
		return true
	}
	threshold := levelGapThreshold(int32(playerLevel)-int32(monster.Ref.Level), monster.Rarity())
	roll, err := rt.DropRoll()
	return err == nil && int32(roll%admissionRolls) <= threshold
}

/*
================
admissionChance

The chance admitMonsterDrop admits one drop for this killer and
monster: (threshold + 1) / 101 over the same constants, with the same
port-only unique gap exemption. Pure: it draws nothing. The seal pity
increment (sealpity.go) accrues by it.
================
*/
func (rt *Runtime) admissionChance(playerLevel uint8, monster monster.Instance) float64 {
	if rt.UniqueRules.GapExempt && TakesUniqueRules(monster.Rarity(), monster.Ref.BaseCodename()) {
		return 1
	}
	return thresholdChance(levelGapThreshold(int32(playerLevel)-int32(monster.Ref.Level), monster.Rarity()))
}
