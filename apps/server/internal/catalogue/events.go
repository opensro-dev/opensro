/*
===========================================================================

events.go - C5 events.json: the timed events the shard runs

An event is published while the shard runs it: the entry carries the
configured window and the event's terms, and no state of the export
instant, so one export stays correct before, during and after the
window — a page decides for itself whether the event is running at
the moment it renders. Nothing is published while the event is off or
has no usable window. The rows come from the same progression readers
the GameWorld runs (halloween.go), so the page cannot promise a rate
the server does not pay.

===========================================================================
*/
package catalogue

import (
	"time"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/progression"
)

// exchangeHost is the NPC both seasonal exchanges run at
// (NPC_CH_EVENT_KISAENG1, action.halloweenSoOkCodename and
// progression.SoOkChristmasHostCodename).
const exchangeHost = "So-Ok"

/*
================
EventDrop

One kill's event drop: the item and its per-kill chance in percent. It
rolls on an ordinary monster's kill (no unique), outside the shard's
drop rates and the drop cap.
================
*/
type EventDrop struct {
	ItemID uint32 `json:"itemId"`
	// Codename is the drop's item codename, for a reader without the
	// items table.
	Codename string `json:"codename"`
	// ChancePercent is the per-kill chance in percent (5 is 5%).
	ChancePercent float64 `json:"chancePercent"`
	// LevelGap says the drop passes the level-gap admission like any
	// ordinary drop (a hunter far above the monster loots nothing).
	LevelGap bool `json:"levelGap,omitempty" doc:"The drop passes the native level-gap admission like an ordinary drop, so a hunter far above the monster loots nothing. Absent: every eligible kill rolls it."`
	// DailyCap is how many of the item one account may mint per day
	// (0: no cap). The day resets at 04:00 UTC.
	DailyCap int `json:"dailyCap,omitempty" doc:"How many of the item one account may get per day from these kills; the day resets at 04:00 UTC. Absent: no cap."`
}

/*
================
EventGift

One exchange row: the item, how many of it a gift pays, its weight on the
exchange's roll, and the boxes one gift costs.
================
*/
type EventGift struct {
	ItemID uint32 `json:"itemId"`
	// Codename is the gift's item codename, for a reader without the
	// items table.
	Codename string `json:"codename"`
	// Count is how many of the item one gift pays.
	Count uint32 `json:"count"`
	// Weight is the row's weight on the exchange roll's scale; a flat-price
	// row carries no weight.
	Weight float64 `json:"weight,omitempty"`
	// BoxPrice is how many event boxes the row costs (0: a rolled gift).
	BoxPrice int `json:"boxPrice,omitempty"`
	// AltItemID is the female character's item where the gift has one.
	AltItemID uint32 `json:"altItemId,omitempty" doc:"The item a female character gets instead, where the gift has a female variant."`
}

/*
================
EventExchange

How an event's gifts are bought: an NPC trades perGift tokens for one
rolled gift (seasonalExchange).
================
*/
type EventExchange struct {
	Host          string `json:"host" doc:"The NPC's name."`
	TokenItemID   uint32 `json:"tokenItemId"`
	TokenCodename string `json:"tokenCodename"`
	PerGift       int    `json:"perGift" doc:"Tokens one rolled gift costs."`
}

/*
================
EventWeeklyGift

A gift one week of the event adds to the exchange at a fixed share of
the rolls; the rows' own weights keep their ratios over the rest.
================
*/
type EventWeeklyGift struct {
	ItemID    uint32  `json:"itemId"`
	AltItemID uint32  `json:"altItemId,omitempty"`
	Codename  string  `json:"codename"`
	Count     uint32  `json:"count"`
	Percent   float64 `json:"percent" doc:"Share of the week's rolled gifts, in percent."`
	StartsAt  string  `json:"startsAt"`
	EndsAt    string  `json:"endsAt"`
}

