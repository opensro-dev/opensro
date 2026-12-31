/*
===========================================================================

podium_sessions.go - the leaderboard titles on connected characters

Port-only (SRO_LEADERBOARD_TITLES). Reconciles the podium titles' temporary
ownership for connected characters and their observers, on the published
standings snapshot alone: no ranking or I/O here.

===========================================================================
*/
package main

import (
	"time"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/title"
	"opensro.online/server/internal/game/world/simulation"
)

// podiumScanMs paces the pass over the connected characters.
const podiumScanMs = int64(2 * time.Second / time.Millisecond)

/*
================
awardsHook

Rechecks on snapshot or session changes only. running names the ticker
that runs the hook: newMissionTicker composes its hooks before the
ticker exists, so a ticker captured at composition is nil and every
pass panicked (recovered by the tick, so no title was ever applied).
================
*/
func (game *gameplayPlane) awardsHook(running func() *simulation.Ticker) simulation.NamedTickHook {
	var next int64
	var prior *title.Snapshot
	seen := map[string]int64{}
	return simulation.NamedTickHook{Name: "leaderboard-titles", Hook: func(now int64) []simulation.DivisionFrames {
		if now < next {
			return nil
		}
		next = now + podiumScanMs
		a := title.Current()
		if a == nil {
			return nil
		}
		if prior != a {
			clear(seen)
			prior = a
		}
		game.applyAwards(running(), seen, a, now)
		return nil
	}}
}

/*
================
applyAwards

A reconnect or character swap must see the current standings.
================
*/
func (game *gameplayPlane) applyAwards(ticker *simulation.Ticker, seen map[string]int64, a *title.Snapshot, now int64) {
	for _, v := range sessionViews(ticker.Source) {
		if v.DivisionID != game.divisionID || v.CharacterID <= 0 || seen[v.SessionID] == v.CharacterID {
			continue
		}
		c := game.deps.CharacterByID(game.divisionID, v.CharacterID)
		if c == nil {
			continue
		}
		if game.syncAwards(ticker, v.SessionID, c, a, now) {
			seen[v.SessionID] = v.CharacterID
		}
	}
}

/*
================
syncAwards

Preserves chosen native titles, contributor preference and explicit
untitle.
================
*/
func (game *gameplayPlane) syncAwards(ticker *simulation.Ticker, session string, c *enterworld.Character, a *title.Snapshot, now int64) bool {
	var dirty, suited bool
	var id uint32
	game.deps.Read(game.divisionID, func() {
		suited = enterworld.DressedJob(c) != 0
		dirty = !a.MissingAll && title.NeedsSync(c.TitleState, a.ForSync(c.ID, c.TitleState))
		id = c.TitleID
	})
	if !dirty && !title.IsPodium(id) {
		return true
	}
	if dirty {
		carries, hidden, _ := contributorTitleOf(game, c.AccountID)
		ok := game.deps.UpdateDeferred(c, "title-podium", func() bool {
			title.Sync(&c.TitleState, a.ForSync(c.ID, c.TitleState), now, !carries || hidden)
			id = c.TitleID
			return true
		})
		if !ok {
			return false
		}
	}
	gid := enterworld.ObjectIDForCharacter(c)
	payload := title.EncodePeerTitle(gid, title.VisibleID(c.ID, id))
	ticker.Push.PushToSession(session, []simulation.Frame{{Opcode: title.OpPeerTitle, Payload: payload}})
	payload = title.EncodePeerTitle(gid, title.PeerID(c.ID, id, suited))
	action.BroadcastObservedFrames(game.hub, game.divisionID, 0, gid, []wire.Frame{{Opcode: title.OpPeerTitle, Payload: payload}})
	return true
}
