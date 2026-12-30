/*
===========================================================================

wiring_honor.go - the honor source, chosen once at boot

The Honor Ranking window, the honor buffs and the Honor Shop are the
native ones in both modes; this file decides once where their data
comes from (game/honor Source) and points every consumer at it:

  - SRO_ACTIVITY_HONOR off (the default, native): the camp source. The shop
    reads and spends the Academy member row, the window ranks the
    camps, the buffs follow the camp master's evaluation rank - the
    very functions these hooks held before the switch existed.
  - SRO_ACTIVITY_HONOR on (port-only, not native): Activity Honor
    engine. The shop debits the permanent currency inside its own door,
    the window shows the week's ranking, the buffs follow the last
    scheduled evaluation, and graduations stop accruing Academy points
    (the stored ones are kept for the native mode).

Nothing converts between the two balances: each mode ignores the other's
data, so switching back and forth (a restart) loses nothing. A switch
is reconciled where buffs always are: at login, and under Activity Honor at every
arrival and once per evaluation for everyone online.

===========================================================================
*/
package main

import (
	"fmt"
	"os"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/world/simulation"
)

// honorTickMs paces the activity scheduler's frame: a boundary is noticed
// within a second, and between boundaries a frame is two comparisons.
const honorTickMs = 1_000

/*
================
openHonorEngine

Opens the activity engine when SRO_ACTIVITY_HONOR is on (nil, nil when off). A bad
setting or an unreadable history stops the boot: a shard must not take
honor awards it cannot schedule or deduplicate.
================
*/
func openHonorEngine(game *gameplayPlane, authority *store.Store) (*honor.Engine, error) {
	config, err := honor.ConfigFromEnv(os.Getenv)
	if err != nil {
		return nil, fmt.Errorf("activity honor: %w", err)
	}
	if !config.Enabled {
		return nil, nil
	}
	engine, err := honor.Open(honor.Deps{
		Division: game.divisionID,
		Store:    authority,
		Character: func(charID int64) *domain.Character {
			return game.deps.CharacterByID(game.divisionID, charID)
		},
		Notify: func(c *domain.Character, text string) {
			if game.items.PushCharacterFrames != nil {
				game.items.PushCharacterFrames(game.divisionID, c.Name, []wire.Frame{wire.StatusNotificationFrame(text)})
			}
		},
		Now: time.Now,
	}, config)
	if err != nil {
		return nil, fmt.Errorf("activity honor: %w", err)
	}
	authority.FreezeCampHonor()
	log.Infof("activity honor (Honor System Rework): weekly ranking and honor currency on (%s, port-only, not native); "+
		"evaluations every %dh UTC, %d-day weeks from Monday 00:00 UTC, minimum %d points",
		honor.EnvEnabled, config.EvaluationHours, config.WeekDays, config.MinPoints)
	return engine, nil
}

/*
================
campHonorSource

The native source: the Academy's own functions, unchanged.
================
*/
func (game *gameplayPlane) campHonorSource() honor.Source {
	return honor.Source{
		Points:      game.mentorInvites.HonorPoints,
		SpendInDoor: game.mentorInvites.SpendHonorPointsInDoor,
		NotifySpent: game.mentorInvites.NotifyHonorPointsSpent,
		BuffRank: func(division string, charID int64) uint8 {
			return game.items.CampHonorRank(division, charID)
		},
	}
}