/*
================
EventRow

One timed event the shard runs.
================
*/
type EventRow struct {
	// ID is the event's stable catalogue key.
	ID string `json:"id"`
	// Name is the event's display name.
	Name string `json:"name"`
	// StartsAt is the window's start (UTC, RFC3339); the event runs from
	// here up to EndsAt.
	StartsAt string `json:"startsAt"`
	// EndsAt is the window's end (UTC, RFC3339); the event does not run
	// at or after here.
	EndsAt string `json:"endsAt"`
	// Drops are the event's per-kill drops.
	Drops []EventDrop `json:"drops,omitempty"`
	// Gifts are the exchange's rolled rows.
	Gifts []EventGift `json:"gifts,omitempty"`
	// Prizes are the exchange's flat-price rows.
	Prizes []EventGift `json:"prizes,omitempty"`
	// Exchange is how the gifts are bought, where the event has gifts.
	Exchange *EventExchange `json:"exchange,omitempty"`
	// WeeklyGifts are the gifts of the week (SRO_CHRISTMAS_WEEKLY_GIFTS).
	WeeklyGifts []EventWeeklyGift `json:"weeklyGifts,omitempty"`
}

/*
================
EventsFile
================
*/
type EventsFile struct {
	Header
	Events []EventRow `json:"events"`
}

/*
================
BuildEvents

Every timed event the shard runs, in id order. An event switched off, or
on without a usable window, contributes no row: nothing is shown for an
event that cannot run. The export instant is not an input: a reader
compares the published window with its own clock.
================
*/
func BuildEvents(header Header, itemID func(string) uint32) EventsFile {
	file := EventsFile{Header: header, Events: []EventRow{}}
	for _, event := range []*EventRow{christmasEventRow(itemID), halloweenEventRow(itemID), winterEventRow(itemID)} {
		if event != nil {
			file.Events = append(file.Events, *event)
		}
	}
	return file
}

/*
================
halloweenEventRow

The Halloween Day event's row, or nil while the shard does not run it.
The box is a per-kill drop on ordinary kills (a Gourd kill always pays
its box); the exchange pays one weighted roll per box and sells its
flat-price tier (the helmets, then the Elixir recipes) at a box price
each.
================
*/
func halloweenEventRow(itemID func(string) uint32) *EventRow {
	event := progression.HalloweenEventFromEnv()
	if !event.Enabled() || !event.WindowValid() {
		return nil
	}
	startsAt, endsAt, valid := event.Window()
	if !valid {
		return nil
	}
	row := EventRow{ID: eventHalloween, Name: "Halloween Day",
		StartsAt: startsAt.Format(time.RFC3339), EndsAt: endsAt.Format(time.RFC3339)}
	if boxID := itemID(progression.HalloweenBoxCodename); boxID != 0 {
		row.Drops = []EventDrop{{ItemID: boxID, Codename: progression.HalloweenBoxCodename,
			ChancePercent: float64(progression.HalloweenBoxDropChancePercent),
			DailyCap:      progression.HalloweenBoxDailyCap}}
	}
	for _, gift := range progression.HalloweenGifts() {
		id := itemID(gift.Codename)
		if id == 0 {
			continue
		}
		row.Gifts = append(row.Gifts, EventGift{ItemID: id, Codename: gift.Codename,
			Count: gift.Count, Weight: gift.Weight, AltItemID: itemID(gift.FemaleCodename)})
	}
	for _, prize := range progression.HalloweenPrizes() {
		id := itemID(prize.Codename)
		if id == 0 {
			continue
		}
		row.Prizes = append(row.Prizes, EventGift{ItemID: id, Codename: prize.Codename,
			Count: 1, BoxPrice: int(prize.Price)})
	}
	row.Exchange = exchangeOf(progression.HalloweenBoxCodename, progression.HalloweenBoxesPerGift, itemID)
	return &row
}

