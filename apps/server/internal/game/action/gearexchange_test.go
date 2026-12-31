/*
===========================================================================

gearexchange_test.go - the protector trader's clothing and jewelry exchange

Port-only, custom (SRO_GEAR_EXCHANGE). The talk is driven through the same
requests a client sends: the function request, then one choice byte at a
time.

===========================================================================
*/
package action

import (
	"encoding/binary"
	"slices"
	"strconv"
	"strings"
	"testing"

	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/gearexchange"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	gearTestSlot = 21
	gearTestGold = 100_000_000
	// gearTestClass is a degree 8 Seal of Moon item class: (8-1)*3 + 2.
	gearTestClass = 23
	// gearTestLevel is the fixture pieces' required level.
	gearTestLevel = 76
	gearTestBase  = "NPC_BS"
	// gearTestVariance is a white stat roll no default row carries.
	gearTestVariance = "1234567890"
	gearTestRing     = "ITEM_CH_RING_08_B_RARE"
)

// The four versions of one Seal of Moon light chest piece, and the models
// that wear each.
var gearTestVersions = []struct {
	model, code string
	id          uint32
	country     int64
	sex         int64
	kind        int64
}{
	{"CHAR_CH_MAN_ADVENTURER", "ITEM_CH_M_LIGHT_08_BA_B_RARE", 9301, 0, 1, 2},
	{"CHAR_CH_WOMAN_ADVENTURER", "ITEM_CH_W_LIGHT_08_BA_B_RARE", 9302, 0, 0, 2},
	{"CHAR_EU_MAN_NOBLE", "ITEM_EU_M_LIGHT_08_BA_B_RARE", 9303, 1, 1, 10},
	{"CHAR_EU_WOMAN_NOBLE", "ITEM_EU_W_LIGHT_08_BA_B_RARE", 9304, 1, 0, 10},
}

/*
================
moonPiece

What the fixture's Moon clothing is priced by.
================
*/
func moonPiece() gearexchange.Piece {
	return gearexchange.Piece{Tier: enterworld.SealMoon, Weight: exchangeLevelWeight(gearTestLevel)}
}

/*
================
gearExchangeItems

The four versions, the same piece without a seal for a Chinese man and
woman, a Moon ring for each race, and a sword.
================
*/
func gearExchangeItems() staticItemSource {
	items := testItems()
	add := func(id uint32, code string, country, sex, kind, rarity int64) {
		// Shipped Chinese clothing asks for a character level, European
		// for a mastery level.
		requirement := int64(1)
		if country == europeanCountry {
			requirement = 513
		}
		items[code] = &enterworld.ItemRef{RefObjID: id, Codename: code, NameStrID: "SN_" + code, Country: country, RequiredSex: sex,
			TypeIDs: [4]int64{3, 1, kind, 3}, ReqQuadTypes: [4]int64{requirement, -1, -1, -1}, ReqQuadValues: [4]int64{gearTestLevel},
			NativeFields: enterworld.NewNativeFields(map[string]float64{"itemClass": gearTestClass, "rarity": float64(rarity)})}
	}
	for _, version := range gearTestVersions {
		add(version.id, version.code, version.country, version.sex, version.kind, 2)
	}
	add(9321, gearTestRing, 0, anyItemSex, 5, 2)
	add(9322, "ITEM_EU_RING_08_B_RARE", 1, anyItemSex, 12, 2)
	add(9331, "ITEM_CH_SWORD_08_B_RARE", 0, anyItemSex, 6, 2)
	add(9311, "ITEM_CH_M_LIGHT_08_BA_B", 0, 1, 2, 0)
	add(9312, "ITEM_CH_W_LIGHT_08_BA_B", 0, 0, 2, 0)
	return items
}

/*
================
gearTestRow
================
*/
func gearTestRow(items staticItemSource, code string, slot int64) enterworld.InventoryRow {
	ref := items[code]
	return enterworld.InventoryRow{Slot: slot, RefObjID: ref.RefObjID, Codename: code, TypeFlags: ref.TypeFlags(),
		StackCount: 1, Durability: 30, Plus: 5, VarianceBits: gearTestVariance, MagicOptions: []uint64{enterworld.EncodeMagicOption(5, 3)}}
}

