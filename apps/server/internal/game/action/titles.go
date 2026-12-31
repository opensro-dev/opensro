/*
===========================================================================

titles.go - the title window's server half: the ask, the choice, the grant

Later-native behaviour on port-carried frames (game/title, #3502):
the later client's window lists the titles a character owns, wears
one and untitles, and its grants come from its own tables. What a
character owns and wears lives on its record (domain.TitleState,
schema 69). This file is the state machine's server half:

  - the ask answers with the window snapshot (the worn id, and every
    owned title with its category, format and grant instant resolved
    server-side, since the browser client holds no title table);
  - the choice applies the wearing rule - an owned title, or zero
    for the untitle - inside the wearer's record door, and publishes
    the change exactly as a spawn does: the peer title frame to the
    wearer and, through the result's broadcast, to its watchers;
  - GrantTitle is the one grant mutation, the seam a grant source
    calls (the achievement rewards are the later client's grant
    source; their tracking is its own slice).

The window itself, the chat notice a choice posts and the chat name
prefix are the client slice; until it lands no client sends these
requests, and every live character owns nothing to choose.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/title"
)

/*
================
titleWindowSnapshot

The asker's window snapshot: the worn id and the owned titles in
grant order, resolved by game/title.
================
*/
func titleWindowSnapshot(c *enterworld.Character) []byte {
	rows := c.OwnedRows()
	owned := make([]title.TitleOwnership, 0, len(rows))
	for _, entry := range rows {
		if title.VisibleID(c.ID, entry.ID) == 0 {
			continue
		}
		owned = append(owned, title.TitleOwnership{ID: entry.ID, GrantedAtMs: entry.GrantedAtMs})
	}
	return title.EncodeTitleWindowSnapshot(title.VisibleID(c.ID, c.TitleID), owned)
}

/*
================
HandleTitleWindowRequest

Answers the title window's ask (title.OpTitleWindowRequest) with the
asker's snapshot. Nothing about the ask can be refused: an asker who
owns nothing gets the empty window.
================
*/
func (rt *Runtime) HandleTitleWindowRequest(division string, c *enterworld.Character, payload []byte) OpResult {
	if c == nil {
		return OpResult{DiagnosticRefusal: "title window refused"}
	}
	frame := wire.Frame{Opcode: title.OpTitleWindowSnapshot, Payload: titleWindowSnapshot(c)}
	return OpResult{Frames: []wire.Frame{frame}}
}

/*
================
HandleTitleChoose

Applies a wear choice (title.OpTitleChoose): the named title, owned,
or zero for the untitle. The wearing rule is judged inside the
wearer's record door, where the choice lands; a choice that changes
nothing still answers with the wearer's own peer title frame, and a
change publishes that frame to the wearer and its watchers alike
(the result's broadcast), as a spawn reprint would. The client posts
the choice's chat notice itself, as the native window does.
================
*/
func (rt *Runtime) HandleTitleChoose(division string, c *enterworld.Character, payload []byte) OpResult {
	id, ok := title.DecodeTitleChoose(payload)
	if !ok || c == nil {
		return OpResult{DiagnosticRefusal: "title choose refused"}
	}
	if id != 0 && !title.Known(id) && (!title.IsPodium(id) || title.VisibleID(c.ID, id) != id) {
		return OpResult{DiagnosticRefusal: "title choose refused"}
	}
	gid := enterworld.ObjectIDForCharacter(c)
	frame := wire.Frame{Opcode: title.OpPeerTitle, Payload: title.EncodePeerTitle(gid, id)}
	if c.TitleID == id {
		return OpResult{Frames: []wire.Frame{frame}}
	}
	changed := false
	committed := rt.deps.UpdateDeferred(c, "title-choose", func() bool {
		if id != 0 && (!c.OwnsTitle(id) || title.VisibleID(c.ID, id) != id) {
			return false
		}
		changed = c.TitleID != id
		c.TitleID = id
		return true
	})
	if !committed {
		return OpResult{DiagnosticRefusal: "title choose refused"}
	}
	if !changed {
		return OpResult{Frames: []wire.Frame{frame}}
	}
	peer := frame
	if title.IsPodium(id) {
		peer.Payload = title.EncodePeerTitle(gid, title.PeerID(c.ID, id, enterworld.DressedJob(c) != 0))
	}
	return OpResult{Frames: []wire.Frame{frame}, Broadcast: []wire.Frame{peer}}
}

/*
================
GrantTitle

The one grant mutation, for a grant source to call: the character
owns the title from nowMs, appended in grant order through its
record door. False when the id is not in the title table or the
character already owns it, so a source that re-runs its rule cannot
rewrite the original grant's instant.
================
*/
func (rt *Runtime) GrantTitle(c *enterworld.Character, id uint32, nowMs int64) bool {
	if c == nil || !title.Known(id) {
		return false
	}
	granted := false
	rt.deps.UpdateDeferred(c, "title-grant", func() bool {
		granted = c.GrantTitle(id, nowMs)
		return granted
	})
	return granted
}