/*
================
christmasEventRow

The Christmas event's So-Ok row (So-Ok's Christmas Gift, the so_ok_2006
and full modes), or nil while the shard does not run it. An ordinary
monster's kill may leave one Jewel Box past the level gap
(sookChristmasBoxDrop); Santa So-Ok trades one box for one rolled gift,
the earned Gacha Card among them while SRO_GACHA_EARN_SOURCES runs.
================
*/
func christmasEventRow(itemID func(string) uint32) *EventRow {
	event := progression.SoOkChristmasFromEnv()
	if !event.Enabled() || !event.WindowValid() || event.ConfigErr() != nil {
		return nil
	}
	startsAt, endsAt, valid := event.Window()
	if !valid {
		return nil
	}
	row := EventRow{ID: eventSoOkChristmas, Name: "So-Ok's Christmas Gift",
		StartsAt: startsAt.Format(time.RFC3339), EndsAt: endsAt.Format(time.RFC3339)}
	if boxID := itemID(progression.SoOkChristmasBoxCodename); boxID != 0 {
		row.Drops = []EventDrop{{ItemID: boxID, Codename: progression.SoOkChristmasBoxCodename,
			ChancePercent: event.BoxChancePercent(), LevelGap: true}}
	}
	for _, gift := range action.SoOkChristmasGifts(event, action.GachaEarnSourcesFromEnv()) {
		id := itemID(gift.Codename)
		if id == 0 {
			continue
		}
		row.Gifts = append(row.Gifts, EventGift{ItemID: id, Codename: gift.Codename, Count: gift.Count, Weight: gift.Weight,
			AltItemID: itemID(gift.FemaleCodename)})
	}
	row.Exchange = exchangeOf(progression.SoOkChristmasBoxCodename, progression.SoOkChristmasBoxesPerGift, itemID)
	return &row
}

/*
================
winterEventRow

The winter event's row (the winter and full modes), or nil while the
shard does not run it: its monsters (eventmonsters.go) name it, so a
page can say when the Snow Slaves, White Knights and Princesses stand.
Its drops are those monsters' own (monsters.json extras).
================
*/
func winterEventRow(itemID func(string) uint32) *EventRow {
	event := progression.ChristmasEventFromEnv()
	if !event.Enabled() || !event.WindowValid() {
		return nil
	}
	startsAt, endsAt, valid := event.Window()
	if !valid {
		return nil
	}
	row := EventRow{ID: eventWinter, Name: "Winter event", StartsAt: startsAt.Format(time.RFC3339), EndsAt: endsAt.Format(time.RFC3339)}
	for _, gift := range event.Gifts() {
		if id := itemID(gift.Codename); id != 0 {
			row.Gifts = append(row.Gifts, EventGift{ItemID: id, Codename: gift.Codename, Count: gift.Count, Weight: gift.Weight,
				AltItemID: itemID(gift.FemaleCodename)})
		}
	}
	row.Exchange = exchangeOf(progression.ChristmasSnowflakeCodename, progression.ChristmasSnowflakesPerGift, itemID)
	if event.WeeklyOn() {
		row.WeeklyGifts = weeklyGifts(event, itemID)
	}
	return &row
}

/*
================
weeklyGifts

The gift of each week the window holds. A row the item data lacks is
left out, as the exchange's boot check leaves it out (its week adds
nothing).
================
*/
func weeklyGifts(event progression.ChristmasEvent, itemID func(string) uint32) []EventWeeklyGift {
	var out []EventWeeklyGift
	for i, weekly := range event.WeeklyGifts() {
		from, to, ok := event.WeekWindow(i + 1)
		id := itemID(weekly.Gift.Codename)
		if !ok || id == 0 || weekly.Percent <= 0 || weekly.Percent >= percentScale {
			continue
		}
		out = append(out, EventWeeklyGift{ItemID: id, AltItemID: itemID(weekly.Gift.FemaleCodename), Codename: weekly.Gift.Codename,
			Count: weekly.Gift.Count, Percent: weekly.Percent, StartsAt: from.Format(time.RFC3339), EndsAt: to.Format(time.RFC3339)})
	}
	return out
}

/*
================
exchangeOf

The exchange So-Ok runs for a token (both seasonal exchanges are hers:
NPC_CH_EVENT_KISAENG1), or nil when the item data lacks the token.
================
*/
func exchangeOf(token string, perGift int, itemID func(string) uint32) *EventExchange {
	id := itemID(token)
	if id == 0 {
		return nil
	}
	return &EventExchange{Host: exchangeHost, TokenItemID: id, TokenCodename: token, PerGift: perGift}
}
