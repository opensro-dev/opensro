/*
===========================================================================

uniquehistory.go - the Unique History request's switch (#4961)

Port-only, not native: neither original keeps a unique kill history a
player can ask for. The answer is composed in game/uniquehistory from
the store's kill ledger. This file answers the request (0x7FDA): with
the flag off the request is ignored; with it on, wiring installs
UniqueHistoryRequest, which answers with the latest kills (0x3FDA). A
client that predates 0x7FDA never sends it, so no release-protocol
bump carries it.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
HandleUniqueHistoryRequest

Answers 0x7FDA. Off (UniqueHistoryRequest nil) is native: silent. On,
the installed sink answers with the history snapshot; a refused
request stays silent.
================
*/
func (rt *Runtime) HandleUniqueHistoryRequest(division string, c *enterworld.Character, payload []byte) OpResult {
	if rt.UniqueHistoryRequest == nil || c == nil {
		return OpResult{}
	}
	frames := rt.UniqueHistoryRequest(division, c)
	if frames == nil {
		return OpResult{DiagnosticRefusal: "unique history request refused"}
	}
	return OpResult{Frames: frames}
}

// UniqueHistoryRequestFunc answers one 0x7FDA with the history
// snapshot. Nil frames refuse the request silently.
type UniqueHistoryRequestFunc func(division string, c *enterworld.Character) []wire.Frame
