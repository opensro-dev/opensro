/*
===========================================================================

pvpqueue.go - the ranked duel queue: the book, the matcher, the estimate

Port-only, custom (SRO_PVP_QUEUE, owner request 2026-12-11). Pure logic:
no world access, no clock of its own (every call takes now), so the
action lane (game/action/pvpduel_queue.go) owns when it runs and tests
drive it directly.

  - The book holds entries per mode: one character for 1v1, a party of
    exactly two for 2v2. A character is in at most one entry.
  - The matcher pairs oldest first. Two entries match when their ratings
    are within the wider of their windows: WindowStart, widened by
    WindowStep every WindowEvery waited, up to WindowMax.
  - Win-trading guards: two characters of one account never meet, and a
    pair that met within RematchCooldown is matched again only after
    every fresh pair in the book is made (owner, 2026-12-12: two players
    queueing again after their match were never matched).
  - An entry whose opponent failed the ready check goes back with the
    time it already waited (Requeue), so it stays at the front.
  - The estimate is the median of the last EstimateSamples waits in the
    entry's rating bracket, EstimateDefault with no history.

===========================================================================
*/
package pvpqueue

import (
	"slices"
	"sort"
	"time"
)

// The matcher's rating window (the approved plan).
const (
	WindowStart = 100
	WindowStep  = 50
	WindowEvery = 10 * time.Second
	WindowMax   = 500
)

// The win-trading guard.
const RematchCooldown = 10 * time.Minute

// The estimate.
const (
	EstimateSamples = 20
	EstimateDefault = 60 * time.Second
	// bracketWidth groups ratings for the estimate's history.
	bracketWidth = 200
	// modeBrackets keeps each mode's brackets apart in one key space.
	modeBrackets = 1_000_000
)

// Join refusals.
const (
	JoinOK = iota
	JoinAlreadyQueued
	JoinBadSize
)

/*
================
Member

One queued character.
================
*/
type Member struct {
	CharacterID int64
	Account     string
}

/*
================
Entry

One queue entry: a solo character or a party of two. Rating is the
members' average in the entry's mode; JoinedAt is when its wait began
(kept across a Requeue).
================
*/
type Entry struct {
	Mode     int
	Members  []Member
	Rating   int
	JoinedAt time.Time
}

/*
================
Pair

One match the matcher found: the older entry first.
================
*/
type Pair struct {
	A Entry
	B Entry
}

// pairKey keys the rematch cooldown by two character ids, lower first.
type pairKey struct{ low, high int64 }

/*
================
Book

The queue's state. Not safe for concurrent use: the action lane calls
it from the world's tick.
================
*/
type Book struct {
	sizes   map[int]int
	entries []Entry
	met     map[pairKey]time.Time
	waits   map[int][]time.Duration
}

/*
================
New

A book for the given modes and their team sizes (mode -> members).
================
*/
func New(sizes map[int]int) *Book {
	return &Book{sizes: sizes, met: map[pairKey]time.Time{}, waits: map[int][]time.Duration{}}
}

/*
================
Book::Join
================
*/
func (b *Book) Join(e Entry) int {
	if size, ok := b.sizes[e.Mode]; !ok || size != len(e.Members) {
		return JoinBadSize
	}
	for _, m := range e.Members {
		if _, ok := b.Find(m.CharacterID); ok {
			return JoinAlreadyQueued
		}
	}
	b.entries = append(b.entries, e)
	return JoinOK
}

/*
================
Book::Find

The entry holding a character.
================
*/
func (b *Book) Find(characterID int64) (Entry, bool) {
	i := b.index(characterID)
	if i < 0 {
		return Entry{}, false
	}
	return b.entries[i], true
}

/*
================
Book::index
================
*/
func (b *Book) index(characterID int64) int {
	return slices.IndexFunc(b.entries, func(e Entry) bool {
		return slices.ContainsFunc(e.Members, func(m Member) bool { return m.CharacterID == characterID })
	})
}

/*
================
Book::Leave

Removes the entry holding a character (with its partner, in 2v2).
================
*/
func (b *Book) Leave(characterID int64) (Entry, bool) {
	i := b.index(characterID)
	if i < 0 {
		return Entry{}, false
	}
	e := b.entries[i]
	b.entries = slices.Delete(b.entries, i, i+1)
	return e, true
}

/*
================
Book::Requeue

Puts back an entry whose match fell through, keeping its JoinedAt so
its window and its place stay what they were.
================
*/
func (b *Book) Requeue(e Entry) {
	b.entries = append(b.entries, e)
}

/*
================
Book::Len
================
*/
func (b *Book) Len(mode int) int {
	n := 0
	for _, e := range b.entries {
		if e.Mode == mode {
			n++
		}
	}
	return n
}

