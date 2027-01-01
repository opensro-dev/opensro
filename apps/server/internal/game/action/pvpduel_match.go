/*
===========================================================================

pvpduel_match.go - the ranked duel's matches: trip out, rounds, verdict

Port-only, custom (SRO_PVP_QUEUE, pvpduel.go). A found pair is moved to
a free field spot and healed. A 30 s protected warmup, held until both
sides' scenes have loaded there (at most 60 s) and shorter once every
fighter is ready (pvpduel_ready.go), opens every round. A
round ends when one side has nobody standing; the fallen lie through a
5 s protected pause, then everyone stands up full, rid of the last
round's abnormal states (a poison or a wandering monster in the pause
decides nothing) and inside the fight for the next warmup: one who fell
or walked past the radius goes back to their own mark, so a death out
there costs the round, never the match (the leash would otherwise
forfeit them as they stand up); both sides down at once
replays it. A 180 s round goes to the healthier side, or between two of
nearly the same health to the one that dealt more damage. The duel
revives its own fallen in place at any level, and the client shows them
no rebirth box (owner, 2026-12-12).
First to three round wins takes the match; after nine rounds the side
with more wins takes it and a tie is a void draw. The verdict settles
the Elo (platform/pvprating), shows for 10 s, then everyone stands up,
is healed and goes back where they stood when the match began.

After the first fight starts, a logout, a surrender
(pvpduel_surrender.go) or leaving the fight past the leash
(pvpduel_leash.go) forfeits. A failed start cannot settle Elo.

===========================================================================
*/

package action

import (
	"fmt"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/pvpqueue"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/platform/pvprating"
)

// pvpDuelVoid is a match's verdict when nobody won it.
const pvpDuelVoid = -1

// pvpDuelSides is a match's side count.
const pvpDuelSides = 2

// pvpDuelPercent scales a health share for the timeout's comparison.
const pvpDuelPercent = 100
const duelMeterIntervalMs = 250

/*
================
pvpDuelStart

Moves a found pair out to a free spot and begins its countdown. A
member who cannot be moved drops their side; the other side goes back
to the queue with its wait kept. The caller holds the division lock.
================
*/
func (rt *Runtime) pvpDuelStart(division string, pair pvpqueue.Pair, nowMs int64) {
	event := rt.pvpDuel
	match := &pvpDuelMatch{division: division, mode: pair.A.Mode, spot: rt.pvpDuelFreeSpot(division), verdict: pvpDuelVoid}
	event.mu.Lock()
	event.lastMatchID++
	if event.lastMatchID == 0 {
		event.lastMatchID++
	}
	match.id = event.lastMatchID
	event.mu.Unlock()
	for side, entry := range []pvpqueue.Entry{pair.A, pair.B} {
		if !rt.pvpDuelSeatSide(match, side, entry) {
			rt.pvpDuelSendHome(match)
			event.mu.Lock()
			event.book(division).Forget(pair)
			event.mu.Unlock()
			rt.pvpDuelDrop(division, entry)
			rt.pvpDuelRequeue(division, []pvpqueue.Entry{pair.B, pair.A}[side])
			return
		}
	}
	event.mu.Lock()
	for _, entry := range []pvpqueue.Entry{pair.A, pair.B} {
		event.book(division).RecordWait(entry.Mode, entry.Rating, rt.Now().Sub(entry.JoinedAt))
		for _, m := range entry.Members {
			delete(event.seats, m.CharacterID)
		}
	}
	for _, f := range match.fighters {
		event.fighting[f.id] = match
	}
	// The warmup is held (phaseEndMs 0) until both sides have arrived.
	match.phase, match.phaseEndMs, match.round = wire.PvpDuelPhaseCountdown, 0, 1
	match.arrivalEndMs = nowMs + pvpDuelArrivalWaitMs

	event.matches = append(event.matches, match)
	event.mu.Unlock()
	log.WithFields(log.Fields{"match": match.id, "mode": match.mode, "spot": match.spot, "region": pvpDuelSpots[match.spot].RegionID}).Info("pvp: match started")
	rt.pvpDuelAnnounce(match, nowMs)
}

