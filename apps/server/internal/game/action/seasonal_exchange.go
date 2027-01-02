/*
===========================================================================

seasonal_exchange.go - So-ok's seasonal token exchange, one shape per event

Port-only, not native. The seasonal events (Halloween's jewelry boxes,
the winter event's snow flakes) share one exchange at the town's event host:
a rolled row that spends tokens on weighted gifts (every token in the bag
at once, or the native one gift per click), then any flat-price prize
rows. The shipped talk text gives each event its own
prompt, row and answers (textevent QEV_CH_EVENT_KISAENG_<date>_A..E); the
rules are the sibling event quests', first written for Halloween
(halloween.go has the provenance): refusals answer first and remove
nothing, the roll picks the first gift whose running sum is not below it,
and removal and grant commit as one step inside the character's door.

===========================================================================
*/
package action

import (
	"fmt"
	"math"
	"slices"
	"strings"
	"time"
	"unicode/utf16"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/social/chat"
)

// The banner that names the gifts of a click, where they fit one notice.
const exchangeNamedBanner = "You received: %s"

/*
================
seasonalExchange

One event's exchange: its host, its token, its tables, its talk symbols
and services, and its banners. The banners are port-only; no shipped
text carries them.
================
*/
type seasonalExchange struct {
	name    string // the door's operation label prefix
	host    string // the NPC codename that offers the rows
	token   string // the item the rows spend
	perGift uint32 // tokens one rolled gift costs
	oneGift bool   // one gift per click, as the sibling event; else the whole bag
	active  func(time.Time) bool
	gifts   func() []progression.HalloweenGift
	prizes  func() []progression.HalloweenPrize             // nil: no prize rows
	byName  func(string) (progression.HalloweenPrize, bool) // nil with prizes
	service string                                          // the rolled row's service codename
	prefix  string                                          // a prize row's service prefix; the prize follows
	talk    exchangeTalk
	banners exchangeBanners
	// cardLimit is how many Gacha Cards the gifts may give one account a
	// day (earn_daily_caps.go); 0 sets none.
	cardLimit int
	// credit runs after the final bag plan, inside the same character update.
	// An error must leave the character and the wallet unchanged.
	credit func(gifts uint32) error
	// exchanged hears every committed click, outside the door: who
	// traded and how many gifts it gave (nil: nobody listens).
	exchanged func(character *enterworld.Character, gifts uint32)
}

/*
================
exchangeTalk

The shipped talk symbols: the prompt page, the exchange row, and the
three answers (granted, bag full, no token).
================
*/
type exchangeTalk struct {
	prompt, option, granted, bagFull, noToken string
}

/*
================
exchangeBanners

The top banners: gifts received (%d), gifts with tokens left (%d, %d),
a sale (%d tokens) and a short purse (%d price, %d held). cardsDone (%d,
the day's limit) is a second line once the account has its cards: a
notice is cut at 100 characters, so the two never share one. cardsKept
(%d, and %d tokens) replaces it on the click that stopped at the limit
with tokens left, cardsOnly (%d) where the gifts are nothing but cards.
cardsSplit (%d before, %d now, %d the limit) and cardsSplitKept (and %d
tokens) replace the first two when an earlier click of the day gave some.
The zero value sends none: the talk lines alone answer, as natively.
================
*/
type exchangeBanners struct {
	giftDone, giftLeft, saleDone, short, cardsDone, cardsKept, cardsOnly, cardsSplit, cardsSplitKept string
}

/*
================
Runtime.exchangeTalkOptions

The rows the host offers while the event runs: the rolled exchange
first, then the flat-price prize rows (a sex-bound prize only for that
sex). Appended after the NPC's quest rows; outside the window nothing.
================
*/
func (rt *Runtime) exchangeTalkOptions(ex *seasonalExchange, npcCodename string, character *enterworld.Character) []NpcQuestOption {
	if npcCodename != ex.host || character == nil || !ex.active(rt.Now()) {
		return nil
	}
	out := []NpcQuestOption{{Codename: ex.service, TitleSymbol: ex.talk.option, PromptSymbol: ex.talk.prompt, Immediate: true}}
	if ex.prizes == nil {
		return out
	}
	female := enterworld.ResolveCharacterGenderIndex(character) == enterworld.GenderFemale
	refs := rt.deps.ItemReferences()
	for _, prize := range ex.prizes() {
		if prize.Helmet && prize.Female != female {
			continue
		}
		title := "SN_" + prize.Codename
		if ref, ok := refs.ItemRefByCodename(prize.Codename); ok && ref != nil && ref.NameStrID != "" {
			title = ref.NameStrID
		}
		out = append(out, NpcQuestOption{Codename: ex.prefix + prize.Codename, TitleSymbol: title, PromptSymbol: ex.talk.prompt, Immediate: true})
	}
	return out
}