/*
================
gearExchangeFixture

A character of the model with the coded piece in the bag, beside a
protector trader it has selected. The switch is on at the default price.
================
*/
func gearExchangeFixture(t *testing.T, model, code string) (*Runtime, *enterworld.Character) {
	t.Helper()
	c := testCharacter()
	gold := int64(gearTestGold)
	c.ModelCodename, c.Gold = model, &gold
	items := gearExchangeItems()
	c.MissionInventory = []enterworld.InventoryRow{gearTestRow(items, code, gearTestSlot)}
	rt, _ := newTestRuntime(c, items)
	rt.GearExchange, rt.GearExchangePricing = true, gearexchange.DefaultPricing
	rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true, AtPlayer: true}
	npc := &rt.NpcRoster[0]
	npc.Codename, npc.BaseSpeechSymbol = "NPC_CH_ARMOR", gearTestBase
	npc.TalkFlags |= simulation.NpcTalkFlagTalk
	rt.Selected.Set(testDivision, c.Name, npc.ObjectID)
	return rt, c
}

/*
================
gearTalk

Opens the trader's talk and returns its frames.
================
*/
func gearTalk(t *testing.T, rt *Runtime, c *enterworld.Character) []wire.Frame {
	t.Helper()
	frames, refusal := rt.HandleNpcAction(testDivision, c, npcActionBody(rt.NpcRoster[0].ObjectID, simulation.NpcTalkFlagTalk))
	if refusal != "" {
		t.Fatalf("talk refused: %s", refusal)
	}
	return frames
}

/*
================
gearChoose

Sends one choice byte and returns the answer's last frame: the dialogue.
================
*/
func gearChoose(t *testing.T, rt *Runtime, c *enterworld.Character, choice uint8) ([]wire.Frame, string) {
	t.Helper()
	frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{choice})
	if refusal != "" || len(frames) == 0 || frames[len(frames)-1].Opcode != wire.OpNpcDialog {
		t.Fatalf("choice %d: %+v %q", choice, frames, refusal)
	}
	return frames, string(frames[len(frames)-1].Payload)
}

/*
================
gearAsk

Talks up to the yes or no question about the first piece.
================
*/
func gearAsk(t *testing.T, rt *Runtime, c *enterworld.Character) string {
	t.Helper()
	gearTalk(t, rt, c)
	gearChoose(t, rt, c, npcDialogFirstRow)
	_, question := gearChoose(t, rt, c, npcDialogFirstRow)
	return question
}

/*
================
gearUntouched

The piece and the gold are as the fixture made them.
================
*/
func gearUntouched(t *testing.T, c *enterworld.Character, gold uint64, code string) {
	t.Helper()
	if row := rowAtSlot(t, c, gearTestSlot); row.Codename != code || goldOf(c) != gold {
		t.Fatalf("row %+v and %d gold changed", row, goldOf(c))
	}
}

/*
================
TestGearExchangeOffIsNative

Off, the trader answers its base line and an exchange already asked about
is not made.
================
*/
func TestGearExchangeOffIsNative(t *testing.T) {
	const code = "ITEM_CH_W_LIGHT_08_BA_B_RARE"
	rt, c := gearExchangeFixture(t, "CHAR_CH_MAN_ADVENTURER", code)
	gearAsk(t, rt, c)
	rt.GearExchange = false
	gearChoose(t, rt, c, npcDialogConfirmYes)
	gearUntouched(t, c, gearTestGold, code)
	frames := gearTalk(t, rt, c)
	if len(frames) != 1 || string(frames[0].Payload) != string(wire.EncodeNpcDialogAnswer(gearTestBase)) {
		t.Fatalf("the trader offered something: %+v", frames)
	}
}

/*
================
TestGearExchangeOnlyAtTheProtectorTrader
================
*/
func TestGearExchangeOnlyAtTheProtectorTrader(t *testing.T) {
	rt, c := gearExchangeFixture(t, "CHAR_CH_MAN_ADVENTURER", "ITEM_CH_W_LIGHT_08_BA_B_RARE")
	rt.NpcRoster[0].Codename = "NPC_CH_SMITH"
	if frames := gearTalk(t, rt, c); string(frames[0].Payload) != string(wire.EncodeNpcDialogAnswer(gearTestBase)) {
		t.Fatalf("the smith offers the exchange: %+v", frames)
	}
}

