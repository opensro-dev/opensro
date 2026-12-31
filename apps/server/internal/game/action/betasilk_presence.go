/*
===========================================================================

betasilk_presence.go - beta silk at a quarter rate without a person present

Port-only, custom (owner 2026-12-11: "detect botting ... credit silk to
them, but 1/4th"). SRO_BETA_SILK_ACTIVE_ONLY counts any game frame as
play, and a bot sends frames all day, so it earned the full rate. With
SRO_BETA_SILK_PRESENCE on, the client reports once a minute what the
page saw (presence.ts): how many trusted input events the browser
delivered (a page script's synthetic events are not trusted), how the
pointer moved, whether the tab was shown and focused, and whether the
browser is under automation (navigator.webdriver). A minute counts in
full only within presenceWindowMs of a report that reads as a person;
every other accruing minute counts a quarter, as does any minute the
character's Auto Hunt macro is switched on (the server stores that
switch, macro.go). A packet bot sends no report and earns a quarter.

The report is the client's word and a determined forger can send a
person's numbers; the rule raises the cost of a farm, it is no proof.
Nothing is taken back and nobody is named: a flagged minute just earns
less.

===========================================================================
*/
package action

import (
	"encoding/binary"
	"fmt"
	"os"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/transport"
)

// EnvBetaSilkPresence switches the presence rule: "on" credits time
// without a person present at a quarter rate; off (or unset) is the
// shipped rule.
const EnvBetaSilkPresence = "SRO_BETA_SILK_PRESENCE"

// OpBetaSilkPresence (C->S) is the client's minute presence report
// (client presence.ts PRESENCE_CONTROL); there is no answer.
const OpBetaSilkPresence uint16 = 25

const (
	// presenceVersion is the only report layout: [u8 version][u16 inputs]
	// [u16 pointer moves][u16 pointer turns][u8 flags], little endian.
	presenceVersion    = 1
	presenceReportSize = 8
	// presenceFlagShown: the tab was visible and focused all minute.
	presenceFlagShown = 1 << 0
	// presenceFlagAutomated: navigator.webdriver was set.
	presenceFlagAutomated = 1 << 1
	// presenceMinInputs is the trusted inputs a person's minute shows:
	// clicks to walk and fight, keys, the wheel.
	presenceMinInputs = 4
	// presenceMinTurns is the pointer direction changes a hand makes in
	// a minute; a scripted pointer jumps or runs straight.
	presenceMinTurns = 2
	// presenceWindowMs is how long one person's report keeps the full
	// rate, so a minute of only watching a fight is not a bot's.
	presenceWindowMs = 3 * 60 * 1000
	// presenceBotShareDivisor: time without a person earns a quarter.
	presenceBotShareDivisor = 4
)

/*
================
BetaSilkPresenceFromEnv
================
*/
func BetaSilkPresenceFromEnv() (bool, error) {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvBetaSilkPresence))) {
	case "", "off", "0", "false":
		return false, nil
	case "on", "1", "true":
		return true, nil
	}
	return false, fmt.Errorf("%s must be off or on", EnvBetaSilkPresence)
}

/*
================
presenceReadsHuman

One report's verdict; a report it cannot decode is no person.
================
*/
func presenceReadsHuman(payload []byte) bool {
	if len(payload) != presenceReportSize || payload[0] != presenceVersion {
		return false
	}
	inputs := binary.LittleEndian.Uint16(payload[1:3])
	turns := binary.LittleEndian.Uint16(payload[5:7])
	flags := payload[7]
	if flags&presenceFlagShown == 0 || flags&presenceFlagAutomated != 0 {
		return false
	}
	return inputs >= presenceMinInputs && turns >= presenceMinTurns
}

/*
================
HandlePresence

The transport handler: the session's account's report.
================
*/
func (b *BetaSilk) HandlePresence(s *transport.Session, _ uint16, payload []byte) {
	b.NotePresence(s.Account(), payload)
}

/*
================
NotePresence

Records a person's report for the account; any other report changes
nothing.
================
*/
func (b *BetaSilk) NotePresence(account string, payload []byte) {
	if b == nil || !b.Presence || account == "" || !presenceReadsHuman(payload) {
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.present == nil {
		b.present = make(map[string]bool)
	}
	b.present[account] = true
	if c := b.clocks[account]; c != nil && b.ObservePlay != nil {
		c.samplePresence = true
	}
}

/*
================
presenceStep

The accruing step as the presence rule counts it: whole within the
window after a person's report with Auto Hunt off, a quarter otherwise.
The caller holds mu.
================
*/
func (b *BetaSilk) presenceStep(account string, clock *betaSilkClock, character *domain.Character, nowMs, step int64) int64 {
	if !b.Presence {
		return step
	}
	if b.present[account] {
		clock.humanMs, clock.human = nowMs, true
		delete(b.present, account)
	}
	person := clock.human && nowMs-clock.humanMs <= presenceWindowMs
	if person && !character.Macro.HuntOn {
		return step
	}
	return step / presenceBotShareDivisor
}