/*
================
pvpDuelSeatSide

Moves one side's members to their marks and heals them; false when a
member is gone or the move is refused. Moved members are recorded on
the match first, so a failure can send them home.
================
*/
func (rt *Runtime) pvpDuelSeatSide(match *pvpDuelMatch, side int, entry pvpqueue.Entry) bool {
	for i, m := range entry.Members {
		c := rt.findCharacterByID(match.division, m.CharacterID)
		if rt.pvpDuelBlocked(match.division, c) != 0 {
			return false
		}
		f := &pvpDuelFighter{account: c.AccountID, id: c.ID, name: c.Name, side: side, mark: i, rating: rt.pvpDuel.ratings.Get(c.ID, match.mode).Rating,
			home: rt.LiveSpawnFor(match.division, c), homeWorld: instance.ID(domain.CharacterWorldInstance(c))}
		if rt.CharacterScene != nil {
			f.scene, _, _ = rt.CharacterScene(match.division, c.Name)
		}
		mark := pvpDuelMark(match.spot, side, i)
		if !rt.relocateCharacter(match.division, c, "pvp-duel-out", func() (travelPoint, bool) {
			c.EventMembership = pvpDuelTeam(f, match.id)
			return travelPoint{spawn: mark, world: f.homeWorld}, true
		}) {
			return false
		}
		match.fighters = append(match.fighters, f)
		rt.pvpDuelRestore(match.division, c)
	}
	return true
}

/*
================
pvpDuelTeam

A fighter's side as an event membership, granted in the move's own
commit so the arrival's character data and every spawn of them carry
it (pvpDuelSeatSide), and taken back in the move home. The v1.150
client's event-team branches then hold for the match as they do in the
Battle Arena (battleArenaTeam): it admits an attack by team alone
(client 868F40, foundation/gameplay/player-attack.ts canAttackPlayer),
which no field rule admits for two players without capes or a war
(owner, 2026-12-12: "i can't attack him!"), names the other side red
and dresses each side in its team colour. The layer is the field world
the match runs on, so any move to another world ends it
(setCharacterWorld); the duel's own relation still decides what the
server admits (pvpduel_relation.go).
================
*/
func pvpDuelTeam(f *pvpDuelFighter, id uint32) *domain.EventMembership {
	return &domain.EventMembership{Duel: id, ID: uint32(f.homeWorld), Team: uint8(f.side)}
}

/*
================
pvpDuelFreeSpot

A random spot no running match of the division uses; any spot when
all are taken (two duels then share the ground, which only costs
the view).
================
*/
func (rt *Runtime) pvpDuelFreeSpot(division string) int {
	event := rt.pvpDuel
	event.mu.Lock()
	used := map[int]bool{}
	for _, m := range event.matches {
		if m.division == division {
			used[m.spot] = true
		}
	}
	event.mu.Unlock()
	var free []int
	for i := range pvpDuelSpots {
		if !used[i] {
			free = append(free, i)
		}
	}
	if len(free) == 0 {
		return event.pickSpot(len(pvpDuelSpots))
	}
	return free[event.pickSpot(len(free))]
}

/*
================
pvpDuelRestore

Stands a dead fighter up where they fell, clears their abnormal
states and fills their health and mana, telling them and the ground
around. The caller holds the division lock.
================
*/
func (rt *Runtime) pvpDuelRestore(division string, c *enterworld.Character) {
	alive := true
	rt.deps.Read(division, func() { alive = enterworld.CharacterAlive(c) })
	if !alive {
		result := rt.handleRebirthInDoor(division, c, wire.RebirthAtPresentPoint, false)
		rt.pvpDuelPush(division, c.Name, result.Frames...)
		if rt.PushDivisionPeerFrames != nil && len(result.Broadcast) > 0 {
			rt.PushDivisionPeerFrames(division, c.Name, result.Broadcast)
		}
	}
	rt.pvpDuelClearStates(division, c)
	var vitals simulation.Vitals
	healed := false
	rt.deps.UpdateDeferred(c, "pvp-duel-restore", func() bool {
		if !enterworld.CharacterAlive(c) || c.DeletePending {
			return false
		}
		maxHP, maxMP, currentHP, currentMP := rt.playerKeeperVitals(division, c)
		if currentHP >= maxHP && currentMP >= maxMP {
			return false
		}
		c.CurrentHP, c.CurrentMP = &maxHP, &maxMP
		vitals, healed = simulation.Vitals{CurrentHP: uint32(maxHP), CurrentMP: uint32(maxMP)}, true
		return true
	})
	if !healed {
		return
	}
	gid := enterworld.ObjectIDForCharacter(c)
	rt.pvpDuelPush(division, c.Name, wire.Frame{Opcode: simulation.OpVitalsUpdate,
		Payload: simulation.VitalsRefreshWithSourcePayload(gid, simulation.VitalsSourceNaturalRecovery, vitals)})
	if rt.PushDivisionPeerFrames != nil {
		rt.PushDivisionPeerFrames(division, c.Name, []wire.Frame{{Opcode: simulation.OpVitalsUpdate,
			Payload: simulation.HPRefreshPayload(gid, simulation.VitalsSourceNaturalRecovery, vitals.CurrentHP)}})
	}
}