/*
================
Runtime.exchangeTokens

Every token in the bag buys a rolled gift at once, or one gift only
when the exchange keeps the native click (oneGift). No token answers the
no-token line; a first gift that cannot fit the bag as it stands answers
the bag-full line; later gifts stop at the first that does not fit and
leave their tokens. The top banner says what moved, by name where it fits:
the client prints no gain line for a gift that joins a stack (757199), so a
player with both scrolls already could not see what they got. The click that gives
the account its last Gacha Card of the day stops there and keeps the
other tokens; the next click spends them on the other gifts. A gift table
of nothing but cards has none, so it then takes no token.
================
*/
func (rt *Runtime) exchangeTokens(ex *seasonalExchange, character *enterworld.Character, npcCodename string) ([]wire.Frame, error) {
	if npcCodename != ex.host || !ex.active(rt.Now()) {
		return nil, fmt.Errorf("%s exchange is not offered at %s", ex.name, npcCodename)
	}
	answer := ""
	committed := false
	var given []inventory.Item
	gifts := uint32(0)
	tokens := uint32(0)
	var frames []wire.Frame
	var rollErr error
	cardsDone, reachedLimit := false, false
	cardsNow := 0 // the cards of the click that reached the limit
	cardsOnly := len(giftsWithinCards(ex.gifts(), 0)) == 0
	rt.deps.Update(character, ex.name+"-exchange", func() bool {
		tokens = bagTokens(character, ex.token)
		if tokens < ex.perGift {
			answer = ex.talk.noToken
			return false
		}
		var rows []enterworld.InventoryRow
		wanted := tokens / ex.perGift
		if ex.oneGift {
			wanted = 1
		}
		cards := rt.exchangeCardRoom(ex, character)
		if cardsOnly {
			wanted = uint32(min(int(wanted), cards))
		}
		if wanted == 0 {
			answer, cardsDone = ex.talk.prompt, true
			return false
		}
		answer, rows, frames, given, rollErr = rt.planExchangeGifts(ex, character, wanted, cards)
		gifts = uint32(len(given))
		if rollErr != nil || gifts == 0 {
			return false
		}
		if ex.credit != nil {
			if rollErr = ex.credit(gifts); rollErr != nil {
				return false
			}
		}
		if ex.token == progression.SoOkChristmasBoxCodename {
			rt.issueGachaCards(character, character.MissionInventory, rows, jewelBoxCardSource)
		}
		cardsDone = rt.countExchangeCards(ex, character, rows)
		if reachedLimit = cardsDone && cards > 0; reachedLimit {
			cardsNow = cards
		}
		character.MissionInventory = rows
		committed = true
		return true
	})
	if rollErr != nil || (!committed && (answer == "" || answer == ex.talk.granted)) {
		return nil, fmt.Errorf("%s exchange could not commit", ex.name)
	}
	if committed && ex.exchanged != nil {
		ex.exchanged(character, gifts)
	}
	kept := uint32(0)
	if committed && ex.banners.giftDone != "" {
		left := tokens - gifts*ex.perGift
		if reachedLimit {
			kept, left = left, 0 // the limit stopped it, not the bag the left line blames
		}
		frames = append(frames, exchangeBanner(rt.giftsBanner(ex, given, left)))
	}
	if cardsDone {
		frames = append(frames, exchangeBanner(ex.cardsBanner(cardsOnly, kept, cardsNow)))
	}
	return append(frames, wire.Frame{Opcode: wire.OpNpcDialog, Payload: wire.EncodeNpcDialogAnswer(answer)}), nil
}

