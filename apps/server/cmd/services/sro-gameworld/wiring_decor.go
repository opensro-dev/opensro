/*
===========================================================================

wiring_decor.go - the decorations of the shard's own program

Port-only, custom (SRO_DECOR_URL, off by default). Off, there is no book, no
hook installs and no frame is sent (game/decor).

===========================================================================
*/
package main

import (
	"context"

	log "github.com/sirupsen/logrus"
	"golang.org/x/sync/errgroup"
	"opensro.online/server/internal/game/decor"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
composeDecor

The book the environment names, nil when none is.
================
*/
func composeDecor(game *gameplayPlane) (*decor.Book, error) {
	book, err := decor.FromEnv()
	if book == nil || err != nil {
		return nil, err
	}
	game.decor = book
	log.Infof("decorations ON (%s)", decor.EnvURL)
	return book, nil
}

/*
================
goDecor
================
*/
func (application *gameWorldApplication) goDecor(ctx context.Context, group *errgroup.Group) {
	if application.decor == nil {
		return
	}
	group.Go(func() error {
		application.decor.Run(ctx)
		return nil
	})
}

/*
================
decorTick

Sends the roster of the division's decorated characters to everyone or to the
new arrivals only, as contributorRosterTick does.
================
*/
func (game *gameplayPlane) decorTick(ticker *simulation.Ticker, nowMs int64) []simulation.DivisionFrames {
	views := sessionViews(ticker.Source)
	online := make([]decor.Online, 0, len(views))
	for _, view := range views {
		if view.DivisionID != game.divisionID {
			continue
		}
		if c := game.deps.CharacterByID(game.divisionID, view.CharacterID); c != nil {
			online = append(online, decor.Online{SessionID: view.SessionID, AccountID: c.AccountID, Name: c.Name})
		}
	}
	payload, targets, all := game.decor.Push(online, nowMs)
	if payload == nil {
		return nil
	}
	frames := []simulation.Frame{{Opcode: decor.OpRoster, Payload: payload}}
	if all {
		ticker.Push.PushToDivision(game.divisionID, frames, "")
		return nil
	}
	for _, sessionID := range targets {
		ticker.Push.PushToSession(sessionID, frames)
	}
	return nil
}
