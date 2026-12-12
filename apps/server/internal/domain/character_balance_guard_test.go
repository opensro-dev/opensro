/*
===========================================================================

character_balance_guard_test.go - the closed balance set on Character (#5860)

Port-only reward currencies pay Activity Honor (honor.Engine.Award),
never a new per-character balance (owner 2026-12-07). This test pins the
character record's int64 fields: a new balance field cannot land
quietly. If you added a counter or a timestamp, extend the pin in the
same change; if you added a balance, stop — a new currency needs a
recorded owner decision on its issue first.

===========================================================================
*/
package domain

import (
	"reflect"
	"slices"
	"testing"
)

/*
================
TestCharacterInt64FieldsAreThePinnedSet

Every int64 field of the character record, sorted. Balances hide among
counters and stamps, so the whole set is pinned: the reviewer who
extends it has to say out loud that the new field is not a currency.
================
*/
func TestCharacterInt64FieldsAreThePinnedSet(t *testing.T) {
	typ := reflect.TypeOf(Character{})
	var got []string
	for i := 0; i < typ.NumField(); i++ {
		if typ.Field(i).Type.Kind() == reflect.Int64 {
			got = append(got, typ.Field(i).Name)
		}
	}
	slices.Sort(got)
	if !slices.Equal(got, pinnedCharacterInt64Fields) {
		t.Fatalf("character int64 fields changed:\n got %v\nwant %v\nA new balance field is a new currency: it needs a recorded owner decision (#5860). A counter or stamp may extend the pin in the same change.", got, pinnedCharacterInt64Fields)
	}
}

// pinnedCharacterInt64Fields is the closed set at the #5860 fold: gold
// is not here (it rides its own pointer), and the Devil's Spirit token
// balance left with schema 78. Everything left is an id, a deadline or
// a legacy seed count owned by an account record (HalloweenBox*).
var pinnedCharacterInt64Fields = []string{
	"BattleUntilMs",
	"BerserkUntilMs",
	"BubbleGuideStateMask",
	"CampDisbandedAtMs",
	"CaravanCommandAtMs",
	"FortressReturnUntilMs",
	"HalloweenBoxCount",
	"HalloweenBoxDay",
	"ID",
	"LastExpLoss",
	"LastLoginAtMs",
	"LastRenameMs",
	"LastSeenUnixMs",
	"MercenarySummonUntilMs",
	"PendingRenameQueuedMs",
	"RavenRefugeReadyAtMs",
	"SiegeDeathAtMs",
	"SkillActionRecoveryUntilMs",
	"WinterHonorStart", // Event start timestamp for the per-character gift counter.
}
