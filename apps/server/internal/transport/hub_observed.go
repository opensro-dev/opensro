/*
===========================================================================

hub_observed.go - inverted watcher index for BroadcastObserved

Tracks which live sessions in each division currently hold a world object GID
in Session.observedObjects, so BroadcastObserved visits only the object's
current watchers instead of scanning every session in the division.

Lock discipline: Hub.observedMu is a strict leaf lock (acquired after s.mu or
h.mu, and never held across any Session or Hub call). SendObservedBatch still
re-validates scene revision, loading posture, and observedObjects membership
under s.mu at enqueue time.

===========================================================================
*/
package transport

/*
================
BroadcastObserved

BroadcastObserved queues one public transaction only for admitted viewers of
its source. SendObservedBatch rechecks membership under the queue lock.
================
*/
func (h *Hub) BroadcastObserved(division string, exceptSession uint64, gid uint32, frames []Frame) {
	if h == nil || division == "" || gid == 0 || len(frames) == 0 {
		return
	}
	var stack [32]*Session
	viewers := stack[:0]

	h.observedMu.RLock()
	if byGID := h.observedByDiv[division]; byGID != nil {
		for id, viewer := range byGID[gid] {
			if id != exceptSession {
				viewers = append(viewers, viewer)
			}
		}
	}
	h.observedMu.RUnlock()

	for _, viewer := range viewers {
		revision, active := viewer.SceneRevision()
		if active {
			_ = viewer.SendObservedBatch(revision, gid, frames)
		}
	}
}

/*
================
addObserved
================
*/
func (h *Hub) addObserved(s *Session, gid uint32) {
	if h == nil || s == nil || gid == 0 {
		return
	}
	h.observedMu.Lock()
	defer h.observedMu.Unlock()
	if h.observedBySession == nil {
		h.observedBySession = make(map[uint64]map[uint32]struct{})
	}
	gids := h.observedBySession[s.ID]
	if gids == nil {
		gids = make(map[uint32]struct{})
		h.observedBySession[s.ID] = gids
	}
	gids[gid] = struct{}{}
	if div := h.observedSessionDiv[s.ID]; div != "" {
		h.insertObservedDivLocked(div, gid, s)
	}
}

/*
================
removeObserved
================
*/
func (h *Hub) removeObserved(sessionID uint64, gid uint32) {
	if h == nil || gid == 0 {
		return
	}
	h.observedMu.Lock()
	defer h.observedMu.Unlock()
	if gids := h.observedBySession[sessionID]; gids != nil {
		delete(gids, gid)
		if len(gids) == 0 {
			delete(h.observedBySession, sessionID)
		}
	}
	if div := h.observedSessionDiv[sessionID]; div != "" {
		h.deleteObservedDivLocked(div, gid, sessionID)
	}
}

/*
================
clearObserved
================
*/
func (h *Hub) clearObserved(sessionID uint64) {
	if h == nil {
		return
	}
	h.observedMu.Lock()
	defer h.observedMu.Unlock()
	gids := h.observedBySession[sessionID]
	if len(gids) == 0 {
		delete(h.observedBySession, sessionID)
		return
	}
	if div := h.observedSessionDiv[sessionID]; div != "" {
		for gid := range gids {
			h.deleteObservedDivLocked(div, gid, sessionID)
		}
	}
	delete(h.observedBySession, sessionID)
}

/*
================
setObservedDivision
================
*/
func (h *Hub) setObservedDivision(s *Session, div string) {
	if h == nil || s == nil {
		return
	}
	h.observedMu.Lock()
	defer h.observedMu.Unlock()
	old := h.observedSessionDiv[s.ID]
	if old == div {
		return
	}
	gids := h.observedBySession[s.ID]
	if old != "" {
		for gid := range gids {
			h.deleteObservedDivLocked(old, gid, s.ID)
		}
	}
	if div == "" {
		delete(h.observedSessionDiv, s.ID)
		return
	}
	if h.observedSessionDiv == nil {
		h.observedSessionDiv = make(map[uint64]string)
	}
	h.observedSessionDiv[s.ID] = div
	for gid := range gids {
		h.insertObservedDivLocked(div, gid, s)
	}
}

/*
================
dropObservedSession
================
*/
func (h *Hub) dropObservedSession(sessionID uint64) {
	if h == nil {
		return
	}
	h.observedMu.Lock()
	defer h.observedMu.Unlock()
	div := h.observedSessionDiv[sessionID]
	if div != "" {
		for gid := range h.observedBySession[sessionID] {
			h.deleteObservedDivLocked(div, gid, sessionID)
		}
		delete(h.observedSessionDiv, sessionID)
	}
	delete(h.observedBySession, sessionID)
}

/*
================
insertObservedDivLocked
================
*/
func (h *Hub) insertObservedDivLocked(div string, gid uint32, s *Session) {
	if h.observedByDiv == nil {
		h.observedByDiv = make(map[string]map[uint32]map[uint64]*Session)
	}
	byGID := h.observedByDiv[div]
	if byGID == nil {
		byGID = make(map[uint32]map[uint64]*Session)
		h.observedByDiv[div] = byGID
	}
	watchers := byGID[gid]
	if watchers == nil {
		watchers = make(map[uint64]*Session)
		byGID[gid] = watchers
	}
	watchers[s.ID] = s
}

/*
================
deleteObservedDivLocked
================
*/
func (h *Hub) deleteObservedDivLocked(div string, gid uint32, sessionID uint64) {
	byGID := h.observedByDiv[div]
	if byGID == nil {
		return
	}
	watchers := byGID[gid]
	if watchers == nil {
		return
	}
	delete(watchers, sessionID)
	if len(watchers) == 0 {
		delete(byGID, gid)
		if len(byGID) == 0 {
			delete(h.observedByDiv, div)
		}
	}
}
