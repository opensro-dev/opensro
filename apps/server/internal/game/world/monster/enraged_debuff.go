/*
===========================================================================

enraged_debuff.go - the periodic debuff area of an Enraged unique

Port-only, custom. In combat, an Enraged unique casts an area around it
every few seconds: one debuff, drawn anew each time, on every player inside.
The area deals no damage. Its debuffs are the native statuses, so the native
resistances, pills and cures all answer them. Absent, no unique casts.

===========================================================================
*/
package monster

import (
	"fmt"
	"slices"
)

/*
================
EnragedDebuffKind

A native status tag (abnormal.Sources) and the number of strength words its
skill block carries after the duration, the chance and the grade.
================
*/
type EnragedDebuffKind struct {
	Tag   uint32
	Words int
}

// EnragedDebuffKinds names the debuffs an area may draw.
var EnragedDebuffKinds = map[string]EnragedDebuffKind{
	"dull":       {Tag: 0x736c, Words: 0},
	"impotent":   {Tag: 0x63737372, Words: 1},
	"division":   {Tag: 0x63736974, Words: 1},
	"decay":      {Tag: 0x63737064, Words: 1},
	"weaken":     {Tag: 0x63736d64, Words: 1},
	"panic":      {Tag: 0x63736870, Words: 3},
	"combustion": {Tag: 0x63736d70, Words: 3},
}

const (
	enragedDebuffMinIntervalMs = 1_000
	enragedDebuffMaxIntervalMs = 600_000
	enragedDebuffMaxDurationMs = 120_000
	// The native dice keep one byte of a chance (combat.CriticalOutcome):
	// 256 would read as 0. The rest is room for the disease bonus.
	enragedDebuffMaxChance = 200
	enragedDebuffMaxGrade  = 20
	// EnragedDebuffMaxRadius bounds an area, in world units (50 m).
	EnragedDebuffMaxRadius = 500
)

/*
================
EnragedDebuff

One debuff of the draw and its native strength words.
================
*/
type EnragedDebuff struct {
	Name  string
	Words []uint32
}

/*
================
EnragedDebuffArea

Intervals and the duration are in milliseconds, the radius in world units.
Chance is the native percent before the resistances are taken off, so it may
pass 100. Debuffs is in name order.
================
*/
type EnragedDebuffArea struct {
	MinIntervalMs int64
	MaxIntervalMs int64
	DurationMs    uint32
	Chance        uint32
	Grade         uint8
	Radius        float64
	Debuffs       []EnragedDebuff
}

/*
================
EnragedDebuffArea.Validate
================
*/
func (area EnragedDebuffArea) Validate() error {
	if area.MinIntervalMs < enragedDebuffMinIntervalMs || area.MaxIntervalMs < area.MinIntervalMs ||
		area.MaxIntervalMs > enragedDebuffMaxIntervalMs {
		return fmt.Errorf("enraged debuff area: interval [%d, %d] ms is not an ordered range in [%d, %d]",
			area.MinIntervalMs, area.MaxIntervalMs, enragedDebuffMinIntervalMs, enragedDebuffMaxIntervalMs)
	}
	if area.DurationMs == 0 || area.DurationMs > enragedDebuffMaxDurationMs {
		return fmt.Errorf("enraged debuff area: duration %d ms is outside (0, %d]", area.DurationMs, enragedDebuffMaxDurationMs)
	}
	if area.Chance == 0 || area.Chance > enragedDebuffMaxChance {
		return fmt.Errorf("enraged debuff area: chance %d is outside (0, %d]", area.Chance, enragedDebuffMaxChance)
	}
	if area.Grade == 0 || area.Grade > enragedDebuffMaxGrade {
		return fmt.Errorf("enraged debuff area: grade %d is outside (0, %d]", area.Grade, enragedDebuffMaxGrade)
	}
	if !(area.Radius > 0) || area.Radius > EnragedDebuffMaxRadius {
		return fmt.Errorf("enraged debuff area: radius %v is outside (0, %d]", area.Radius, EnragedDebuffMaxRadius)
	}
	if len(area.Debuffs) == 0 {
		return fmt.Errorf("enraged debuff area: no debuff to draw")
	}
	for _, debuff := range area.Debuffs {
		kind, known := EnragedDebuffKinds[debuff.Name]
		if !known {
			return fmt.Errorf("enraged debuff area: unknown debuff %q", debuff.Name)
		}
		if len(debuff.Words) != kind.Words {
			return fmt.Errorf("enraged debuff area: %s takes %d strength words, not %d", debuff.Name, kind.Words, len(debuff.Words))
		}
		// Every percent stops at 100; the defense cuts are flat amounts.
		if flat := debuff.Name == "decay" || debuff.Name == "weaken"; !flat &&
			slices.ContainsFunc(debuff.Words, func(word uint32) bool { return word > 100 }) {
			return fmt.Errorf("enraged debuff area: %s %v is over 100 percent", debuff.Name, debuff.Words)
		}
	}
	return nil
}