/*
================
pvpDuelClearStates

Clears a standing fighter's abnormal states (the native clear a death
runs, playerAbnormal) and tells them and the ground around. The caller
holds the division lock.
================
*/
func (rt *Runtime) pvpDuelClearStates(division string, c *enterworld.Character) {
	var publication playerAbnormalFrames
	rt.deps.UpdateDeferred(c, "pvp-duel-states", func() bool {
		owner := rt.clearPlayerAbnormalInDoor(division, c, rt.Now().UnixMilli())
		if owner == nil {
			return false
		}
		publication = rt.playerAbnormalPublication(division, c, owner)
		return true
	})
	if len(publication.actor)+len(publication.public) > 0 {
		rt.pvpDuelPush(division, c.Name, append(publication.actor, publication.public...)...)
	}
	if rt.PushDivisionPeerFrames != nil && len(publication.public) > 0 {
		rt.PushDivisionPeerFrames(division, c.Name, publication.public)
	}
}

/*
================
pvpDuelStateFrame

The match as one fighter sees it: their side's wins first.
================
*/
func pvpDuelStateFrame(match *pvpDuelMatch, viewer *pvpDuelFighter, nowMs int64) wire.Frame {
	centre := pvpDuelSpots[match.spot]
	state := wire.PvpDuelState{Mode: uint8(match.mode), Phase: match.phase, Round: match.round,
		Ours: match.wins[viewer.side], Theirs: match.wins[1-viewer.side],
		PhaseLeftMs: uint32(max(match.phaseEndMs-nowMs, 0)), Region: centre.RegionID,
		X: float32(centre.X), Z: float32(centre.Z), Radius: pvpDuelLeashRadius}
	if match.phaseEndMs != 0 {
		state.Meter = &wire.DuelMeter{Damage: [2]uint32{match.roundDamage[viewer.side], match.roundDamage[1-viewer.side]}, HP: [2]uint16{match.roundHP[viewer.side], match.roundHP[1-viewer.side]}}
	}
	for _, f := range match.fighters {
		if viewer == pvpDuelFirstSide && state.Meter != nil {
			state.Meter.Vitals = append(state.Meter.Vitals, [2]uint32{f.hp, f.maxHP})
		}
		side := wire.PvpDuelSideOurs
		if f.side != viewer.side {
			side = wire.PvpDuelSideTheirs
		}
		state.Fighters = append(state.Fighters, wire.PvpDuelFighter{Side: side, Name: f.name, Rating: uint16(f.rating)})
	}
	return pvpDuelFrame(wire.EncodePvpDuelState(state))
}

/*
================
pvpDuelAnnounce

Tells every fighter still here the match's state, and its spectators
the same state from the first side (owner, 2026-12-12: the spectator
saw "Protected - buff up" and 0:00 for the whole match, told only once
at the watch). Takes mu for the snapshot only.
================
*/
func (rt *Runtime) pvpDuelAnnounce(match *pvpDuelMatch, nowMs int64) {
	type note struct {
		name  string
		frame wire.Frame
	}
	var notes []note
	rt.pvpDuel.mu.Lock()
	for _, f := range match.fighters {
		if !f.gone {
			notes = append(notes, note{f.name, pvpDuelStateFrame(match, f, nowMs)})
		}
	}
	for _, w := range rt.pvpDuel.watchers {
		if w.match == match {
			notes = append(notes, note{w.name, pvpDuelStateFrame(match, pvpDuelFirstSide, nowMs)})
		}
	}
	rt.pvpDuel.mu.Unlock()
	for _, n := range notes {
		rt.pvpDuelPush(match.division, n.name, n.frame)
	}
}

