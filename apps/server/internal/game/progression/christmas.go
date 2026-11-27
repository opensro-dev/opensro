/*
===========================================================================

christmas.go - the Christmas event's switch and window

Port-only, not native: the v1.150 client carries the Christmas event's
client side (event group 1: "Event has started.", the stolen-socks event
in the Japanese row, with its snow), and the later client's Christmas
town decoration (world layer 7), but no server that runs the event. The
shard runs it behind SRO_CHRISTMAS_EVENT inside its UTC window
(seasonal_event.go); off, or without a valid window, nothing of it
exists, and the snow flakes it handed out leave at each character's
next world entry (SnowflakesExpireAt). Its Server Missions are
winter_missions.go's.

===========================================================================
*/
package progression

import (
	"os"
	"time"
)

// EnvChristmasEvent turns the event on ("on", "1", "true"); the window
// comes from EnvChristmasEventWindow. Off is the shipped game.
const EnvChristmasEvent = "SRO_CHRISTMAS_EVENT"

// EnvChristmasEventWindow is the event's UTC window, "START/END" in
// RFC3339 (for example 2026-12-20T00:00:00Z/2027-01-03T00:00:00Z).
const EnvChristmasEventWindow = "SRO_CHRISTMAS_EVENT_WINDOW"

/*
================
ChristmasEvent

The Christmas event's switch, window and So-ok's gift table. The zero
value is off and windowless: the native game.
================
*/
type ChristmasEvent struct {
	SeasonalEvent
	// gifts is the table So-ok rolls; nil is the default (christmasGifts).
	gifts []HalloweenGift
	// weekly is SRO_CHRISTMAS_WEEKLY_GIFTS; weeklyGifts the schedule the
	// boot check kept, nil for the default (christmas_weekly.go).
	weekly      bool
	weeklyGifts []ChristmasWeeklyGift
}

/*
================
ChristmasEventFromEnv

The winter event runs only in its own mode: SRO_CHRISTMAS_EVENT_MODE
unset or "winter", the posture every shard had before the mode existed.
In any other mode it is off, so two Christmas events never share a window
(christmas_mode.go).
================
*/
func ChristmasEventFromEnv() ChristmasEvent {
	event := seasonalEventFromEnv(EnvChristmasEvent, EnvChristmasEventWindow)
	if ChristmasModeFromEnv() != ChristmasModeWinter {
		event.enabled = false
	}
	return ChristmasEvent{SeasonalEvent: event, weekly: switchOn(os.Getenv(EnvChristmasWeeklyGifts))}
}

/*
================
ChristmasEvent.SnowflakesExpireAt

Whether the snow flakes leave at a world entry now: whenever the event
does not run (switched off, without a valid window, or outside it), as the
native flakes were rental items that lapsed with their event
(refrentitem RENT_ITEM_ETC_E091216_SNOWFLAKE).
================
*/
func (e ChristmasEvent) SnowflakesExpireAt(now time.Time) bool {
	return !e.ActiveAt(now)
}

/*
================
ChristmasEvent.Gifts

The gift table So-ok rolls for ten snow flakes: the default table unless
the boot check kept a part of it (WithGifts).
================
*/
func (e ChristmasEvent) Gifts() []HalloweenGift {
	if len(e.gifts) == 0 {
		return christmasGifts
	}
	return e.gifts
}

/*
================
ChristmasEvent.WithGifts

The same event with its gift table replaced: the boot check leaves out
the gifts the item data does not hold (a data build without the later
balloons), so a roll never lands on an item the grant refuses.
================
*/
func (e ChristmasEvent) WithGifts(gifts []HalloweenGift) ChristmasEvent {
	e.gifts = gifts
	return e
}
