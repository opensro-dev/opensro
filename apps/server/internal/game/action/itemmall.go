/*
===========================================================================

itemmall.go - native Item Mall admission, catalogue and durable purchases

Transport resolves the authenticated character. Catalogue prices and package
contents are server-owned; the store commits currency and inventory together.

===========================================================================
*/
package action

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/transport"
)

// Browser reference projection; retail purchases still use 706D type 18.
const opMallCatalog uint16 = 15

// Browser silk-history inquiry (port-only wire, #2269; the lists
// themselves are the later client's, #3916). The v1.150 window ships
// with its Inquire button wired to an empty stub and no packet ever
// answers it, so the inquiry rides the replacement transport's control
// range like the catalogue does. The period is the native combo's
// index: 1 day, 7 days, 1 month, 3 months.
const opMallSilkHistory uint16 = 18

// The two lists one inquiry names (#3916): the Buying list reads
// recorded uses, the Obtained list recorded receives. A request with
// no list is a shipped client's and reads the Buying list.
const (
	// mallSilkCurrency is an offer's currency bit for Silk alone.
	mallSilkCurrency uint8 = 2

	mallSilkListBuy     = "buy"
	mallSilkListReceive = "receive"
)

// Frame versions of the history answer: 1 is the shipped key set
// (period, total, rows); 2 adds the list the answer belongs to, and is
// only sent to a client that asked by list; 3 lists each movement's currency
// and good, and is only sent to a client that asked for the detail.
const (
	mallSilkHistoryVersionShipped = 1
	mallSilkHistoryVersionListed  = 2
	mallSilkHistoryVersionDetail  = 3
)

var mallSilkPeriodDays = [...]int{1, 7, 30, 90}

// The most uses one answer lists; the period total is never capped.
const mallSilkHistoryLimit = 100

/*
================
mallSilkHistoryRequest
================
*/
type mallSilkHistoryRequest struct {
	Period int `json:"period"`
	// List names the inquired list (#3916); shipped clients omit it and
	// get the Buying list in the version-1 frame they decode.
	List string `json:"list,omitempty"`
	// Detail asks for the version-3 answer (port-only); it needs a list.
	Detail bool `json:"detail,omitempty"`
}

/*
================
mallSilkHistoryEntry

One recorded use on the wire: exactly at and charged, the key set every
shipped client's decoder pins. The earned part of the charge stays in
the store's split (#4133); it does not ride this frame.
================
*/
type mallSilkHistoryEntry struct {
	At      int64  `json:"at"`
	Charged uint32 `json:"charged"`
}

/*
================
mallSilkHistoryProjection
================
*/
type mallSilkHistoryProjection struct {
	Version int                    `json:"version"`
	Period  int                    `json:"period"`
	Total   uint32                 `json:"total"`
	Rows    []mallSilkHistoryEntry `json:"rows"`
	// List echoes the inquired list on version-2 frames only; omitempty
	// keeps a version-1 answer's key set exactly the shipped one.
	List string `json:"list,omitempty"`
}

/*
================
mallSilkMovement

One movement of a version-3 answer: how much of either Silk, and for a
purchase recorded while paid Silk stands apart the good's name key and how
many were bought.
================
*/
type mallSilkMovement struct {
	At       int64  `json:"at"`
	Silk     uint32 `json:"silk"`
	GiftSilk uint32 `json:"giftSilk"`
	Good     string `json:"good,omitempty"`
	Quantity uint16 `json:"quantity,omitempty"`
}

/*
================
mallSilkDetailProjection
================
*/
type mallSilkDetailProjection struct {
	Version int                `json:"version"`
	Period  int                `json:"period"`
	Rows    []mallSilkMovement `json:"rows"`
	List    string             `json:"list"`
}

