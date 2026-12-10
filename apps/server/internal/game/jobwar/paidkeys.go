/*
===========================================================================

paidkeys.go - the paid keys a character's record holds, and what they say

Port-only, not native. PayJobWar (game/action) writes one entry per
credited payout into the character's record, "<key>@<YYYYMMDD>": the
payout's key (PayoutKey) and its shard-local credit day. The entries
guard a retried payment against paying twice, and they are the record of
who took part in a run that day: the Job War daily quest reads them
(ParticipatedOn, port-only, custom) instead of keeping a store of its own.

===========================================================================
*/
package jobwar

import (
	"fmt"
	"strings"
	"time"
)

const (
	// PaidDateLayout is the credit day an entry carries (YYYYMMDD,
	// shard-local).
	PaidDateLayout = "20060102"
	// paidKeySeparator joins a payout key's fields.
	paidKeySeparator = "|"
	// paidCreditSeparator joins a paid entry's key and its credit day:
	// "<key>@<YYYYMMDD>".
	paidCreditSeparator = "@"
	// paidKeyKindField is the kind's field in "<run>|<char>|<kind>|<seq>".
	paidKeyKindField = 2
	// paidKeyFields is the number of fields a payout key holds.
	paidKeyFields = 4
)

/*
================
PayoutKey

The key a payout is paid under in the character's record:
"<runID>|<charID>|<kind>|<seq>", unique within a run.
================
*/
func PayoutKey(p Payout) string {
	return strings.Join([]string{p.RunID, fmt.Sprint(p.CharID), string(p.Kind), fmt.Sprint(p.Seq)}, paidKeySeparator)
}

/*
================
PaidEntry

The record's entry for key credited at: "<key>@<YYYYMMDD>" in at's own
location.
================
*/
func PaidEntry(key string, at time.Time) string {
	return key + paidCreditSeparator + at.Format(PaidDateLayout)
}

/*
================
SplitPaid

A paid entry's key and credit day; day is "" for an entry that carries
none.
================
*/
func SplitPaid(entry string) (key, day string) {
	at := strings.LastIndex(entry, paidCreditSeparator)
	if at < 0 {
		return entry, ""
	}
	return entry[:at], entry[at+len(paidCreditSeparator):]
}

/*
================
ParticipatedOn

Whether entries hold a hunter base or a thief sale credited on day
(YYYYMMDD): the event's own verdict that the character took part in a
run (port-only, custom, the Job War daily: eligibility is the daily
done). Kills and the hunter bonus never count; an entry without a
credit day cannot say when, so it does not either.
================
*/
func ParticipatedOn(entries []string, day string) bool {
	for _, entry := range entries {
		key, credited := SplitPaid(entry)
		if credited != day {
			continue
		}
		fields := strings.Split(key, paidKeySeparator)
		if len(fields) != paidKeyFields {
			continue
		}
		if kind := PayoutKind(fields[paidKeyKindField]); kind == PayoutHunterBase || kind == PayoutThiefSale {
			return true
		}
	}
	return false
}