/*
================
Window

An entry's rating window after waiting waited.
================
*/
func Window(waited time.Duration) int {
	if waited < 0 {
		waited = 0
	}
	return min(WindowStart+WindowStep*int(waited/WindowEvery), WindowMax)
}

/*
================
Book::Match

Pairs what it can, oldest first, and removes the pairs from the book.
Fresh opponents are paired first across the whole book; only then may
the entries left meet someone they met lately, so a rematch never takes
an opponent a third entry could have had fresh (the review of #6255:
A and B met, C fits B but not A, and A-B again left C waiting). Each
pair's members are recorded as met at now.
================
*/
func (b *Book) Match(now time.Time) []Pair {
	b.expire(now)
	sort.SliceStable(b.entries, func(i, j int) bool { return b.entries[i].JoinedAt.Before(b.entries[j].JoinedAt) })
	pairs := b.matchPass(now, false)
	return append(pairs, b.matchPass(now, true)...)
}

/*
================
Book::matchPass

One oldest-first pass over the book; rematch lets a pair that met
lately meet again.
================
*/
func (b *Book) matchPass(now time.Time, rematch bool) []Pair {
	var pairs []Pair
	for i := 0; i < len(b.entries); i++ {
		j := b.partner(i, now, rematch)
		if j < 0 {
			continue
		}
		pair := Pair{A: b.entries[i], B: b.entries[j]}
		b.entries = slices.Delete(b.entries, j, j+1)
		b.entries = slices.Delete(b.entries, i, i+1)
		b.remember(pair, now)
		pairs = append(pairs, pair)
		i--
	}
	return pairs
}

/*
================
Book::partner

The oldest entry after i that i may meet, and with rematch false has not
met lately, or -1.
================
*/
func (b *Book) partner(i int, now time.Time, rematch bool) int {
	a := b.entries[i]
	for j := i + 1; j < len(b.entries); j++ {
		if b.compatible(a, b.entries[j], now) && (rematch || !b.metLately(a, b.entries[j])) {
			return j
		}
	}
	return -1
}

/*
================
Book::compatible

Same mode, ratings within the wider window, and no shared account.
================
*/
func (b *Book) compatible(a, c Entry, now time.Time) bool {
	if a.Mode != c.Mode {
		return false
	}
	window := max(Window(now.Sub(a.JoinedAt)), Window(now.Sub(c.JoinedAt)))
	gap := a.Rating - c.Rating
	if gap < -window || gap > window {
		return false
	}
	return !sameAccount(a, c)
}

/*
================
sameAccount

Whether a member of a and a member of c share an account: they never meet.
================
*/
func sameAccount(a, c Entry) bool {
	for _, x := range a.Members {
		for _, y := range c.Members {
			if x.Account == y.Account {
				return true
			}
		}
	}
	return false
}

/*
================
Book::metLately

Whether a member of a met a member of c within RematchCooldown.
================
*/
func (b *Book) metLately(a, c Entry) bool {
	for _, x := range a.Members {
		for _, y := range c.Members {
			if _, ok := b.met[key(x.CharacterID, y.CharacterID)]; ok {
				return true
			}
		}
	}
	return false
}

/*
================
key
================
*/
func key(a, c int64) pairKey {
	if a > c {
		a, c = c, a
	}
	return pairKey{a, c}
}

/*
================
Book::remember
================
*/
func (b *Book) remember(p Pair, now time.Time) {
	for _, x := range p.A.Members {
		for _, y := range p.B.Members {
			b.met[key(x.CharacterID, y.CharacterID)] = now
		}
	}
}

/*
================
Book::Forget

Drops the cooldown a void match recorded, so the two may meet again.
================
*/
func (b *Book) Forget(p Pair) {
	for _, x := range p.A.Members {
		for _, y := range p.B.Members {
			delete(b.met, key(x.CharacterID, y.CharacterID))
		}
	}
}

/*
================
Book::expire
================
*/
func (b *Book) expire(now time.Time) {
	for k, at := range b.met {
		if now.Sub(at) >= RematchCooldown {
			delete(b.met, k)
		}
	}
}

/*
================
bracket
================
*/
func bracket(mode, rating int) int {
	return mode*modeBrackets + rating/bracketWidth
}

/*
================
Book::RecordWait

One matched entry's wait, for the estimate.
================
*/
func (b *Book) RecordWait(mode, rating int, waited time.Duration) {
	k := bracket(mode, rating)
	waits := append(b.waits[k], waited)
	if len(waits) > EstimateSamples {
		waits = waits[len(waits)-EstimateSamples:]
	}
	b.waits[k] = waits
}

/*
================
Book::Estimate

The median recent wait in the rating's bracket.
================
*/
func (b *Book) Estimate(mode, rating int) time.Duration {
	waits := slices.Clone(b.waits[bracket(mode, rating)])
	if len(waits) == 0 {
		return EstimateDefault
	}
	slices.Sort(waits)
	return waits[len(waits)/2]
}
