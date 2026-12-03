/*
===========================================================================

hub_division.go - division and character-session membership indexes

Keeps O(1) lookup sets per effective division and per (division, lower-case
character name) under Hub.mu so division broadcasts and private character
deliveries never scan unrelated sessions.

===========================================================================
*/
package transport

import "strings"

/*
================
charSessionKey
================
*/
type charSessionKey struct {
	division  string
	lowerName string
}

// SessionsInDivision snapshots the live sessions whose effective division
// equals division. Division pushes iterate this instead of every session.
/*
================
SessionsInDivision
================
*/
func (h *Hub) SessionsInDivision(division string) []*Session {
	h.mu.RLock()
	defer h.mu.RUnlock()
	set := h.divisions[division]
	out := make([]*Session, 0, len(set))
	for _, s := range set {
		out = append(out, s)
	}
	return out
}

// CharacterSessions returns the sessions in division bound to characterName
// (ASCII case-insensitive, as character names compare). It reads only the hub
// index, never game state, so a producer may call it while holding any game
// lock.
/*
================
CharacterSessions
================
*/
func (h *Hub) CharacterSessions(division, characterName string) []*Session {
	if division == "" || characterName == "" {
		return nil
	}
	key := charSessionKey{division: division, lowerName: strings.ToLower(characterName)}
	h.mu.RLock()
	defer h.mu.RUnlock()
	set := h.charSessions[key]
	if len(set) == 0 {
		return nil
	}
	out := make([]*Session, 0, len(set))
	for _, s := range set {
		out = append(out, s)
	}
	return out
}

// Population returns the number of live sessions indexed into one shard.
// It does not allocate a session snapshot, so heartbeat reporting stays
// constant-work apart from the map lookup.
/*
================
Population
================
*/
func (h *Hub) Population(division string) int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.divisions[division])
}

// reindexDivision recomputes one session's effective division and character
// index membership. A session no longer in the registry (racing its own close)
// is left out so the index can never resurrect a closed session.
/*
================
reindexDivision
================
*/
func (h *Hub) reindexDivision(s *Session) {
	if h == nil {
		return
	}
	div, charName, charBound := s.CharacterBinding()
	if !charBound {
		div = s.effectiveDivision()
	}
	var nextChar charSessionKey
	if charBound {
		nextChar = charSessionKey{division: div, lowerName: strings.ToLower(charName)}
	}

	h.mu.Lock()
	defer h.mu.Unlock()
	if _, live := h.sessions[s.ID]; !live {
		return
	}

	oldChar, hadChar := h.sessionChar[s.ID]
	if !hadChar || oldChar != nextChar {
		if hadChar {
			h.dropFromCharSessionsLocked(oldChar, s.ID)
			delete(h.sessionChar, s.ID)
		}
		if charBound {
			if h.sessionChar == nil {
				h.sessionChar = make(map[uint64]charSessionKey)
			}
			if h.charSessions == nil {
				h.charSessions = make(map[charSessionKey]map[uint64]*Session)
			}
			h.sessionChar[s.ID] = nextChar
			cset := h.charSessions[nextChar]
			if cset == nil {
				cset = make(map[uint64]*Session)
				h.charSessions[nextChar] = cset
			}
			cset[s.ID] = s
		}
	}

	h.setObservedDivision(s, div)

	old, had := h.sessionDiv[s.ID]
	if had && old == div {
		return
	}
	if had {
		h.dropFromDivisionLocked(old, s.ID)
	}
	if div == "" {
		delete(h.sessionDiv, s.ID)
		return
	}
	if h.sessionDiv == nil {
		h.sessionDiv = make(map[uint64]string)
	}
	if h.divisions == nil {
		h.divisions = make(map[string]map[uint64]*Session)
	}
	h.sessionDiv[s.ID] = div
	set := h.divisions[div]
	if set == nil {
		set = make(map[uint64]*Session)
		h.divisions[div] = set
	}
	set[s.ID] = s
}

// dropFromDivisionLocked removes one member from a division set. Caller
// holds h.mu.
/*
================
dropFromDivisionLocked
================
*/
func (h *Hub) dropFromDivisionLocked(division string, id uint64) {
	set := h.divisions[division]
	if set == nil {
		return
	}
	delete(set, id)
	if len(set) == 0 {
		delete(h.divisions, division)
	}
}

/*
================
dropFromCharSessionsLocked
================
*/
func (h *Hub) dropFromCharSessionsLocked(key charSessionKey, id uint64) {
	set := h.charSessions[key]
	if set == nil {
		return
	}
	delete(set, id)
	if len(set) == 0 {
		delete(h.charSessions, key)
	}
}
