/*
===========================================================================

nasrun_drops_test.go - tests for nasrun_drops.go

Through the token kill (nasrun_tokens_test.go): a zero roll wins every
earner's Spirit and jewel into their bag with a notice; a high roll
wins nothing; a middle roll wins the 90 % jewel and misses the 10 %
Spirit; off, the same kill pays nothing. The odds themselves are
game/nasrun/drops_test.go's.

===========================================================================
*/
package action

import (
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
)

// tokenKillRoll's rolls are draws of one value in DropRoll's domain
// (32768): easy Spirit odds (10 %) take a draw under 3277, the jewel
// (90 %) under 29492.
const (
	dropRollWinsAll  = 0
	dropRollJewel    = 10_000
	dropRollWinsNone = 32_000
)

// The prizes, as scripts/content/nasrun_import.py stages them.
var dropPrizeRefs = map[string]*enterworld.ItemRef{
	nasrunDropSpiritMale:   {RefObjID: 24405, Codename: nasrunDropSpiritMale, TypeIDs: [4]int64{3, 1, 14, 1}},
	nasrunDropSpiritFemale: {RefObjID: 24406, Codename: nasrunDropSpiritFemale, TypeIDs: [4]int64{3, 1, 14, 1}},
	nasrunDropJewel: {RefObjID: 24417, Codename: nasrunDropJewel, TypeIDs: [4]int64{3, 3, 10, 1},
		NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": 250})},
}

/*
================
dropNotices

The lucky-drop notices among frames ("Lucky drop", UTF-16 on the wire).
================
*/
func dropNotices(frames []wire.Frame) int {
	n := 0
	for _, frame := range frames {
		if frame.Opcode == chat.OpChatBroadcast && strings.Contains(string(frame.Payload), "L\x00u\x00c\x00k\x00y\x00 \x00d\x00r\x00o\x00p\x00") {
			n++
		}
	}
	return n
}

/*
================
TestNasrunLuckyDropsWonOnAZeroRoll
================
*/
func TestNasrunLuckyDropsWonOnAZeroRoll(t *testing.T) {
	actor, partner, result := tokenKillRoll(t, true, dropRollWinsAll, dropPrizeRefs, nil)
	for _, c := range []*enterworld.Character{actor, partner} {
		if got := bagCount(c, nasrunDropSpiritMale); got != 1 {
			t.Fatalf("%s holds %d Spirits, want 1", c.Name, got)
		}
		if got := bagCount(c, nasrunDropJewel); got != 1 {
			t.Fatalf("%s holds %d jewels, want 1", c.Name, got)
		}
	}
	if got := dropNotices(result.Frames); got != 2 {
		t.Fatalf("%d actor drop notices, want 2", got)
	}
	if got := dropNotices(partnerFrames(result, partner.ID)); got != 2 {
		t.Fatalf("%d partner drop notices, want 2", got)
	}
}

/*
================
TestNasrunLuckyDropsMissOnAHighRoll
================
*/
func TestNasrunLuckyDropsMissOnAHighRoll(t *testing.T) {
	actor, partner, result := tokenKillRoll(t, true, dropRollWinsNone, dropPrizeRefs, nil)
	for _, c := range []*enterworld.Character{actor, partner} {
		if bagCount(c, nasrunDropSpiritMale) != 0 || bagCount(c, nasrunDropJewel) != 0 {
			t.Fatalf("%s won on a high roll: %+v", c.Name, c.MissionInventory)
		}
	}
	if got := dropNotices(result.Frames); got != 0 {
		t.Fatalf("%d actor drop notices, want 0", got)
	}
}

/*
================
TestNasrunLuckyDropsJewelOnlyInTheMiddle
================
*/
func TestNasrunLuckyDropsJewelOnlyInTheMiddle(t *testing.T) {
	actor, _, _ := tokenKillRoll(t, true, dropRollJewel, dropPrizeRefs, nil)
	if got := bagCount(actor, nasrunDropSpiritMale); got != 0 {
		t.Fatalf("the actor holds %d Spirits on a jewel-only roll", got)
	}
	if got := bagCount(actor, nasrunDropJewel); got != 1 {
		t.Fatalf("the actor holds %d jewels on a jewel-only roll", got)
	}
}

/*
================
bandNotices

The out-of-band notices among frames ("levels above", UTF-16 on the wire).
================
*/
func bandNotices(frames []wire.Frame) int {
	n := 0
	for _, frame := range frames {
		if frame.Opcode == chat.OpChatBroadcast && strings.Contains(string(frame.Payload), "l\x00e\x00v\x00e\x00l\x00s\x00 \x00a\x00b\x00o\x00v\x00e\x00") {
			n++
		}
	}
	return n
}

/*
================
TestNasrunLuckyDropsTellTheOutOfBand

#4828: a contributor past the level band rolls nothing, even on a
zero roll, and is told why once; an in-band contributor is told
nothing extra and wins as before.
================
*/
func TestNasrunLuckyDropsTellTheOutOfBand(t *testing.T) {
	high := int64(200)
	actor, partner, result := tokenKillRoll(t, true, dropRollWinsAll, dropPrizeRefs, func(_ int64, _, partner *enterworld.Character) { partner.Level = &high })
	if bagCount(partner, nasrunDropSpiritMale) != 0 || bagCount(partner, nasrunDropJewel) != 0 {
		t.Fatalf("a contributor past the band won: %+v", partner.MissionInventory)
	}
	if got := bandNotices(partnerFrames(result, partner.ID)); got != 1 {
		t.Fatalf("%d band notices for the partner past the band, want 1", got)
	}
	if got := bandNotices(result.Frames); got != 0 {
		t.Fatalf("%d band notices for the in-band actor, want 0", got)
	}
	if got := bagCount(actor, nasrunDropSpiritMale); got != 1 {
		t.Fatalf("the in-band actor holds %d Spirits, want 1", got)
	}
	if got := bagCount(actor, nasrunDropJewel); got != 1 {
		t.Fatalf("the in-band actor holds %d jewels, want 1", got)
	}
}

/*
================
TestNasrunLuckyDropsOffNative

Both switches off is native; the system alone also pays no lucky drop.
Winning rolls and imported prize rows cannot bypass the reward switch.
================
*/
func TestNasrunLuckyDropsOffNative(t *testing.T) {
	for _, scenario := range []struct {
		name   string
		socket bool
	}{
		{name: "both off native", socket: false},
		{name: "system only", socket: true},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			actor, partner, result := tokenKillWithOptions(t, nasrunKillOptions{
				socket: scenario.socket, tokens: false, roll: dropRollWinsAll, prizes: dropPrizeRefs,
			})
			for _, character := range []*enterworld.Character{actor, partner} {
				if character.NasrunTokens != 0 || bagCount(character, nasrunDropSpiritMale) != 0 ||
					bagCount(character, nasrunDropSpiritFemale) != 0 || bagCount(character, nasrunDropJewel) != 0 {
					t.Fatalf("rewards off paid character %s: tokens=%d bag=%+v",
						character.Name, character.NasrunTokens, character.MissionInventory)
				}
			}
			if dropNotices(result.Frames) != 0 || dropNotices(partnerFrames(result, partner.ID)) != 0 {
				t.Fatal("rewards off sent a lucky-drop notice")
			}
		})
	}
}
