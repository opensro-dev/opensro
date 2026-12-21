/*
===========================================================================

display.go - the Enraged Unique Hunt on the client's gauge

Port-only, custom (SRO_SERVER_MISSIONS). The generic event view
(servermission.EventDisplayer): the gauge counts the Enraged uniques
alive now out of the uniques the hunt fields (owner, 2026-12-21). A
unique is alive from its settled spawn until its death or its removal
(active or expiring); one that found no point (failed) or was cancelled
leaves the total, as it never stood in the world. The gauge rises at
each wave and falls at each kill or expiry. No details yet; the
panel's lines come later.

===========================================================================
*/
package enragedhunt

import (
	"encoding/json"

	"opensro.online/server/internal/game/servermission"
)

/*
================
Handler.Display
================
*/
func (Handler) Display(_ servermission.EventDef, data json.RawMessage) servermission.EventProgress {
	var state eventState
	if err := json.Unmarshal(data, &state); err != nil {
		return servermission.EventProgress{}
	}
	alive, total := int64(0), int64(0)
	for _, u := range state.Uniques {
		switch u.Status {
		case stateFailed, stateCancelled:
			continue
		case stateActive, stateExpiring:
			alive++
		}
		total++
	}
	return servermission.EventProgress{Done: alive, Total: total}
}