/*
================
pvpDuelRoundWinner

The side that won the round now, or -1 while it runs; replay reports
a round to fight again (both sides down, or a timeout nobody led). The caller holds the division lock.
================
*/
func (rt *Runtime) pvpDuelRoundWinner(match *pvpDuelMatch, nowMs int64) (winner int, replay bool) {
	standing := rt.pvpDuelSampleHP(match)
	share := match.roundHP
	switch {
	case standing[0] == 0 && standing[1] == 0:
		return -1, true
	case standing[0] == 0:
		return 1, false
	case standing[1] == 0:
		return 0, false
	case nowMs < match.phaseEndMs:
		return -1, false
	}
	rt.pvpDuel.mu.Lock()
	damage := match.roundDamage
	rt.pvpDuel.mu.Unlock()
	winner = pvpDuelTimeoutWinner(share, damage, match.mode)
	return winner, winner < 0
}

/*
================
pvpDuelTimeoutWinner

The side a timed-out round goes to, or -1 to replay it. The healthier
side wins, unless both stand within pvpDuelCloseHealth of each other:
then the side that dealt more damage does, so that running from a fight
is no way to win it by a sliver. Each share is the sum over the side's
fighters, so the margin grows with the team.
================
*/
func pvpDuelTimeoutWinner(share [pvpDuelSides]uint16, damage [pvpDuelSides]uint32, mode int) int {
	gap := int(share[0]) - int(share[1])
	margin := pvpDuelCloseHealth * pvpDuelModes[mode]
	if gap >= -margin && gap <= margin && damage[0] != damage[1] {
		gap = 1
		if damage[1] > damage[0] {
			gap = -1
		}
	}
	switch {
	case gap > 0:
		return 0
	case gap < 0:
		return 1
	}
	return -1
}

// Use the very same per-fighter integer shares for the clock and its verdict.
func (rt *Runtime) pvpDuelSampleHP(match *pvpDuelMatch) (standing [pvpDuelSides]int) {
	var share [pvpDuelSides]int64
	for _, f := range match.fighters {
		c := rt.findCharacterByID(match.division, f.id)
		if f.gone || c == nil {
			continue
		}
		maxHP, _, currentHP, _ := rt.playerKeeperVitals(match.division, c)
		alive := false
		rt.deps.Read(match.division, func() { alive = enterworld.CharacterAlive(c) })
		if !alive {
			currentHP = 0
		}
		hp, maximum := uint32(max(currentHP, 0)), uint32(max(maxHP, 0))
		if f.hp != hp || f.maxHP != maximum {
			f.hp, f.maxHP = hp, maximum
			match.meterDirty = true
		}
		if !alive || maxHP <= 0 {
			continue
		}
		standing[f.side]++
		share[f.side] += currentHP * pvpDuelPercent / maxHP
	}
	match.roundHP = [2]uint16{uint16(share[0]), uint16(share[1])}
	return standing
}

/*
================
pvpDuelAdvance

One match's tick. The caller holds the division lock.
================
*/
func (rt *Runtime) pvpDuelAdvance(match *pvpDuelMatch, nowMs int64) {
	if match.phase == wire.PvpDuelPhaseOver {
		if nowMs >= match.phaseEndMs {
			rt.pvpDuelSendHome(match)
			rt.pvpDuelRetire(match)
		}
		return
	}
	if rt.pvpDuelCheckArena(match, nowMs) {
		return
	}
	if match.phase != wire.PvpDuelPhaseFight {
		rt.pvpDuelAdvanceProtected(match, nowMs)
		return
	}
	winner, replay := rt.pvpDuelRoundWinner(match, nowMs)
	if winner < 0 && !replay {
		if match.meterDirty && nowMs >= match.meterNext {
			match.meterDirty = false
			match.meterNext = nowMs + duelMeterIntervalMs
			rt.pvpDuelAnnounce(match, nowMs)
		}
		return
	}
	rt.pvpDuelRoundOver(match, winner, nowMs)
}

