/*
===========================================================================

flagwar_loot.go - what Capture the Flag may give

Port-only, not native. A match runs every hour, with AI teammates when few
sign up, so its rewards stay modest and it gives no Seal of Sun: no Gacha Card
of its own, no box or scroll that summons monsters, and no Seal of Sun, worn by
a player or a pet, from a kill inside the arena. The trophies buy buff scrolls and a mount from So-Ok; the
exchange itself is the shared one (seasonal_exchange.go).

===========================================================================
*/
package action

import (
	"slices"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/instance"
)

// FlagWarTrophyExchangeService routes the trophy row through
// NpcQuestHooks.Finish, as SoOkChristmasExchangeService does.
const FlagWarTrophyExchangeService = "CTF_TROPHY:exchange"

// flagWarTrophiesPerGift is one gift's price.
const flagWarTrophiesPerGift = 1

// The exchange's talk rows and banners. Port-only, not native.
const (
	flagWarTrophyTalkPrompt  = "SN_TALK_CTF_TROPHY_PROMPT"
	flagWarTrophyTalkOption  = "SN_TALK_CTF_TROPHY_EXCHANGE"
	flagWarTrophyTalkGranted = "SN_TALK_CTF_TROPHY_GRANTED"
	flagWarTrophyTalkBagFull = "SN_TALK_CTF_TROPHY_FULL"
	flagWarTrophyTalkEmpty   = "SN_TALK_CTF_TROPHY_EMPTY"

	flagWarTrophyDoneBanner = "Exchanged CTF Trophies for %d gift(s)."
	flagWarTrophyLeftBanner = "Received %d gift(s). Your bag is full. %d CTF Trophy item(s) left."
)

// flagWarTrophyGifts are the Jewel Box's scrolls and mount at their weights
// there (progression/sook_christmas.go). The list is its own, so a gift added
// to the box, in code or by SRO_CHRISTMAS_SOOK_GIFTS, never joins it unseen.
var flagWarTrophyGifts = []progression.HalloweenGift{
	{Codename: "ITEM_ETC_E051123_SPEED_UP_SCROLL", Count: 1, Weight: 29},
	{Codename: "ITEM_ETC_E051123_HP500_SCROLL", Count: 1, Weight: 20},
	{Codename: "ITEM_ETC_E051123_MP500_SCROLL", Count: 1, Weight: 20},
	{Codename: "ITEM_ETC_E051123_EVATION_SCROLL", Count: 1, Weight: 12},
	{Codename: "ITEM_ETC_E051123_AGILITY_SCROLL", Count: 1, Weight: 9},
	{Codename: "ITEM_ETC_E051123_HIT_SCROLL", Count: 1, Weight: 5},
	{Codename: "ITEM_COS_C_RUDOLPH", Count: 1, Weight: 2},
}

/*
================
Runtime.flagWarTrophyExchange

Open all year while the switch is on, whatever event runs.
================
*/
func (rt *Runtime) flagWarTrophyExchange() *seasonalExchange {
	return &seasonalExchange{
		name: "ctf-trophy", host: progression.SoOkChristmasHostCodename, token: flagWarTrophyCodename,
		perGift: flagWarTrophiesPerGift, active: func(time.Time) bool { return rt.FlagWar.TrophyExchange },
		gifts: func() []progression.HalloweenGift { return flagWarTrophyGifts }, service: FlagWarTrophyExchangeService,
		talk: exchangeTalk{
			prompt: flagWarTrophyTalkPrompt, option: flagWarTrophyTalkOption, granted: flagWarTrophyTalkGranted,
			bagFull: flagWarTrophyTalkBagFull, noToken: flagWarTrophyTalkEmpty,
		},
		banners: exchangeBanners{giftDone: flagWarTrophyDoneBanner, giftLeft: flagWarTrophyLeftBanner},
	}
}

/*
================
Runtime.FlagWarTrophyTalkOptions
================
*/
func (rt *Runtime) FlagWarTrophyTalkOptions(npcCodename string, c *enterworld.Character) []NpcQuestOption {
	return rt.exchangeTalkOptions(rt.flagWarTrophyExchange(), npcCodename, c)
}

/*
================
Runtime.ExchangeFlagWarTrophies
================
*/
func (rt *Runtime) ExchangeFlagWarTrophies(c *enterworld.Character, npcCodename string) ([]wire.Frame, error) {
	return rt.exchangeTokens(rt.flagWarTrophyExchange(), c, npcCodename)
}

/*
================
Runtime.withoutArenaSuns

A kill's drops less every Seal of Sun when its winner stands in a match. A
pet piece takes its parent's seal but is no equipment, so it is asked apart.
================
*/
func (rt *Runtime) withoutArenaSuns(winner *enterworld.Character, drops []grounditem.Item) []grounditem.Item {
	if instance.ID(domain.CharacterWorldInstance(winner)).Definition() != flagWarWorldDefinition {
		return drops
	}
	return slices.DeleteFunc(drops, func(drop grounditem.Item) bool {
		tier, sealed := rt.sealTierOf(drop)
		return sealed && tier == enterworld.SealSun || companion.SealTier(drop.RefObjID) == companion.SealTierSun
	})
}
