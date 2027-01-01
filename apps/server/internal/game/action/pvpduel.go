/*
===========================================================================

pvpduel.go - the ranked duel queue: switch, state and request door

Port-only, custom (owner request 2026-12-11): neither original has a
ranked duel. SRO_PVP_QUEUE turns it on per shard; off (the default) is
native: no handler answers, no tick step runs, no relation, death or
rebirth rule changes, and the client never shows the duel icon because
no status answer arrives.

A player queues 1v1 alone or 2v2 as the leader of a party of exactly
two. The matcher (game/pvpqueue) pairs entries of similar Elo; the pair
is moved to a field spot (pvpduel_spots.go), fights rounds until a side
wins three (pvpduel_match.go), and goes home. The rating ledger
(platform/pvprating) keeps the Elo and the PvP Kings board.

Files: this one (state, switch, request door, status and board answers),
pvpduel_queue.go (join, leave, queue upkeep, the ready check),
pvpduel_match.go (phases, rounds, verdict, the trip home),
pvpduel_leash.go (the 5 s return warning, a push's edge),
pvpduel_surrender.go (giving up), pvpduel_ready.go (a shorter warmup),
pvpduel_relation.go (who may hit whom, deaths, escapes, logout,
shutdown), pvpduel_spots.go.

Lock order: the division lock, then pvpDuelEvent.mu. Nothing calls back
into the runtime while holding mu: the relation hooks take mu from the
combat paths.

===========================================================================
*/

package action

import (
	"encoding/binary"
	"math/rand/v2"
	"os"
	"strings"
	"sync"
	"sync/atomic"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/pvpqueue"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/platform/pvprating"
)

// EnvPvpQueue turns the ranked duel queue on ("on", "1", "true").
const EnvPvpQueue = "SRO_PVP_QUEUE"

// The duel's rules (owner request 2026-12-11, the approved plan).
const (
	// pvpDuelCountdownMs is the protected warmup before every round:
	// nobody can hit anybody, and both sides buff (owner, 2026-12-12:
	// 30 s, at the start and after each round). It ends sooner once every
	// fighter is ready (pvpduel_ready.go).
	pvpDuelCountdownMs = 30_000
	// pvpDuelArrivalWaitMs is the longest the first warmup waits for
	// both sides' scenes to load after the trip out (owner, 2026-12-12:
	// "this 30 sec warmup should be when they both connected"); a client
	// still loading past it voids the match without a rating change.
	pvpDuelArrivalWaitMs = 60_000
	// pvpDuelResetMs is the protected pause after a round: the fallen lie
	// this long, then everyone stands up healed for the next warmup.
	pvpDuelResetMs = 5_000
	// pvpDuelRoundMaxMs ends a round that runs this long: health or
	// damage decides it (pvpDuelTimeoutWinner). Longer than the two
	// minutes a Snow Shield lasts, so no fighter can sit out a round in it.
	pvpDuelRoundMaxMs = 180_000
	// pvpDuelCloseHealth is how near, in percent of a fighter's health,
	// both sides must stand at the timeout for damage to decide.
	pvpDuelCloseHealth = 10
	// pvpDuelWinsNeeded rounds win the match.
	pvpDuelWinsNeeded = 3
	// pvpDuelRoundCap ends a match after this many rounds: more round
	// wins take it, a tie is a void draw.
	pvpDuelRoundCap = 9
	// pvpDuelOverMs shows the verdict before the trip home (owner,
	// 2026-12-12: not so fast after a win, 10 seconds).
	pvpDuelOverMs = 10_000
	// pvpDuelLeashRadius is the fight's radius around the spot, in
	// world units (10 per metre): 50 m.
	pvpDuelLeashRadius = 500
	// pvpDuelLeashGraceMs is how long a fighter may stay outside before
	// their side forfeits.
	pvpDuelLeashGraceMs = 5_000
	// pvpDuelPushRadius is how far from the spot an opponent's hit can
	// push a fighter: a metre inside the leash.
	pvpDuelPushRadius = pvpDuelLeashRadius - 10
	// pvpDuelUpkeepMs paces the queue's upkeep (busy, offline and party
	// checks) and the matcher.
	pvpDuelUpkeepMs = 1_000
	// pvpDuelBoardPageSize rows per board page.
	pvpDuelBoardPageSize = 10
	// pvpDuelPartySize is the 2v2 party: exactly two.
	pvpDuelPartySize = 2
	// pvpDuelAskGapMs is the least time between two of one character's
	// requests of one command: the status and board answers sort whole
	// boards under the division lock, and a client asks at most every
	// few seconds, so a faster ask is a flood and goes unanswered.
	pvpDuelAskGapMs = 250
	// pvpDuelCommands is the request door's command count (wire), for
	// the pacing's key.
	pvpDuelCommands = 10
	// pvpDuelRequestMin is the shortest request (the command byte);
	// pvpDuelJoinLength and pvpDuelBoardLength the full join and board.
	pvpDuelRequestMin  = 1
	pvpDuelJoinLength  = 2
	pvpDuelBoardLength = 4
	// pvpDuelStatusFlags is the status ask's optional flags byte.
	pvpDuelStatusFlags = 1
)

