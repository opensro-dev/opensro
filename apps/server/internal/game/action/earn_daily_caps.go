/*
===========================================================================

earn_daily_caps.go - the daily caps on items an activity pays

Port-only, custom (wave 1 "Earn, Don't Buy"; owner 2026-12-11). Honor
has its daily caps (honor/earncaps.go); the items the matches pay had
none, so a main paired with an alt that always loses took a bound
Gacha Card and two rune seals every few minutes. Styria wins pay items three times per character per honor day (04:00 UTC).
The count lives in memory until restart. CTF pays by match result.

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

	styriaWinItemsDailyLimit = 3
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
	nowMs := time.Now().UnixMilli()
	if caps.now != nil {
		nowMs = caps.now()
	}
	dayMs, _ := honor.EarnDayWindow(nowMs)
	caps.mu.Lock()
	defer caps.mu.Unlock()
	if caps.counts == nil || dayMs != caps.dayMs {
		caps.dayMs, caps.counts = dayMs, map[earnCapKey]int{}
	}
	key := earnCapKey{source: source, division: division, name: name}
	if caps.counts[key] >= limit {
		return false
	}
	caps.counts[key]++
	return true
}
