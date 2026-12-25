/*
===========================================================================

wiring_walletcredits.go - the outside Silk credits' feed and its notices

Port-only, custom (SRO_WALLET_CREDITS_URL, off by default). Off, there is
no feed and nothing runs (game/walletcredits).

===========================================================================
*/
package main

import (
	"context"

	log "github.com/sirupsen/logrus"
	"golang.org/x/sync/errgroup"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/walletcredits"
)

/*
================
composeWalletCredits

The feed the environment names, nil when none is. A paid credit shows at
once to whichever of the account's characters is in the world; one that is
not reads its balance when it next opens the mall. An account without any
character is paid too, a player may buy before playing, but it is logged: a
wrong account ID looks the same.
================
*/
func composeWalletCredits(gameplay *gameplayPlane, authority *store.Store, shard string) (*walletcredits.Feed, error) {
	if authority == nil {
		return nil, nil
	}
	feed, err := walletcredits.FromEnv(authority)
	if feed == nil || err != nil {
		return nil, err
	}
	feed.Paid = func(credit domain.WalletCredit, balance domain.MallBalance) {
		names := accountCharacterNames(authority, shard, credit.AccountID)
		if len(names) == 0 {
			log.WithFields(log.Fields{"credit": credit.ID, "account": credit.AccountID, "silk": credit.Silk}).
				Error("wallet credits: paid to an account with no character; check the account ID")
		}
		for _, name := range names {
			gameplay.items.PushSilkCredit(shard, name, credit.Silk, balance)
		}
	}
	log.Infof("wallet credits ON (%s)", walletcredits.EnvURL)
	return feed, nil
}

/*
================
accountCharacterNames
================
*/
func accountCharacterNames(authority *store.Store, shard, account string) []string {
	var names []string
	authority.ReadCharacters(shard, func(characters []*domain.Character) {
		for _, c := range characters {
			if c.AccountID == account {
				names = append(names, c.Name)
			}
		}
	})
	return names
}

/*
================
goWalletCredits
================
*/
func (application *gameWorldApplication) goWalletCredits(ctx context.Context, group *errgroup.Group) {
	if application.walletCredits == nil {
		return
	}
	group.Go(func() error {
		application.walletCredits.Run(ctx)
		return nil
	})
}