// pvpDuelModes maps each mode to its team size.
var pvpDuelModes = map[int]int{pvprating.Mode1v1: 1, pvprating.Mode2v2: pvpDuelPartySize}

/*
================
PvpDuelFromEnv

Reads EnvPvpQueue. Off is the native default.
================
*/
func PvpDuelFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvPvpQueue))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
PvpDuelRatings

What the duel reads and writes in the rating ledger
(platform/pvprating.Service).
================
*/
type PvpDuelRatings interface {
	Get(characterID int64, mode int) pvprating.Rating
	Settle(r pvprating.Result) []pvprating.Delta
	Board(mode int) []pvprating.Rating
}

/*
================
pvpDuelSeat

A queued character's place: its id, division and name, and the 2v2
party it queued with (zero for 1v1).
================
*/
type pvpDuelSeat struct {
	id       int64
	division string
	name     string
	party    uint64
}

/*
================
pvpDuelFighter

One fighter of a running match. home is where the trip home goes (the
stand when the match began); outsideMs is when the fighter left the
leash's radius, zero inside.
================
*/
type pvpDuelFighter struct {
	lastHitRound             uint8
	healing                  int64
	account                  string
	lastActive, activeRounds uint8
	damage                   int64
	hp, maxHP                uint32
	id                       int64
	name                     string
	side                     int
	mark                     int
	rating                   int
	home                     simulation.Spawn
	homeWorld                instance.ID
	outsideMs                int64
	// readyRound is the last round whose warmup the fighter called ready.
	readyRound uint8
	// correctedRound bounds protective returns even if a macro keeps walking.
	correctedRound uint8
	gone           bool
	// scene is the fighter's scene revision before the trip out; a
	// newer live scene is their arrival (pvpDuelReady).
	scene uint64
}

/*
================
pvpDuelMatch

One running match. phaseEndMs is when the phase ends; round counts the
rounds begun; wins holds each side's round wins. verdict is the
winning side once Over (-1 a void draw).
================
*/
type pvpDuelMatch struct {
	roundDamage [2]uint32
	roundHP     [2]uint16
	meterDirty  bool
	meterNext   int64
	completed   bool
	// id names the match to its spectators (pvpduel_watch.go).
	id         uint32
	division   string
	mode       int
	spot       int
	fighters   []*pvpDuelFighter
	phase      uint8
	phaseEndMs int64
	round      uint8
	wins       [2]uint8
	verdict    int
	deltas     map[int64]pvprating.Delta
	// arrivalEndMs ends the first warmup's wait for both arrivals; while
	// it waits, the countdown is held (phaseEndMs 0).
	arrivalEndMs int64
}

/*
================
pvpDuelEvent

The duel's state: the queues (one book per division), each queued
character's seat, the running matches and who fights in which.
================
*/
type pvpDuelEvent struct {
	mu       sync.Mutex
	ratings  PvpDuelRatings
	books    map[string]*pvpqueue.Book
	seats    map[int64]pvpDuelSeat
	matches  []*pvpDuelMatch
	fighting map[int64]*pvpDuelMatch
	upkeepMs int64
	asked    map[int64]int64
	invited  map[string]int64
	pickSpot func(n int) int
	draining atomic.Bool
	// lobby is each division's last lobby word, and listeners the
	// characters there that asked for it (pvpduel_lobby.go); unsettled
	// marks a division whose listeners last heard different words, so its
	// next upkeep speaks even when the lobby equals the last word.
	lobby     map[string]wire.PvpDuelLobby
	listeners map[string]map[int64]bool
	// readyAware are the characters whose client knows the ready count
	// (pvpduel_ready.go).
	readyAware map[int64]bool
	unsettled  map[string]bool
	// watchers are the spectators by character id, and lastMatchID the
	// last id given to a match (pvpduel_watch.go).
	watchers    map[int64]*pvpDuelWatcher
	lastMatchID uint32
}