/*
================
Runtime.planExchangeGifts

Rolls up to wanted gifts and plans them as one change, run inside the
caller's door. The first gift keeps the sibling's test against the bag as
it stands; the change itself removes the tokens. It returns the answer
line, the planned rows and frames, and the gifts they hold. cards is
how many Gacha Cards the gifts may still give (rollExchangeGifts).

The whole click is planned at once. Planning after every gift copied the
bag once per gift while the store's write lock was held: a click of 679
Jewel Boxes stopped the live world for 1,052 ms (2026-12-30).
================
*/
func (rt *Runtime) planExchangeGifts(ex *seasonalExchange, character *enterworld.Character, wanted uint32, cards int) (string, []enterworld.InventoryRow, []wire.Frame, []inventory.Item, error) {
	rolled, err := rt.rollExchangeGifts(ex, character, wanted, cards)
	if err != nil {
		return "", nil, nil, nil, err
	}
	if len(rolled) == 0 {
		return ex.talk.bagFull, nil, nil, nil, nil
	}
	gifts := rt.fittingGifts(ex, character, rolled)
	if gifts == 0 {
		return ex.talk.bagFull, nil, nil, nil, nil
	}
	rows, frames, err := rt.planQuestInventoryItems(character, ex.spend(gifts), exchangeGrant(rolled[:gifts]))
	if err != nil {
		// The bag has the room (fittingGifts), so this is a fault to log and not a full bag.
		return "", nil, nil, nil, err
	}
	return ex.talk.granted, rows, frames, rolled[:gifts], nil
}

/*
================
seasonalExchange.spend

The tokens a number of gifts costs, as the bag plan takes them.
================
*/
func (ex *seasonalExchange) spend(gifts int) []inventory.ItemAmount {
	if gifts == 0 {
		return nil
	}
	return []inventory.ItemAmount{{Codename: ex.token, Count: uint32(gifts) * ex.perGift}}
}

/*
================
Runtime.fittingGifts

How many of the rolled gifts fit, stopping at the first that does not,
as handing them over one by one does. The first has to fit beside the
tokens.

Between two emptied token stacks the free room only shrinks, so with the
tokens of the gifts so far gone the reach is found by halving. Then the
next gift is asked with its own tokens gone too, as they may empty a
stack. With room for everything the first question answers it all.
================
*/
func (rt *Runtime) fittingGifts(ex *seasonalExchange, character *enterworld.Character, rolled []inventory.Item) int {
	fits := func(spent, count int) bool {
		return rt.questItemsFit(character, ex.spend(spent), exchangeGrant(rolled[:count]))
	}
	gifts := 0
	for gifts < len(rolled) {
		reach := largestFit(gifts, len(rolled), func(count int) bool { return fits(gifts, count) })
		if reach == 0 {
			return 0
		}
		if reach > gifts {
			gifts = reach
			continue
		}
		if !fits(gifts+1, gifts+1) {
			return gifts
		}
		gifts++
	}
	return gifts
}

/*
================
Runtime.rollExchangeGifts

The gifts of one click in roll order, before the bag is asked. The last
card the account may still have today ends the click, and with none left
the card is not in the roll at all.
================
*/
func (rt *Runtime) rollExchangeGifts(ex *seasonalExchange, character *enterworld.Character, wanted uint32, cards int) ([]inventory.Item, error) {
	pool := rt.giftsForRace(giftsWithinCards(ex.gifts(), cards), character)
	female := enterworld.ResolveCharacterGenderIndex(character) == enterworld.GenderFemale
	rolled := make([]inventory.Item, 0, wanted)
	for range wanted {
		gift, err := rt.rollExchangeGift(pool)
		if err != nil {
			return nil, err
		}
		item, err := rt.exchangeGiftItem(gift, female)
		if err != nil {
			return nil, err
		}
		rolled = append(rolled, item)
		if gift.Codename != gacha.CardCodename {
			continue
		}
		if cards--; cards == 0 {
			break
		}
	}
	return rolled, nil
}

