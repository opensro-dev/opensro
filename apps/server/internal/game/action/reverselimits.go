/*
===========================================================================

reverselimits.go - the reverse return's waits and its use counts

Port-only, custom. The original reverse return has no reuse time and works
in battle: a player about to die, or one scouting Uniques, jumps as often
as the scrolls last. With SRO_REVERSE_RETURN_LIMITS on:

  - none starts in the battle state (20 s from the last hit given or taken,
    battlestate.go; a hit on the player's pet counts);
  - every arrival closes the reverse return for two minutes, and one at a
    map point (reversemap.go) closes the map points for ten.

The waits belong to the character and are saved with it, so a relog does
not clear them. Only an arrival starts them: a cancelled cast, a death
during the cast or a move the server undid does not. The scroll and the
premium package's daily use share them. Saving a location is no travel, and
the beginner guides' free return keeps its own level rule.

The counts are kept with the setting on or off, so its effect can be
compared. They name nobody: one log line an hour, by destination, with how
many map jumps came within ten minutes of one by another character of the
same account.

===========================================================================
*/

package action

import (
	"fmt"
	"sync"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// EnvReverseReturnLimits turns the waits on ("on", "1", "true").
const EnvReverseReturnLimits = "SRO_REVERSE_RETURN_LIMITS"

const (
	// reverseReuseMs is the wait after any reverse return.
	reverseReuseMs = 2 * 60 * 1000
	// reverseMapReuseMs is the wait before the next map point.
	reverseMapReuseMs = 10 * 60 * 1000
	// reverseSiblingWindowMs is how close two map jumps by characters of
	// one account count as a pair.
	reverseSiblingWindowMs = 10 * 60 * 1000
	// reverseReportEveryMs is the count line's cadence.
	reverseReportEveryMs = 60 * 60 * 1000

	msPerSecond = 1000

	reverseBattleLine = "You cannot use a reverse return in battle. Try again in %s."
	reverseReuseLine  = "You can use a reverse return again in %s."
	reverseMapLine    = "You can go to a map location again in %s."
)

/*
================
ReverseReturnLimitsFromEnv
================
*/
func ReverseReturnLimitsFromEnv() bool {
	return reverseOptionFromEnv(EnvReverseReturnLimits)
}

/*
================
reverseWaitText

A wait as m:ss, rounded up so that it never reads 0:00 while it runs.
================
*/
func reverseWaitText(waitMs int64) string {
	seconds := (waitMs + msPerSecond - 1) / msPerSecond
	return fmt.Sprintf("%d:%02d", seconds/secondsPerMinute, seconds%secondsPerMinute)
}

/*
================
reverseWait

The longest wait that holds a reverse return to this choice, and its line;
0 when it may start. Waits overlap (a map jump, then a fight), and a
shorter one would send the player back to a second refusal.
================
*/
func reverseWait(c *enterworld.Character, choice uint8, now int64) (string, int64) {
	line, until := reverseBattleLine, c.BattleUntilMs
	if reuse := itemCooldownUntil(c, nil, domain.ReverseReturnCooldownGroup); reuse > until {
		line, until = reverseReuseLine, reuse
	}
	if place := itemCooldownUntil(c, nil, domain.ReverseMapCooldownGroup); choice == reverseReturnMapChoice && place > until {
		line, until = reverseMapLine, place
	}
	return line, max(until-now, 0)
}

/*
================
reverseLimitRefused

The last check before the cast, after every native refusal. The client's
reuse notice carries no time, so a line beside it says how long. Sets
*result and returns true when it refuses; nothing is spent.
================
*/
func (rt *Runtime) reverseLimitRefused(c *enterworld.Character, choice uint8, now int64, result *OpResult) bool {
	if !rt.ReverseReturnLimits {
		return false
	}
	line, wait := reverseWait(c, choice, now)
	if wait <= 0 {
		return false
	}
	*result = itemUseFailure(wire.ErrCodeItemReuseDelay)
	result.Frames = append(result.Frames, exchangeBanner(fmt.Sprintf(line, reverseWaitText(wait))))
	return true
}

/*
================
reverseWaits

The two saved clocks, held while an arrival can still be undone.
================
*/
type reverseWaits struct {
	reuse, place int64
}

/*
================
startReverseWaits

Start the waits of an arriving reverse return and return the clocks they
replace. It runs with the move, ahead of the re-entry, so that the entry
the client receives already carries them. The caller holds the character's
door; choice 0 is an ordinary return.
================
*/
func (rt *Runtime) startReverseWaits(c *enterworld.Character, choice uint8, now int64) reverseWaits {
	previous := reverseWaits{
		reuse: itemCooldownUntil(c, nil, domain.ReverseReturnCooldownGroup),
		place: itemCooldownUntil(c, nil, domain.ReverseMapCooldownGroup),
	}
	if !rt.ReverseReturnLimits || choice == 0 {
		return previous
	}
	armItemCooldown(c, nil, domain.ReverseReturnCooldownGroup, now+reverseReuseMs)
	if choice == reverseReturnMapChoice {
		armItemCooldown(c, nil, domain.ReverseMapCooldownGroup, now+reverseMapReuseMs)
	}
	return previous
}

/*
================
restoreReverseWaits

Put the clocks back when the arrival is undone. The caller holds the
character's door.
================
*/
func (rt *Runtime) restoreReverseWaits(c *enterworld.Character, choice uint8, previous reverseWaits) {
	if !rt.ReverseReturnLimits || choice == 0 {
		return
	}
	armItemCooldown(c, nil, domain.ReverseReturnCooldownGroup, previous.reuse)
	armItemCooldown(c, nil, domain.ReverseMapCooldownGroup, previous.place)
}

//============================================================================

/*
================
reverseMapJump

An account's last map jump: who made it and when. Memory only.
================
*/
type reverseMapJump struct {
	character int64
	atMs      int64
}

/*
================
reverseCounts

The hour's arrivals by destination choice. Arrivals run on the return lane
and the report on the tick, so every entry takes mu.
================
*/
type reverseCounts struct {
	mu           sync.Mutex
	arrivals     map[uint8]int
	siblings     int
	lastJump     map[string]reverseMapJump
	lastReportMs int64
}

/*
================
note

Count one arrival. A map jump also counts as a sibling's when another
character of the account made the account's last one inside the window.
================
*/
func (r *reverseCounts) note(c *enterworld.Character, choice uint8, now int64) {
	if choice == 0 {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.arrivals == nil {
		r.arrivals = map[uint8]int{}
		r.lastJump = map[string]reverseMapJump{}
	}
	r.arrivals[choice]++
	if choice != reverseReturnMapChoice || c.AccountID == "" {
		return
	}
	last, found := r.lastJump[c.AccountID]
	if found && last.character != c.ID && now-last.atMs < reverseSiblingWindowMs {
		r.siblings++
	}
	r.lastJump[c.AccountID] = reverseMapJump{character: c.ID, atMs: now}
}

/*
================
take

The hour's line once it is due, empty when nothing was counted. It starts
the next hour and forgets the jumps the window has passed.
================
*/
func (r *reverseCounts) take(now int64) string {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.lastReportMs == 0 {
		r.lastReportMs = now
	}
	if now-r.lastReportMs < reverseReportEveryMs {
		return ""
	}
	r.lastReportMs = now
	for account, jump := range r.lastJump {
		if now-jump.atMs >= reverseSiblingWindowMs {
			delete(r.lastJump, account)
		}
	}
	if len(r.arrivals) == 0 {
		return ""
	}
	line := fmt.Sprintf("recall=%d death=%d party=%d saved=%d map=%d map_same_account=%d",
		r.arrivals[reverseReturnLastRecall], r.arrivals[reverseReturnLastDeath], r.arrivals[reverseReturnPartyChoice],
		r.arrivals[reverseReturnUserChoice], r.arrivals[reverseReturnMapChoice], r.siblings)
	clear(r.arrivals)
	r.siblings = 0
	return line
}

/*
================
reportReverseCounts

The tick step: one line an hour.
================
*/
func (rt *Runtime) reportReverseCounts(now int64) {
	if line := rt.reverseCounts.take(now); line != "" {
		log.Infof("reverse return: arrivals in the last hour %s limits=%t", line, rt.ReverseReturnLimits)
	}
}