/*
================
mallProjection
================
*/
type mallProjection struct {
	Version int `json:"version"`
	domain.MallBalance
	// EarnedTradable tells the mall whether a purchase paid wholly
	// from earned silk comes out tradable (#4133), so its confirm can
	// say which way this buy lands before the player commits.
	EarnedTradable bool `json:"earnedTradable"`
	// PaidSilk: Silk is only bought, and there is no earned balance
	// (port-only).
	PaidSilk bool                   `json:"paidSilk,omitempty"`
	Tabs     []commerce.MallTab     `json:"tabs"`
	Offers   []commerce.MallPackage `json:"offers"`
	Items    []shopInventoryRow     `json:"items,omitempty"`
	// Pushed: nobody asked for this list (PushMall), so it answers no
	// request. Port-only.
	Pushed bool   `json:"pushed,omitempty"`
	Error  string `json:"error,omitempty"`
	// Honor is the buyer's Activity Honor while the mall sells goods
	// for it, and HonorOffers those goods (itemmall_honor.go); no
	// fields otherwise. Port-only. The goods ride their own list so a
	// tab predating them, whose decoder refuses an offer with no silk
	// currency, reads the silk mall it knows and never buys one.
	Honor         *uint64                `json:"honor,omitempty"`
	DailyProgress []int64                `json:"dailyProgress,omitempty"`
	AccessOffers  []commerce.MallPackage `json:"accessOffers,omitempty"`
	HonorOffers   []commerce.MallPackage `json:"honorOffers,omitempty"`
}

/*
================
ConfigureMall
================
*/
func (rt *Runtime) ConfigureMall(dir string, authority domain.MallAuthority, extra []commerce.MallExtraGood,
	categories bool) error {
	if authority == nil {
		return fmt.Errorf("mall: missing durable currency authority")
	}
	catalog, err := commerce.LoadMall(dir, extra, categories, rt.deps.ItemReferences())
	if err != nil {
		return err
	}
	if err := catalog.Hydrate(rt.deps.ItemReferences()); err != nil {
		return err
	}
	moved := ShapeMall(catalog, rt.deps.ItemReferences(), rt.mallRules())
	rt.withdrawMallHonorGoods(moved)
	rt.mallCatalog, rt.mallAuthority = catalog, authority
	return nil
}

/*
================
registerMall
================
*/
func (rt *Runtime) registerMall(hub *transport.Hub) {
	hub.Handle(opMallCatalog, rt.hubHandler(hub, rt.HandleMallCatalog))
	hub.Handle(opMallSilkHistory, rt.hubHandler(hub, rt.HandleMallSilkHistory))
}

/*
================
mallFrame
================
*/
func (rt *Runtime) mallFrame(division string, c *domain.Character, balance domain.MallBalance, honor *uint64, items []shopInventoryRow) (wire.Frame, error) {
	return encodeMall(rt.mallProjection(division, c, balance, honor, items))
}

/*
================
encodeMall
================
*/
func encodeMall(projection mallProjection) (wire.Frame, error) {
	payload, err := json.Marshal(projection)
	return wire.Frame{Opcode: opMallCatalog, Payload: payload}, err
}

/*
================
mallProjection
================
*/
func (rt *Runtime) mallProjection(division string, c *domain.Character, balance domain.MallBalance, honor *uint64, items []shopInventoryRow) mallProjection {
	offers, honorOffers, access := splitHonorOffers(rt.buyerMall(division, c).Offers)
	var daily []int64
	if source, ok := rt.HonorAwards.(interface {
		DailyProgress(*domain.Character) []int64
	}); ok && honor != nil {
		daily = source.DailyProgress(c)
	}
	return mallProjection{DailyProgress: daily, Version: 1, MallBalance: balance, EarnedTradable: rt.MallEarnedTradable && !rt.PaidSilk, PaidSilk: rt.PaidSilk, Tabs: rt.mallCatalog.Tabs, Offers: offers, Items: items, Honor: honor, AccessOffers: access, HonorOffers: honorOffers}
}

