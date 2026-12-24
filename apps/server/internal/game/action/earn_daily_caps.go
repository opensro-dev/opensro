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
The counts are held in memory: a restart begins them again. All three
caps ride SRO_GACHA_EARN_SOURCES, the wave's match rewards.

===========================================================================
*/
package action

import (
	"sync"
	"time"

	"opensro.online/server/internal/game/honor"
)

// The capped grants and how many each pays a character a day.
const (
	earnCapStyriaWinItems = "styria-win-items"
	earnCapFlagWarCards   = "flagwar-cards"
	earnCapJewelBoxCards  = "jewel-box-cards"

	styriaWinItemsDailyLimit = 3
	flagWarCardsDailyLimit   = 3
	// jewelBoxCardsDailyLimit is an account's, on every division.
	jewelBoxCardsDailyLimit = 3
)

/*
================
earnDailyCaps

The day's grants per source and character; the zero value is ready.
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
	source, division, name string
}

/*
================
earnDailyCaps.take

Counts one grant and says whether it is inside the day's limit; a new
honor day starts every count again.
================
*/
func (caps *earnDailyCaps) take(source, division, name string, limit int) bool {
	caps.mu.Lock()
	defer caps.mu.Unlock()
	caps.turnDayLocked()
	key := earnCapKey{source: source, division: division, name: name}
	if caps.counts[key] >= limit {
		return false
	}
	caps.counts[key]++
	return true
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
