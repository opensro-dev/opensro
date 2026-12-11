package jobwar

import (
	"testing"
	"time"
)

/*
================
TestParticipatedOn

Only a hunter base or a thief sale credited on the day counts as taking
part; kills, the hunter bonus, another day and a dateless entry do not.
================
*/
func TestParticipatedOn(t *testing.T) {
	const day = "20261210"
	cases := []struct {
		name    string
		entries []string
		want    bool
	}{
		{"hunter base that day", []string{"run1|7|hunter-base|1@20261210"}, true},
		{"thief sale that day", []string{"run1|7|thief-sale|3@20261210"}, true},
		{"hunter kill", []string{"run1|7|hunter-kill|1@20261210"}, false},
		{"thief kill", []string{"run1|7|thief-kill|1@20261210"}, false},
		{"hunter bonus", []string{"run1|7|hunter-bonus|1@20261210"}, false},
		{"another day", []string{"run1|7|hunter-base|1@20261211"}, false},
		{"no credit day", []string{"run1|7|hunter-base|1"}, false},
		{"among others", []string{"run0|7|thief-kill|1@20261210", "run1|7|thief-sale|1@20261210"}, true},
		{"none", nil, false},
	}
	for _, c := range cases {
		if got := ParticipatedOn(c.entries, day); got != c.want {
			t.Errorf("%s: ParticipatedOn = %v, want %v", c.name, got, c.want)
		}
	}
}

/*
================
TestPayoutKeyRoundTrip

The key keeps the record's format, and a paid entry splits back into it
and its credit day.
================
*/
func TestPayoutKeyRoundTrip(t *testing.T) {
	key := PayoutKey(Payout{RunID: "r", CharID: 7, Kind: PayoutThiefSale, Seq: 2})
	if key != "r|7|thief-sale|2" {
		t.Fatalf("PayoutKey = %q", key)
	}
	got, day := SplitPaid(PaidEntry(key, time.Date(2026, 12, 10, 0, 0, 0, 0, time.Local)))
	if got != key || day != "20261210" {
		t.Fatalf("SplitPaid = %q, %q", got, day)
	}
	if got, day := SplitPaid("plain"); got != "plain" || day != "" {
		t.Fatalf("SplitPaid(plain) = %q, %q", got, day)
	}
}
