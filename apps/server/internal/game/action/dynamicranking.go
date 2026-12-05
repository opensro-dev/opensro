/*
===========================================================================

dynamicranking.go - the Dynamic Ranking request's switch (#4960)

Port-only, not native: neither original ranks its players inside the
game. The answer is composed in game/dynamicranking from the shard's
roster and kill ledger. This file answers the request (0x7FDC): with
the flag off the request is ignored; with it on, wiring installs
DynamicRankingRequest, which answers with the asked board (0x3FDC).
A client that predates 0x7FDC never sends it, so no release-protocol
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
HandleDynamicRankingRequest

Answers 0x7FDC. Off (DynamicRankingRequest nil) is native: silent.
On, the installed sink answers with the asked board's snapshot; a
payload that names no board, and a refused request, stay silent.
================
*/
func (rt *Runtime) HandleDynamicRankingRequest(division string, c *enterworld.Character, payload []byte) OpResult {
	if rt.DynamicRankingRequest == nil || c == nil || len(payload) != 1 {
		return OpResult{}
	}
	board := payload[0]
	if board != wire.DynamicRankingBoardLevel && board != wire.DynamicRankingBoardUniques {
		return OpResult{}
	}
	frames := rt.DynamicRankingRequest(division, c, board)
	if frames == nil {
		return OpResult{DiagnosticRefusal: "dynamic ranking request refused"}
	}
	return OpResult{Frames: frames}
}

// DynamicRankingRequestFunc answers one 0x7FDC with the asked board's
// snapshot. Nil frames refuse the request silently.
type DynamicRankingRequestFunc func(division string, c *enterworld.Character, board uint8) []wire.Frame
