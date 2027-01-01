/*
===========================================================================

bound_disposal.go - port-only, custom Activity Honor disposal at an ordinary merchant

===========================================================================
*/
package action

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"strconv"
	"strings"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	disposalLifetime = 2 * time.Minute
	petRetirement    = "pet"
	discardSupply    = "supply"
	discardWearable  = "wearable"
	// Every quest item's codename starts so, whatever its item class.
	questItemPrefix = "ITEM_QNO_"
)

// An allowlist, never a fallback for new quest rewards, services or currencies.
/*
================
boundKind
================
*/
func boundKind(i inventory.Item) string {
	if !i.CharacterBound || i.ForgeBound || i.RentExpiresUnix != 0 || i.LinkedStorage != nil || i.TradeOwner != "" || inventory.IsTradeGoods(i.TypeFlags) || wire.IsMagicCube(i.TypeFlags) {
		return ""
	}
	if wire.IsCosSummoner(i.TypeFlags) {
		return petRetirement
	}
	if i.Summon != nil {
		return ""
	}
	if commerce.AccountSupplySize(i.Codename) > 0 {
		return discardSupply
	}
	if isDragonFlag(i) {
		return discardWearable
	}
	if i.TypeFlags&0x60 == 0x20 && (strings.HasPrefix(i.Codename, "ITEM_ORIGIN_AVATAR_") ||
		strings.HasPrefix(i.Codename, "ITEM_MALL_AVATAR_") || strings.HasPrefix(i.Codename, "ITEM_EVENT_CH_") || strings.HasPrefix(i.Codename, "ITEM_EVENT_EU_")) {
		return discardWearable
	}
	switch i.Codename {
	case commerce.StatResetScrollItem:
		if i.Quantity == 1 && i.TypeFlags == wire.PackTypeFlags(3, 3, 13, 13) {
			return discardSupply
		}
	case gacha.WinCardCodename, gacha.LoseCardCodename:
		// Each result ticket includes the right to redeem one prize at Gori.
		if i.TypeFlags == wire.PackTypeFlags(3, 3, 14, 2) && i.Quantity == 1 {
			return discardSupply
		}
	case "ITEM_EVENT_SKILLPOINT_SCROLL", "ITEM_ETC_E050729_SUMMON_ONE_SCROLL", "ITEM_ETC_E050729_SUMMON_TWO_SCROLL", "ITEM_ETC_E050729_SUMMON_SCROLL",
		PartySummonScrollItem, PartySummonScrollAttendanceItem, PandoraBoxItem,
		"ITEM_MALL_PET_GROWTH_POTION", "ITEM_COS_P_EXTENSION", "ITEM_COS_P_EXTENSION_1D", "ITEM_MALL_SKILL_RESTORATION_POTION",
		"ITEM_MALL_EQUIP_TRANSGENDER_1", "ITEM_MALL_EQUIP_TRANSGENDER_2", "ITEM_MALL_EQUIP_TRANSGENDER_3", "ITEM_MALL_EQUIP_TRANSGENDER_4",
		"ITEM_ETC_ARCHEMY_RONDO_02", "ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_09", "ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_09", "ITEM_ETC_NASRUN_ARCHEMY_UPGRADE_STONE",
		"ITEM_ETC_SUMMON_FLOWER_01", "ITEM_ETC_SUMMON_FLOWER_02", "ITEM_ETC_SUMMON_FLOWER_03", "ITEM_ETC_SUMMON_FLOWER_04", "ITEM_ETC_SUMMON_FLOWER_05",
		"ITEM_ETC_WHAN_LOOK_CHANGE_C_PANDA", "ITEM_ETC_WHAN_LOOK_CHANGE_C_PENGUIN", "ITEM_ETC_WHAN_LOOK_CHANGE_C_WHITEAUSTRALIA", "ITEM_EVENT_ARCHEMY_REINFORCE_RATIO_100":
		return discardSupply
	}
	return ""
}

/*
================
isDragonFlag
================
*/
func isDragonFlag(i inventory.Item) bool {
	return i.TypeFlags == wire.PackTypeFlags(3, 1, 13, 4) && i.Quantity == 1 &&
		(i.Codename == "ITEM_ETC_E060529_GOLDDRAGONFLAG_M" || i.Codename == "ITEM_ETC_E060529_GOLDDRAGONFLAG_F")
}

/*
================
petReleasable

A bound pet sells for 0 gold only while nothing else would go with it:
not out, not ridden, its inventory empty and, as a fellow, no worn gear
or stored SP (fellowCarriesLoad, the ordinary sale's own guard).
================
*/
func petReleasable(p *domain.CharacterCOS) bool {
	if p == nil {
		return true
	}
	if p.Summoned || p.Mounted || fellowCarriesLoad(p) {
		return false
	}
	return p.Container == nil || len(p.Container.Rows) == 0
}

