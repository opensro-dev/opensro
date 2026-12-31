/*
===========================================================================

fireworks.go - who may start a firework show, and which shows are running

Port-only, custom (SRO_FIREWORKS, off by default). A player types
/fireworks and a five-minute show plays around the spot; every client
draws it from the show's seed, so the server only decides and remembers.
The limits keep a crowd from spoiling it:

  - one show within ShowRange of another, so fifty players in one square
    still get one show, and a short pause before the next one there;
  - at most MaxShows in the world at once;
  - one show per account in a while, whichever character asks;
  - a refused player who keeps typing is answered once in a few seconds;
  - players may start one only until the setting's last day is over (UTC).

A GM skips the account's wait and the last day, never the limits of the
place. Nothing is stored: a restart ends the running shows and forgets
the waits.

===========================================================================
*/

// Package fireworks owns the running firework shows and their limits.
package fireworks

import (
	"fmt"
	"sync"
	"time"

	"opensro.online/server/internal/game/world/simulation"
)

const (
	// ShowMs is one show's length; the client's SHOW_SECONDS is the same.
	ShowMs int64 = 300_000
	// ShowRange is the least distance between two shows' middles, in world
	// units (ten to a metre): their shells and sounds must not overlap.
	ShowRange = 3000.0
	// tailMs lets the last shells burn out and the night turn back.
	tailMs int64 = 10_000
	// pauseMs is a place's rest after a show.
	pauseMs int64 = 60_000
	// MaxShows is how many shows the world carries at once.
	MaxShows = 6
	// AccountWaitMs is one account's wait between two of its shows.
	AccountWaitMs int64 = 30 * 60_000
	// answerGapMs spaces the answers to one account.
	answerGapMs int64 = 3_000
	// MsPerMinute rounds a wait for the answer.
	MsPerMinute int64 = 60_000
	// LastDayLayout is the setting's date, a day in UTC.
	LastDayLayout = "2006-01-02"
)

/*
================
Show

One running show: the clients build the same show from its Seed around At.
================
*/
type Show struct {
	ID      uint32
	Seed    uint32
	At      simulation.Spawn
	StartMs int64
	Starter string
}

/*
================
Request

One /fireworks line: who asks, where they stand, and why the place allows
no show (Refused, empty where it does).
================
*/
type Request struct {
	Account string
	Name    string
	GM      bool
	Refused string
	At      simulation.Spawn
	NowMs   int64
}

/*
================
Shows

The division's shows. Its lock is a leaf: nothing is called under it.
================
*/
type Shows struct {
	mu       sync.Mutex
	untilMs  int64
	nextID   uint32
	seed     func() uint32
	running  []Show
	waits    map[string]int64
	answered map[string]int64
}

/*
================
ParseLastDay

The end of the last day (UTC) players may start a show, as a time in ms.
================
*/
func ParseLastDay(day string) (int64, error) {
	at, err := time.ParseInLocation(LastDayLayout, day, time.UTC)
	if err != nil {
		return 0, fmt.Errorf("fireworks: the last day %q is not a date like 2027-01-03", day)
	}
	return at.AddDate(0, 0, 1).UnixMilli(), nil
}

/*
================
New
================
*/
func New(untilMs int64, seed func() uint32) *Shows {
	return &Shows{untilMs: untilMs, seed: seed, waits: make(map[string]int64), answered: make(map[string]int64)}
}

/*
================
Shows.Start

Starts a show, or says why not. An empty answer with no show means the
account asked again too soon to be answered.
================
*/
func (s *Shows) Start(request Request) (Show, string, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.forget(request.NowMs)
	if answer := s.refusal(request); answer != "" {
		if s.answered[request.Account] > request.NowMs {
			return Show{}, "", false
		}
		s.answered[request.Account] = request.NowMs + answerGapMs
		return Show{}, answer, false
	}
	s.nextID++
	show := Show{ID: s.nextID, Seed: s.seed(), At: request.At, StartMs: request.NowMs, Starter: request.Name}
	s.running = append(s.running, show)
	if !request.GM {
		s.waits[request.Account] = request.NowMs + AccountWaitMs
	}
	return show, "The firework show begins. Look up!", true
}

/*
================
Shows.refusal

Why the request starts nothing, or "". The caller holds the lock.
================
*/
func (s *Shows) refusal(request Request) string {
	if request.Refused != "" {
		return request.Refused
	}
	if !request.GM && request.NowMs >= s.untilMs {
		return "The firework days are over. Thank you for celebrating with us!"
	}
	burning := 0
	for _, show := range s.running {
		over := show.StartMs + ShowMs + tailMs
		if request.NowMs < over {
			burning++
		}
		if simulation.WorldDistance2D(show.At, request.At) >= ShowRange {
			continue
		}
		if request.NowMs < over {
			return "A firework show is already running here. Enjoy it!"
		}
		return "The last show here has just ended. Try again in a minute, or go a little further away."
	}
	if burning >= MaxShows {
		return "Fireworks are already burning in many places. Try again in a few minutes."
	}
	if wait := s.waits[request.Account] - request.NowMs; wait > 0 && !request.GM {
		return fmt.Sprintf("You can start your next firework show in %d min.", (wait+MsPerMinute-1)/MsPerMinute)
	}
	return ""
}

/*
================
Shows.forget

Drops the shows whose place has rested and the waits that ran out. The
caller holds the lock.
================
*/
func (s *Shows) forget(nowMs int64) {
	kept := s.running[:0]
	for _, show := range s.running {
		if nowMs < show.StartMs+ShowMs+tailMs+pauseMs {
			kept = append(kept, show)
		}
	}
	s.running = kept
	for _, times := range []map[string]int64{s.waits, s.answered} {
		for account, until := range times {
			if until <= nowMs {
				delete(times, account)
			}
		}
	}
}

/*
================
Shows.Running

The shows still to be seen, for a player who enters: the last shells and
the turning night included.
================
*/
func (s *Shows) Running(nowMs int64) []Show {
	s.mu.Lock()
	defer s.mu.Unlock()
	var burning []Show
	for _, show := range s.running {
		if nowMs < show.StartMs+ShowMs+tailMs {
			burning = append(burning, show)
		}
	}
	return burning
}
