/*
===========================================================================

gacha_earned.go - Gacha Cards earned by play

Port-only, custom (wave 1 "Earn, Don't Buy", slice 6). With
SRO_GACHA_EARN_SOURCES on, a Styria Clash win and a Capture the Flag
capture each pay one Gacha Card. The attendance's accumulated-days cards arrive bound to the
claiming character, and Santa So-Ok's Jewel Box gift pool (the
so_ok_2006 and full Christmas modes, sook_christmas.go) gains a card at
weight 10 beside its nine rows (owner, 2026-12-10). Every card is bound to the character who earned it
(domain.InventoryRow.CharacterBound), so neither a gold farm nor an
alt account can feed draws to a main; the prize such a card draws is
bound too (gacha.go, gacha_exchange.go). The cards ride the operator
grant lane the activities' other rewards use. Off (the default) pays
no card.

===========================================================================
*/
package action

import (
	"os"
	"slices"
	"strings"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/progression"
)

// EnvGachaEarnSources names the switch: "on" pays the earned cards.
const EnvGachaEarnSources = "SRO_GACHA_EARN_SOURCES"

// earnedGachaCardCount is the cards one win, capture or lucky drop pays.
const earnedGachaCardCount = 1

// soOkGachaCardWeight is the card's weight in So-Ok's 2006 gift pool,
// whose nine rows weigh 103 (owner, 2026-12-10: about 9 %).
const soOkGachaCardWeight = 10

/*
================
GachaEarnSourcesFromEnv
================
*/
func GachaEarnSourcesFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvGachaEarnSources))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
earnedGachaCards

The grant of one bound card, or nil while the switch is off.
================
*/
func (rt *Runtime) earnedGachaCards() []inventory.ItemAmount {
	if !rt.GachaEarnSources {
		return nil
	}
	return []inventory.ItemAmount{{Codename: gacha.CardCodename, Count: earnedGachaCardCount, CharacterBound: true}}
}

/*
================
grantEarnedGachaCard

One bound card through the operator grant lane, from a drain that holds
no lane; a refused grant is logged and not retried, as the trophy's.
================
*/
func (rt *Runtime) grantEarnedGachaCard(division, name, source string) {
	cards := rt.earnedGachaCards()
	if len(cards) == 0 {
		return
	}
	if !rt.earnCaps.take(earnCapFlagWarCards, division, name, flagWarCardsDailyLimit) {
		log.WithField("character", name).Infof("%s: earned Gacha Card withheld, the day's %d are paid", source, flagWarCardsDailyLimit)
		return
	}
	if err := rt.grantItemsFrom(division, name, cards, source); err != nil {
		log.WithError(err).WithField("character", name).Warnf("%s: earned Gacha Card grant failed", source)
	}
}

/*
================
bindEarnedGachaCards

A reward list with every Gacha Card in it bound, while the switch is on;
the list itself is never changed (callers may share it).
================
*/
func (rt *Runtime) bindEarnedGachaCards(items []inventory.ItemAmount) []inventory.ItemAmount {
	if !rt.GachaEarnSources {
		return items
	}
	bound := slices.Clone(items)
	for i := range bound {
		bound[i].CharacterBound = bound[i].CharacterBound || bound[i].Codename == gacha.CardCodename
	}
	return bound
}

/*
================
sookChristmasGifts

So-Ok's gift pool, with the bound card while the switch is on.
================
*/
func (rt *Runtime) sookChristmasGifts() []progression.HalloweenGift {
	return SoOkChristmasGifts(rt.SoOkChristmas, rt.GachaEarnSources)
}

/*
================
SoOkChristmasGifts

Santa So-Ok's gift pool: the event's rows, and with cardsOn
(SRO_GACHA_EARN_SOURCES) the bound Gacha Card at its weight. The
catalogue publishes the same pool (events.json).
================
*/
func SoOkChristmasGifts(event progression.SoOkChristmas, cardsOn bool) []progression.HalloweenGift {
	gifts := event.Gifts()
	if !cardsOn {
		return gifts
	}
	card := progression.HalloweenGift{Codename: gacha.CardCodename, Count: earnedGachaCardCount,
		Weight: soOkGachaCardWeight, CharacterBound: true}
	return append(slices.Clone(gifts), card)
}