/*
================
TestGearExchangeEveryDirection

Every character turns each of the other three versions into its own, for
the quoted fee, and keeps all that makes the piece what it is.
================
*/
func TestGearExchangeEveryDirection(t *testing.T) {
	for _, own := range gearTestVersions {
		for _, from := range gearTestVersions {
			if own.code == from.code {
				continue
			}
			t.Run(from.code+" for "+own.model, func(t *testing.T) {
				rt, c := gearExchangeFixture(t, own.model, from.code)
				want := *rowAtSlot(t, c, gearTestSlot)
				want.RefObjID, want.Codename, want.TypeFlags = own.id, own.code, wire.PackTypeFlags(3, 1, uint8(own.kind), 3)
				fee, _ := gearexchange.DefaultPricing.Fee(gearexchange.Holdings{}, moonPiece())
				gearAsk(t, rt, c)
				frames, answer := gearChoose(t, rt, c, npcDialogConfirmYes)
				got := *rowAtSlot(t, c, gearTestSlot)
				if got.RefObjID != want.RefObjID || got.Codename != want.Codename || got.TypeFlags != want.TypeFlags || got.Plus != want.Plus ||
					got.VarianceBits != want.VarianceBits || got.Durability != want.Durability || !slices.Equal(got.MagicOptions, want.MagicOptions) {
					t.Fatalf("row %+v, want %+v", got, want)
				}
				if goldOf(c) != gearTestGold-fee || !strings.Contains(answer, gearExchangeDone) {
					t.Fatalf("%d gold left after a fee of %d, answer %q", goldOf(c), fee, answer)
				}
				state, ok := findFrame(frames, cosItemStateOpcode)
				if !ok || string(state.Payload) != string(binary.LittleEndian.AppendUint32([]byte{gearTestSlot, itemStateRefFlag}, own.id)) {
					t.Fatalf("state frame %x", state.Payload)
				}
				assertReferencedBeforeNamed(t, "actor", frames)
			})
		}
	}
}

/*
================
TestGearExchangeListsOnlyOtherPeoplesGear

The character's own version, its own race's jewelry, a weapon and an
equipped piece are not listed; without any other the trader says so.
================
*/
func TestGearExchangeListsOnlyOtherPeoplesGear(t *testing.T) {
	const own, other = "ITEM_CH_M_LIGHT_08_BA_B_RARE", "ITEM_EU_W_LIGHT_08_BA_B_RARE"
	rt, c := gearExchangeFixture(t, "CHAR_CH_MAN_ADVENTURER", own)
	items := gearExchangeItems()
	c.MissionInventory = append(c.MissionInventory, gearTestRow(items, gearTestRing, 22),
		gearTestRow(items, "ITEM_CH_SWORD_08_B_RARE", 25), gearTestRow(items, other, 1))
	gearTalk(t, rt, c)
	if _, answer := gearChoose(t, rt, c, npcDialogFirstRow); !strings.Contains(answer, gearExchangeNothing) {
		t.Fatalf("answer %q", answer)
	}
	c.MissionInventory = append(c.MissionInventory, gearTestRow(items, other, 24), gearTestRow(items, "ITEM_CH_W_LIGHT_08_BA_B_RARE", 23))
	offers := rt.gearExchangeOffers(testDivision, c)
	if len(offers) != 2 || offers[0].row.Slot != 23 || offers[1].row.Slot != 24 {
		t.Fatalf("offers %+v", offers)
	}
}

/*
================
TestGearExchangeTakesPlainClothingAndJewelry

A piece without a seal pays its part of the Star fee and names no seal; a
ring changes its race alone and pays as clothing of its seal does.
================
*/
func TestGearExchangeTakesPlainClothingAndJewelry(t *testing.T) {
	plain := moonPiece()
	plain.Tier = gearexchange.TierNormal
	ring := moonPiece()
	ring.Jewelry = true
	for _, test := range []struct {
		model, from, to, seal string
		piece                 gearexchange.Piece
	}{
		{"CHAR_CH_MAN_ADVENTURER", "ITEM_CH_W_LIGHT_08_BA_B", "ITEM_CH_M_LIGHT_08_BA_B", "", plain},
		{"CHAR_EU_WOMAN_NOBLE", gearTestRing, "ITEM_EU_RING_08_B_RARE", "PARAM_RARE_SECOND", ring},
	} {
		t.Run(test.from, func(t *testing.T) {
			rt, c := gearExchangeFixture(t, test.model, test.from)
			rt.GearExchangePricing.JewelryPercent = 60
			fee, _ := rt.GearExchangePricing.Fee(gearexchange.Holdings{}, test.piece)
			question := gearAsk(t, rt, c)
			if !strings.Contains(question, "|"+strconv.FormatUint(fee, 10)+"|SN_"+test.from+"|"+test.seal+"|SN_"+test.to) {
				t.Fatalf("question %q, want a fee of %d and seal %q", question, fee, test.seal)
			}
			gearChoose(t, rt, c, npcDialogConfirmYes)
			row := rowAtSlot(t, c, gearTestSlot)
			if row.Codename != test.to || row.Plus != 5 || row.VarianceBits != gearTestVariance || goldOf(c) != gearTestGold-fee {
				t.Fatalf("row %+v with %d gold left", row, goldOf(c))
			}
		})
	}
}