/*
================
largestFit

The largest count from known to all that fits, where known already does
and a count that does not fit is never followed by one that does.
================
*/
func largestFit(known, all int, fits func(count int) bool) int {
	if fits(all) {
		return all
	}
	for all-known > 1 {
		middle := known + (all-known)/2
		if fits(middle) {
			known = middle
			continue
		}
		all = middle
	}
	return known
}

/*
================
Runtime.exchangeGiftItem

The rolled gift as the item it grants: the female row for a woman when
the gift names one, and the gift's fixed magic options (magicoption.txt
codename and degree, through the Alchemy catalog) encoded on it. An
option the catalog lacks refuses: the gift would land without its stats.
================
*/
func (rt *Runtime) exchangeGiftItem(gift progression.HalloweenGift, female bool) (inventory.Item, error) {
	codename := gift.Codename
	if female && gift.FemaleCodename != "" {
		codename = gift.FemaleCodename
	}
	item, err := rt.defaultGrantItem(inventory.ItemAmount{Codename: codename, Count: gift.Count, CharacterBound: gift.CharacterBound})
	if err != nil {
		return inventory.Item{}, err
	}
	for _, option := range gift.MagicOptions {
		if rt.Alchemy == nil {
			return inventory.Item{}, fmt.Errorf("exchange gift %s: no magic option catalog", codename)
		}
		magic, ok := rt.Alchemy.Option(option.Option, int(option.Degree))
		if !ok {
			return inventory.Item{}, fmt.Errorf("exchange gift %s: no magic option %s at degree %d", codename, option.Option, option.Degree)
		}
		item.MagicOptions = append(item.MagicOptions, enterworld.EncodeMagicOption(uint32(magic.ID), option.Value))
	}
	return item, nil
}

/*
================
exchangeGrant

The rolled gifts as one grant list, the same plain codename merged so the
plan fills one stack rather than opening a row per gift. A gift with magic
options is its own row, and so is what a full item count cannot hold.
================
*/
func exchangeGrant(rolled []inventory.Item) []inventory.Item {
	grant := make([]inventory.Item, 0, len(rolled))
	merged := make(map[string]int, len(rolled))
	for _, item := range rolled {
		if len(item.MagicOptions) != 0 {
			grant = append(grant, item)
			continue
		}
		at, known := merged[item.Codename]
		if known && uint32(grant[at].Quantity)+uint32(item.Quantity) <= math.MaxUint16 {
			grant[at].Quantity += item.Quantity
			continue
		}
		merged[item.Codename] = len(grant)
		grant = append(grant, item)
	}
	return grant
}

/*
================
Runtime.exchangePrize

One flat-price sale: the row's stated price in tokens buys the exact
prize the picked row names. Too few tokens answer the no-token line and
the banner names the price and what the bag holds; a prize that cannot
fit the bag as it stands answers the bag-full line; only then do removal
and grant commit together. A sex-bound row for the other sex is never
offered, and asking for one anyway is refused the same as no token.
================
*/
func (rt *Runtime) exchangePrize(ex *seasonalExchange, character *enterworld.Character, npcCodename, service string) ([]wire.Frame, error) {
	if npcCodename != ex.host || !ex.active(rt.Now()) || ex.byName == nil {
		return nil, fmt.Errorf("%s prize sale is not offered at %s", ex.name, npcCodename)
	}
	prize, known := ex.byName(strings.TrimPrefix(service, ex.prefix))
	if !known {
		return nil, fmt.Errorf("%s prize sale names no prize: %s", ex.name, service)
	}
	answer := ""
	committed := false
	banner := ""
	var frames []wire.Frame
	rt.deps.Update(character, ex.name+"-prize", func() bool {
		female := enterworld.ResolveCharacterGenderIndex(character) == enterworld.GenderFemale
		if prize.Helmet && prize.Female != female {
			answer = ex.talk.noToken
			return false
		}
		if held := bagTokens(character, ex.token); held < prize.Price {
			answer = ex.talk.noToken
			banner = fmt.Sprintf(ex.banners.short, prize.Price, held)
			return false
		}
		grant := []inventory.ItemAmount{{Codename: prize.Codename, Count: 1}}
		answer, frames, committed = rt.commitSeasonalExchange(ex, character, prize.Price, grant)
		return committed
	})
	if !committed && (answer == "" || answer == ex.talk.granted) {
		return nil, fmt.Errorf("%s prize sale could not commit", ex.name)
	}
	if committed {
		banner = fmt.Sprintf(ex.banners.saleDone, prize.Price)
	}
	if banner != "" {
		frames = append(frames, exchangeBanner(banner))
	}
	return append(frames, wire.Frame{Opcode: wire.OpNpcDialog, Payload: wire.EncodeNpcDialogAnswer(answer)}), nil
}

