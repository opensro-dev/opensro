/*
===========================================================================

christmas_weekly.go - the winter event's gift of the week

Port-only, not native (owner, 2026-11-27): on top of So-ok's winter gift
table (christmas_loot.go), each week of the event's window adds one gift
of its own at a fixed share of the exchanges, behind
SRO_CHRISTMAS_WEEKLY_GIFTS (off by default: the table alone). Week one
starts at the window's start and every week lasts seven days, in UTC:

	week 1  Gold Dragon Flag with STR +3 and INT +3          1% of the gifts
	week 2  Devil's Spirit magic stone                       0.75%
	week 3  Alchemy Lucky Potion (+5% reinforce, 30 min)     0.5%

A week past the table adds nothing. The share is exact: the gift of the
week takes its percent of the rolls and the table keeps its own ratios
over the rest (GiftsAt).

===========================================================================
*/
package progression

import "time"

// EnvChristmasWeeklyGifts turns the gift of the week on ("on", "1",
// "true"). Off, So-ok rolls the winter table alone.
const EnvChristmasWeeklyGifts = "SRO_CHRISTMAS_WEEKLY_GIFTS"

// christmasWeekLength is one week of the event's window.
const christmasWeekLength = 7 * 24 * time.Hour

// The avatar flag options magicoptionassign.txt gives TID 3/1/13/4
// (MATTR_STR_AVATAR, MATTR_INT_AVATAR, degree 1): the Gold Dragon Flag's
// fixed STR and INT.
const (
	christmasFlagStrengthOption  = "MATTR_STR_AVATAR"
	christmasFlagIntellectOption = "MATTR_INT_AVATAR"
	christmasFlagOptionDegree    = 1
	christmasFlagStatBonus       = 3
)

/*
================
ChristmasWeeklyGift

One week's gift and the percent of the exchanges it takes.
================
*/
type ChristmasWeeklyGift struct {
	Gift    HalloweenGift
	Percent float64
}

// christmasWeeklyGifts is the owner's schedule, week one first (rates
// lowered on 2026-11-28 after the in-game test: one flag per character
// is enough, and the stone's 50 % success already halves its yield).
var christmasWeeklyGifts = []ChristmasWeeklyGift{
	{Gift: HalloweenGift{
		Codename: "ITEM_ETC_E060529_GOLDDRAGONFLAG_M", FemaleCodename: "ITEM_ETC_E060529_GOLDDRAGONFLAG_F", Count: 1,
		MagicOptions: []GiftMagicOption{
			{Option: christmasFlagStrengthOption, Degree: christmasFlagOptionDegree, Value: christmasFlagStatBonus},
			{Option: christmasFlagIntellectOption, Degree: christmasFlagOptionDegree, Value: christmasFlagStatBonus},
		},
	}, Percent: 1},
	{Gift: HalloweenGift{Codename: ChristmasSpiritStoneCodename, Count: 1}, Percent: 0.75},
	{Gift: HalloweenGift{Codename: ChristmasLuckPotionCodename, Count: 1}, Percent: 0.5},
}

/*
================
ChristmasWeeklyGifts

The owner's schedule, week one first.
================
*/
func ChristmasWeeklyGifts() []ChristmasWeeklyGift { return christmasWeeklyGifts }

/*
================
ChristmasEvent.WeeklyOn

Whether SRO_CHRISTMAS_WEEKLY_GIFTS is on.
================
*/
func (e ChristmasEvent) WeeklyOn() bool { return e.weekly }

/*
================
ChristmasEvent.WeekAt

The event week now falls in, from 1 at the window's start; 0 outside a
valid window.
================
*/
func (e ChristmasEvent) WeekAt(now time.Time) int {
	start, end, valid := e.Window()
	if !valid || now.Before(start) || !now.Before(end) {
		return 0
	}
	return int(now.Sub(start)/christmasWeekLength) + 1
}

/*
================
ChristmasEvent.WeekWindow

Week n's span (n from 1): seven days from the window's start plus n-1
weeks, cut at the window's end. False outside a valid window or past it.
================
*/
func (e ChristmasEvent) WeekWindow(week int) (time.Time, time.Time, bool) {
	start, end, valid := e.Window()
	if !valid || week < 1 {
		return time.Time{}, time.Time{}, false
	}
	from := start.Add(time.Duration(week-1) * christmasWeekLength)
	if !from.Before(end) {
		return time.Time{}, time.Time{}, false
	}
	to := from.Add(christmasWeekLength)
	if to.After(end) {
		to = end
	}
	return from, to, true
}

/*
================
ChristmasEvent.WeeklyGiftAt

The gift of the week now, when the switch is on and the schedule has a
row for the week.
================
*/
func (e ChristmasEvent) WeeklyGiftAt(now time.Time) (ChristmasWeeklyGift, bool) {
	week := e.WeekAt(now)
	schedule := e.WeeklyGifts()
	if !e.weekly || week < 1 || week > len(schedule) {
		return ChristmasWeeklyGift{}, false
	}
	return schedule[week-1], true
}

/*
================
ChristmasEvent.WeeklyGifts

The schedule this boot keeps (WithWeeklyGifts), the owner's by default.
A row the boot check emptied stays in place, so the weeks keep their
order.
================
*/
func (e ChristmasEvent) WeeklyGifts() []ChristmasWeeklyGift {
	if e.weeklyGifts == nil {
		return christmasWeeklyGifts
	}
	return e.weeklyGifts
}

/*
================
ChristmasEvent.WithWeeklyGifts
================
*/
func (e ChristmasEvent) WithWeeklyGifts(schedule []ChristmasWeeklyGift) ChristmasEvent {
	e.weeklyGifts = schedule
	return e
}

/*
================
ChristmasEvent.GiftsAt

The table So-ok rolls now: the winter table, plus the gift of the week
at a weight that makes its share exactly its percent, w = T * p / (100 - p)
over the table's total T.
================
*/
func (e ChristmasEvent) GiftsAt(now time.Time) []HalloweenGift {
	gifts := e.Gifts()
	weekly, ok := e.WeeklyGiftAt(now)
	if !ok || weekly.Gift.Codename == "" || weekly.Percent <= 0 || weekly.Percent >= 100 {
		return gifts
	}
	total := 0.0
	for _, gift := range gifts {
		total += gift.Weight
	}
	gift := weekly.Gift
	gift.Weight = total * weekly.Percent / (100 - weekly.Percent)
	return append(append([]HalloweenGift(nil), gifts...), gift)
}
