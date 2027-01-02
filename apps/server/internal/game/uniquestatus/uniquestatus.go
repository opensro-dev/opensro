/*
===========================================================================

uniquestatus.go - the Unique Status feed (port-only, not native)

#3531: with SRO_UNIQUE_STATUS on, every entered session is kept told of
every unique's state for the in-game Unique Status window: a snapshot
(wire.OpUniqueStatusSnapshot) when the session is first seen, then one
update (wire.OpUniqueStatusUpdate) per unique whose state changed.

A field unique that last spawned as a pair (SRO_STR_INT_UNIQUES=pairs) has
two rows in place of its own, its STR and its INT copy, each alive or dead
for itself. An update can only replace one row, so a new pair, and a normal
unique after one, goes out as a new snapshot for everybody: the client then
sees one appearance, not two.

The feed composes from the same two owners the public API's uniques
page reads - the monster state's live timeline (UniqueStates) and the
unique kill record (UniqueKillsAfter) - so the window and the site can
never disagree, and there is no second tracker to drift. A poll on the
mission tick paces the composition; unique spawns and deaths are rare,
so a second's lag buys a feed that costs nothing between events.

Off (the default, and the native state: neither original publishes any
such feed), wiring builds no Service, installs no tick hook and sends no
frame. When a dead unique returns stays secret (owner, 2026-10-11): the
rows carry no respawn delay, exactly as the public page's do. Nor do they
say where a unique is: the window does not show it, so no client gets it.

===========================================================================
*/
package uniquestatus

