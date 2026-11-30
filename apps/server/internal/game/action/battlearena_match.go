/*
===========================================================================

battlearena_match.go - the Battle Arena match owner

Port-only, not native (#3910). A window's close hands its applications
here by (mode, rule) bucket (battlearena.go); the matcher fields them
(world/battlearena/field.go) and each plan becomes a match on its own
layer of the arena world its rule and size pick. The reference
server's match, as this file runs it:

  - The arena opens and its fighters are moved to their side's gate
    (side 0 at the world's A gate, side 1 at its B gate); a fighter
    whose move is refused hears {0xFF, 8} and stays on the match's list
    unseated. Once the bucket's matches stand, the whole server hears
    the arena set ({4, mode, rule}), and each match's seated fighters
    the match state ({0xFF, 0xF0}). Fifteen seconds later the match
    begins ({8} with the play time, 600,000 ms; see worlds.go for the
    clock).
  - The Score world raises its band's monsters (spawns.go). Points come
    from kills (battlearena_score.go). The Flag world stands its poles
    and scores flags and kills (battlearena_flag.go, world/battlearena
    flag.go). A fallen participant's revival request is queued: they
    hear {0xFF, 0xF1} and ten seconds later revive at their gate
    inside the arena at full HP/MP with no EXP lost (battlearena_revival.go;
    the camp revival rebirth.go owns, camp* below). Once less than
    25 s of the match remain the queue revives nobody.
  - The clock decides the outcome once less than fifteen seconds of
    the match remain; everyone still in the match hears their result
    ({9}) and is paid: the mode's coins as the arena coin item and the
    result's skill EXP. At the match's end (worlds.go EvacuateAfterMs
    after the verdict) the arena closes: the whole server hears the end
    ({5, mode}) and everyone returns to where they entered from.

Each fighter carries their side as the event team while they stand in
the layer (battleArenaTeam). Leaving the arena (walking out; the return
scroll is refused inside, returnscroll.go) gives up the seat and the team.
Logging out inside the layer gives up the seat, the list entry and the
revival at the logout itself; the next entry sends the fighter home
(battlearena_reentry.go). Lock order: the division lane first, then the match lock; the
match lock is never held across a call that takes the lane.

===========================================================================
*/

package action

