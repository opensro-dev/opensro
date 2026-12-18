/*
===========================================================================

book.go - the Battle Arena registration book

Port-only, not native. The book holds two things the reference
servers keep apart:

  - the applications, as the shard manager files them by mode and rule
    (its per-bucket lists sit at mode*3+rule), which the book hands the
    matcher (field.go) when a window closes (Drain);
  - the applicants' marks, the game server's applied-fighter map. A
    mark goes in with an accepted application and out with an accepted
    cancel, with a shard-manager answer at the close that names its
    holder with a non-zero code (refused, unmatched, no level band, no
    layer: Unmark), and all of them, every mode's, at any mode's arena
    close (ClearMarks). A fielded applicant, and one the close dropped
    without a word, keeps the mark from the window's close to the arena
    close. The mark is what the manager's state word shows (0x8000) and
    what refuses a second application with code 2.

Process-local: a restart forgets both, which a daily event tolerates.

===========================================================================
*/
package battlearena

import (
	"sort"
	"strings"
	"sync"
)

// ruleCount is the bucket stride: Occupy, Score and Flag (the shard
// manager's mode*3+rule index).
const ruleCount = 3

/*
================
Entry

One application. PartyMembers and GuildEntrants carry the identities
the applicant brought (a party's members at the time of applying; the
guild master's chosen entrants, as the 0x74D3 guild body lists them),
so the matcher fields exactly them.
================
*/
type Entry struct {
	Division     string
	CharacterID  int64
	Name         string
	Gid          uint32
	Mode         int
	Rule         int
	Level        int
	PartyMembers []uint32
	// PartyOrder: the applicant's party at the application (the party
	// owner's process-local identity); the close fields that party only.
	PartyOrder    uint64
	GuildID       int64
	GuildEntrants []uint32
	JobSuit       bool
	// JobThief: the worn suit is a thief's (the job matcher's Thieves
	// side); a trader or hunter suit fights for the Hunters.
	JobThief bool
	// Alias: the applicant's job alias at the close (Fighter.Alias).
	Alias string
	Seq   int64
}

/*
================
Bucket

The shard manager's bucket for a mode and rule.
================
*/
func Bucket(mode, rule int) int {
	return mode*ruleCount + rule
}

/*
================
Book

The live applications and the applicants' marks (each holding the
mode applied for), both keyed by division and character name.
================
*/
type Book struct {
	mu      sync.Mutex
	entries map[string]Entry
	marks   map[string]int
	seq     int64
}

/*
================
NewBook
================
*/
func NewBook() *Book {
	return &Book{entries: make(map[string]Entry), marks: make(map[string]int)}
}

/*
================
key
================
*/
func key(division, name string) string {
	return division + "\x00" + strings.ToLower(name)
}

/*
================
Add

Files an application in sign-up order and marks its applicant. False
when the character already holds one; the book is unchanged then.
================
*/
func (b *Book) Add(entry Entry) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	k := key(entry.Division, entry.Name)
	if _, held := b.entries[k]; held {
		return false
	}
	b.seq++
	entry.Seq = b.seq
	b.entries[k] = entry
	b.marks[k] = entry.Mode
	return true
}

/*
================
Remove

Withdraws a character's application and its mark, returning the
application.
================
*/
func (b *Book) Remove(division, name string) (Entry, bool) {
	return b.remove(division, name, nil)
}

/*
================
Application
================
*/
func (b *Book) Application(division, name string) (Entry, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	entry, ok := b.entries[key(division, name)]
	return entry, ok
}

/*
================
Withdraw

A click must still refer to the entry we showed, even after rejoining.
================
*/
func (b *Book) Withdraw(application Entry) bool {
	_, removed := b.remove(application.Division, application.Name, &application)
	return removed
}

/*
================
remove
================
*/
func (b *Book) remove(division, name string, expected *Entry) (Entry, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	k := key(division, name)
	entry, held := b.entries[k]
	if expected != nil && (entry.Seq != expected.Seq || entry.CharacterID != expected.CharacterID || entry.Mode != expected.Mode) {
		return Entry{}, false
	}
	if held {
		delete(b.entries, k)
		delete(b.marks, k)
	}
	return entry, held
}

/*
================
Has
================
*/
func (b *Book) Has(division, name string) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	_, held := b.entries[key(division, name)]
	return held
}

/*
================
Marked

Whether a character holds a mark, and the mode it was made for.
================
*/
func (b *Book) Marked(division, name string) (int, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	mode, held := b.marks[key(division, name)]
	return mode, held
}

/*
================
Unmark

Drops a character's mark, as a shard-manager answer with a non-zero
code for them does.
================
*/
func (b *Book) Unmark(division, name string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	delete(b.marks, key(division, name))
}

/*
================
ClearMarks

Drops every mark, of every mode: an arena close.
================
*/
func (b *Book) ClearMarks() {
	b.mu.Lock()
	defer b.mu.Unlock()
	clear(b.marks)
}

/*
================
Drain

Takes every application for a mode out of the book, grouped by
bucket, each bucket in sign-up order. The close of a window calls it:
no application outlives the window it was made in. The marks stay.
================
*/
func (b *Book) Drain(mode int) map[int][]Entry {
	b.mu.Lock()
	defer b.mu.Unlock()
	buckets := make(map[int][]Entry)
	for k, entry := range b.entries {
		if entry.Mode != mode {
			continue
		}
		bucket := Bucket(entry.Mode, entry.Rule)
		buckets[bucket] = append(buckets[bucket], entry)
		delete(b.entries, k)
	}
	for _, entries := range buckets {
		sort.Slice(entries, func(i, j int) bool { return entries[i].Seq < entries[j].Seq })
	}
	return buckets
}

/*
================
Clear

Drops every application and mark, of every mode, and says how many
applications there were.
The server's stop calls it: the book lives in memory only, and no
window outlives the process that opened it.
================
*/
func (b *Book) Clear() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	dropped := len(b.entries)
	clear(b.entries)
	clear(b.marks)
	return dropped
}

/*
================
Applicants

Count the roster registered by each captain, including solo entrants.
================
*/
func (b *Book) Applicants(division string) int {
	b.mu.Lock()
	defer b.mu.Unlock()
	total := 0
	for _, entry := range b.entries {
		if entry.Division == division {
			total += max(1, len(entry.PartyMembers), len(entry.GuildEntrants))
		}
	}
	return total
}