/*
================
InstallPvpDuel

The composition root's install, only with EnvPvpQueue on.
================
*/
func (rt *Runtime) InstallPvpDuel(ratings PvpDuelRatings) {
	rt.pvpDuel = &pvpDuelEvent{ratings: ratings, books: map[string]*pvpqueue.Book{},
		seats: map[int64]pvpDuelSeat{}, fighting: map[int64]*pvpDuelMatch{}, asked: map[int64]int64{}, pickSpot: rand.IntN,
		lobby: map[string]wire.PvpDuelLobby{}, listeners: map[string]map[int64]bool{}, unsettled: map[string]bool{},
		readyAware: map[int64]bool{}, watchers: map[int64]*pvpDuelWatcher{}}
}

/*
================
pvpDuelEvent::book

The division's queue, made on first use. The caller holds mu.
================
*/
func (event *pvpDuelEvent) book(division string) *pvpqueue.Book {
	b := event.books[division]
	if b == nil {
		b = pvpqueue.New(pvpDuelModes)
		event.books[division] = b
	}
	return b
}

/*
================
pvpDuelEvent::askDue

Whether a character's request of one command may be answered now (the
pacing, pvpDuelAskGapMs); records it when it may.
================
*/
func (event *pvpDuelEvent) askDue(characterID int64, command uint8, nowMs int64) bool {
	event.mu.Lock()
	defer event.mu.Unlock()
	key := characterID*pvpDuelCommands + int64(command%pvpDuelCommands)
	if last, ok := event.asked[key]; ok && nowMs-last < pvpDuelAskGapMs {
		return false
	}
	event.asked[key] = nowMs
	return true
}

/*
================
pvpDuelEvent::forgetAsks

Drops a character's pacing (logout). The caller holds mu.
================
*/
func (event *pvpDuelEvent) forgetAsks(characterID int64) {
	for command := int64(0); command < pvpDuelCommands; command++ {
		delete(event.asked, characterID*pvpDuelCommands+command)
	}
}