import (
	"sort"
	"sync"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

// battleArenaDeadlineSlackMs keeps a layer's deadline past the match's
// own close, so the instance owner never retires a match still ending.
const battleArenaDeadlineSlackMs int64 = 5 * 60 * 1000

// battleArenaOutcomeOpen marks a match whose clock has not decided.
const battleArenaOutcomeOpen = -1

// battleArenaNoSeat is the side byte of a fighter off the side seats,
// the reference server's seat lookup's miss.
const battleArenaNoSeat uint8 = 0xFF

/*
================
battleArenaParticipant

One fielded fighter: their side, whether they still stand in the
match, whether they are still on its list, and their points.
================
*/
type battleArenaParticipant struct {
	fighter battlearena.Fighter
	side    int
	entered bool
	// delisted marks a fighter off the match's list and side seats:
	// the reference server's list of fielded fighters, which its sends
	// walk, and its side map lose an entry only when its fighter logs
	// out inside an arena world (the leave with reason 4), at the
	// logout itself, never when they walk or scroll out
	// (battleArenaLogoutLeave).
	delisted bool
	// unseated marks a fighter whose move into the layer was refused:
	// the reference server's fielding put them on the list, which the
	// begin, the scores and the Flag drop and placement notices walk,
	// but a refused move leaves them off the side seats, which the
	// match state, the Flag take notices and the rank rows' side byte
	// read. They never enter, so they score, fight and are paid nothing.
	unseated bool
	points   int
	// pose is the participant's live place at the last reconciliation
	// (the Flag rule drops a leaver's flag there).
	pose    simulation.Spawn
	hasPose bool
}

/*
================
battleArenaParticipant.listedLocked

Whether a participant is still on the match's list. The caller holds
the match's mu.
================
*/
func (p *battleArenaParticipant) listedLocked() bool {
	return p != nil && !p.delisted
}

/*
================
battleArenaRespawn

A monster spot owed a respawn at an instant.
================
*/
type battleArenaRespawn struct {
	spot int
	atMs int64
}

/*
================
battleArenaMatch

One running match on its own layer. mu guards every field below the
identity; the identity fields never change after the match publishes.
================
*/
type battleArenaMatch struct {
	division string
	lease    instance.Lease
	world    battlearena.World
	plan     battlearena.Plan
	spawns   []battlearena.Spawn

	mu           sync.Mutex
	beginMs      int64
	endsMs       int64 // the verdict
	clockEndsMs  int64 // the timer plate's end: the begin plus the play time
	closeMs      int64
	begun        bool
	participants map[int64]*battleArenaParticipant
	byGid        map[uint32]int64
	order        []int64
	score        [2]int
	outcome      int
	monsters     map[uint32]int
	respawns     []battleArenaRespawn
	scoresDirty  bool
	lastScoresMs int64
	// lastPaceMs is the rule pacer's last firing (the begin until the
	// first) and paces its firings since the last match state.
	lastPaceMs int64
	paces      int
	dues       []battleArenaDue
	// revivals holds each queued fallen participant's revival instant,
	// by character id, and stopRevivalMs the instant the queue stops
	// reviving (battlearena_revival.go).
	revivals      map[int64]int64
	stopRevivalMs int64
	// ticketRate is the world's ticket drop rate and ticket the match's
	// running roll (battlearena_ticket.go).
	ticketRate int
	ticket     battlearena.TicketDiffusion
	// flag is the Flag rule's state (nil under the Score rule) and
	// flagBase its objects' identity block (battlearena_flag.go).
	flag     *battlearena.FlagField
	flagBase uint32
	// endNoticed marks a match whose close has sent the end notice
	// (battleArenaEndNotices); endHeld, one whose end a window's close
	// sent ahead of this tick's match step (battleArenaEndDecided), so
	// that step keeps its layer for a tick.
	endNoticed bool
	endHeld    bool
	// present says whether a fighter is on the server at all, wherever
	// they stand (battleArenaPresent); the rank rows read it. Set at the
	// start; nil counts everyone present.
	present func(name string) bool
}

/*
================
battleArenaDue

One participant owed a result: the clock decided; the drain pays it
with no lock held.
================
*/
type battleArenaDue struct {
	name   string
	result int
}

/*
================
battleArenaMatches

The running matches, guarded by the event's matches lock.
================
*/
type battleArenaMatches struct {
	mu   sync.Mutex
	list []*battleArenaMatch
	// flagSeq hands each Flag match its object identity block.
	flagSeq uint32
}

/*
================
battleArenaStartMatch

One plan's match: the layer opens, every fighter is listed and moved
to their side's gate, and the band's monsters stand; the arm and the
state sync are the caller's (battleArenaField). The entry conditions
are not asked again: the close asked them before fielding
(battleArenaCheckEntries). The reference server's per-fighter transfer
asks three things and answers each fighter its fielding listed:

  - the fighter is no longer on the server (logged out since the
    check): seated on their side all the same, never moved, nobody
    told; the side seat lets the match state and the Flag take notices
    reach them should they log back in, but they never enter, so they
    fight, score and are paid nothing;
  - the move is refused (battleArenaTransfer fails: the layer is gone,
    or the relocation is refused; natively a missing instance, an
    unresolved gate or a teleport the destination check refuses): they
    hear {0xFF, 8} (the later client's "entrance failed") and stay on
    the list unseated, off the side seats;
  - the move goes through: seated and entered.

Nobody arriving gives the layer back (inference: the reference server
closes an instance with nobody in it); a layer that cannot open answers
every fighter 7 (battleArenaNoMatchWorld). Returns the running
match, nil for none.
================
*/
func (rt *Runtime) battleArenaStartMatch(plan battlearena.Plan, nowMs int64) *battleArenaMatch {
	if rt.Monsters == nil || rt.battleArena == nil {
		return nil
	}
	world, ok := battlearena.WorldFor(plan.Rule, plan.Size)
	if !ok {
		rt.battleArenaRelay(plan.Division, rt.battleArenaNoMatchWorld(plan))
		return nil
	}
	lease, status := rt.OpenInstanceWorld(InstanceOpenRequest{
		Division:   plan.Division,
		Definition: instance.DefinitionID(world.ID),
		DeadlineMs: nowMs + battlearena.StartCountdownMs + battlearena.PlayMs + battlearena.EvacuateAfterMs + battleArenaDeadlineSlackMs,
	})
	if status != instance.Success {
		rt.battleArenaRelay(plan.Division, rt.battleArenaNoMatchWorld(plan))
		return nil
	}
	match := &battleArenaMatch{
		division:    plan.Division,
		lease:       lease,
		world:       world,
		plan:        plan,
		spawns:      battlearena.SpawnsFor(world, plan.Band),
		beginMs:     nowMs + battlearena.StartCountdownMs,
		endsMs:      nowMs + battlearena.PlayMs - battlearena.EndPlayBeforeMs,
		clockEndsMs: nowMs + battlearena.StartCountdownMs + battlearena.PlayMs,
		// The define ends PlayMs after the arm (worlds.go).
		stopRevivalMs: nowMs + battlearena.PlayMs - battlearena.StopRevivalBeforeMs,
		revivals:      make(map[int64]int64),
		ticketRate:    world.TicketDropRate,
		participants:  make(map[int64]*battleArenaParticipant),
		byGid:         make(map[uint32]int64),
		outcome:       battleArenaOutcomeOpen,
		monsters:      make(map[uint32]int),
		present: func(name string) bool {
			return rt.battleArenaPresent(plan.Division, name)
		},
	}
	if world.Rule == battlearena.RuleFlag {
		match.flag = battlearena.NewFlagField(battlearena.PolesFor(world))
		match.flagBase = rt.battleArenaFlagBlock()
	}
	var leftBehind []battleArenaRefusal
	entered := 0
	for side, fighters := range plan.Sides {
		for _, fighter := range fighters {
			// The entry conditions were the close's (battleArenaCheckEntries);
			// the transfer asks only whether the fighter is still on the
			// server and whether the move goes through.
			unlock := rt.lockDivision(plan.Division)
			character := rt.findCharacter(plan.Division, fighter.Name)
			unlock()
			p := &battleArenaParticipant{fighter: fighter, side: side}
			switch {
			case character == nil || !rt.battleArenaPresent(plan.Division, fighter.Name):
				// Gone from the server since the close: seated, never moved,
				// and nobody hears a word.
			case rt.battleArenaTransfer(plan.Division, character, lease, battleArenaGateSpawn(world, side), side) == instance.Success:
				p.entered = true
				entered++
			default:
				p.unseated = true
				leftBehind = append(leftBehind, battleArenaRefusal{name: fighter.Name, code: battlearena.RefuseEntranceFailed})
			}
			match.participants[fighter.CharacterID] = p
			match.byGid[fighter.Gid] = fighter.CharacterID
			match.order = append(match.order, fighter.CharacterID)
		}
	}
	rt.battleArenaRefuse(plan.Division, leftBehind)
	if entered == 0 {
		rt.CloseInstanceWorld(plan.Division, lease)
		return nil
	}
	for spot := range match.spawns {
		rt.battleArenaRaise(match, spot, match.spawns[spot].Count, nowMs)
	}
	rt.battleArena.matches.mu.Lock()
	rt.battleArena.matches.list = append(rt.battleArena.matches.list, match)
	rt.battleArena.matches.mu.Unlock()
	return match
}

/*
================
battleArenaRaise

One monster spot's kind, raised in the match's layer: count of it
each at its own native nest draw inside the row's radius at its rarity (the row's count when
the arena opens, one per kill when a spot respawns). A kind the tree's monster
data lacks raises nothing (two of the Score rows' Qin-Shi clones are
absent from the shipped tables); the spot is logged once and scores
nothing.
================
*/
func (rt *Runtime) battleArenaRaise(match *battleArenaMatch, spot, count int, nowMs int64) {
	row := match.spawns[spot]
	ref, ok := rt.Monsters.ReferenceByCodename(row.Codename)
	if !ok {
		log.WithField("kind", row.Codename).Debug("battle arena: score monster not in the monster data; spot skipped")
		return
	}
	// Each monster draws its own point inside the row's radius and keeps
	// it as its home, so a respawn lands somewhere new and the spot's
	// monsters roam it instead of standing on one point (#3910).
	gids := rt.Monsters.SpawnGMMonstersTracked(simulation.GMMonsterSpawn{
		Division:   match.division,
		Population: match.lease,
		RefObjID:   ref.RefObjID,
		Count:      uint8(max(count, 1)),
		Type:       row.Rarity,
		Position:   simulation.Spawn{RegionID: row.RegionID, X: row.X, Y: row.Y, Z: row.Z},
		NestRadius: row.Radius,
		NowMs:      nowMs,
	})
	match.mu.Lock()
	for _, gid := range gids {
		match.monsters[gid] = spot
	}
	match.mu.Unlock()
}

/*
================
battleArenaTell

Frames to every participant still on the match's list, wherever they
stand: the reference server's begin, team score and flag notices walk
the list of fielded fighters and reach every one still found, in the
arena or not; its match state walks the side map, which holds the same
fighters.
================
*/
func (rt *Runtime) battleArenaTell(match *battleArenaMatch, frames []wire.Frame) {
	if rt.PushCharacterFrames == nil || len(frames) == 0 {
		return
	}
	match.mu.Lock()
	names := make([]string, 0, len(match.order))
	for _, id := range match.order {
		if p := match.participants[id]; p.listedLocked() {
			names = append(names, p.fighter.Name)
		}
	}
	match.mu.Unlock()
	for _, name := range names {
		rt.PushCharacterFrames(match.division, name, frames)
	}
}

/*
================
battleArenaTellSeated

battleArenaTell for the side seats only: every listed participant but
the unseated, the reference server's match state walking the side map,
not the list.
================
*/
func (rt *Runtime) battleArenaTellSeated(match *battleArenaMatch, frames []wire.Frame) {
	if rt.PushCharacterFrames == nil || len(frames) == 0 {
		return
	}
	match.mu.Lock()
	names := make([]string, 0, len(match.order))
	for _, id := range match.order {
		if p := match.participants[id]; p.listedLocked() && !p.unseated {
			names = append(names, p.fighter.Name)
		}
	}
	match.mu.Unlock()
	for _, name := range names {
		rt.PushCharacterFrames(match.division, name, frames)
	}
}

/*
================
advanceBattleArenaMatches

The match tick: reconciliation, the begin, the paced rule tick
(respawns, the score update and, on the same firing, the due revivals,
whose frames it returns), the clock's end with its rewards, and the
close.
================
*/
func (rt *Runtime) advanceBattleArenaMatches(nowMs int64) []simulation.DivisionFrames {
	if rt.battleArena == nil {
		return nil
	}
	rt.battleArena.matches.mu.Lock()
	matches := append([]*battleArenaMatch(nil), rt.battleArena.matches.list...)
	rt.battleArena.matches.mu.Unlock()
	var out []simulation.DivisionFrames
	ended := map[int]bool{}
	for _, match := range matches {
		rt.battleArenaReconcile(match)
		if rt.battleArenaTickMatch(match, nowMs) {
			out = append(out, rt.battleArenaReviveDue(match, nowMs)...)
		}

		match.mu.Lock()
		dues := match.dues
		match.dues = nil
		closeNow := match.closeMs != 0 && nowMs >= match.closeMs
		notice := closeNow && !match.endNoticed
		if notice {
			match.endNoticed = true
		}
		heldBack := match.endHeld
		match.endHeld = false
		match.mu.Unlock()
		for _, due := range dues {
			rt.battleArenaPay(match, due)
		}
		if !closeNow {
			continue
		}
		if notice {
			if !ended[match.plan.Mode] {
				ended[match.plan.Mode] = true
				out = append(out, rt.battleArenaEndNotices(match.plan.Mode)...)
			}
			// The end goes out with this tick's publication and the
			// layer closes on the next tick, so every client hears
			// the end before its teleport (the evacuation's moves
			// are pushed at once). The reference evacuation comes
			// later still: the game server tells the shard manager
			// the mode closed, and the shard manager then asks it to
			// close each of the mode's layers, which moves the
			// residents out.
			continue
		}
		if heldBack {
			continue
		}
		rt.CloseInstanceWorld(match.division, match.lease)
		// An evacuation still underway keeps the match until the
		// instance owner has released the lease.
		if live, open := rt.Monsters.PopulationLease(match.division, match.lease.ID); open && live == match.lease {
			continue
		}
		rt.battleArena.matches.mu.Lock()
		for index, held := range rt.battleArena.matches.list {
			if held == match {
				rt.battleArena.matches.list = append(rt.battleArena.matches.list[:index], rt.battleArena.matches.list[index+1:]...)
				break
			}
		}
		rt.battleArena.matches.mu.Unlock()
	}
	return out
}

/*
================
battleArenaTickMatch

One match, one tick: the begin, the rule pacer and, when it fires, the
rule's tick, then the verdict. Returns whether the pacer fired, so the
caller runs the due revivals (part of the rule's tick) only then.

The reference server's manager runs the rule's tick only while the
match has begun (more than its start time plus the 15 s countdown),
its ended flag (set by the verdict) is clear, and the instance pacer
fires. The pacer fires once MORE than battlearena.RulePaceMs has passed
since its last firing (the begin before the first), records the firing
instant, and on every battlearena.SyncEveryPaces-th firing sends the
match state {0xFF, 0xF0} before the rule's tick. The rule's tick then
runs the due revivals, the Flag rule's due takes and placements and its
carry sweep, the paced team score (sent once dirty and MORE than
battlearena.ScoreBroadcastEveryMs after the last) and the Score rule's
due respawns. A respawn that falls due in the countdown waits for the
begin's first firing; one still queued at the verdict never comes, and
the close takes the layer with its monsters. The port decides the
verdict after the rule's tick of the same instant (natively the verdict
is a separate event; either order is one instant).
================
*/
func (rt *Runtime) battleArenaTickMatch(match *battleArenaMatch, nowMs int64) bool {
	match.mu.Lock()
	begin := !match.begun && nowMs >= match.beginMs
	if begin {
		match.begun = true
		match.lastPaceMs = match.beginMs
	}
	paced := match.begun && match.closeMs == 0 && nowMs-match.lastPaceMs > battlearena.RulePaceMs
	var syncFrame []byte
	if paced {
		match.lastPaceMs = nowMs
		match.paces++
		if match.paces >= battlearena.SyncEveryPaces {
			match.paces = 0
			syncFrame = wire.EncodeBattleArenaSync(uint32(match.clockEndsMs), uint32(nowMs), uint8(match.plan.Mode), uint8(match.plan.Rule))
		}
	}
	var due []int
	kept := match.respawns[:0]
	for _, respawn := range match.respawns {
		if paced && nowMs >= respawn.atMs {
			due = append(due, respawn.spot)
			continue
		}
		kept = append(kept, respawn)
	}
	match.respawns = kept
	match.mu.Unlock()

	if begin {
		frames := []wire.Frame{{Opcode: wire.OpBattleArenaNotice,
			Payload: wire.EncodeBattleArenaBegin(uint32(battlearena.PlayMs))}}
		rt.battleArenaTell(match, frames)
	}
	if syncFrame != nil {
		rt.battleArenaTellSeated(match, []wire.Frame{{Opcode: wire.OpBattleArenaNotice, Payload: syncFrame}})
	}
	if paced {
		rt.battleArenaFlagTick(match, nowMs)
	}

	match.mu.Lock()
	scores := paced && match.scoresDirty && nowMs-match.lastScoresMs > battlearena.ScoreBroadcastEveryMs
	var scoreFrame []byte
	if scores {
		scoreFrame = match.scoresFrameLocked()
		match.scoresDirty = false
		match.lastScoresMs = nowMs
	}
	ended := match.begun && match.closeMs == 0 && nowMs >= match.endsMs
	verdictStop := ""
	if ended {
		// The verdict first flushes a pending team score, with no time
		// test, before the Flag clear and before the end notices: both
		// rules' verdict entry sends the score whenever it is dirty.
		if match.scoresDirty {
			scores = true
			scoreFrame = match.scoresFrameLocked()
			match.scoresDirty = false
			match.lastScoresMs = nowMs
		}
		match.closeMs = nowMs + battlearena.EvacuateAfterMs
		if match.flag != nil {
			// The verdict's clear ends only the first take or placement
			// still running (its pole frees, its actor stops) before it
			// decides; any other keeps its pole and its actor busy until
			// the close, unfinished, as the rule's tick, which alone
			// finishes one, stops with the verdict.
			if actor, ok := match.flag.CancelFirst(); ok {
				if p := match.participants[actor]; p != nil {
					verdictStop = p.fighter.Name
				}
			}
			match.score = match.flag.Totals()
		}
		match.outcome = battlearena.Verdict(match.score)
		// Every listed fighter is owed the verdict; the pay tells and
		// pays only those still in the layer (battleArenaPay).
		for _, id := range match.order {
			if p := match.participants[id]; p.listedLocked() {
				match.dues = append(match.dues, battleArenaDue{
					name: p.fighter.Name, result: battlearena.ResultFor(match.outcome, p.side),
				})
			}
		}
	}
	match.mu.Unlock()

	for _, spot := range due {
		rt.battleArenaRaise(match, spot, 1, nowMs)
	}
	if scores {
		rt.battleArenaTell(match, []wire.Frame{{Opcode: wire.OpBattleArenaNotice, Payload: scoreFrame}})
	}
	if verdictStop != "" {
		// The clear stops its actor only while they are still found.
		unlock := rt.lockDivision(match.division)
		if c := rt.findCharacter(match.division, verdictStop); rt.battleArenaOnline(match, c) {
			rt.battleArenaFlagStop(match.division, c)
		}
		unlock()
	}
	return paced
}

/*
================
battleArenaMatch.scoresFrameLocked

The team score and the five strongest scorers. A row keeps its points
whatever became of its scorer: the reference server's rank list holds
each top scorer's object id and points, which no leave touches, and
reads the side and the name afresh at every send. The side comes from
the side seats, so a scorer whose logout took them off the match
(delisted) rows as 0xFF, the seat lookup's miss; the name (the job
alias in the job arena, battleArenaShownName) comes from the scorer's
live object, so one not on the server at the send rows
with an empty name, and with their own name again once they log back
in. The caller holds mu.
================
*/
func (match *battleArenaMatch) scoresFrameLocked() []byte {
	if match.flag != nil {
		totals := match.flag.Totals()
		return wire.EncodeBattleArenaFlagScores(uint32(totals[0]), uint32(totals[1]))
	}
	var rows []wire.BattleArenaRankRow
	for _, id := range match.order {
		p := match.participants[id]
		if p == nil || p.points <= 0 {
			continue
		}
		row := wire.BattleArenaRankRow{Side: uint8(p.side), Name: battleArenaShownName(match.plan.Mode, p.fighter), Points: uint32(p.points)}
		if !p.listedLocked() || p.unseated {
			row.Side = battleArenaNoSeat
		}
		if match.present != nil && !match.present(p.fighter.Name) {
			row.Name = ""
		}
		rows = append(rows, row)
	}
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].Points > rows[j].Points })
	if len(rows) > battlearena.RankListSize {
		rows = rows[:battlearena.RankListSize]
	}
	return wire.EncodeBattleArenaScores(uint32(match.score[0]), uint32(match.score[1]), rows)
}