/*
================
Runtime.commitSeasonalExchange

The shared commit, run inside the caller's door: the price in tokens
must be in the bag, the grant must fit the bag as it stands (tokens
still in it, as the sibling's refusal precedes any removal), and only
then do removal and grant land together.
================
*/
func (rt *Runtime) commitSeasonalExchange(ex *seasonalExchange, character *enterworld.Character, price uint32, grant []inventory.ItemAmount) (string, []wire.Frame, bool) {
	if bagTokens(character, ex.token) < price {
		return ex.talk.noToken, nil, false
	}
	if _, _, planErr := rt.PlanQuestInventory(character, nil, grant); planErr != nil {
		return ex.talk.bagFull, nil, false
	}
	consume := []inventory.ItemAmount{{Codename: ex.token, Count: price}}
	rows, planned, planErr := rt.PlanQuestInventory(character, consume, grant)
	if planErr != nil {
		return ex.talk.bagFull, nil, false
	}
	character.MissionInventory = rows
	return ex.talk.granted, planned, true
}

/*
================
exchangeBanner

The top banner for one exchange. Port-only, not native: the sibling
event's lines stay in the talk pane; the owner wants the result on screen.
================
*/
func exchangeBanner(text string) wire.Frame {
	return wire.Frame{Opcode: chat.OpChatBroadcast, Payload: chat.EncodeChatNotice(text)}
}

/*
================
Runtime.giftsBanner

The gifts by name, or their number when the names do not fit one notice or
when the bag left tokens over and the line has to say so.
================
*/
func (rt *Runtime) giftsBanner(ex *seasonalExchange, given []inventory.Item, tokensLeft uint32) string {
	if tokensLeft >= ex.perGift {
		return fmt.Sprintf(ex.banners.giftLeft, len(given), tokensLeft)
	}
	named := fmt.Sprintf(exchangeNamedBanner, rt.giftNames(given))
	if len(utf16.Encode([]rune(named))) > noticeMaxUnits {
		return fmt.Sprintf(ex.banners.giftDone, len(given))
	}
	return named
}

/*
================
Runtime.giftNames

The gifts as "2 Trigger Scroll, 1 Speed Scroll", each item once.
================
*/
func (rt *Runtime) giftNames(given []inventory.Item) string {
	names := make([]string, 0, len(given))
	for _, item := range exchangeGrant(given) {
		name, seal := rt.announceItemName(item.Codename)
		names = append(names, fmt.Sprintf("%d %s%s", item.Quantity, name, seal))
	}
	return strings.Join(names, ", ")
}

/*
================
seasonalExchange.cardsBanner

The day's limit is reached: tokens give other gifts, or none at all. kept
is how many tokens the click that reached it left in the bag, now how many
cards that click gave (0: an earlier click reached it). When the day's
others came before, the line counts both: a player who had one card in the
morning read "3 cards" over the two they got.
================
*/
func (ex *seasonalExchange) cardsBanner(cardsOnly bool, kept uint32, now int) string {
	if cardsOnly {
		return fmt.Sprintf(ex.banners.cardsOnly, ex.cardLimit)
	}
	before := ex.cardLimit - now
	split := now > 0 && before > 0
	if split && kept >= ex.perGift {
		return fmt.Sprintf(ex.banners.cardsSplitKept, before, now, ex.cardLimit, kept)
	}
	if split {
		return fmt.Sprintf(ex.banners.cardsSplit, before, now, ex.cardLimit)
	}
	if kept >= ex.perGift {
		return fmt.Sprintf(ex.banners.cardsKept, ex.cardLimit, kept)
	}
	return fmt.Sprintf(ex.banners.cardsDone, ex.cardLimit)
}

