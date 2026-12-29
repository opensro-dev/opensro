/*
===========================================================================

board.go - the divisions' Blacksmith's Blessing bonus and its statistics

Port-only, custom (SRO_SERVER_MISSIONS). The Board is the one place a
reinforcement asks for the bonus (action.ReinforceEvent), and a monster
kill for the EXP and SP bonus (action.KillExpEvent). It holds, per
division, the running instances as their kept states describe them
(start, end, bonus) and answers the bonus at a given server instant:
the highest bonus among the instances in force (owner 2026-12-14: the
highest active bonus wins, bonuses never stack). An instance past its
end counts for nothing from that instant on, whether or not the
engine's next step has removed it yet.

The handler writes the board only through EventRun.Do, so an instance
enters it once its running state is kept and leaves it once its end or
cancellation is kept: no bonus before the state is saved, none after a
failed save. The board lives in memory only: a restart starts it empty,
and the boot step puts the instances still running back (Handler.Resume).

The statistics window opens when an instance enters an empty board and
closes when the last instance leaves it; overlapping instances share one
window, so an attempt is counted once. Closing it writes one log line
(Summary). The counts never touch a roll and are lost at a restart: the
window's line then covers only the attempts made after it.

===========================================================================
*/
package blacksmithblessing

import (
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/item/alchemy"
)

/*
================
Entry

One running instance as the board holds it.
================
*/
type Entry struct {
	Instance    int64
	StartedAtMs int64
	EndsAtMs    int64
	Bonus       int
	// ExpBonus is the kill EXP and SP bonus, in percent (0: none).
	ExpBonus int
}

/*
================
Entry.inForce
================
*/
func (e Entry) inForce(nowMs int64) bool {
	return e.StartedAtMs <= nowMs && nowMs < e.EndsAtMs
}

/*
================
LevelStats

The attempts from one plus (From) during a window.
================
*/
type LevelStats struct {
	Attempts, Successes, Failures, Destroyed, ImmortalSaves, ProofSaves int
}

/*
================
LevelStats.add
================
*/
func (s *LevelStats) add(result alchemy.Outcome) {
	s.Attempts++
	if result.Success {
		s.Successes++
	} else {
		s.Failures++
	}
	if result.Destroyed {
		s.Destroyed++
	}
	if result.ImmortalSaved {
		s.ImmortalSaves++
	}
	if result.ProofSaved {
		s.ProofSaves++
	}
}

/*
================
LevelStats.merge
================
*/
func (s *LevelStats) merge(o LevelStats) {
	s.Attempts += o.Attempts
	s.Successes += o.Successes
	s.Failures += o.Failures
	s.Destroyed += o.Destroyed
	s.ImmortalSaves += o.ImmortalSaves
	s.ProofSaves += o.ProofSaves
}

/*
================
Summary

One closed statistics window: the effective bonus window of a division
(from its first instance's start to its last instance's end or
cancellation), the highest bonus it held, and the attempts by plus.
================
*/
type Summary struct {
	Division    string
	StartedAtMs int64
	EndedAtMs   int64
	MaxBonus    int
	ByPlus      map[uint8]LevelStats
}

/*
================
Summary.Total
================
*/
func (s Summary) Total() LevelStats {
	var total LevelStats
	for _, level := range s.ByPlus {
		total.merge(level)
	}
	return total
}

/*
================
divisionBoard
================
*/
type divisionBoard struct {
	entries []Entry
	// window is the open statistics window; nil while the board is empty.
	window *Summary
}

/*
================
Board
================
*/
type Board struct {
	mu        sync.RWMutex
	divisions map[string]*divisionBoard
	// report takes a closed window (logSummary; tests replace it).
	report func(Summary)
}

/*
================
NewBoard
================
*/
func NewBoard() *Board {
	return &Board{divisions: map[string]*divisionBoard{}, report: logSummary}
}

/*
================
Board.ReinforceBonus

The highest bonus in force in division at nowMs; 0 when none. The
running instances of a division are few (one, or two while they
overlap), so the scan is constant time in practice.
================
*/
func (b *Board) ReinforceBonus(division string, nowMs int64) int {
	b.mu.RLock()
	defer b.mu.RUnlock()
	d := b.divisions[division]
	if d == nil {
		return 0
	}
	bonus := 0
	for _, e := range d.entries {
		if e.inForce(nowMs) {
			bonus = max(bonus, e.Bonus)
		}
	}
	return bonus
}

/*
================
Board.KillExpBonus

The highest kill EXP and SP bonus in force in division at nowMs, in
percent; 0 when none. Like the reinforcement bonus, the highest wins and
bonuses never stack.
================
*/
func (b *Board) KillExpBonus(division string, nowMs int64) int {
	b.mu.RLock()
	defer b.mu.RUnlock()
	d := b.divisions[division]
	if d == nil {
		return 0
	}
	bonus := 0
	for _, e := range d.entries {
		if e.inForce(nowMs) {
			bonus = max(bonus, e.ExpBonus)
		}
	}
	return bonus
}

