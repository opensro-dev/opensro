/*
===========================================================================

introduction.go - the holder guild's fortress introduction text

Port-only, not native to the pinned client (#5341): the later server's
fortress manager answers two more actions, read (0x19) and set (0x1A),
for the introduction the holding guild's master writes and the
fortress page shows (_SiegeFortress.Introduction, at most 120 bytes).
The v1.150 client never sends them, so the whole lane stands behind
SRO_FORT_INTRODUCTION on the server and an Experimental row on the
client, both off by default; off, the manager refuses the actions as
an unknown fortress and nothing else changes.

The stored IntroductionModificationPermission flag (database default
1, allowed) has no writer in the game; the record stands at the
default. The handler still checks it (the set ladder's 0x284C rung),
so the ladder is complete the day a writer exists.

===========================================================================
*/
package fortress

import (
	"fmt"
	"os"
	"strings"
)

// EnvFortIntroduction is the shard switch (shardsettings, nomad var
// fort_introduction). Off is the v1.150 shard.
const EnvFortIntroduction = "SRO_FORT_INTRODUCTION"

// MaxIntroductionBytes is the introduction's size cap: the stored
// column is varchar(120) and the later server refuses a longer text.
const MaxIntroductionBytes = 120

/*
================
IntroductionFromEnv

The switch. The on values are the importer's ("1", "on", "true");
unset, "0", "off" and "false" are off. Any other non-empty value is
refused, as pharaohtemple.FromEnv refuses one, so a typo cannot
silently run the feature.
================
*/
func IntroductionFromEnv() (bool, error) {
	switch value := strings.ToLower(strings.TrimSpace(os.Getenv(EnvFortIntroduction))); value {
	case "1", "on", "true":
		return true, nil
	case "", "0", "off", "false":
		return false, nil
	default:
		return false, fmt.Errorf("%s=%q: want on or off", EnvFortIntroduction, value)
	}
}

/*
================
IntroductionEnabled

Whether the introduction lane runs. A value IntroductionFromEnv
refuses reads as off, so a loader that runs before the boot check
shows only native content.
================
*/
func IntroductionEnabled() bool {
	on, err := IntroductionFromEnv()
	return err == nil && on
}

/*
================
SetIntroduction

Writes one fortress's introduction and saves the row before
reporting, like SetTaxRate: a failed save restores the old text, so
the manager never confirms what the store does not hold. The text's
length and the caller's standing are the caller's checks (the wire
handler's ladder); this writer only owns the row.
================
*/
func (a *Authority) SetIntroduction(divisionID string, fortressID uint32, text string) bool {
	if a == nil {
		return false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	record, ok := a.divisionLocked(divisionID).records[fortressID]
	if !ok || record.Introduction == text {
		return false
	}
	previous := record.Introduction
	record.Introduction = text
	if err := a.saveRecordLocked(divisionID, record); err != nil {
		record.Introduction = previous
		return false
	}
	return true
}