/*
================
Runtime.exchangeCardRoom

How many cards the exchange may still give the character's account today.
No limit stands without one, or while SRO_GACHA_EARN_SOURCES is off.
================
*/
func (rt *Runtime) exchangeCardRoom(ex *seasonalExchange, character *enterworld.Character) int {
	if ex.cardLimit == 0 || !rt.GachaEarnSources {
		return math.MaxInt
	}
	return rt.earnCaps.room(accountEarnKey(character, earnCapJewelBoxCards), ex.cardLimit)
}

/*
================
Runtime.countExchangeCards

Counts the cards the planned rows add, inside the door that commits
them, and reports whether the account now has its day's limit.
================
*/
func (rt *Runtime) countExchangeCards(ex *seasonalExchange, character *enterworld.Character, rows []enterworld.InventoryRow) bool {
	if ex.cardLimit == 0 || !rt.GachaEarnSources {
		return false
	}
	key := accountEarnKey(character, earnCapJewelBoxCards)
	rt.earnCaps.add(key, cardsIn(rows)-cardsIn(character.MissionInventory))
	return rt.earnCaps.room(key, ex.cardLimit) == 0
}

/*
================
cardsIn
================
*/
func cardsIn(rows []enterworld.InventoryRow) int {
	cards := 0
	for _, row := range rows {
		if row.Codename == gacha.CardCodename {
			cards += int(row.StackCount)
		}
	}
	return cards
}

/*
================
giftsWithinCards

The gift table, without the Gacha Card once no card is left to give.
================
*/
func giftsWithinCards(gifts []progression.HalloweenGift, cards int) []progression.HalloweenGift {
	if cards > 0 {
		return gifts
	}
	return slices.DeleteFunc(slices.Clone(gifts), func(gift progression.HalloweenGift) bool {
		return gift.Codename == gacha.CardCodename
	})
}

/*
================
Runtime.giftsForRace

The gift table without what the character's race can never wear. The 2005
Santa Gloves and Mufflers are cut for Chinese bodies alone (Country 0, no
European row exists), so a European paid ten snow flakes for an item the
equip check always refuses. The other gifts keep their ratios.
================
*/
func (rt *Runtime) giftsForRace(gifts []progression.HalloweenGift, character *enterworld.Character) []progression.HalloweenGift {
	race := int64(enterworld.NativeCountryByte9C(character))
	refs := rt.deps.ItemReferences()
	return slices.DeleteFunc(slices.Clone(gifts), func(gift progression.HalloweenGift) bool {
		ref, ok := refs.ItemRefByCodename(gift.Codename)
		if !ok || ref == nil || ref.TypeIDs[1] != itemTypeEquipment {
			return false
		}
		return ref.Country != suitAnyCountry && ref.Country != race
	})
}

/*
================
Runtime.rollExchangeGift

The sibling roll: rand/32767 over the gift table's own total weight,
the first row whose running sum is not below the roll, so the sibling
ratios hold exactly on the kept rows. A float sum can end a hair under
the total; the last row then takes the top of the range.
================
*/
func (rt *Runtime) rollExchangeGift(gifts []progression.HalloweenGift) (progression.HalloweenGift, error) {
	if rt.DropRoll == nil || len(gifts) == 0 {
		return progression.HalloweenGift{}, fmt.Errorf("no gift roll source")
	}
	draw, err := rt.DropRoll()
	if err != nil {
		return progression.HalloweenGift{}, err
	}
	total := 0.0
	for _, gift := range gifts {
		total += gift.Weight
	}
	roll := float64(draw&32767) / 32767.0 * total
	sum := 0.0
	for _, gift := range gifts {
		sum += gift.Weight
		if sum >= roll {
			return gift, nil
		}
	}
	return gifts[len(gifts)-1], nil
}

/*
================
bagTokens

Tokens in the bag band of the inventory (the rows an exchange may take).
================
*/
func bagTokens(character *enterworld.Character, token string) uint32 {
	var tokens uint32
	for _, row := range character.MissionInventory {
		if row.Slot >= int64(inventory.EquipmentSlotEnd) && row.Codename == token {
			tokens += uint32(row.StackCount)
		}
	}
	return tokens
}
