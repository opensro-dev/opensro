/*
===========================================================================

pvpduel_watch.go - the ranked duel's spectators

Port-only, custom (SRO_PVP_QUEUE, pvpduel.go; owner, 2026-12-12: a
third column of the active matches with paging; a double-click moves
the player there in a free camera, and a HUD button leaves). Any
player who could queue (the level floor and a job suit aside) may
watch a running match of their division:

	- the list is paged, the running matches in the order they began
	  (pvpDuelMatchesFrame);
	- watching hides the spectator as a GM's /INVISIBLE does (body mode
	  4: no other player sees them, their party aside), then moves them
	  to the spot's centre, so the fight streams to their client; the
	  match reaches them as duel states seen from the first side;
	- a spectator is sealed from everyone: no player or companion
	  reaches them and they reach nobody, no monster sees them, and the
	  return scrolls are refused (pvpduel_relation.go);
	- the match's end, or the leave request, moves them back where they
	  stood and shows them again; a spectator found away from the fight
	  (twice its radius, or another world) is shown again where they
	  are; a logout saves them at home.

===========================================================================
*/

package action

import (
	"slices"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

// pvpDuelWatchPageSize is the matches per page of the list.
const pvpDuelWatchPageSize = 5

// pvpDuelWatchBody is the body mode a spectator wears: the GM
// /INVISIBLE mode (domain.GMToggleBodyStatus), which peer visibility
// hides from every player outside their party.
const pvpDuelWatchBody = 4

// pvpDuelWatchLeash is how far from the spot a spectator may stand
// before they stop watching: twice the fight's radius.
const pvpDuelWatchLeash = 2 * pvpDuelLeashRadius

// pvpDuelMatchesLength and pvpDuelWatchLength are the full list and
// watch requests (wire).
const (
	pvpDuelMatchesLength = 3
	pvpDuelWatchLength   = 5
)

// pvpDuelFirstSide is the side a spectator sees the match from.
var pvpDuelFirstSide = &pvpDuelFighter{side: 0}

/*
================
pvpDuelWatcher

One spectator: the match they watch, where they go back to, and the
owner token of the body mode they wear.
================
*/
type pvpDuelWatcher struct {
	id        int64
	division  string
	name      string
	match     *pvpDuelMatch
	home      simulation.Spawn
	homeWorld instance.ID
	bodyOwner uint64
}

/*
================
pvpDuelLiveRow
================
*/
func pvpDuelLiveRow(m *pvpDuelMatch) wire.PvpDuelLive {
	row := wire.PvpDuelLive{ID: m.id, Mode: uint8(m.mode), Phase: m.phase, Round: m.round, Wins: m.wins}
	for _, f := range m.fighters {
		row.Fighters = append(row.Fighters, wire.PvpDuelFighter{Side: uint8(f.side), Name: f.name, Rating: uint16(f.rating)})
	}
	return row
}

/*
================
pvpDuelMatchesFrame

One page of the division's running matches. A page past the end (the
list shrank under an open window) answers the last page.
================
*/
func (rt *Runtime) pvpDuelMatchesFrame(division string, page int) wire.Frame {
	event := rt.pvpDuel
	event.mu.Lock()
	defer event.mu.Unlock()
	var live []*pvpDuelMatch
	for _, m := range event.matches {
		if m.division == division && m.phase != wire.PvpDuelPhaseOver {
			live = append(live, m)
		}
	}
	pages := max((len(live)+pvpDuelWatchPageSize-1)/pvpDuelWatchPageSize, 1)
	page = max(min(page, pages-1), 0)
	out := wire.PvpDuelLivePage{Page: uint16(page), Pages: uint16(pages)}
	for _, m := range live[page*pvpDuelWatchPageSize : min((page+1)*pvpDuelWatchPageSize, len(live))] {
		out.Matches = append(out.Matches, pvpDuelLiveRow(m))
	}
	return pvpDuelFrame(wire.EncodePvpDuelMatches(out))
}

/*
================
pvpDuelEvent::liveMatch

The division's running match with this id, or nil. The caller holds mu.
================
*/
func (event *pvpDuelEvent) liveMatch(division string, id uint32) *pvpDuelMatch {
	for _, m := range event.matches {
		if m.id == id && m.division == division && m.phase != wire.PvpDuelPhaseOver {
			return m
		}
	}
	return nil
}

/*
================
pvpDuelWatchBlocked

Zero when the character may watch now, else the refusal code: busy as
for the queue (the level floor, a job suit and a free-battle cape do not
matter to a sealed spectator, owner 2026-12-12: "couldn't spectate when
I was in PVP cape"), queued, fighting, already watching, or in a body
mode.
================
*/
func (rt *Runtime) pvpDuelWatchBlocked(division string, c *enterworld.Character) uint8 {
	if code := rt.pvpDuelOccupied(division, c); code != 0 {
		return code
	}
	event := rt.pvpDuel
	event.mu.Lock()
	_, queued := event.seats[c.ID]
	busy := event.fighting[c.ID] != nil
	event.mu.Unlock()
	if queued {
		return wire.PvpDuelRefuseQueued
	}
	if busy || c.NativeBodyStatus != 0 {
		return wire.PvpDuelRefuseBusy
	}
	return 0
}

/*
================
pvpDuelWatch

The watch request: hides the player, moves them to the match's spot and
tells them the match. The caller holds the division lock.
================
*/
func (rt *Runtime) pvpDuelWatch(division string, c *enterworld.Character, id uint32) OpResult {
	if code := rt.pvpDuelWatchBlocked(division, c); code != 0 {
		return pvpDuelRefusal(code)
	}
	event := rt.pvpDuel
	event.mu.Lock()
	match := event.liveMatch(division, id)
	var world instance.ID
	if match != nil && len(match.fighters) > 0 {
		world = match.fighters[0].homeWorld
	}
	event.mu.Unlock()
	if match == nil {
		return pvpDuelRefusal(wire.PvpDuelRefuseMatchGone)
	}
	w := &pvpDuelWatcher{id: c.ID, division: division, name: c.Name, match: match, home: rt.LiveSpawnFor(division, c),
		homeWorld: instance.ID(domain.CharacterWorldInstance(c)), bodyOwner: bodyEffectSequence.Add(1)}
	// Hidden before the move: the arrival's spawn already finds them so.
	if !rt.pvpDuelVeil(division, c, w.bodyOwner, id) {
		return pvpDuelRefusal(wire.PvpDuelRefuseBusy)
	}
	spot := travelPoint{spawn: simulation.NormalizeSpawnFrame(pvpDuelSpots[match.spot]), world: world}
	if !rt.relocateCharacter(division, c, "pvp-duel-watch", func() (travelPoint, bool) { return spot, true }) {
		rt.pvpDuelUnveil(division, c, w.bodyOwner)
		return pvpDuelRefusal(wire.PvpDuelRefuseBusy)
	}
	event.mu.Lock()
	event.watchers[c.ID] = w
	event.mu.Unlock()
	rt.pvpDuelPush(division, c.Name, pvpDuelFrame(wire.EncodePvpDuelWatch(id)), pvpDuelStateFrame(match, pvpDuelFirstSide, rt.Now().UnixMilli()))
	return OpResult{}
}

/*
================
pvpDuelUnwatch

The leave request: back where they stood, shown again. The caller
holds the division lock.
================
*/
func (rt *Runtime) pvpDuelUnwatch(c *enterworld.Character) OpResult {
	if w := rt.pvpDuel.takeWatcher(c.ID); w != nil {
		rt.pvpDuelWatchEnd(w, true)
	}
	return OpResult{}
}

/*
================
pvpDuelEvent::takeWatcher

Removes and returns a character's spectator seat, or nil.
================
*/
func (event *pvpDuelEvent) takeWatcher(characterID int64) *pvpDuelWatcher {
	event.mu.Lock()
	defer event.mu.Unlock()
	w := event.watchers[characterID]
	delete(event.watchers, characterID)
	return w
}

/*
================
pvpDuelWatchEnd

Ends one spectator's watch: home moves them back where they stood
first; they are shown again and told. The caller holds the division
lock.
================
*/
func (rt *Runtime) pvpDuelWatchEnd(w *pvpDuelWatcher, home bool) {
	c := rt.findCharacterByID(w.division, w.id)
	if c == nil {
		return
	}
	if home {
		back := travelPoint{spawn: w.home, world: w.homeWorld}
		rt.relocateCharacter(w.division, c, "pvp-duel-watch-home", func() (travelPoint, bool) { return back, true })
	}
	rt.pvpDuelUnveil(w.division, c, w.bodyOwner)
	rt.pvpDuelPush(w.division, c.Name, pvpDuelFrame(wire.EncodePvpDuelWatch(0)))
}

/*
================
pvpDuelVeil

Puts the spectator's body mode on, under its own owner token; false
when another body mode holds them.
================
*/
func (rt *Runtime) pvpDuelVeil(division string, c *enterworld.Character, owner uint64, id uint32) bool {
	var frames []wire.Frame
	if !rt.deps.Update(c, "pvp-duel-watch-veil", func() bool {
		if c.NativeBodyStatus != 0 || !c.TransitionBodyStatus(domain.BodyStatusTransition{Value: pvpDuelWatchBody, Owner: owner}) {
			return false
		}
		c.WatchingDuel = id
		frames = append(frames, bodyStatusFrame(enterworld.ObjectIDForCharacter(c), pvpDuelWatchBody))
		frames = append(frames, rt.refreshMovementEffects(division, c, rt.Now().UnixMilli())...)
		return true
	}) {
		return false
	}
	rt.publishBodyStatus(division, c.Name, frames)
	return true
}

/*
================
pvpDuelUnveil

Takes the spectator's body mode off, if their token still holds it.
================
*/
func (rt *Runtime) pvpDuelUnveil(division string, c *enterworld.Character, owner uint64) {
	var frames []wire.Frame
	rt.deps.Update(c, "pvp-duel-watch-unveil", func() bool {
		watching := c.WatchingDuel != 0
		c.WatchingDuel = 0
		if !c.TransitionBodyStatus(domain.BodyStatusTransition{RetireOwner: owner}) {
			return watching
		}
		frames = append(frames, bodyStatusFrame(enterworld.ObjectIDForCharacter(c), 0))
		frames = append(frames, rt.refreshMovementEffects(division, c, rt.Now().UnixMilli())...)
		return true
	})
	rt.publishBodyStatus(division, c.Name, frames)
}

/*
================
pvpDuelWatchUpkeep

Each tick, after the division's matches: a spectator whose match went
home goes home too; one found away from the fight stops watching where
they stand. The caller holds the division lock.
================
*/
func (rt *Runtime) pvpDuelWatchUpkeep(division string) {
	event := rt.pvpDuel
	var watchers []*pvpDuelWatcher
	event.mu.Lock()
	for _, w := range event.watchers {
		if w.division == division {
			watchers = append(watchers, w)
		}
	}
	event.mu.Unlock()
	for _, w := range watchers {
		rt.pvpDuelWatchCheck(w)
	}
}

/*
================
pvpDuelWatchCheck

One spectator's upkeep. Positions are read outside mu; the seat is
taken under it, so a leave request in between ends nothing twice.
================
*/
func (rt *Runtime) pvpDuelWatchCheck(w *pvpDuelWatcher) {
	event := rt.pvpDuel
	event.mu.Lock()
	retired := !event.running(w.match)
	event.mu.Unlock()
	if !retired && !rt.pvpDuelWatcherAway(w) {
		return
	}
	if event.takeWatcher(w.id) == w {
		rt.pvpDuelWatchEnd(w, retired)
	}
}

/*
================
pvpDuelEvent::running

Whether the match is still listed (not yet gone home). The caller holds
mu.
================
*/
func (event *pvpDuelEvent) running(match *pvpDuelMatch) bool {
	return slices.Contains(event.matches, match)
}

/*
================
pvpDuelWatcherAway

Whether a spectator stands in another world or past the watch leash.
Reads the character only.
================
*/
func (rt *Runtime) pvpDuelWatcherAway(w *pvpDuelWatcher) bool {
	c := rt.findCharacterByID(w.division, w.id)
	if c == nil {
		return false
	}
	if instance.ID(domain.CharacterWorldInstance(c)) != w.homeWorld {
		return true
	}
	return simulation.WorldDistance2D(rt.LiveSpawnFor(w.division, c), pvpDuelSpots[w.match.spot]) > pvpDuelWatchLeash
}

/*
================
pvpDuelWatching

Whether the character watches a match now.
================
*/
func (rt *Runtime) pvpDuelWatching(c *enterworld.Character) bool {
	event := rt.pvpDuel
	if event == nil || c == nil {
		return false
	}
	event.mu.Lock()
	defer event.mu.Unlock()
	return event.watchers[c.ID] != nil
}

/*
================
pvpDuelWatcherLogout

The logout hook's part for a spectator: saved at home (the body mode is
never saved).
================
*/
func (rt *Runtime) pvpDuelWatcherLogout(c *enterworld.Character) {
	w := rt.pvpDuel.takeWatcher(c.ID)
	if w == nil {
		return
	}
	home := simulation.SeedWorldState(c)
	home.Spawn = w.home
	rt.deps.Update(c, "pvp-duel-watch-logout-home", func() bool {
		c.WatchingDuel = 0
		writeBackWorld(c, home)
		return true
	})
}
