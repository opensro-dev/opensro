/*
===========================================================================

betasilk_presence_test.go - the quarter rate without a person present

===========================================================================
*/
package action

import (
	"encoding/binary"
	"testing"
)

/*
================
presenceReport

A version 1 report with the given counts and flags.
================
*/
func presenceReport(inputs, moves, turns uint16, flags uint8) []byte {
	payload := make([]byte, presenceReportSize)
	payload[0] = presenceVersion
	binary.LittleEndian.PutUint16(payload[1:3], inputs)
	binary.LittleEndian.PutUint16(payload[3:5], moves)
	binary.LittleEndian.PutUint16(payload[5:7], turns)
	payload[7] = flags
	return payload
}

/*
================
TestPresenceReadsAPersonOnly
================
*/
func TestPresenceReadsAPersonOnly(t *testing.T) {
	probes := []struct {
		name    string
		payload []byte
		want    bool
	}{
		{"a person", presenceReport(30, 400, 25, presenceFlagShown), true},
		{"hidden tab", presenceReport(30, 400, 25, 0), false},
		{"webdriver", presenceReport(30, 400, 25, presenceFlagShown|presenceFlagAutomated), false},
		{"too few inputs", presenceReport(2, 400, 25, presenceFlagShown), false},
		{"a straight pointer", presenceReport(30, 400, 0, presenceFlagShown), false},
		{"short", presenceReport(30, 400, 25, presenceFlagShown)[:7], false},
		{"other version", append([]byte{2}, presenceReport(30, 400, 25, presenceFlagShown)[1:]...), false},
	}
	for _, probe := range probes {
		if got := presenceReadsHuman(probe.payload); got != probe.want {
			t.Errorf("%s: %v, want %v", probe.name, got, probe.want)
		}
	}
}

/*
================
TestBetaSilkPresenceQuartersABot

Under the presence rule an active account with no person's report earns
a quarter of the hour; one reporting a person every minute earns it all,
and the Auto Hunt macro switched on quarters it again.
================
*/
func TestBetaSilkPresenceQuartersABot(t *testing.T) {
	bot := newActiveOnlyFixture(true)
	bot.beta.Presence = true
	for range 60 {
		bot.beta.NoteActivity("acct")
		bot.minute()
	}
	if got, want := bot.beta.clocks["acct"].earnedMs, int64(60*60*1000/presenceBotShareDivisor); got != want {
		t.Fatalf("a bot hour accrued %d ms, want %d", got, want)
	}
	person := newActiveOnlyFixture(true)
	person.beta.Presence = true
	for range 60 {
		person.beta.NoteActivity("acct")
		person.beta.NotePresence("acct", presenceReport(30, 400, 25, presenceFlagShown))
		person.minute()
	}
	if person.wallet.silk != 50 {
		t.Fatalf("a person's hour: silk %d, want 50", person.wallet.silk)
	}
	person.lookup("d", 7).Macro.HuntOn = true
	before := person.beta.clocks["acct"].earnedMs
	person.beta.NoteActivity("acct")
	person.beta.NotePresence("acct", presenceReport(30, 400, 25, presenceFlagShown))
	person.minute()
	if got := person.beta.clocks["acct"].earnedMs - before; got != 60*1000/presenceBotShareDivisor {
		t.Fatalf("a minute of Auto Hunt accrued %d ms, want a quarter", got)
	}
}

/*
================
TestBetaSilkPresenceOffIsShipped
================
*/
func TestBetaSilkPresenceOffIsShipped(t *testing.T) {
	f := newActiveOnlyFixture(true)
	f.beta.NotePresence("acct", presenceReport(30, 400, 25, presenceFlagShown))
	if f.beta.present != nil {
		t.Fatal("off recorded presence")
	}
	for range 60 {
		f.beta.NoteActivity("acct")
		f.minute()
	}
	if f.wallet.silk != 50 {
		t.Fatalf("off: silk %d, want 50", f.wallet.silk)
	}
}