/*
================
battleArenaReconcile

Participants who left the arena layer (walked or scrolled out, or sent
home by a later entry) give up their seat (a logout inside the layer
gave it up already, battleArenaLogoutLeave); their return anchor is
cleared so the closing layer cannot pull them back. The dead stay: they revive at their gate.
Anyone without a live scene in the layer loses a queued revival
(battlearena_revival.go).
================
*/
func (rt *Runtime) battleArenaReconcile(match *battleArenaMatch) {
	match.mu.Lock()
	entered := make([]*battleArenaParticipant, 0, len(match.order))
	for _, id := range match.order {
		if p := match.participants[id]; p != nil && p.entered {
			entered = append(entered, p)
		}
	}
	match.mu.Unlock()

	var gone []*battleArenaParticipant
	var offline []int64
	poses := make(map[*battleArenaParticipant]simulation.Spawn, len(entered))
	for _, p := range entered {
		unlock := rt.lockDivision(match.division)
		character := rt.findCharacter(match.division, p.fighter.Name)
		left := character == nil || instance.ID(domain.CharacterWorldInstance(character)) != match.lease.ID
		if !left {
			poses[p] = rt.LiveSpawnFor(match.division, character)
		}
		if !rt.battleArenaOnline(match, character) {
			id := p.fighter.CharacterID
			if character != nil {
				id = character.ID
			}
			offline = append(offline, id)
		}
		unlock()
		if !left {
			continue
		}
		gone = append(gone, p)
		if character != nil {
			rt.deps.UpdateDeferred(character, "battle-arena-anchor-clear", func() bool {
				if character.World != nil {
					character.World.InstanceReturn = nil
				}
				return true
			})
		}
	}
	match.mu.Lock()
	for p, pose := range poses {
		p.pose, p.hasPose = pose, true
	}
	for _, id := range offline {
		match.dropRevivalLocked(id)
	}
	var pushes []battleArenaPush
	for _, p := range gone {
		p.entered = false
		pushes = append(pushes, rt.battleArenaFlagDropLocked(match, p)...)
	}
	match.mu.Unlock()
	rt.battleArenaPushAll(match.division, pushes)
}