/*
================
HandleMallCatalog

An empty request uses only the session-bound character. No account identifier
or target character is accepted from the browser.
================
*/
func (rt *Runtime) HandleMallCatalog(division string, character *enterworld.Character, payload []byte) OpResult {
	if len(payload) != 0 || character == nil || rt.mallCatalog == nil || rt.mallAuthority == nil {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	snapshot := rt.characterSnapshot(division, character)
	if snapshot == nil || snapshot.DeletePending {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	balance, err := rt.mallAuthority.MallBalance(character)
	if err != nil {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	frame, err := rt.mallFrame(division, character, balance, rt.mallHonorBalance(snapshot), nil)
	if err != nil {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	return OpResult{Frames: []wire.Frame{frame}}
}

/*
================
HandleMallSilkHistory

The window's period and list are the request's only inputs; the
account is the session character's own, exactly as the catalogue's.
The asked list's movements are listed newest first with the period's
total beside them - spent for the Buying list, received for the
Obtained list.
================
*/
func (rt *Runtime) HandleMallSilkHistory(division string, character *enterworld.Character, payload []byte) OpResult {
	if character == nil || rt.mallAuthority == nil || len(payload) == 0 || len(payload) > 64 {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	decoder := json.NewDecoder(bytes.NewReader(payload))
	decoder.DisallowUnknownFields()
	var request mallSilkHistoryRequest
	if err := decoder.Decode(&request); err != nil || request.Period < 0 || request.Period >= len(mallSilkPeriodDays) {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	list := request.List
	if list == "" {
		list = mallSilkListBuy
	}
	if list != mallSilkListBuy && list != mallSilkListReceive || request.Detail && request.List == "" {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	snapshot := rt.characterSnapshot(division, character)
	if snapshot == nil || snapshot.DeletePending {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	days, limit := mallSilkPeriodDays[request.Period], mallSilkHistoryLimit
	var rows []domain.SilkHistoryRow
	var total uint32
	var err error
	if list == mallSilkListReceive {
		rows, total, err = rt.mallAuthority.SilkReceived(character, days, limit)
	} else {
		rows, total, err = rt.mallAuthority.SilkHistory(character, days, limit)
	}
	if err != nil {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	if request.Detail {
		return mallSilkDetail(request, rows)
	}
	version := mallSilkHistoryVersionListed
	echo := list
	if request.List == "" {
		// A shipped client asked: answer in the frame it decodes.
		version, echo = mallSilkHistoryVersionShipped, ""
	}
	projection := mallSilkHistoryProjection{Version: version, Period: request.Period, Total: total, Rows: []mallSilkHistoryEntry{}, List: echo}
	for _, row := range rows {
		projection.Rows = append(projection.Rows, mallSilkHistoryEntry{At: row.AtMs / 1000, Charged: row.Charged})
	}
	answer, err := json.Marshal(projection)
	if err != nil {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	return OpResult{Frames: []wire.Frame{{Opcode: opMallSilkHistory, Payload: answer}}}
}

/*
================
mallSilkDetail
================
*/
func mallSilkDetail(request mallSilkHistoryRequest, rows []domain.SilkHistoryRow) OpResult {
	projection := mallSilkDetailProjection{Version: mallSilkHistoryVersionDetail, Period: request.Period, List: request.List, Rows: []mallSilkMovement{}}
	for _, row := range rows {
		projection.Rows = append(projection.Rows, mallSilkMovement{At: row.AtMs / 1000, Silk: row.Charged - row.GiftSilk,
			GiftSilk: row.GiftSilk, Good: row.Good.Name, Quantity: row.Good.Quantity})
	}
	answer, err := json.Marshal(projection)
	if err != nil {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	return OpResult{Frames: []wire.Frame{{Opcode: opMallSilkHistory, Payload: answer}}}
}

/*
================
HandleMallPurchase

Prepare all fallible delivery projections inside the store transaction's
callback. A failed debit or failed commit must never emit a success packet.
================
*/
func (rt *Runtime) HandleMallPurchase(division string, character *enterworld.Character, payload []byte) OpResult {
	request, err := wire.DecodeMallPurchase(payload)
	if err != nil || character == nil || rt.mallCatalog == nil || rt.mallAuthority == nil {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	snapshot := rt.characterSnapshot(division, character)
	if snapshot == nil || snapshot.DeletePending {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	quote, err := rt.buyerMall(division, character).Quote(request)
	if err != nil {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	// A storage addition the buyer could not use is refused before any
	// silk moves (#5291, expansion.go).
	for _, content := range quote.Offer.Contents {
		if rt.storageAdditionUnusable(character, content.Ref, int64(quote.Quantity)) {
			return failureResult(wire.ErrCodeStorageAdditionLimit)
		}
	}
	// Port-only, custom: an Honor Shop good back in the mall is paid in
	// Activity Honor and gold, never silk (itemmall_honor.go).
	if quote.Offer.HonorPrice > 0 || quote.Offer.GoldPrice > 0 {
		return rt.purchaseMallForHonor(division, character, snapshot, request, quote)
	}
	rt.Pending.Clear(grounditem.PendingKey(division, character.Name))
	var delivery []shopInventoryRow
	var response []byte
	var reference wire.Frame
	var public []wire.Frame
	cost := quote.Cost
	cost.Good = domain.MallGood{Name: quote.Offer.Name, Quantity: quote.Quantity}
	if quote.Offer.Worth > 0 {
		cost.FreeGood = quote.Offer.Code
	}
	balance, err := rt.mallAuthority.PurchaseMall(character, cost, func(rows []domain.InventoryRow, earnedOnly bool) ([]domain.InventoryRow, error) {
		// The one delivery decision (#4133): what paid is stamped on
		// the items - the earned mark records the payment, the seal
		// carries the tradable rule. Earned silk alone paid and the
		// rule on delivers unsealed and marked (tradable); anything
		// else lands sealed. Every door reads the outcome from the
		// item, through the one predicate (Runtime.Tradeable) or the
		// seal.
		limited := quote.Offer.EarnedDays > 0 || quote.Offer.StyleBound
		// An account-bound offer binds whatever paid (mallsilkpets.go). It
		// takes the account mark, not the GM seal, so its owner can store
		// it or give it to a merchant for nothing (disposalAllowed).
		// Paid Silk and Bonus Silk buy under the same mark (SRO_PAID_SILK), and
		// a free good (itemmall_free.go) takes it under every rule: what cost
		// nothing never leaves the account.
		account := quote.Offer.AccountBound || (rt.PaidSilk || cost.FreeGood != "") && !limited
		sealed := !limited && !account && (!earnedOnly || !rt.MallEarnedTradable)
		bagEnd := inventory.BagEnd(character)
		before := invItemsFromRowsWithin(rows, int64(bagEnd))
		inv := inventory.New(before, bagEnd)
		destinations, err := commerce.GrantPackage(inv, quote.Offer.Contents, quote.Quantity, uint16(bagEnd-inventory.EquipmentSlotEnd), commerce.GrantMarks{CharacterBound: limited || account, AccountSupply: account, Bound: sealed, EarnedBought: earnedOnly && !limited && !account, NowUnix: rt.Now().Unix()})
		if err != nil {
			return nil, err
		}
		response, err = wire.EncodeMallPurchaseResult(request, destinations)
		if err != nil {
			return nil, err
		}
		after := inv.Items()
		delivery, err = rt.shopInventoryRows(after, before)
		if err != nil {
			return nil, err
		}
		reference = rt.commerceReferences(after, before)
		public = rt.publicCommerceReferences(after, before)
		return rowsFromInvItems(after), nil
	})
	if err != nil {
		result := commerceFailure(err)
		var wait domain.MallWait
		if errors.As(err, &wait) {
			result.Frames = append(result.Frames, wire.StatusNotificationFrame(wait.Error()))
		}
		return result
	}
	frame, err := rt.mallFrame(division, character, balance, rt.mallHonorBalance(snapshot), delivery)
	if err != nil {
		return failureResult(wire.ErrCodeInvalidRequest)
	}
	return OpResult{Frames: []wire.Frame{reference, frame, {Opcode: wire.OpItemMoveResponse, Payload: response}}, Broadcast: public}
}
