/*
===========================================================================

gearexchange.go - the protector trader swaps clothing and jewelry for gold

Port-only, custom (SRO_GEAR_EXCHANGE; the price is game/gearexchange). The
trader's talk gains one row. It lists the clothing and jewelry in the bag that
the character's race or sex cannot wear, each with its fee; a click asks
yes or no; yes takes the gold and changes the piece in place.

The change is the armor switch scroll's and the gender tool's in one step
(raceswitch.go, gendertool.go): only the item's reference moves, so its
plus, blue options, white stat rolls and binding stay. The races author
slightly different base stats for one piece, so the numbers those rolls
produce follow the new reference. Durability is lowered to the new
reference's maximum when it is above it.

The fee the question names is the fee taken: a snapshot that moves the
price between the two does not change a question already on screen.

===========================================================================
*/
package action

import (
	"slices"
	"strconv"
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/gearexchange"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

// The exchange's talk lines. The client composes their English text
// (foundation/ui/gear-exchange-copy.ts); a piece's line carries its facts
// after the key: bag slot, plus, fee, name symbol, seal symbol and the name
// symbol of the piece it becomes.
const (
	gearExchangeKey     = "UIIT_PORT_GEAR_EXCHANGE:"
	gearExchangeRow     = gearExchangeKey + "ROW"
	gearExchangeChoose  = gearExchangeKey + "CHOOSE"
	gearExchangeLeave   = gearExchangeKey + "LEAVE"
	gearExchangeNothing = gearExchangeKey + "NOTHING"
	gearExchangeNoGold  = gearExchangeKey + "NOGOLD"
	gearExchangeBusy    = gearExchangeKey + "BUSY"
	gearExchangeChanged = gearExchangeKey + "CHANGED"
	gearExchangeDone    = gearExchangeKey + "DONE"
	gearExchangePiece   = gearExchangeKey + "PIECE"
	gearExchangeAsk     = gearExchangeKey + "ASK"
	gearExchangeSplit   = "|"
)

// gearExchangeDoor labels the character update and the gold ledger's row
// (domain/economy.go).
const gearExchangeDoor = "gear-exchange"

// sealNovaDegree is the first degree whose first seal tier is called Nova
// (client item-seal.ts NOVA_FIRST_CLASS).
const sealNovaDegree = 11

// maleItemSex is ItemRef.RequiredSex for a man's piece; a woman's is 0
// (NativeSexSelector1AC gives a character's side of the same pair).
const maleItemSex = 1

// anyItemSex is ItemRef.RequiredSex for a piece both sexes wear: jewelry.
const anyItemSex = 2

// sealSymbols name the seal tiers in the client's own text table.
var sealSymbols = [...]string{"PARAM_RARE_FIRST", "PARAM_RARE_SECOND", "PARAM_RARE_THIRD"}

// sealSymbolNova names the first tier from sealNovaDegree up.
const sealSymbolNova = "PARAM_RARE_FIRST2"

/*
================
gearExchangeOffer

One piece the trader can swap: the row as it was offered, the piece it
becomes, and the fee quoted for it.
================
*/
type gearExchangeOffer struct {
	row  enterworld.InventoryRow
	ref  *enterworld.ItemRef
	twin *enterworld.ItemRef
	tier int
	fee  uint64
}

/*
================
Runtime.gearExchangeReading

The gold the fee follows, or false while the shard's first snapshot is
still to come: the base price would undercut the real one after every
restart, for hours when that snapshot fails. With the snapshots off there
is nothing to wait for, and the empty reading pays the base.
================
*/
func (rt *Runtime) gearExchangeReading() (gearexchange.Holdings, bool) {
	if rt.GearExchangeHoldings == nil {
		return gearexchange.Holdings{}, true
	}
	return rt.GearExchangeHoldings()
}

/*
================
Runtime.gearExchangeTalkOptions

The trader's row while the switch is on and a price is known; any other
NPC, or the switch off, offers nothing.
================
*/
func (rt *Runtime) gearExchangeTalkOptions(npc string) []NpcQuestOption {
	if !rt.GearExchange || !gearexchange.OffersAt(npc) {
		return nil
	}
	if _, priced := rt.gearExchangeReading(); !priced {
		return nil
	}
	return []NpcQuestOption{{Codename: gearexchange.Service, TitleSymbol: gearExchangeRow, PromptSymbol: gearExchangeChoose, Immediate: true}}
}

/*
================
exchangeTwin

The codename and TypeIDs the character's own version of a piece must
carry, or ok false when the piece is no race's. The shipped data names the
four versions of clothing alike but for the race and sex segments
(ITEM_CH_M_LIGHT_08_BA_A_RARE, ITEM_EU_W_LIGHT_08_BA_A_RARE), and the two of
jewelry, which has no sex, but for the race (ITEM_CH_RING_08_A_RARE): the
rule raceswitch.go and gendertool.go already rest on.
================
*/
func exchangeTwin(ref *enterworld.ItemRef, country, sex int64) (codename string, typeIDs [4]int64, ok bool) {
	third, clothing := raceTypeTwins[commerce.SwitchArmor][ref.TypeIDs[2]]
	if !clothing {
		third = raceTypeTwins[commerce.SwitchAccessory][ref.TypeIDs[2]]
	}
	if third == 0 || !enterworld.IsEquipment(ref) || country != chineseCountry && country != europeanCountry {
		return "", typeIDs, false
	}
	segment := func(country, sex int64) string {
		race, letter := "_CH_", "W_"
		if country == europeanCountry {
			race = "_EU_"
		}
		if !clothing {
			return race
		}
		if sex == maleItemSex {
			letter = "M_"
		}
		return race + letter
	}
	from := segment(ref.Country, ref.RequiredSex)
	if !strings.Contains(ref.Codename, from) {
		return "", typeIDs, false
	}
	typeIDs = ref.TypeIDs
	if ref.Country != country {
		typeIDs[2] = third
	}
	return strings.Replace(ref.Codename, from, segment(country, sex), 1), typeIDs, true
}

/*
================
sameExchangeGrade

Whether two references are one piece in all but race and sex: the same
item class (degree and tier), seal, rarity and level requirement.
================
*/
func sameExchangeGrade(from, to *enterworld.ItemRef) bool {
	fromTier, fromSealed := enterworld.EquipmentSeal(from)
	toTier, toSealed := enterworld.EquipmentSeal(to)
	return fromSealed == toSealed && fromTier == toTier && from.Rarity == to.Rarity &&
		enterworld.EquipmentDegree(from) == enterworld.EquipmentDegree(to) && exchangeItemLevel(from) == exchangeItemLevel(to)
}

/*
================
exchangeItemLevel

The level a piece asks for, or 1: its first requirement pair. Chinese
clothing names the character's level (type 1) there and European clothing
the mastery that wears it (513, 515 and 518, all at one level), so the pair
is read whatever its type.
================
*/
func exchangeItemLevel(ref *enterworld.ItemRef) int64 {
	if ref.ReqQuadTypes[0] < 0 {
		return 1
	}
	return max(ref.ReqQuadValues[0], 1)
}

/*
================
exchangeLevelWeight

A piece's part of the Star fee: the average gold heap of a normal monster
of its level against one of the reference level.
================
*/
func exchangeLevelWeight(level int64) gearexchange.Weight {
	average := func(level int64) uint64 {
		low, high, _ := MonsterGoldHeapRange(uint8(min(level, gearexchange.ReferenceLevel)), 0)
		return low + high
	}
	return gearexchange.Weight{Gold: average(level), Reference: average(gearexchange.ReferenceLevel)}
}

/*
================
Runtime.gearExchangeOfferFor

What the trader makes of one bag row for this character, or false: neither
clothing nor jewelry, already the character's own, or without a counterpart.
================
*/
func (rt *Runtime) gearExchangeOfferFor(c *enterworld.Character, row enterworld.InventoryRow, held gearexchange.Holdings) (gearExchangeOffer, bool) {
	refs := rt.deps.ItemReferences()
	if refs == nil || row.StackCount > 1 || row.Slot < 0 || row.Slot > int64(inventory.MaxBagEnd) ||
		!inventory.IsBagSlot(uint8(row.Slot), inventory.BagEnd(c)) {
		return gearExchangeOffer{}, false
	}
	ref, found := refs.ItemRefByCodename(row.Codename)
	if !found || ref == nil || ref.RefObjID != row.RefObjID {
		return gearExchangeOffer{}, false
	}
	country, sex := int64(enterworld.NativeCountryByte9C(c)), int64(enterworld.NativeSexSelector1AC(c))
	name, typeIDs, ok := exchangeTwin(ref, country, sex)
	if !ok || name == ref.Codename {
		return gearExchangeOffer{}, false
	}
	twin, found := refs.ItemRefByCodename(name)
	if !found || twin == nil || twin.TypeIDs != typeIDs || twin.Country != country || twin.RequiredSex != sex && twin.RequiredSex != anyItemSex ||
		!sameExchangeGrade(ref, twin) || !sameEquipFamily(ref, twin) {
		return gearExchangeOffer{}, false
	}
	tier, sealed := enterworld.EquipmentSeal(ref)
	if !sealed {
		tier = gearexchange.TierNormal
	}
	_, jewelry := raceTypeTwins[commerce.SwitchAccessory][ref.TypeIDs[2]]
	fee, priced := rt.GearExchangePricing.Fee(held, gearexchange.Piece{Tier: tier, Jewelry: jewelry, Weight: exchangeLevelWeight(exchangeItemLevel(ref))})
	return gearExchangeOffer{row: row, ref: ref, twin: twin, tier: tier, fee: fee}, priced
}

/*
================
Runtime.gearExchangeOffers

Every piece in the bag the trader can swap, in slot order, at the price of
the newest gold snapshot; none while that is still to come.
================
*/
func (rt *Runtime) gearExchangeOffers(division string, c *enterworld.Character) []gearExchangeOffer {
	held, priced := rt.gearExchangeReading()
	if !priced {
		return nil
	}
	var offers []gearExchangeOffer
	rt.deps.Read(division, func() {
		for _, row := range c.MissionInventory {
			if offer, ok := rt.gearExchangeOfferFor(c, row, held); ok {
				offers = append(offers, offer)
			}
		}
	})
	slices.SortFunc(offers, func(a, b gearExchangeOffer) int { return int(a.row.Slot - b.row.Slot) })
	return offers
}

/*
================
gearExchangeOffer.line

A line about the piece: the key, then the facts the client words. The slot
counts from the first bag slot, from 1. A piece without a seal leaves the
seal's place empty.
================
*/
func (offer gearExchangeOffer) line(key string) string {
	seal := ""
	if offer.tier != gearexchange.TierNormal {
		seal = sealSymbols[offer.tier]
	}
	if offer.tier == enterworld.SealStar && enterworld.EquipmentDegree(offer.ref) >= sealNovaDegree {
		seal = sealSymbolNova
	}
	return strings.Join([]string{key, strconv.FormatInt(offer.row.Slot-int64(inventory.EquipmentSlotEnd)+1, 10),
		strconv.FormatInt(offer.row.Plus, 10), strconv.FormatUint(offer.fee, 10), offer.ref.NameStrID, seal, offer.twin.NameStrID}, gearExchangeSplit)
}

//============================================================================

/*
================
gearExchangeAnswer

A closing line with the Exit row.
================
*/
func gearExchangeAnswer(symbol string) []wire.Frame {
	return []wire.Frame{{Opcode: wire.OpNpcDialog, Payload: wire.EncodeNpcDialogAnswer(symbol)}}
}

/*
================
Runtime.openGearExchange

The trader's row was clicked: list the pieces, or say there are none.
================
*/
func (rt *Runtime) openGearExchange(division string, c *enterworld.Character, conversation npcDialogSession) []wire.Frame {
	offers := rt.gearExchangeOffers(division, c)
	if len(offers) == 0 {
		rt.NpcDialogs.Clear(division, c.Name)
		return gearExchangeAnswer(gearExchangeNothing)
	}
	rows := make([]string, 0, len(offers)+1)
	for _, offer := range offers {
		rows = append(rows, offer.line(gearExchangePiece))
	}
	conversation.Stage, conversation.Options, conversation.ExchangeOffers = npcDialogExchangePieces, nil, offers
	rt.NpcDialogs.Put(division, c.Name, conversation)
	return []wire.Frame{{Opcode: wire.OpNpcDialog, Payload: wire.EncodeNpcDialogOptions(gearExchangeChoose, append(rows, gearExchangeLeave))}}
}

/*
================
Runtime.chooseGearExchangePiece

A piece's row asks its yes or no; the last row leaves.
================
*/
func (rt *Runtime) chooseGearExchangePiece(division string, c *enterworld.Character, conversation npcDialogSession, choice uint8) ([]wire.Frame, string) {
	row := int(choice) - npcDialogFirstRow
	if row < 0 || row > len(conversation.ExchangeOffers) {
		return rt.countNpcDialogRefusal(c, npcDialogRefusalChoiceMismatch, "gear exchange choice is outside its rows")
	}
	if row == len(conversation.ExchangeOffers) {
		rt.NpcDialogs.Clear(division, c.Name)
		return gearExchangeAnswer(conversation.DefaultSymbol), ""
	}
	offer := conversation.ExchangeOffers[row]
	conversation.Stage, conversation.ExchangeOffers = npcDialogExchangeConfirm, []gearExchangeOffer{offer}
	rt.NpcDialogs.Put(division, c.Name, conversation)
	return []wire.Frame{{Opcode: wire.OpNpcDialog, Payload: wire.EncodeNpcDialogConfirm(offer.line(gearExchangeAsk))}}, ""
}

/*
================
Runtime.confirmGearExchange

No leaves the piece alone; yes swaps it.
================
*/
func (rt *Runtime) confirmGearExchange(division string, c *enterworld.Character, conversation npcDialogSession, choice uint8) ([]wire.Frame, string) {
	if choice != npcDialogConfirmYes && choice != npcDialogConfirmNo {
		return rt.countNpcDialogRefusal(c, npcDialogRefusalChoiceMismatch, "gear exchange confirm is neither yes nor no")
	}
	rt.NpcDialogs.Clear(division, c.Name)
	if choice == npcDialogConfirmNo {
		return gearExchangeAnswer(conversation.DefaultSymbol), ""
	}
	npc, live := rt.npcForCurrentViewer(division, c, conversation.NpcGID)
	if !live || !rt.npcWithinHitRange(division, c, npc) {
		return append(npcFunctionTooFar(), gearExchangeAnswer(conversation.DefaultSymbol)...), "gear exchange trader is out of range"
	}
	return rt.swapExchangePiece(division, c, conversation.ExchangeOffers[0]), ""
}

/*
================
Runtime.swapExchangePiece

Takes the quoted fee and swaps the piece as one change inside the
character's door. A refusal changes nothing. The division lock keeps an
exchange or stall from opening over the bag meanwhile: both own the bag
while they stand (marketBagBusy).
================
*/
func (rt *Runtime) swapExchangePiece(division string, c *enterworld.Character, offer gearExchangeOffer) []wire.Frame {
	unlock := rt.lockDivision(division)
	defer unlock()
	if !rt.GearExchange || rt.marketBagBusy(division, c) {
		return gearExchangeAnswer(gearExchangeBusy)
	}
	answer := gearExchangeChanged
	var frames []wire.Frame
	rt.deps.Update(c, gearExchangeDoor, func() bool {
		index := slices.IndexFunc(c.MissionInventory, func(row enterworld.InventoryRow) bool { return row.Slot == offer.row.Slot })
		if c.DeletePending || index < 0 || !sameOfferedPiece(c.MissionInventory[index], offer.row) {
			return false
		}
		if goldOf(c) < offer.fee {
			answer = gearExchangeNoGold
			return false
		}
		moved := &c.MissionInventory[index]
		moved.RefObjID, moved.Codename, moved.TypeFlags = offer.twin.RefObjID, offer.twin.Codename, offer.twin.TypeFlags()
		rt.clampSwitchedDurability(offer.twin, moved)
		setGold(c, goldOf(c)-offer.fee)
		answer = gearExchangeDone
		frames = []wire.Frame{
			rt.commerceReferences(invItemsFromRowsWithin([]enterworld.InventoryRow{*moved}, int64(inventory.MaxBagEnd)), nil),
			{Opcode: cosItemStateOpcode, Payload: wire.NewWriter(6).U8(uint8(moved.Slot)).U8(itemStateRefFlag).U32(offer.twin.RefObjID).Payload()},
			goldFrame(c),
		}
		frames = append(frames, rt.updateQuestInventory(c)...)
		return true
	})
	return append(frames, gearExchangeAnswer(answer)...)
}

/*
================
sameOfferedPiece

Whether the slot still holds the piece the question named: anything that
gives a piece its worth unchanged, so a bag shuffled behind an open
question never pays for another item.
================
*/
func sameOfferedPiece(now, offered enterworld.InventoryRow) bool {
	return now.RefObjID == offered.RefObjID && now.Codename == offered.Codename && now.Plus == offered.Plus &&
		now.VarianceBits == offered.VarianceBits && now.RecordID == offered.RecordID && now.Sockets == offered.Sockets &&
		slices.Equal(now.MagicOptions, offered.MagicOptions)
}