/*
================
battleArenaPay

One participant's result, with no lane held: the result frame, the
skill EXP and the coins. Coins a full bag cannot take are lost, and the
player hears so ({0xFF, 0xF2}); the skill EXP pays regardless. The
reference server's verdict walks the match's list and tells and pays
only a fighter whose object is still found and stands in the match's
own world instance: one who left the layer or is logged out at the
verdict hears nothing and is paid nothing (battleArenaOnline).
================
*/
func (rt *Runtime) battleArenaPay(match *battleArenaMatch, due battleArenaDue) {
	unlock := rt.lockDivision(match.division)
	character := rt.findCharacter(match.division, due.name)
	present := rt.battleArenaOnline(match, character)
	unlock()
	if !present {
		return
	}
	coins := battlearena.Coins(match.plan.Mode, due.result)
	var basis int64
	if levels := rt.deps.LevelData(); levels != nil {
		basis, _ = levels.MonsterExpBasis(rewardLevel(character))
	}
	skillExp := battlearena.SkillExp(match.world, due.result, basis)
	frames := []wire.Frame{{Opcode: wire.OpBattleArenaNotice, Payload: wire.EncodeBattleArenaResult(
		uint8(match.plan.Mode), battlearena.WireOutcome(due.result), uint8(coins), uint32(skillExp))}}
	// The reward is fixed: the result frame names it and the reference
	// server pays that amount, so the growth rates (which scale kill gains)
	// never touch it. Scaled, a level-90 win of tens of thousands saturated
	// the skill-EXP dword under the beta growth.
	if rt.GrantFixedSkillExperience != nil && skillExp > 0 {
		if granted, ok := rt.GrantFixedSkillExperience(character, skillExp); ok {
			frames = append(frames, granted...)
		}
	}
	if coins > 0 {
		grant := []inventory.ItemAmount{{Codename: battlearena.CoinCodename, Count: uint32(coins)}}
		if grantable, missing := rt.styriaGrantableItems(grant); len(missing) > 0 {
			log.WithField("item", battlearena.CoinCodename).Warn("battle arena: the arena coin is not in the item data; coins skipped")
		} else if err := rt.OperatorGrantItems(match.division, due.name, grantable); err != nil {
			frames = append(frames, wire.Frame{Opcode: wire.OpBattleArenaNotice, Payload: wire.EncodeBattleArenaRewardLost()})
		}
	}
	if rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(match.division, due.name, frames)
	}
}

