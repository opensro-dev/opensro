/*
===========================================================================

tick_route.go - O(watchers) hook frame routing across division sessions

Uses the tick's inverted watcher maps (peerWatchers, cosWatchers,
monsters.scopeWatchers) and lazy per-tick character/companion owner indexes
so SourceGID and OnlyCharacterID batches touch only matching viewers while
preserving exact ascending division-session delivery order.

===========================================================================
*/
package simulation

import (
	"slices"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
divisionTickState.ensureRouteIndexes
================
*/
func (state *divisionTickState) ensureRouteIndexes(sessions []SessionSnapshot) {
	if state.routeIndexValid {
		return
	}
	if state.routeSessionIdx == nil {
		state.routeSessionIdx = make(map[string]int, len(sessions))
	} else {
		clear(state.routeSessionIdx)
	}
	if state.routeCharFirstIdx == nil {
		state.routeCharFirstIdx = make(map[int64]int, len(sessions))
	} else {
		clear(state.routeCharFirstIdx)
	}
	if state.routeCOSOwnerIdx == nil {
		state.routeCOSOwnerIdx = make(map[uint32]int)
	} else {
		clear(state.routeCOSOwnerIdx)
	}
	state.routeDupChars = false
	state.routeDupCOSOwners = false
	noteCOSOwner := func(gid uint32, idx int) {
		if gid == 0 {
			return
		}
		if prev, exists := state.routeCOSOwnerIdx[gid]; exists && prev != idx {
			state.routeDupCOSOwners = true
			return
		}
		state.routeCOSOwnerIdx[gid] = idx
	}

	for i := range sessions {
		s := &sessions[i]
		state.routeSessionIdx[s.SessionID] = i
		if s.CharacterID != 0 {
			if _, exists := state.routeCharFirstIdx[s.CharacterID]; exists {
				state.routeDupChars = true
			} else {
				state.routeCharFirstIdx[s.CharacterID] = i
			}
		}
		if s.COS != nil {
			noteCOSOwner(s.COS.Row.Gid, i)
		}
		for _, pet := range s.Companions {
			if pet != nil {
				noteCOSOwner(pet.Row.Gid, i)
			}
		}
	}
	state.routeIndexValid = true
}

/*
================
divisionTickState.watchersIndexed
================
*/
func (state *divisionTickState) watchersIndexed() bool {
	if !state.peerVisibilityValid && len(state.shownPeers) > 0 {
		return false
	}
	if !state.cosValid && len(state.shownCOS) > 0 {
		return false
	}
	if ops := state.monsters; ops != nil && len(ops.scopeViewers) > 0 && ops.scopeWatchers == nil {
		return false
	}
	return true
}

/*
================
routeHookFrames

Delivers one hook's routed frames to sessions or divisions.
================
*/
func (t *Ticker) routeHookFrames(routedFrames []DivisionFrames, work []divisionTickWork) {
	for _, routed := range routedFrames {
		if routed.Deliver != nil {
			routed.Deliver()
			continue
		}
		if len(routed.Frames) == 0 {
			continue
		}
		if routed.OnlyCharacterID != 0 {
			if routed.ExceptSessionID != "" || routed.SourceGID != 0 || routed.ExceptCharacterID != 0 {
				continue
			}
			for i := range work {
				if work[i].divisionID != routed.DivisionID {
					continue
				}
				division := &work[i]
				if division.state != nil {
					division.state.ensureRouteIndexes(division.sessions)
					if idx, ok := division.state.routeCharFirstIdx[routed.OnlyCharacterID]; ok {
						t.Push.PushToSession(division.sessions[idx].SessionID, routed.Frames)
					}
				} else {
					for j := range division.sessions {
						if division.sessions[j].CharacterID == routed.OnlyCharacterID {
							t.Push.PushToSession(division.sessions[j].SessionID, routed.Frames)
							break
						}
					}
				}
				break
			}
			continue
		}
		for len(routed.Frames) > 0 {
			next := routed
			next.Frames, routed.Frames = observerBatch(routed.Frames)
			t.routePublicBatch(next, work)
		}
	}
}

/*
================
observerBatch

Keep consecutive frames in order, splitting only on a change of audience.
================
*/
func observerBatch(frames []Frame) ([]Frame, []Frame) {
	observer, rider := frameAudience(&frames[0])
	for i := 1; i < len(frames); i++ {
		if o, r := frameAudience(&frames[i]); o != observer || r != rider {
			return frames[:i:i], frames[i:]
		}
	}
	return frames, nil
}

/*
================
frameAudience

Whose viewers may take a frame instead of its batch's: a victim's
(ObserverGID), or for a 0xB4B5 ride state its rider's, whatever else the
frame says. The client writes into that rider with no absent-actor arm
(client 777FB2..777FC3), and a transport killed by a released projectile or
a repeated basic attack puts its rider's dismount in the attacker's batch.
Zero for both leaves the batch its own source.
================
*/
func frameAudience(frame *Frame) (observer, rider uint32) {
	if gid, ok := wire.FrameRideRider(frame.Opcode, frame.Payload); ok {
		return 0, gid
	}
	return frame.ObserverGID, 0
}

/*
================
observedDivisionPusher

Optional on a transport that can distinguish a rejected scene from a queued batch.
================
*/
type observedDivisionPusher interface {
	PushObservedDivision(divisionID string, frames []Frame, exceptSessionID string, observe func(uint32, bool))
}

/*
================
routePublicBatch
================
*/
func (t *Ticker) routePublicBatch(routed DivisionFrames, work []divisionTickWork) {
	victim, rider := frameAudience(&routed.Frames[0])
	if audience := max(victim, rider); audience != 0 {
		routed.SourceGID = audience
	}
	if routed.SourceGID != 0 {
		// Ground items, and the port-only server actors when wired, are
		// shown through the object journal rather than a peer lane, so a
		// viewer that published them receives their frames.
		publishedSource := victim != 0 || routed.SourceGID > domain.GroundItemGIDBase && routed.SourceGID <= domain.GroundItemGIDLimit ||
			t.RuntimeObject != nil && t.RuntimeObject(routed.SourceGID)
		for i := range work {
			if work[i].divisionID != routed.DivisionID {
				continue
			}
			division := &work[i]
			if !publishedSource && division.state != nil && division.state.watchersIndexed() {
				t.routeSourceGIDIndexed(division, routed)
			} else {
				t.routeSourceGIDScan(division, routed, publishedSource)
			}
			break
		}
		return
	}
	if routed.ExceptCharacterID != 0 {
		// ExceptCharacterID belongs to a SourceGID route only; a division
		// broadcast cannot honour it, so the mixed route fails closed.
		return
	}
	if routed.OnQueue != nil {
		if push, ok := t.Push.(observedDivisionPusher); ok {
			push.PushObservedDivision(routed.DivisionID, routed.Frames, routed.ExceptSessionID, routed.OnQueue)
			return
		}
	}
	t.Push.PushToDivision(routed.DivisionID, routed.Frames, routed.ExceptSessionID)
}

/*
================
Ticker.routeSourceGIDIndexed
================
*/
func (t *Ticker) routeSourceGIDIndexed(division *divisionTickWork, routed DivisionFrames) {
	state := division.state
	sessions := division.sessions
	state.ensureRouteIndexes(sessions)
	targets := state.routeTargets[:0]
	gid := routed.SourceGID

	addSessionID := func(sessionID string) {
		if idx, ok := state.routeSessionIdx[sessionID]; ok {
			targets = append(targets, idx)
		}
	}

	if gid > domain.PlayerGIDBase {
		charID := int64(gid - domain.PlayerGIDBase)
		if !state.routeDupChars {
			if idx, ok := state.routeCharFirstIdx[charID]; ok && PlayerObjectID(sessions[idx].CharacterID) == gid {
				targets = append(targets, idx)
			}
		} else {
			for idx := range sessions {
				if PlayerObjectID(sessions[idx].CharacterID) == gid {
					targets = append(targets, idx)
				}
			}
		}
	}
	for viewerID := range state.peerWatchers[gid] {
		addSessionID(viewerID)
	}
	for viewerID := range state.cosWatchers[gid] {
		addSessionID(viewerID)
	}
	if !state.routeDupCOSOwners {
		if ownerIdx, ok := state.routeCOSOwnerIdx[gid]; ok {
			targets = append(targets, ownerIdx)
		}
	} else {
		for idx := range sessions {
			if sessions[idx].ownsCompanion(gid) {
				targets = append(targets, idx)
			}
		}
	}
	if ops := state.monsters; ops != nil {
		for viewerID := range ops.scopeWatchers[gid] {
			addSessionID(viewerID)
		}
	}

	if len(targets) == 0 {
		state.routeTargets = targets
		return
	}
	slices.Sort(targets)
	targets = slices.Compact(targets)
	state.routeTargets = targets

	for _, idx := range targets {
		viewer := &sessions[idx]
		if viewer.SessionID == routed.ExceptSessionID ||
			routed.ExceptCharacterID != 0 && viewer.CharacterID == routed.ExceptCharacterID {
			continue
		}
		t.Push.PushToSession(viewer.SessionID, routed.Frames)
	}
}

/*
================
Ticker.routeSourceGIDScan
================
*/
func (t *Ticker) routeSourceGIDScan(division *divisionTickWork, routed DivisionFrames, publishedSource bool) {
	for i := range division.sessions {
		viewer := &division.sessions[i]
		if viewer.SessionID == routed.ExceptSessionID ||
			routed.ExceptCharacterID != 0 && viewer.CharacterID == routed.ExceptCharacterID {
			continue
		}
		peer := PlayerObjectID(viewer.CharacterID) == routed.SourceGID ||
			(division.state != nil && division.state.shownPeers[viewer.SessionID][routed.SourceGID])
		published := publishedSource && slices.Contains(viewer.PublishedObjects, routed.SourceGID)
		cos := viewer.ownsCompanion(routed.SourceGID)
		if !cos && division.state != nil {
			_, cos = division.state.shownCOS[viewer.SessionID][routed.SourceGID]
		}
		monster := false
		if division.state != nil && division.state.monsters != nil {
			monster = division.state.monsters.scopeShown(viewer.SessionID)[routed.SourceGID]
		}
		if peer || published || cos || monster {
			t.Push.PushToSession(viewer.SessionID, routed.Frames)
		}
	}
}