import (
	"maps"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// EnvUniqueStatus enables the Unique Status feed.
const EnvUniqueStatus = "SRO_UNIQUE_STATUS"

// pollIntervalMs paces the composition: the window is a slow view.
const pollIntervalMs = 1000

/*
================
Enabled

The shard's word that the feed exists (SRO_UNIQUE_STATUS).
================
*/
func Enabled(getenv func(string) string) bool {
	switch strings.ToLower(strings.TrimSpace(getenv(EnvUniqueStatus))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
Sources

Everything the feed reads, wired to the shard's authorities. States is
MonsterState.UniqueStates for the division; KillsAfter pages the unique
kill record from a sequence; UniqueName resolves a reference's retail
display name ("" falls back to the codename, as the public page does).
================
*/
type Sources struct {
	States     func() []simulation.UniqueState
	KillsAfter func(afterSeq int64) ([]domain.UniqueKill, error)
	KillPage   int
	UniqueName func(refObjID uint32) string
}

/*
================
Service

The feed's memory: the last kill per reference, the rows last composed and
the pairs among them (pairSpawns), and the sessions already holding a
snapshot. Not safe for concurrent use: the mission tick is its only caller.
================
*/
type Service struct {
	src        Sources
	nextPollMs int64
	started    bool
	lastSeq    int64
	lastKill   map[uint32]domain.UniqueKill
	rows       map[uint32]wire.UniqueStatusRow
	pairs      map[uint32]int64
	seen       map[string]bool
}

/*
================
New
================
*/
func New(sources Sources) *Service {
	return &Service{
		src:      sources,
		lastKill: map[uint32]domain.UniqueKill{},
		rows:     map[uint32]wire.UniqueStatusRow{},
		seen:     map[string]bool{},
	}
}

/*
================
catchUpKills

Appends every kill recorded since the last read, page by page, so the
last-kill map is complete however long the table grows.
================
*/
func (s *Service) catchUpKills() error {
	for {
		page, err := s.src.KillsAfter(s.lastSeq)
		if err != nil {
			return err
		}
		for _, kill := range page {
			if kill.Seq > s.lastSeq {
				s.lastSeq = kill.Seq
			}
			s.lastKill[kill.RefObjID] = kill
		}
		if len(page) == 0 || s.src.KillPage <= 0 || len(page) < s.src.KillPage {
			return nil
		}
	}
}

/*
================
compose

One row per unique the division's nests can spawn, in reference order, or
two for one that last spawned as a pair: the live state joined with the last
recorded kill.
================
*/
func (s *Service) compose(states []simulation.UniqueState) []wire.UniqueStatusRow {
	out := make([]wire.UniqueStatusRow, 0, len(states))
	for _, state := range states {
		for _, version := range state.Versions {
			row := wire.UniqueStatusRow{RefObjID: version.RefObjID, BaseRefObjID: state.RefObjID,
				Name: s.name(version.RefObjID, state.Codename), Level: state.Level, Alive: version.Alive}
			out = append(out, withKill(row, version.LastKill, s.lastKill))
		}
		if len(state.Versions) == 0 {
			row := wire.UniqueStatusRow{RefObjID: state.RefObjID, Name: s.name(state.RefObjID, state.Codename),
				Level: state.Level, Alive: state.Alive}
			out = append(out, withKill(row, state.LastKill, s.lastKill))
		}
	}
	return out
}

/*
================
name

A reference's display name, or the codename without one.
================
*/
func (s *Service) name(refObjID uint32, codename string) string {
	if s.src.UniqueName != nil {
		if name := s.src.UniqueName(refObjID); name != "" {
			return name
		}
	}
	return codename
}

/*
================
withKill

The row with the kill its unique or version picks out of the newest ones.
================
*/
func withKill(row wire.UniqueStatusRow, pick func(map[uint32]domain.UniqueKill) (domain.UniqueKill, bool), newest map[uint32]domain.UniqueKill) wire.UniqueStatusRow {
	if kill, ok := pick(newest); ok {
		row.DiedAtMs = kill.AtMs
		row.Killer = kill.KillerName
	}
	return row
}

/*
================
pairSpawns

When each unique that last spawned as a pair did so, by its reference.
================
*/
func pairSpawns(states []simulation.UniqueState) map[uint32]int64 {
	out := map[uint32]int64{}
	for _, state := range states {
		if len(state.Versions) > 0 {
			out[state.RefObjID] = state.Versions[0].SpawnedAtMs
		}
	}
	return out
}

/*
================
Tick

One paced pass. It returns a snapshot payload for each session seen
for the first time and one update payload per unique whose row changed
since the last pass, or a snapshot for every session when a pair spawned
or made way for a normal unique; both are nil between polls. The first pass only
learns the world as it is, so nobody is told of changes that predate
the feed. Sessions that vanish are forgotten: a session that returns
is new again and owed a snapshot.
================
*/
func (s *Service) Tick(nowMs int64, sessionIDs []string) (map[string][]byte, [][]byte) {
	if nowMs < s.nextPollMs {
		return nil, nil
	}
	s.nextPollMs = nowMs + pollIntervalMs
	// A failed kill read keeps the last map and the last rows: the rows
	// still compose and snapshots still go out, but the diff waits for a
	// clean read rather than absorbing a change it may have missed.
	killsErr := s.catchUpKills()
	states := s.src.States()
	rows, pairs := s.compose(states), pairSpawns(states)
	var updates [][]byte
	if killsErr == nil {
		if s.started && !maps.Equal(pairs, s.pairs) {
			clear(s.seen)
		} else if s.started {
			updates = s.changed(rows, nowMs)
		}
		s.started = true
		s.pairs = pairs
		s.rows = make(map[uint32]wire.UniqueStatusRow, len(rows))
		for _, row := range rows {
			s.rows[row.RefObjID] = row
		}
	}
	return s.owedSnapshots(rows, nowMs, sessionIDs), updates
}

/*
================
changed

One update payload per row that differs from the last composition.
================
*/
func (s *Service) changed(rows []wire.UniqueStatusRow, nowMs int64) [][]byte {
	var updates [][]byte
	for _, row := range rows {
		if s.rows[row.RefObjID] != row {
			updates = append(updates, wire.EncodeUniqueStatusUpdate(row, nowMs))
		}
	}
	return updates
}

/*
================
owedSnapshots

The snapshot for each session without one, and the sessions remembered.
================
*/
func (s *Service) owedSnapshots(rows []wire.UniqueStatusRow, nowMs int64, sessionIDs []string) map[string][]byte {
	present := make(map[string]bool, len(sessionIDs))
	var snapshots map[string][]byte
	var payload []byte
	for _, id := range sessionIDs {
		present[id] = true
		if s.seen[id] {
			continue
		}
		if snapshots == nil {
			snapshots = map[string][]byte{}
			payload = wire.EncodeUniqueStatusSnapshot(rows, nowMs)
		}
		snapshots[id] = payload
	}
	s.seen = present
	return snapshots
}