/*
================
HandlePvpDuelRequest

The 0x7FE1 door. Silent while the switch is off, so a client learns
the duel exists only from the status answer.
================
*/
func (rt *Runtime) HandlePvpDuelRequest(division string, c *enterworld.Character, payload []byte) OpResult {
	if rt.pvpDuel == nil || rt.pvpDuel.draining.Load() || c == nil || len(payload) < pvpDuelRequestMin {
		return OpResult{DiagnosticRefusal: "pvp-duel-off"}
	}
	if !rt.pvpDuel.askDue(c.ID, payload[0], rt.Now().UnixMilli()) {
		return OpResult{DiagnosticRefusal: "pvp-duel-paced"}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	switch payload[0] {
	case wire.PvpDuelJoin:
		if len(payload) < pvpDuelJoinLength {
			return OpResult{DiagnosticRefusal: "pvp-duel-short"}
		}
		return rt.pvpDuelJoin(division, c, int(payload[1]))
	case wire.PvpDuelLeave:
		return rt.pvpDuelLeave(division, c)
	case wire.PvpDuelStatus:
		return rt.pvpDuelStatusAnswer(division, c.ID, payload)
	case wire.PvpDuelBoard:
		if len(payload) < pvpDuelBoardLength {
			return OpResult{DiagnosticRefusal: "pvp-duel-short"}
		}
		page := int(payload[2]) | int(payload[3])<<8
		return OpResult{Frames: []wire.Frame{rt.pvpDuelBoardFrame(division, c.ID, int(payload[1]), page)}}
	case wire.PvpDuelMatches:
		if len(payload) < pvpDuelMatchesLength {
			return OpResult{DiagnosticRefusal: "pvp-duel-short"}
		}
		return OpResult{Frames: []wire.Frame{rt.pvpDuelMatchesFrame(division, int(binary.LittleEndian.Uint16(payload[1:])))}}
	case wire.PvpDuelWatch:
		if len(payload) < pvpDuelWatchLength {
			return OpResult{DiagnosticRefusal: "pvp-duel-short"}
		}
		return rt.pvpDuelWatch(division, c, binary.LittleEndian.Uint32(payload[1:]))
	case wire.PvpDuelUnwatch:
		return rt.pvpDuelUnwatch(c)
	case wire.PvpDuelSurrender:
		return rt.pvpDuelSurrender(c)
	case wire.PvpDuelReady:
		return rt.pvpDuelPressReady(c)
	}
	return OpResult{DiagnosticRefusal: "pvp-duel-command"}
}

/*
================
pvpDuelFrame
================
*/
func pvpDuelFrame(payload []byte) wire.Frame {
	return wire.Frame{Opcode: wire.OpPvpDuelEvent, Payload: payload}
}

/*
================
pvpDuelRefusal
================
*/
func pvpDuelRefusal(code uint8) OpResult {
	return OpResult{Frames: []wire.Frame{pvpDuelFrame(wire.EncodePvpDuelRefusal(code))}}
}

/*
================
pvpDuelPush

Sends frames to one character by name, outside any request.
================
*/
func (rt *Runtime) pvpDuelPush(division, name string, frames ...wire.Frame) {
	if rt.PushCharacterFrames == nil || name == "" {
		return
	}
	rt.PushCharacterFrames(division, name, frames)
}

/*
================
pvpDuelRoster

The characters the board shows, by id: live records that are not
public-hidden. Indexed once per answer.
================
*/
func (rt *Runtime) pvpDuelRoster(division string) map[int64]*enterworld.Character {
	roster := map[int64]*enterworld.Character{}
	for _, c := range rt.deps.CharactersForDivision(division) {
		if c != nil && !c.DeletePending && !c.PublicHidden {
			roster[c.ID] = c
		}
	}
	return roster
}

/*
================
pvpDuelStanding

One mode's standing of a character, its rank on the visible board.
================
*/
func pvpDuelStanding(r pvprating.Rating, board []pvprating.Rating) wire.PvpDuelStanding {
	return wire.PvpDuelStanding{Rating: uint16(r.Rating), Wins: uint32(r.Wins), Losses: uint32(r.Losses),
		Rank: uint32(pvprating.RankOf(board, r.CharacterID))}
}

/*
================
pvpDuelStatusFrame

The queue state and both standings, ranked on the visible board as
the PvP Kings answer ranks them. The wait and the estimate are read
now; the client counts the wait on from here.
================
*/
func (rt *Runtime) pvpDuelStatusFrame(division string, characterID int64) wire.Frame {
	event := rt.pvpDuel
	info := wire.PvpDuelStatusInfo{}
	event.mu.Lock()
	seat, queued := event.seats[characterID]
	if queued {
		if entry, ok := event.book(seat.division).Find(characterID); ok {
			waited := rt.Now().Sub(entry.JoinedAt)
			info.QueuedMode = uint8(entry.Mode)
			info.WaitedMs = uint32(max(waited.Milliseconds(), 0))
			info.EstimateMs = uint32(event.book(seat.division).Estimate(entry.Mode, entry.Rating).Milliseconds())
		}
	}
	event.mu.Unlock()
	roster := rt.pvpDuelRoster(division)
	for i, mode := range []int{pvprating.Mode1v1, pvprating.Mode2v2} {
		board := pvprating.Visible(event.ratings.Board(mode), func(id int64) bool { return roster[id] != nil })
		info.Standings[i] = pvpDuelStanding(event.ratings.Get(characterID, mode), board)
	}
	return pvpDuelFrame(wire.EncodePvpDuelStatus(info))
}

/*
================
pvpDuelBoardFrame

One page of the PvP Kings board and the asker's own row. Hidden and
deleted characters have no row and take no rank (pvprating.Visible).
================
*/
func (rt *Runtime) pvpDuelBoardFrame(division string, characterID int64, mode, page int) wire.Frame {
	if !pvprating.ValidMode(mode) {
		mode = pvprating.Mode1v1
	}
	roster := rt.pvpDuelRoster(division)
	board := pvprating.Visible(rt.pvpDuel.ratings.Board(mode), func(id int64) bool { return roster[id] != nil })
	pages := (len(board) + pvpDuelBoardPageSize - 1) / pvpDuelBoardPageSize
	// A page past the end (the board shrank under an open window) answers
	// the last page, which the client then shows.
	page = max(min(page, pages-1), 0)
	rows, total := pvprating.Page(board, page, pvpDuelBoardPageSize)
	out := wire.PvpDuelBoardPage{Mode: uint8(mode), Page: uint16(page), Total: uint32(total), Pages: uint16(pages)}
	for i, r := range rows {
		out.Rows = append(out.Rows, pvpDuelBoardRow(r, page*pvpDuelBoardPageSize+i+1, roster[r.CharacterID]))
	}
	if rank := pvprating.RankOf(board, characterID); rank > 0 {
		own := pvpDuelBoardRow(board[rank-1], rank, roster[characterID])
		out.Own = &own
	}
	return pvpDuelFrame(wire.EncodePvpDuelBoard(out))
}

/*
================
pvpDuelBoardRow
================
*/
func pvpDuelBoardRow(r pvprating.Rating, rank int, c *enterworld.Character) wire.PvpDuelBoardRow {
	row := wire.PvpDuelBoardRow{Rank: uint32(rank), Rating: uint16(r.Rating), Wins: uint32(r.Wins), Losses: uint32(r.Losses)}
	if c == nil {
		return row
	}
	row.Name = c.Name
	if c.Level != nil {
		row.Level = uint16(*c.Level)
	}
	return row
}
