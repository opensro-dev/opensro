/*
===========================================================================

gacha_earned.go - Gacha Cards earned by play

Port-only, custom (wave 1 "Earn, Don't Buy", slice 6). With
SRO_GACHA_EARN_SOURCES on, a Styria Clash win and a Capture the Flag
capture each pay one Gacha Card, and a unique kill rolls one at 5% as
a third lucky drop beside the Devil's Spirit and Sabakun's jewel
(nasrun_drops.go, so it follows SRO_NASRUN_UNIQUE_DROPS' roster and
band), attendance's accumulated-days cards arrive bound to the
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
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/game/progression"
)

// EnvGachaEarnSources names the switch: "on" pays the earned cards.
const EnvGachaEarnSources = "SRO_GACHA_EARN_SOURCES"

// earnedGachaCardCount is the cards one win, capture or lucky drop pays.
const earnedGachaCardCount = 1

// luckyGachaCardBps is the unique kill's card odds in basis points of
// nasrun.DropBps (5 %, the spec's drop table).
const luckyGachaCardBps = 500

// luckyGachaCardNotice is the win notice, in the lucky drops' voice.
const luckyGachaCardNotice = "Lucky drop: a Gacha Card is in your bag."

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
luckyGachaCard

The unique kill's card roll for one contributor: nil while the switch is
off (no draw is taken, so the other lucky drops roll as before) or when
the roll misses.
================
*/
func (rt *Runtime) luckyGachaCard(roll dropRoller) []inventory.ItemAmount {
	if !rt.GachaEarnSources {
		return nil
	}
	if roll.Float() >= float64(luckyGachaCardBps)/float64(nasrun.DropBps) {
		return nil
	}
	return rt.earnedGachaCards()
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
	if err := rt.OperatorGrantItems(division, name, cards); err != nil {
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