/*
================
battleArenaMatchOf

The running match a character stands in as an entered participant, or
nil.
================
*/
func (rt *Runtime) battleArenaMatchOf(division string, character *enterworld.Character) *battleArenaMatch {
	if rt.battleArena == nil || character == nil {
		return nil
	}
	rt.battleArena.matches.mu.Lock()
	matches := append([]*battleArenaMatch(nil), rt.battleArena.matches.list...)
	rt.battleArena.matches.mu.Unlock()
	for _, match := range matches {
		if match.division != division {
			continue
		}
		match.mu.Lock()
		p := match.participants[character.ID]
		in := p != nil && p.entered
		match.mu.Unlock()
		if in {
			return match
		}
	}
	return nil
}

/*
================
battleArenaResidentMatch

The camp match a character revives in: an entered participant standing
in the match's own admitted layer. The caller holds the division door.
================
*/
func (rt *Runtime) battleArenaResidentMatch(division string, character *enterworld.Character) *battleArenaMatch {
	match := rt.battleArenaMatchOf(division, character)
	if match == nil || instance.ID(domain.CharacterWorldInstance(character)) != match.lease.ID {
		return nil
	}
	admitted, ok := rt.EntryPopulationLease(division, character.Name)
	if !ok || admitted != match.lease {
		return nil
	}
	return match
}

