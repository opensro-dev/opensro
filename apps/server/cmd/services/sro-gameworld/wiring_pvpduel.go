/*
===========================================================================

wiring_pvpduel.go - the ranked duel queue, installed

Port-only, custom (SRO_PVP_QUEUE, off by default; action/pvpduel.go).
On, the Elo ledger (platform/pvprating) opens beside the shard's
authority state, the action runtime's duel lane reads and settles it,
the application runs its flush and closes it at drain, the stop voids
the running matches before the sessions drain, and the public API
serves the PvP Kings board. Off, nothing opens, the request is silent
and the route answers 404.

===========================================================================
*/
package main

import (
	"fmt"
	"path/filepath"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/platform/pvprating"
)

/*
================
installPvpDuel

Opens the ledger and installs the duel lane on the action runtime.
The application owns the service from here, as it owns job honor's.
================
*/
func installPvpDuel(application *gameWorldApplication, gameplay *gameplayPlane, shardID string) error {
	if !action.PvpDuelFromEnv() {
		return nil
	}
	dir := store.DirForShardFromEnv(shardID)
	service, err := pvprating.Open(dir, time.Now)
	if err != nil {
		return fmt.Errorf("pvp queue: %w", err)
	}
	application.ledgers.pvpRating = service
	gameplay.pvpRating = service
	gameplay.items.InstallPvpDuel(service)
	application.stopPvpDuel = gameplay.items.ShutdownPvpDuel
	log.Infof("pvp queue: ranked 1v1 and 2v2 duels on (%s, port-only, custom); ledger in %s",
		action.EnvPvpQueue, filepath.Join(dir, pvprating.FileName))
	return nil
}