/*
================
pvpDuelRoundOver

Counts a round (winner -1 for a replay) and finishes the match or
begins the protected reset before the next round.
================
*/
func (rt *Runtime) pvpDuelRoundOver(match *pvpDuelMatch, winner int, nowMs int64) {
	rt.pvpDuel.mu.Lock()
	if winner >= 0 {
		match.wins[winner]++
	}
	decided := winner >= 0 && match.wins[winner] >= pvpDuelWinsNeeded
	capped := match.round >= pvpDuelRoundCap
	match.completed = decided || capped
	rt.pvpDuel.mu.Unlock()
	switch {
	case decided:
		rt.pvpDuelFinish(match, winner, nowMs)
		return
	case capped && match.wins[0] == match.wins[1]:
		rt.pvpDuelFinish(match, pvpDuelVoid, nowMs)
		return
	case capped && match.wins[0] > match.wins[1]:
		rt.pvpDuelFinish(match, 0, nowMs)
		return
	case capped:
		rt.pvpDuelFinish(match, 1, nowMs)
		return
	}
	// The fallen lie through the pause; its end stands everyone up.
	rt.pvpDuel.mu.Lock()
	match.round++
	rt.pvpDuel.mu.Unlock()
	rt.pvpDuelBeginPhase(match, wire.PvpDuelPhaseReset, nowMs+pvpDuelResetMs, nowMs)
}

/*
================
pvpDuelAdvanceProtected

The protected phases' tick: the first warmup held for both arrivals,
then the pause's end (everyone up and healed, a fresh warmup) and the
warmup's end (the fight). The caller holds the division lock.
================
*/
func (rt *Runtime) pvpDuelAdvanceProtected(match *pvpDuelMatch, nowMs int64) {
	switch {
	case match.phaseEndMs == 0:
		if !rt.pvpDuelReady(match, nowMs, match.arrivalEndMs) {
			return
		}
		rt.pvpDuelBeginPhase(match, wire.PvpDuelPhaseCountdown, nowMs+pvpDuelCountdownMs, nowMs)
	case nowMs < match.phaseEndMs:
		if match.phase == wire.PvpDuelPhaseCountdown && nowMs >= match.meterNext {
			match.meterNext = nowMs + duelMeterIntervalMs
			rt.pvpDuelSampleHP(match)
			if match.meterDirty {
				match.meterDirty = false
				rt.pvpDuelAnnounce(match, nowMs)
			}
		}
		return
	case match.phase == wire.PvpDuelPhaseReset:
		rt.resetRoundSkills(match)
		rt.pvpDuelRestoreAll(match)
		rt.pvpDuelBeginPhase(match, wire.PvpDuelPhaseCountdown, nowMs+pvpDuelCountdownMs, nowMs)
	default:
		if !rt.pvpDuelReady(match, nowMs, match.phaseEndMs+pvpDuelArrivalWaitMs) {
			return
		}
		rt.pvpDuelRestoreAll(match)
		rt.pvpDuelBeginPhase(match, wire.PvpDuelPhaseFight, nowMs+pvpDuelRoundMaxMs, nowMs)
	}
}

/*
================
pvpDuelBeginPhase

Sets the match's phase and its end, and tells every fighter.
================
*/
func (rt *Runtime) pvpDuelBeginPhase(match *pvpDuelMatch, phase uint8, endMs, nowMs int64) {
	if phase == wire.PvpDuelPhaseCountdown || phase == wire.PvpDuelPhaseFight {
		rt.pvpDuelSampleHP(match)
		match.meterNext = nowMs + duelMeterIntervalMs
		match.meterDirty = false
	}
	rt.pvpDuel.mu.Lock()
	if phase == wire.PvpDuelPhaseCountdown {
		match.roundDamage = [2]uint32{}

	}
	match.phase, match.phaseEndMs = phase, endMs
	rt.pvpDuel.mu.Unlock()
	rt.pvpDuelAnnounce(match, nowMs)
}