/*
================
battleArenaMatch.campRebirthPoint

A fallen participant's revival: their side's gate in the match's layer,
until the revivals stop. Only the revival queue revives an arena
fighter (battlearena_revival.go): the request itself never reaches
rebirth.go's choice, so no town revival follows the stop either.
================
*/
func (match *battleArenaMatch) campRebirthPoint(characterID, nowMs int64) (travelPoint, bool) {
	match.mu.Lock()
	defer match.mu.Unlock()
	p := match.participants[characterID]
	if p == nil || !p.entered || match.closeMs != 0 || nowMs >= match.stopRevivalMs {
		return travelPoint{}, false
	}
	return travelPoint{spawn: battleArenaGateSpawn(match.world, p.side), world: match.lease.ID}, true
}

/*
================
battleArenaMatch.campLease
================
*/
func (match *battleArenaMatch) campLease() instance.Lease {
	return match.lease
}

/*
================
battleArenaMatch.campSceneFrames

A revived participant's re-entry: the arena set, the match
state (the time left, which re-arms the timer plate) and then the current
scores. The arena set clears the client's rank window and the paced score
update only goes out on the next change, so without the scores frame the
re-entered client held an empty rank list (and, under the Flag rule, no
team counter) until someone scored again.
================
*/
func (match *battleArenaMatch) campSceneFrames(rt *Runtime, _, nowMs int64) []wire.Frame {
	match.mu.Lock()
	defer match.mu.Unlock()
	mode, rule := uint8(match.plan.Mode), uint8(match.plan.Rule)
	frames := []wire.Frame{
		{Opcode: wire.OpBattleArenaNotice, Payload: wire.EncodeBattleArenaArm(mode, rule)},
		{Opcode: wire.OpBattleArenaNotice, Payload: wire.EncodeBattleArenaSync(uint32(match.clockEndsMs), uint32(nowMs), mode, rule)},
		{Opcode: wire.OpBattleArenaNotice, Payload: match.scoresFrameLocked()},
	}
	return frames
}
