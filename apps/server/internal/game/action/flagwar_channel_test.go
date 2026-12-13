/*
===========================================================================
flagwar_channel_test.go - last-tick movement, interrupted steals and expiry
===========================================================================
*/
package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
flagWarChannelFixture
================
*/
func flagWarChannelFixture(t *testing.T) (*flagWarMatchRuntime, *flagWarMatch, *enterworld.Character) {
	t.Helper()
	players := []*enterworld.Character{
		flagWarPlayer(11, "Alpha", 30), flagWarPlayer(12, "Bravo", 40),
		flagWarPlayer(13, "Charly", 50), flagWarPlayer(14, "Delta", 60),
	}
	rig := newFlagWarMatchRuntime(t, players...)
	match := rig.startMatch(t, players...)
	rig.clock.now = time.UnixMilli(match.startMs)
	rig.rt.advanceFlagWarMatches(match.startMs + 1)
	rig.movePlayer(players[1], flagWarPoleSpawns[0])
	return rig, match, players[1]
}

/*
================
TestFlagWarInterruptedStealClearsMark
================
*/
func TestFlagWarInterruptedStealClearsMark(t *testing.T) {
	rig, match, c := flagWarChannelFixture(t)
	rig.selectObject(t, c, flagWarObjectGID(flagWarSlotPole0))
	rig.movePlayer(c, flagWarPoleSpawns[2])
	out := rig.rt.advanceFlagWarMatches(match.startMs + flagWarChannelMs)
	clears := map[int64]bool{}
	for _, batch := range out {
		for _, frame := range batch.Frames {
			if frame.Opcode == wire.OpFlagWarEvent && bytes.Equal(frame.Payload, wire.EncodeFlagWarCarrier(0)) {
				clears[batch.OnlyCharacterID] = true
			}
		}
	}
	if len(clears) != len(match.order) || !match.poles[0] || match.carrierID != 0 || match.flagLive || match.channels[0] != nil {
		t.Fatalf("moved on deadline: clears=%v carrier=%d dropped=%v", clears, match.carrierID, match.flagLive)
	}
	rig.movePlayer(c, flagWarPoleSpawns[0])
	rig.selectObject(t, c, flagWarObjectGID(flagWarSlotPole0))
	rig.rt.recordFlagWarDeath(testDivision, c, nil, match.startMs+1)
	frames := rig.pushed[c.Name]
	if len(frames) == 0 || !bytes.Equal(frames[len(frames)-1].Payload, wire.EncodeFlagWarCarrier(0)) || match.channels[0] != nil {
		t.Fatal("dead channeler stayed marked")
	}
}

/*
================
TestFlagWarLateTickCannotScorePastExpiry
================
*/
func TestFlagWarLateTickCannotScorePastExpiry(t *testing.T) {
	for _, test := range []struct {
		name      string
		before    int64
		wantScore bool
	}{
		{"before drop", 1, true},
		{"at drop", 0, false},
		{"after drop", -1, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			rig, match, c := flagWarChannelFixture(t)
			rig.selectObject(t, c, flagWarObjectGID(flagWarSlotPole0))
			rig.rt.advanceFlagWarMatches(match.startMs + flagWarChannelMs)
			drop := match.carrierSinceMs + flagWarCarrierDropMs
			rig.clock.now = time.UnixMilli(drop - flagWarChannelMs - test.before)
			rig.movePlayer(c, flagWarPoleSpawns[2])
			rig.selectObject(t, c, flagWarObjectGID(flagWarSlotPole0+2))
			rig.rt.advanceFlagWarMatches(drop + 100)
			if match.poles[2] != test.wantScore || match.flagLive == test.wantScore || match.carrierID != 0 {
				t.Fatalf("score=%v dropped=%v carrier=%d", match.poles[2], match.flagLive, match.carrierID)
			}
		})
	}
}

/*
================
TestFlagWarNoPostMatchSteal
================
*/
func TestFlagWarNoPostMatchSteal(t *testing.T) {
	rig, match, c := flagWarChannelFixture(t)
	gid := flagWarObjectGID(flagWarSlotPole0)
	c.CurrentHP = testInt64(0)
	if rig.selectObject(t, c, gid).Refusal == "" || match.channels[0] != nil {
		t.Fatal("a dead player started stealing")
	}
	c.CurrentHP = testInt64(100)
	rig.clock.now = time.UnixMilli(match.endsMs - 1)
	rig.selectObject(t, c, gid)
	if match.channels[0] == nil {
		t.Fatal("missing last-second channel")
	}
	rig.clock.now = time.UnixMilli(match.endsMs)
	if rig.selectObject(t, c, gid).Refusal == "" {
		t.Fatal("interaction accepted after time expired")
	}
	rig.rt.advanceFlagWarMatches(match.endsMs + flagWarChannelMs)
	if match.carrierID != 0 || !match.poles[0] {
		t.Fatal("a late tick awarded a post-match steal")
	}
}
