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
Jewel Box and trophy exchange cards, held in memory, are seeded at boot from the card history
(SeedJewelBoxCards). Kill and winner trophies use the account total of the
daily counts on its characters, independently of the card switch.

===========================================================================
*/
package action

import (
	"fmt"
	"sync"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
)

// The capped grants and how many each pays a character a day.
const (
	earnCapStyriaWinItems   = "styria-win-items"
	earnCapStyriaOtherItems = "styria-other-items"
	earnCapFlagWarKills     = "flagwar-kills"
	flagWarKillDailyLimit   = 8 // One full opposing team per account.
	earnCapFlagWarWins      = "flagwar-wins"
	flagWarWinDailyLimit    = 8 // As many as kills: hourly matches against AI would pay 24.
	earnCapFlagWarCards     = "flagwar-cards"
	earnCapJewelBoxCards    = "jewel-box-cards"

	// jewelBoxCardSource names the boxes' cards in the card history.
	jewelBoxCardSource = "jewel-box"
	trophyCardSource   = "ctf-trophy"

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
accountEarnKey

The day's count for this source: the account's, or a character's
own when it has no account id.
================
*/
func accountEarnKey(character *enterworld.Character, source string) earnCapKey {
	if character.AccountID == "" {
		return earnCapKey{source: source, name: character.Name}
	}
	return earnCapKey{source: source, name: character.AccountID}
}

/*
================
earnLimit

A match reward's daily limit: up to want payments of the grants, while the
day allows them. The day is the character's, or with perAccount the whole
account's. The zero value has no limit and pays once.
================
*/
type earnLimit struct {
	source       string
	want, perDay int
	perAccount   bool
}

/*
================
flagWarKillLimit
================
*/
func flagWarKillLimit() earnLimit {
	return earnLimit{source: earnCapFlagWarKills, want: 1, perDay: flagWarKillDailyLimit, perAccount: true}
}

/*
================
FlagWarSettings.winLimit

A trophy the exchange turns into a gift is worth farming, so its winners
have a limit. Without the exchange the native trophy has none.
================
*/
func (s FlagWarSettings) winLimit() earnLimit {
	if !s.TrophyExchange {
		return earnLimit{}
	}
	return earnLimit{source: earnCapFlagWarWins, want: 1, perDay: flagWarWinDailyLimit, perAccount: true}
}

/*
================
earnDailyCaps.reserveOne

Two divisions can pay the same account concurrently. Reserve under the
counter lock, then release the lock before entering the store. A failed
grant returns its place only if the same honor day is still running.
================
*/
func (caps *earnDailyCaps) reserveOne(c *enterworld.Character, limit earnLimit) (int, func(), func()) {
	key := accountEarnKey(c, limit.source)
	caps.mu.Lock()
	defer caps.mu.Unlock()
	caps.turnDayLocked()
	if caps.counts[key] >= limit.perDay {
		return 0, nil, nil
	}
	day := caps.dayMs
	caps.counts[key]++
	counted := false
	return 1, func() {
			c.CountDaily(limit.source, day, 1)
			counted = true
		}, func() {
			if counted {
				return
			}
			caps.mu.Lock()
			defer caps.mu.Unlock()
			if caps.dayMs == day {
				caps.counts[key]--
			}
		}
}

/*
================
Runtime.withinDay

How many payments a limit still allows a character, and the change that
counts them. The caller runs it in the commit that grants or keeps the
reward, and defers finish to release any unused reservation. Division lock held.
================
*/
func (rt *Runtime) withinDay(c *enterworld.Character, limit earnLimit) (payments int, count, finish func()) {
	if limit.perAccount {
		return rt.earnCaps.reserveOne(c, limit)
	}
	if limit.source == "" {
		return 1, func() {}, nil
	}
	dayMs := rt.earnCaps.dayStart()
	payments = max(0, min(limit.want, limit.perDay-c.DailyCount(limit.source, dayMs)))
	return payments, func() { c.CountDaily(limit.source, dayMs, payments) }, nil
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

Reads what Jewel Boxes and CTF trophies already gave each account this honor day.
Called once at boot, before any player can exchange; issued is the
store's card history (store.GachaIssuedByAccount).
================
*/
func (rt *Runtime) SeedJewelBoxCards(issued func(source string, sinceMs int64) (map[string]int, error)) error {
	if !rt.GachaEarnSources {
		return nil
	}
	dayMs := rt.earnCaps.dayStart()
	accounts := map[string]int{}
	for _, source := range []string{jewelBoxCardSource, trophyCardSource} {
		counts, err := issued(source, dayMs)
		if err != nil {
			return fmt.Errorf("seed the %s card limit: %w", source, err)
		}
		for id, n := range counts {
			accounts[id] += n
		}
	}
	rt.earnCaps.seed(dayMs, earnCapJewelBoxCards, accounts)
	return nil
}

/*
================
Runtime.SeedFlagWarTrophies

Restore the account totals once at boot, before matches start.
================
*/
func (rt *Runtime) SeedFlagWarTrophies(earned func(string, int64) map[string]int) {
	day := rt.earnCaps.dayStart()
	for _, source := range []string{earnCapFlagWarKills, earnCapFlagWarWins} {
		rt.earnCaps.seed(day, source, earned(source, day))
	}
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