/*
================
TestGearExchangeWaitsForTheFirstReading

Until the first gold snapshot the trader is native and quotes nothing, so
a restart opens no window at the base price. A reading of too few accounts
is a reading: it pays the base.
================
*/
func TestGearExchangeWaitsForTheFirstReading(t *testing.T) {
	rt, c := gearExchangeFixture(t, "CHAR_CH_MAN_ADVENTURER", "ITEM_CH_W_LIGHT_08_BA_B_RARE")
	var held gearexchange.Holdings
	taken := false
	rt.GearExchangeHoldings = func() (gearexchange.Holdings, bool) { return held, taken }
	frames := gearTalk(t, rt, c)
	if len(frames) != 1 || string(frames[0].Payload) != string(wire.EncodeNpcDialogAnswer(gearTestBase)) {
		t.Fatalf("the trader offered something before a reading: %+v", frames)
	}
	if offers := rt.gearExchangeOffers(testDivision, c); len(offers) != 0 {
		t.Fatalf("quoted %+v before a reading", offers)
	}
	held, taken = gearexchange.Holdings{Accounts: 1, MedianGold: 9_000_000_000}, true
	base, _ := rt.GearExchangePricing.Fee(gearexchange.Holdings{}, moonPiece())
	gearAsk(t, rt, c)
	gearChoose(t, rt, c, npcDialogConfirmYes)
	if goldOf(c) != gearTestGold-base {
		t.Fatalf("%d gold left, want the base fee of %d for a small shard", goldOf(c), base)
	}
}

/*
================
TestGearExchangeLine

The line's facts, in the order the client reads them.
================
*/
func TestGearExchangeLine(t *testing.T) {
	rt, c := gearExchangeFixture(t, "CHAR_EU_MAN_NOBLE", "ITEM_CH_W_LIGHT_08_BA_B_RARE")
	rt.GearExchangePricing.Accounts = 1
	held := gearexchange.Holdings{Accounts: 1, MedianGold: 1_000_000_000}
	rt.GearExchangeHoldings = func() (gearexchange.Holdings, bool) { return held, true }
	fee, _ := rt.GearExchangePricing.Fee(held, moonPiece())
	offers := rt.gearExchangeOffers(testDivision, c)
	if len(offers) != 1 || offers[0].fee != fee || fee <= 100_000_000 {
		t.Fatalf("offers %+v, want a fee of %d that follows the holdings", offers, fee)
	}
	offers[0].fee = 7000
	want := "UIIT_PORT_GEAR_EXCHANGE:ASK|9|5|7000|SN_ITEM_CH_W_LIGHT_08_BA_B_RARE|PARAM_RARE_SECOND|SN_ITEM_EU_M_LIGHT_08_BA_B_RARE"
	if got := offers[0].line(gearExchangeAsk); got != want {
		t.Fatalf("line %q, want %q", got, want)
	}
}

/*
================
TestGearExchangeRefusalsChangeNothing

What happens between the question and the yes: spent gold, another piece
in the slot, a moved piece, a stall or trade over the bag, or a no.
================
*/
func TestGearExchangeRefusalsChangeNothing(t *testing.T) {
	const code = "ITEM_CH_W_LIGHT_08_BA_B_RARE"
	for _, test := range []struct {
		name, answer string
		choice       uint8
		meanwhile    func(rt *Runtime, c *enterworld.Character)
	}{
		{"no", gearTestBase, npcDialogConfirmNo, func(*Runtime, *enterworld.Character) {}},
		{"gold spent", gearExchangeNoGold, npcDialogConfirmYes, func(_ *Runtime, c *enterworld.Character) { *c.Gold = 1000 }},
		{"another plus", gearExchangeChanged, npcDialogConfirmYes, func(_ *Runtime, c *enterworld.Character) { c.MissionInventory[0].Plus = 6 }},
		{"another blue", gearExchangeChanged, npcDialogConfirmYes, func(_ *Runtime, c *enterworld.Character) { c.MissionInventory[0].MagicOptions = nil }},
		{"stall", gearExchangeBusy, npcDialogConfirmYes, func(rt *Runtime, c *enterworld.Character) {
			if err := rt.Stalls.Open(testDivision, c.Name, "wares", 0); err != nil {
				panic(err)
			}
		}},
		{"trade", gearExchangeBusy, npcDialogConfirmYes, func(rt *Runtime, c *enterworld.Character) { rt.Exchanges.Open(testDivision, c.Name, "partner") }},
	} {
		t.Run(test.name, func(t *testing.T) {
			rt, c := gearExchangeFixture(t, "CHAR_CH_MAN_ADVENTURER", code)
			gearAsk(t, rt, c)
			test.meanwhile(rt, c)
			gold := goldOf(c)
			frames, answer := gearChoose(t, rt, c, test.choice)
			if len(frames) != 1 || !strings.Contains(answer, test.answer) {
				t.Fatalf("answer %+v", frames)
			}
			gearUntouched(t, c, gold, code)
			if _, open := rt.NpcDialogs.Get(testDivision, c.Name); open {
				t.Fatal("the question stayed open")
			}
		})
	}
}

