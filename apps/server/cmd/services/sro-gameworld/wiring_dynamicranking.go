/*
===========================================================================

wiring_dynamicranking.go - the Dynamic Ranking answer on this shard (#4960)

Port-only, not native (SRO_DYNAMIC_RANKING, off by default). On, the
action runtime answers a player's ranking request (0x7FDC) from the
shard's roster and unique-kill ledger, composed by game/dynamicranking
from the same owners the public API's rankings read. Off, nothing is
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
	"opensro.online/server/internal/game/dynamicranking"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
wireDynamicRanking

Installs the ranking answer on the plane's action runtime. The
application owns nothing extra: the roster and the ledger are the
store's.
================
*/
func wireDynamicRanking(game *gameplayPlane, authority *store.Store) {
	if !dynamicranking.Enabled(os.Getenv) {
		return
	}
	service := dynamicranking.New(dynamicranking.Sources{
		Characters: func() []*domain.Character {
			var out []*domain.Character
			authority.ReadCharacters(game.divisionID, func(characters []*domain.Character) {
				out = make([]*domain.Character, 0, len(characters))
				for _, c := range characters {
					out = append(out, c.Snapshot())
				}
			})
			return out
		},
		KillsAfter: func(afterSeq int64) ([]domain.UniqueKill, error) {
			return authority.UniqueKillsAfter(game.divisionID, afterSeq)
		},
		KillPage: store.UniqueKillPage,
	})
	game.items.DynamicRankingRequest = func(division string, c *enterworld.Character, board uint8) []wire.Frame {
		payload, err := service.Snapshot(board, time.Now().UnixMilli())
		if err != nil {
			log.Debugf("dynamic ranking: compose for %s: %v", c.Name, err)
			return nil
		}
		return []wire.Frame{{Opcode: wire.OpDynamicRankingSnapshot, Payload: payload}}
	}
	log.Infof("dynamic ranking: ON (%s, port-only, not native)", dynamicranking.EnvDynamicRanking)
}
