/*
===========================================================================

pvpduel_announce_test.go - the shard's notice of a ranked duel's winner

A won match queues one notice for the division on the kill notices'
channel, naming both sides, the mode and the score; a void draw queues
none (pvpduel_announce.go).

===========================================================================
*/

package action

import (
	"bytes"
	"testing"
	"unicode/utf16"

	"opensro.online/server/internal/game/item/wire"
)

/*
================
utf16LE

The text as the notice frame carries it.
================
*/
func utf16LE(s string) []byte {
	var out []byte
	for _, unit := range utf16.Encode([]rune(s)) {
		out = append(out, byte(unit), byte(unit>>8))
	}
	return out
}

/*
================
TestPvpDuelWinIsAnnouncedToTheShard
================
*/
func TestPvpDuelWinIsAnnouncedToTheShard(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	r.fight(t, match)
	for round := 0; round < pvpDuelWinsNeeded; round++ {
		r.winRound(t, match)
	}
	want := "[Duel1] defeated [Duel2] in a ranked 1v1 duel (3:0)!"
	if got := pvpDuelWinText(match); got != want {
		t.Fatalf("notice %q, want %q", got, want)
	}
	queued := r.rt.announcer.queued
	if len(queued) != 1 || queued[0].DivisionID != testDivision {
		t.Fatalf("queued %d notices, want one for the division", len(queued))
	}
	frames := queued[0].Frames
	notice := wire.JobKillNotificationFrame(want)
	last := frames[len(frames)-1]
	if last.Opcode != notice.Opcode || !bytes.Equal(last.Payload, notice.Payload) {
		t.Fatal("the notice is not the kill channel's frame of the winner's line")
	}
	if !bytes.Contains(last.Payload, utf16LE("defeated")) {
		t.Fatal("the frame does not carry the line")
	}
}

/*
================
TestPvpDuelVoidDrawAnnouncesNothing
================
*/
func TestPvpDuelVoidDrawAnnouncesNothing(t *testing.T) {
	r := newDuelRig(t)
	match := r.startOneVsOne(t)
	r.fight(t, match)
	r.rt.pvpDuelFinish(match, pvpDuelVoid, r.rt.Now().UnixMilli())
	if len(r.rt.announcer.queued) != 0 {
		t.Fatalf("a void draw queued %d notices", len(r.rt.announcer.queued))
	}
}