/*
================
Board.ReinforceDone

Counts a committed attempt made under the bonus in the open window. An
attempt that read the bonus just before the window closed is not
counted (it would belong to a window already reported).
================
*/
func (b *Board) ReinforceDone(division string, result alchemy.Outcome) {
	b.mu.Lock()
	defer b.mu.Unlock()
	d := b.divisions[division]
	if d == nil || d.window == nil {
		return
	}
	level := d.window.ByPlus[result.From]
	level.add(result)
	d.window.ByPlus[result.From] = level
}

/*
================
Board.InForce

The entries of division in force at nowMs, but instance's own.
================
*/
func (b *Board) InForce(division string, nowMs, instance int64) []Entry {
	b.mu.RLock()
	defer b.mu.RUnlock()
	d := b.divisions[division]
	if d == nil {
		return nil
	}
	var out []Entry
	for _, e := range d.entries {
		if e.Instance != instance && e.inForce(nowMs) {
			out = append(out, e)
		}
	}
	return out
}

/*
================
Board.Others

The entries of division but instance's own, in force or not.
================
*/
func (b *Board) Others(division string, instance int64) []Entry {
	b.mu.RLock()
	defer b.mu.RUnlock()
	d := b.divisions[division]
	if d == nil {
		return nil
	}
	return withoutInstance(append([]Entry(nil), d.entries...), instance)
}

/*
================
Board.Add

An instance whose running state was kept. Entries already past their
end leave first; an emptied board's window is closed, and a window opens
when none is.
================
*/
func (b *Board) Add(division string, entry Entry) {
	var closed *Summary
	b.mu.Lock()
	d := b.divisions[division]
	if d == nil {
		d = &divisionBoard{}
		b.divisions[division] = d
	}
	d.entries = withoutInstance(d.entries, entry.Instance)
	closed = d.prune(division, entry.StartedAtMs)
	d.entries = append(d.entries, entry)
	if d.window == nil {
		d.window = &Summary{Division: division, StartedAtMs: entry.StartedAtMs, ByPlus: map[uint8]LevelStats{}}
	}
	d.window.MaxBonus = max(d.window.MaxBonus, entry.Bonus)
	b.mu.Unlock()
	b.reportClosed(closed)
}

/*
================
Board.Remove

An instance whose end or cancellation was kept, at nowMs. The window
closes when no instance remains in force.
================
*/
func (b *Board) Remove(division string, instance, nowMs int64) {
	var closed *Summary
	b.mu.Lock()
	if d := b.divisions[division]; d != nil {
		d.entries = withoutInstance(d.entries, instance)
		closed = d.prune(division, nowMs)
	}
	b.mu.Unlock()
	b.reportClosed(closed)
}

/*
================
Board.reportClosed
================
*/
func (b *Board) reportClosed(closed *Summary) {
	if closed != nil && b.report != nil {
		b.report(*closed)
	}
}

/*
================
divisionBoard.prune

Drops the entries past their end at nowMs; when none is left, closes
the open window at nowMs and returns it (nil otherwise).
================
*/
func (d *divisionBoard) prune(division string, nowMs int64) *Summary {
	kept := d.entries[:0]
	for _, e := range d.entries {
		if nowMs < e.EndsAtMs {
			kept = append(kept, e)
		}
	}
	d.entries = kept
	if len(d.entries) > 0 || d.window == nil {
		return nil
	}
	closed := d.window
	closed.Division, closed.EndedAtMs = division, nowMs
	d.window = nil
	return closed
}

/*
================
withoutInstance
================
*/
func withoutInstance(entries []Entry, instance int64) []Entry {
	kept := entries[:0]
	for _, e := range entries {
		if e.Instance != instance {
			kept = append(kept, e)
		}
	}
	return kept
}

/*
================
logSummary

The window's one log line: totals as fields, and per plus
"+N a/s/f/d/i/p" (attempts, successes, failures, destroyed, Immortal
saves, Magic Proof Stone saves), lowest plus first.
================
*/
func logSummary(s Summary) {
	total := s.Total()
	log.WithFields(log.Fields{
		"division":      s.Division,
		"started":       time.UnixMilli(s.StartedAtMs).UTC().Format(time.RFC3339),
		"ended":         time.UnixMilli(s.EndedAtMs).UTC().Format(time.RFC3339),
		"maxBonus":      s.MaxBonus,
		"attempts":      total.Attempts,
		"successes":     total.Successes,
		"failures":      total.Failures,
		"destroyed":     total.Destroyed,
		"immortalSaves": total.ImmortalSaves,
		"proofSaves":    total.ProofSaves,
		"byPlus":        byPlusText(s.ByPlus),
	}).Info("servermission: Blacksmith's Blessing window ended (reinforcement statistics, port-only)")
}

/*
================
byPlusText
================
*/
func byPlusText(levels map[uint8]LevelStats) string {
	pluses := make([]int, 0, len(levels))
	for plus := range levels {
		pluses = append(pluses, int(plus))
	}
	sort.Ints(pluses)
	parts := make([]string, 0, len(pluses))
	for _, plus := range pluses {
		s := levels[uint8(plus)]
		parts = append(parts, fmt.Sprintf("+%d %d/%d/%d/%d/%d/%d", plus, s.Attempts, s.Successes, s.Failures, s.Destroyed, s.ImmortalSaves, s.ProofSaves))
	}
	return strings.Join(parts, " ")
}
