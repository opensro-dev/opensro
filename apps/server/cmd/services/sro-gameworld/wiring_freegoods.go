/*
===========================================================================

wiring_freegoods.go - the accounts that may take goods for nothing

Port-only, custom (SRO_FREE_GOODS_URL, off by default). Off, every good keeps
its price for everyone (game/freegoods).

===========================================================================
*/
package main

import (
	"context"

	log "github.com/sirupsen/logrus"
	"golang.org/x/sync/errgroup"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/freegoods"
)

/*
================
composeFreeGoods

The list the environment names, nil when none is. An account that comes or goes
gets its mall list again at once.
================
*/
func composeFreeGoods(game *gameplayPlane, authority *store.Store, shard string) (*freegoods.List, error) {
	if authority == nil {
		return nil, nil
	}
	list, err := freegoods.FromEnv()
	if list == nil || err != nil {
		return nil, err
	}
	game.items.FreeGoods, game.items.FreeGoodsTaken = list.Has, authority.MallFreeGoodsTaken
	list.Changed = func(accountID string) {
		for _, name := range accountCharacterNames(authority, shard, accountID) {
			if c := game.deps.CharacterByName(shard, name); c != nil {
				game.items.PushMall(shard, c)
			}
		}
	}
	log.Infof("free goods ON (%s)", freegoods.EnvURL)
	return list, nil
}

/*
================
goFreeGoods
================
*/
func (application *gameWorldApplication) goFreeGoods(ctx context.Context, group *errgroup.Group) {
	if application.freeGoods == nil {
		return
	}
	group.Go(func() error {
		application.freeGoods.Run(ctx)
		return nil
	})
}
