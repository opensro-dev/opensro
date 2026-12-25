/*
===========================================================================

earn_daily_caps.go - the daily caps on items an activity pays

Port-only, custom (wave 1 "Earn, Don't Buy"; owner 2026-12-11). Honor
has its daily caps (honor/earncaps.go); the items the matches pay had
none, so a main paired with an alt that always loses took a bound
Gacha Card and two rune seals every few minutes. Each capped grant now
counts per character and source on the honor day (04:00 to 04:00 UTC,
honor.EarnDayWindow): a Styria win's items pay three times a day, and a
Capture the Flag capture's card three times a day. Santa So-Ok's Jewel
Boxes pay an account three cards a day, whatever number of boxes and
characters it brings (owner 2026-12-24: boxes made 63 % of all cards).
All three caps ride SRO_GACHA_EARN_SOURCES, the wave's match rewards. The
scroll of a Styria draw or loss is capped three times a day in every
setting (owner 2026-12-25).

A restart opens no new allowance: the match caps are counted on the
character's record (domain/character_dailyearned.go), and the account's
Jewel Box cards, held in memory, are seeded at boot from the card history
(SeedJewelBoxCards).

===========================================================================
*/
package action

import (
	"fmt"
	"sync"
	"time"

	"opensro.online/server/internal/game/honor"
)

// The capped grants and how many each pays a character a day.
const (
	earnCapStyriaWinItems   = "styria-win-items"
	earnCapStyriaOtherItems = "styria-other-items"
	earnCapFlagWarCards     = "flagwar-cards"
	earnCapJewelBoxCards    = "jewel-box-cards"

	// jewelBoxCardSource names the boxes' cards in the card history.
	jewelBoxCardSource = "jewel-box"

	styriaWinItemsDailyLimit = 3
	// StyriaOtherItemsDailyLimit is the drawn and lost matches' (the rules row names it).
	StyriaOtherItemsDailyLimit = 3
	flagWarCardsDailyLimit     = 3
	// jewelBoxCardsDailyLimit is an account's, on every division.
	jewelBoxCardsDailyLimit = 3
)

/*
================
earnDailyCaps

The day's grants per source and account; the zero value is ready.
================
*/
type earnDailyCaps struct {
	mu     sync.Mutex
	dayMs  int64
	counts map[earnCapKey]int
	now    func() int64 // tests set it; nil reads the wall clock
}

/*
================
earnCapKey
================
*/
type earnCapKey struct {
	source, name string
}

/*
================
Runtime.takeEarned

Counts up to want of a match's grants on the character's own record and
answers how many the honor day still allows. Called with no lane held.
================
*/
func (rt *Runtime) takeEarned(division, name, source string, want, limit int) int {
	unlock := rt.lockDivision(division)
	defer unlock()
	c := rt.findCharacter(division, name)
	if c == nil {
		return 0
	}
	taken, dayMs := 0, rt.earnCaps.dayStart()
	saved := rt.deps.Update(c, "earn-daily", func() bool {
		taken = c.TakeDaily(source, dayMs, want, limit)
		return taken > 0
	})
	if !saved {
		return 0
	}
	return taken
}

/*
================
earnDailyCaps.room

How many of the day's limit are left, counting none.
================
*/
func (caps *earnDailyCaps) room(key earnCapKey, limit int) int {
	caps.mu.Lock()
	defer caps.mu.Unlock()
	caps.turnDayLocked()
	return max(limit-caps.counts[key], 0)
}

/*
================
earnDailyCaps.add

Counts n committed grants.
================
*/
func (caps *earnDailyCaps) add(key earnCapKey, n int) {
	caps.mu.Lock()
	defer caps.mu.Unlock()
	caps.turnDayLocked()
	caps.counts[key] += n
}

/*
================
earnDailyCaps.dayStart

The moment the running honor day began.
================
*/
func (caps *earnDailyCaps) dayStart() int64 {
	caps.mu.Lock()
	defer caps.mu.Unlock()
	caps.turnDayLocked()
	return caps.dayMs
}

/*
================
Runtime.SeedJewelBoxCards

Reads what the Jewel Boxes already gave each account this honor day.
Called once at boot, before any player can exchange; issued is the
store's card history (store.GachaIssuedByAccount).
================
*/
func (rt *Runtime) SeedJewelBoxCards(issued func(source string, sinceMs int64) (map[string]int, error)) error {
	if !rt.GachaEarnSources {
		return nil
	}
	dayMs := rt.earnCaps.dayStart()
	accounts, err := issued(jewelBoxCardSource, dayMs)
	if err != nil {
		return fmt.Errorf("seed the Jewel Box card limit: %w", err)
	}
	rt.earnCaps.seed(dayMs, earnCapJewelBoxCards, accounts)
	return nil
}

/*
================
earnDailyCaps.seed

Sets one source's counts of the honor day that began at dayMs. A boot
that crossed 04:00 UTC since reading them drops them: they are
yesterday's, and the new day starts at none.
================
*/
func (caps *earnDailyCaps) seed(dayMs int64, source string, counts map[string]int) {
	caps.mu.Lock()
	defer caps.mu.Unlock()
	caps.turnDayLocked()
	if caps.dayMs != dayMs {
		return
	}
	for name, count := range counts {
		caps.counts[earnCapKey{source: source, name: name}] = count
	}
}

/*
================
earnDailyCaps.turnDayLocked

A new honor day starts every count again.
================
*/
func (caps *earnDailyCaps) turnDayLocked() {
	nowMs := time.Now().UnixMilli()
	if caps.now != nil {
		nowMs = caps.now()
	}
	dayMs, _ := honor.EarnDayWindow(nowMs)
	if caps.counts == nil || dayMs != caps.dayMs {
		caps.dayMs, caps.counts = dayMs, map[earnCapKey]int{}
	}
}