/*
================
unsellableItem

Whether an unbound item can never leave the bag by itself: its row
forbids both the merchant (CanSell exactly 0) and the ground (CanDrop 0), as the
two EXP helpers every new character starts with do. Quest items are kept
in the bag on purpose; a rental leaves by its own timer, and a scroll
holding a pet is not empty. A Devil's Spirit already sells for 0 gold.
================
*/
func unsellableItem(ref *enterworld.ItemRef, i inventory.Item) bool {
	if ref == nil || ref.CanDrop || i.RentExpiresUnix != 0 || i.Summon != nil || commerceItemSaleAdmitted(ref, i) {
		return false
	}
	// A missing or malformed permission is unknown, not a refusal to buy.
	if canSell, present := ref.NativeFields.Lookup("canSell"); !present || canSell != 0 {
		return false
	}
	return !isQuestItemTypeID(i.TypeFlags, i.RefObjID) && !strings.HasPrefix(i.Codename, questItemPrefix)
}

/*
================
disposalAllowed

Owner 2026-12-17: every character-bound item sells to an NPC for 0 gold,
and so does an unbound one with no other way out (unsellableItem).
Kept out are only the items whose sale would take something else along
or that another system owns: a pet that is out, ridden or still loaded
(petReleasable), a Magic Cube (its quantity is its stored elixir count,
its rows LinkedStorage), transport and job trade goods, and GM-forged
items, sealed against NPC sale (#1980). The client confirms every
disposal with its Destroy prompt (disposalWarning).
================
*/
func disposalAllowed(ref *enterworld.ItemRef, i inventory.Item) bool {
	if !i.CharacterBound && !unsellableItem(ref, i) {
		return false
	}
	if i.Quantity == 0 || i.ForgeBound || i.LinkedStorage != nil || i.TradeOwner != "" ||
		inventory.IsTradeGoods(i.TypeFlags) || wire.IsMagicCube(i.TypeFlags) {
		return false
	}
	if wire.IsCosSummoner(i.TypeFlags) || i.Summon != nil {
		return petReleasable(i.Summon)
	}
	return true
}

type disposalChallenge struct {
	owner int64
	nonce [16]byte
	npc   uint32
	until time.Time
}

// A new catalogue supersedes the last. A normal sell never opts into
// destruction, even if a slot was replaced while a dialog was open.
/*
================
beginDisposal
================
*/
func (rt *Runtime) beginDisposal(key string, id int64, npc uint32) disposalChallenge {
	c := disposalChallenge{owner: id, npc: npc, until: rt.Now().Add(disposalLifetime)}
	rand.Read(c.nonce[:])
	rt.disposalQuotes.Store(key, c)
	return c
}

/*
================
token
================
*/
func (c disposalChallenge) token(i inventory.Item) uint64 {
	body, err := json.Marshal(i)
	if err != nil {
		return 0
	}
	sum := sha256.Sum256(append(c.nonce[:], body...))
	return binary.LittleEndian.Uint64(sum[:])
}

/*
================
quote
================
*/
func (c disposalChallenge) quote(ref *enterworld.ItemRef, i inventory.Item) (shopSaleQuote, bool) {
	if c.npc == 0 || !disposalAllowed(ref, i) {
		return shopSaleQuote{}, false
	}
	token := c.token(i)
	return shopSaleQuote{Slot: i.Slot, Ref: i.RefObjID, Quantity: i.Quantity, Price: "0", NoBuyback: true, Disposal: strconv.FormatUint(token, 10), Retire: wire.IsCosSummoner(i.TypeFlags)}, token != 0
}

/*
================
dispose
================
*/
func (s *commerceSettlement) dispose(i inventory.Item) bool {
	q, rt := s.q, s.rt
	if s.isCOS || rt.HonorWallet == nil || q.Disposal == 0 || q.Quantity == 0 || q.Quantity > i.Quantity {
		return false
	}
	if !inventory.IsEtcStackableTypeFlags(i.TypeFlags) && (q.Quantity != 1 || i.Quantity != 1) {
		return false
	}
	if rt.tradeAdmission(s.division, s.c, s.npc, i) != 0 {
		return false
	}
	ref, ok := rt.deps.ItemReferences().ItemRefByCodename(i.Codename)
	if !ok || ref == nil || ref.RefObjID != i.RefObjID || ref.TypeFlags() != i.TypeFlags || !disposalAllowed(ref, i) {
		return false
	}
	key := simulation.WorldKey(s.division, s.c.Name)
	raw, ok := rt.disposalQuotes.Load(key)
	if !ok {
		return false
	}
	challenge := raw.(disposalChallenge)
	if challenge.owner != s.c.ID || challenge.npc != q.NpcGID || !rt.Now().Before(challenge.until) || challenge.token(i) != q.Disposal || !rt.disposalQuotes.CompareAndDelete(key, challenge) {
		return false
	}
	if _, fault := s.inv.DropQuantity(i.Slot, q.Quantity); fault != nil {
		return false
	}
	s.disposed = i
	s.response = wire.NewWriter(10).U8(1).U8(wire.MoveTypeShopSell).U8(i.Slot).U16(q.Quantity).U32(q.NpcGID).U8(0xff).Payload()
	return true
}
