/*
===========================================================================

player_operations_restore.go - the restore-item operator action's wiring

Decodes the row an operator pasted from the item row ledger
(item_row_ledger.row) and hands it to the inventory authority
(action.OperatorRestoreItem), with the storage health checks every item
operation takes. Split from player_operations.go to keep that file the
console's composition.

===========================================================================
*/
package main

import (
	"bytes"
	"encoding/json"
	"fmt"

	agentapi "opensro.online/server/internal/agent/api"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
)

/*
================
restoreItem

The row must decode exactly into an item row: an unknown field is a
paste from somewhere else, refused before anything changes.
================
*/
func restoreItem(game *gameplayPlane, authority *store.Store, shard string, read func(string) (any, error), request agentapi.PlayerOperation) (any, error) {
	if authority.Health().LastError != "" {
		return nil, fmt.Errorf("storage is unhealthy; item restore refused")
	}
	var row domain.InventoryRow
	decoder := json.NewDecoder(bytes.NewReader(request.Row))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&row); err != nil {
		return nil, fmt.Errorf("restore item: the row is not an item row: %w", err)
	}
	slot, err := game.items.OperatorRestoreItem(shard, request.Character, row)
	if err != nil {
		return nil, err
	}
	if authority.Health().LastError != "" {
		return nil, fmt.Errorf("item restore persistence failed; inspect storage before retrying")
	}
	character, err := read(request.Character)
	if err != nil {
		return nil, err
	}
	return map[string]any{"slot": slot, "character": character}, nil
}
