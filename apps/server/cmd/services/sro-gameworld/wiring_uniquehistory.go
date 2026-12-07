/*
===========================================================================

wiring_uniquehistory.go - the Unique History answer on this shard (#4961)

Port-only, not native (SRO_UNIQUE_HISTORY, off by default). On, the
action runtime answers a player's history request (0x7FDA) from the
shard's unique-kill ledger, composed by game/uniquehistory from the
same owners the public API's uniques page reads. Off, nothing is
installed, the request is ignored and no frame is sent.

===========================================================================
*/
package main

import (
	"os"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/uniquehistory"
)

/*
================
wireUniqueHistory

Installs the history answer on the plane's action runtime. The
application owns nothing extra: the ledger is the store's.
================
*/
func wireUniqueHistory(game *gameplayPlane, authority *store.Store) {
	if !uniquehistory.Enabled(os.Getenv) {
		return
	}
	service := uniquehistory.New(uniquehistory.Sources{
		KillsAfter: func(afterSeq int64) ([]domain.UniqueKill, error) {
			return authority.UniqueKillsAfter(game.divisionID, afterSeq)
		},
		KillPage:   store.UniqueKillPage,
		UniqueName: uniqueNameSource(game.deps.MonsterState),
	})
	game.items.UniqueHistoryRequest = func(division string, c *enterworld.Character) []wire.Frame {
		payload, err := service.Snapshot(time.Now().UnixMilli())
		if err != nil {
			log.Debugf("unique history: compose for %s: %v", c.Name, err)
			return nil
		}
		return []wire.Frame{{Opcode: wire.OpUniqueHistorySnapshot, Payload: payload}}
	}
	log.Infof("unique history: ON (%s, port-only, not native)", uniquehistory.EnvUniqueHistory)
}