/*
================
pvpDuelRestoreAll
================
*/
func (rt *Runtime) pvpDuelRestoreAll(match *pvpDuelMatch) {
	for _, f := range match.fighters {
		c := rt.findCharacterByID(match.division, f.id)
		if f.gone || c == nil {
			continue
		}
		rt.pvpDuelRestore(match.division, c)
		rt.pvpDuelReturnToMark(match, f, c)
	}
}

/*
================
pvpDuelReturnToMark

Puts a fighter who stands outside the fight, or inside an object no walk
leaves, back on their own mark. Any other fighter stays where they stand,
which spares everyone a trip each round. A new scene must load after a
corrective trip.
================
*/
func (rt *Runtime) pvpDuelReturnToMark(match *pvpDuelMatch, f *pvpDuelFighter, c *enterworld.Character) bool {
	at := rt.LiveSpawnFor(match.division, c)
	walled := rt.placementEnclosed(at)
	if !walled && !rt.pvpDuelOutside(match, f, c) {
		return true
	}
	log.WithFields(log.Fields{"match": match.id, "round": match.round, "side": f.side, "spot": match.spot, "walled": walled,
		"region": at.RegionID, "x": at.X, "y": at.Y, "z": at.Z}).Info("pvp: fighter returned to the mark")
	if rt.CharacterScene != nil {
		f.scene, _, _ = rt.CharacterScene(match.division, f.name)
	}
	mark := pvpDuelMark(match.spot, f.side, f.mark)
	return rt.relocateCharacter(match.division, c, "pvp-duel-mark", func() (travelPoint, bool) {
		return travelPoint{spawn: mark, world: f.homeWorld}, true
	})
}

/*
================
pvpDuelFinish

Ends the match with winner's side (pvpDuelVoid: nobody), settles the
Elo, and tells every fighter the verdict. Twice is harmless: the first
verdict stands.
================
*/
func (rt *Runtime) pvpDuelFinish(match *pvpDuelMatch, winner int, nowMs int64) {
	event := rt.pvpDuel
	event.mu.Lock()
	if match.phase == wire.PvpDuelPhaseOver {
		event.mu.Unlock()
		return
	}
	match.phase, match.phaseEndMs, match.verdict = wire.PvpDuelPhaseOver, nowMs+pvpDuelOverMs, winner
	bonuses := duelBonuses(match, winner)
	// A match the duel completed, read under the lock: what the
	// pvp-match-completed mission counts (pvpduel_observer.go).
	counted := match.completed
	if rt.ObserveHonor != nil {
		status := "contested"
		switch {
		case !match.completed:
			status = "incomplete"
		case winner < 0:
			status = "void"
		case len(bonuses) == 0:
			status = "ineligible"
		}
		rt.ObserveHonor("matches", status, 1)
		rt.ObserveHonor("fighters", "participants", int64(len(match.fighters)))
		rt.ObserveHonor("fighters", "eligible", int64(len(bonuses)))
	}
	result := pvprating.Result{Mode: match.mode, At: rt.Now()}
	for _, f := range match.fighters {
		if f.side == winner {
			result.Winners = append(result.Winners, f.id)
		} else {
			result.Losers = append(result.Losers, f.id)
		}
	}
	event.mu.Unlock()
	// Port-only (SRO_SERVER_MISSIONS): a completed match counts for the
	// pvp-match-completed mission, whatever its verdict, settled Elo or not.
	if rt.PvpMatchObserver != nil && counted {
		rt.PvpMatchObserver.PvpMatchCompleted(match.division, pvpDuelMatchKey(match, result.At.UnixNano()), result.At.UnixMilli())
	}
	// Port-only, custom (the PvP daily): the same completed match counts
	// for each fighter's pvp daily quest.
	if counted {
		rt.pvpDuelCreditQuests(match)
	}
	deltas := map[int64]pvprating.Delta{}
	if winner != pvpDuelVoid {
		for _, d := range event.ratings.Settle(result) {
			deltas[d.CharacterID] = d
		}
	}
	event.mu.Lock()
	match.deltas = deltas
	event.mu.Unlock()
	for _, bonus := range bonuses {
		if _, settled := deltas[bonus.id]; settled {
			rt.payParticipation(bonus.id, bonus.account, bonus.opponent, honor.SourceDuel, fmt.Sprintf("pvp-%d", match.mode), bonus.points, result.At)
		} else if rt.ObserveHonor != nil {
			rt.ObserveHonor("fighters", "unsettled", 1)
		}
	}
	rt.pvpDuelAnnounce(match, nowMs)
	rt.pvpDuelAnnounceWin(match, nowMs)
	for _, f := range match.fighters {
		if !f.gone {
			rt.pvpDuelPush(match.division, f.name, pvpDuelResultFrame(match, f))
		}
	}
}