/*
================
TestGearExchangeKeepsTheQuotedFee

A snapshot that moves the price under an open question does not change it.
================
*/
func TestGearExchangeKeepsTheQuotedFee(t *testing.T) {
	rt, c := gearExchangeFixture(t, "CHAR_CH_MAN_ADVENTURER", "ITEM_CH_W_LIGHT_08_BA_B_RARE")
	fee := rt.gearExchangeOffers(testDivision, c)[0].fee
	gearAsk(t, rt, c)
	rt.GearExchangePricing.Base *= 2
	gearChoose(t, rt, c, npcDialogConfirmYes)
	if goldOf(c) != gearTestGold-fee {
		t.Fatalf("%d gold left, want a fee of %d", goldOf(c), fee)
	}
}

/*
================
TestGearExchangePaysOnce

A second yes finds no question.
================
*/
func TestGearExchangePaysOnce(t *testing.T) {
	rt, c := gearExchangeFixture(t, "CHAR_CH_MAN_ADVENTURER", "ITEM_CH_W_LIGHT_08_BA_B_RARE")
	gearAsk(t, rt, c)
	gearChoose(t, rt, c, npcDialogConfirmYes)
	gold := goldOf(c)
	if _, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{npcDialogConfirmYes}); refusal == "" || goldOf(c) != gold {
		t.Fatalf("a second yes ran: %q, %d gold", refusal, goldOf(c))
	}
}

/*
================
TestGearExchangeLowersDurabilityToTheNewMaximum
================
*/
func TestGearExchangeLowersDurabilityToTheNewMaximum(t *testing.T) {
	rt, c := gearExchangeFixture(t, "CHAR_CH_MAN_ADVENTURER", "ITEM_CH_W_LIGHT_08_BA_B_RARE")
	twin, _ := rt.deps.ItemReferences().ItemRefByCodename("ITEM_CH_M_LIGHT_08_BA_B_RARE")
	twin.MaxDurability = 12
	c.MissionInventory[0].MagicOptions = nil // a durability blue would raise the maximum
	maximum, err := combat.EquipmentMaxDurability(twin, c.MissionInventory[0], nil)
	if err != nil || maximum == 0 || int64(maximum) >= c.MissionInventory[0].Durability {
		t.Fatalf("the fixture's new maximum is %d (%v)", maximum, err)
	}
	gearAsk(t, rt, c)
	gearChoose(t, rt, c, npcDialogConfirmYes)
	if row := rowAtSlot(t, c, gearTestSlot); row.Codename != twin.Codename || row.Durability != int64(maximum) {
		t.Fatalf("row %+v, want durability %d", row, maximum)
	}
}

/*
================
TestGearExchangeRowsLeaveAndMismatch

The last row leaves; a byte past it keeps the list and is only counted.
================
*/
func TestGearExchangeRowsLeaveAndMismatch(t *testing.T) {
	rt, c := gearExchangeFixture(t, "CHAR_CH_MAN_ADVENTURER", "ITEM_CH_W_LIGHT_08_BA_B_RARE")
	gearTalk(t, rt, c)
	gearChoose(t, rt, c, npcDialogFirstRow)
	if frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{npcDialogFirstRow + 2}); frames != nil || refusal == "" {
		t.Fatalf("a row past the list answered %+v", frames)
	}
	if _, answer := gearChoose(t, rt, c, npcDialogFirstRow+1); !strings.Contains(answer, gearTestBase) {
		t.Fatalf("leaving answered %q", answer)
	}
	if _, open := rt.NpcDialogs.Get(testDivision, c.Name); open {
		t.Fatal("leaving kept the conversation")
	}
}
