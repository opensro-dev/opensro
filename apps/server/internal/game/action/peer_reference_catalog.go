/*
===========================================================================

peer_reference_catalog.go - immutable peer item metadata prepared before ticks

The bounded item catalogue can read backing files on a cache miss. Resolve
and encode public reference rows during composition, before the simulation
starts. Visibility then copies only the demanded rows from this projection;
it never performs catalogue I/O while holding the division tick lock.

===========================================================================
*/
package action

import (
	"encoding/json"
	"fmt"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
PeerReferenceCatalog

Only public item metadata is retained, not combat records or inventories.
Each item's reference delta is kept encoded, one row per payload, as
itemReferenceFrames sends it. Payloads are immutable after construction;
every returned frame owns a copy.
================
*/
type PeerReferenceCatalog struct {
	payloads map[uint32][]byte
}

/*
================
PreparePeerItemReferences

The complete item identity list comes from the same authored catalogue used
by the operator item composer. Use the existing reference encoder so spawn,
equipment changes and purchases publish exactly the same schema and fields.
An incomplete projection is a startup error, never a silent runtime fallback.
================
*/
func (rt *Runtime) PreparePeerItemReferences(items []enterworld.ItemCommandReference) (*PeerReferenceCatalog, error) {
	catalog := &PeerReferenceCatalog{payloads: make(map[uint32][]byte, len(items))}
	seen := make(map[uint32]bool, len(items))
	for len(items) > 0 {
		n := min(len(items), maxReferencesPerFrame)
		ids := make([]uint32, 0, n)
		for _, item := range items[:n] {
			if item.RefObjID == 0 || seen[item.RefObjID] {
				return nil, fmt.Errorf("invalid peer item identity %d", item.RefObjID)
			}
			seen[item.RefObjID] = true
			ids = append(ids, item.RefObjID)
		}
		for _, frame := range rt.itemReferencesByID(ids) {
			var delta struct {
				Items []struct {
					ID uint32 `json:"refObjId"`
				} `json:"items"`
			}
			if err := json.Unmarshal(frame.Payload, &delta); err != nil {
				return nil, fmt.Errorf("prepare peer item references: %w", err)
			}
			if len(delta.Items) != 1 {
				return nil, fmt.Errorf("prepare peer item references: %d rows in one keyed frame", len(delta.Items))
			}
			catalog.payloads[delta.Items[0].ID] = frame.Payload
		}
		for _, id := range ids {
			if _, ok := catalog.payloads[id]; !ok {
				return nil, fmt.Errorf("peer item reference %d could not be resolved", id)
			}
		}
		items = items[n:]
	}
	return catalog, nil
}

/*
================
Frames

No disk access, reference lookup, or retained mutable output in the tick.
One keyed frame per demanded item, in first-seen order without repeats:
the transport queues each row to a session once per scene (OnceKey).
================
*/
func (c *PeerReferenceCatalog) Frames(ids []uint32) []simulation.Frame {
	var frames []simulation.Frame
	seen := make(map[uint32]bool, len(ids))
	for _, id := range ids {
		payload, ok := c.payloads[id]
		if !ok || seen[id] {
			continue
		}
		seen[id] = true
		frames = append(frames, simulation.Frame{Opcode: opCommerceItemReferences,
			Payload: append([]byte(nil), payload...), OnceKey: simulation.ItemReferenceOnceKey(id)})
	}
	return frames
}