/*
================
installHonorSource

Points the shop, the ranking window and the buff reconciles at the one
source this boot runs. Off leaves every hook exactly as the native
wiring set it (Rankings nil: the window ranks the camps; Wallet nil:
the shop debits the camp row inside its purchase door; HonorBuffRank
nil: no arrival reconcile).
================
*/
func (game *gameplayPlane) installHonorSource() {
	game.honor = game.campHonorSource()
	// The client lists each currency of a buy confirm only under Activity
	// Honor (enterworld ActivityHonor); off keeps the native single row.
	if game.deps != nil {
		game.deps.ActivityHonor = game.honorEngine != nil
	}
	if game.honorEngine != nil {
		game.honor = game.honorEngine.Source()
		game.items.HonorBuffRank = game.honor.BuffRank
		// Activities (the Job War's rewards) credit honor through the engine.
		game.items.HonorAwards = game.honorEngine
		// The daily quests' honor (#6167) goes through the same engine.
		if game.quests != nil {
			game.quests.HonorAwards = game.honorEngine
		}
		// /honor: the player's own standing on demand (chat/honor.go).
		if game.chat != nil {
			engine := game.honorEngine
			game.chat.HonorStanding = func(c *enterworld.Character) chat.HonorStanding {
				today, known := engine.Today(c)
				return chat.HonorStanding{Permanent: int64(engine.Balance(c)), Weekly: engine.Weekly(c),
					Today: today.Earned, DayLimit: today.Limit, Limited: today.Limited, ResetIn: today.ResetIn, TodayKnown: known}
			}
		}
	}
	// Every Academy-driven reconcile (login, camp rank changes, disband)
	// asks the source this boot runs: natively the camp rank the Academy
	// passes, under Activity Honor the evaluated grant. A buff the other mode granted
	// before a restart is therefore retired at its holder's next login.
	game.mentorInvites.SyncMasterHonorBuffs = func(division string, charID int64, campRank uint8) {
		game.items.SyncTrainingCampHonorBuffs(division, charID, game.honorBuffRankFor(division, charID, campRank))
	}
	game.items.HonorPoints = game.honor.Points
	game.items.SpendHonorPointsInDoor = game.honor.SpendInDoor
	game.items.NotifyHonorPointsSpent = game.honor.NotifySpent
	game.items.HonorWallet = game.honor.Wallet
	game.mentorInvites.HonorRankRows = game.honor.Rankings
	game.mentorInvites.HonorRankPointsColumn = game.honor.PointsColumn
}

/*
================
honorBuffRankFor

The honor buff tier an Academy reconcile grants: the camp rank the
Academy reports in the native mode (unchanged), the last evaluation's
grant under Activity Honor, where camp ranks grant nothing.
================
*/
func (game *gameplayPlane) honorBuffRankFor(division string, charID int64, campRank uint8) uint8 {
	if game.honorEngine == nil {
		return campRank
	}
	return game.honor.BuffRank(division, charID)
}

/*
================
activityHonorTick

The activity schedule's frame: runs the engine's due evaluation or weekly
archive, and whenever an evaluation publishes grants (a scheduled one
or a GM's re-run), reconciles the honor buffs of everyone online once (a revoked grant ends at once, not
at the holder's next arrival). Between boundaries it costs a clock
comparison; there is no periodic scan of the online characters.
================
*/
func (game *gameplayPlane) activityHonorTick(ticker *simulation.Ticker, nowMs int64) []simulation.DivisionFrames {
	if nowMs < game.honorNextTickMs {
		return nil
	}
	game.honorNextTickMs = nowMs + honorTickMs
	if err := game.honorEngine.Tick(); err != nil {
		if nowMs >= game.honorNextErrorLogMs {
			log.Errorf("activity honor: scheduled step failed, retrying each second; awards wait: %v", err)
			game.honorNextErrorLogMs = nowMs + time.Minute.Milliseconds()
		}
		return nil
	}
	generation := game.honorEngine.EntitlementGeneration()
	if generation == game.honorReconciledGeneration {
		return nil
	}
	game.honorReconciledGeneration = generation
	for _, view := range sessionViews(ticker.Source) {
		if view.DivisionID != game.divisionID || view.CharacterID <= 0 {
			continue
		}
		game.items.SyncTrainingCampHonorBuffs(game.divisionID, view.CharacterID, game.honor.BuffRank(game.divisionID, view.CharacterID))
	}
	return nil
}