/*
================
pvpDuelResultFrame
================
*/
func pvpDuelResultFrame(match *pvpDuelMatch, f *pvpDuelFighter) wire.Frame {
	outcome := wire.PvpDuelLoss
	switch match.verdict {
	case pvpDuelVoid:
		outcome = wire.PvpDuelVoid
	case f.side:
		outcome = wire.PvpDuelWin
	}
	d, ok := match.deltas[f.id]
	if !ok {
		d = pvprating.Delta{Before: f.rating, After: f.rating}
	}
	return pvpDuelFrame(wire.EncodePvpDuelResult(outcome, int16(d.After-d.Before), uint16(d.After)))
}

/*
================
pvpDuelSendHome

Stands every fighter still here up, heals them and moves them back to
where they stood when the match began. The caller holds the division
lock.
================
*/
func (rt *Runtime) pvpDuelSendHome(match *pvpDuelMatch) {
	for _, f := range match.fighters {
		c := rt.findCharacterByID(match.division, f.id)
		if f.gone || c == nil {
			continue
		}
		rt.pvpDuelRestore(match.division, c)
		home := travelPoint{spawn: f.home, world: f.homeWorld}
		rt.relocateCharacter(match.division, c, "pvp-duel-home", func() (travelPoint, bool) {
			c.EventMembership = nil
			return home, true
		})
	}
}

/*
================
pvpDuelRetire

Forgets a match that went home.
================
*/
func (rt *Runtime) pvpDuelRetire(match *pvpDuelMatch) {
	event := rt.pvpDuel
	event.mu.Lock()
	defer event.mu.Unlock()
	for _, f := range match.fighters {
		if event.fighting[f.id] == match {
			delete(event.fighting, f.id)
		}
	}
	for i, m := range event.matches {
		if m == match {
			event.matches = append(event.matches[:i], event.matches[i+1:]...)
			return
		}
	}
}

/*
================
advancePvpDuel

The tick step: each division's queue upkeep once a second, and every
running match each tick; at the upkeep, the lobby of each division
whose lobby changed (pvpduel_lobby.go). Nil work while the switch is
off.
================
*/
func (rt *Runtime) advancePvpDuel(nowMs int64) []simulation.DivisionFrames {
	event := rt.pvpDuel
	if event == nil || event.draining.Load() {
		return nil
	}
	event.mu.Lock()
	upkeep := nowMs >= event.upkeepMs
	if upkeep {
		event.upkeepMs = nowMs + pvpDuelUpkeepMs
	}
	divisions := map[string]bool{}
	for division := range event.books {
		divisions[division] = upkeep
	}
	matches := append([]*pvpDuelMatch(nil), event.matches...)
	for _, m := range matches {
		if _, listed := divisions[m.division]; !listed {
			divisions[m.division] = false
		}
	}
	event.mu.Unlock()
	for division, due := range divisions {
		rt.pvpDuelDivisionTick(division, due, matches, nowMs)
	}
	if !upkeep {
		return nil
	}
	return rt.pvpDuelLobbyChanges()
}

/*
================
pvpDuelDivisionTick
================
*/
func (rt *Runtime) pvpDuelDivisionTick(division string, upkeep bool, matches []*pvpDuelMatch, nowMs int64) {
	unlock := rt.lockDivision(division)
	defer unlock()
	if upkeep {
		rt.pvpDuelUpkeep(division, nowMs)
	}
	for _, m := range matches {
		if m.division == division {
			rt.pvpDuelAdvance(m, nowMs)
		}
	}
	rt.pvpDuelWatchUpkeep(division)
}
