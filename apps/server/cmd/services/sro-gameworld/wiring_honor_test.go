/*
===========================================================================

wiring_honor_test.go - the honor source chosen at boot

Off (unset or 0), the boot opens no engine and every honor hook is the
native one: no wallet, no activity ranking rows, no points column, no arrival
reconcile. On, the engine opens on the authority store and every hook
reads it; the schedule's frame reconciles once per evaluation.

===========================================================================
*/
package main

import (
	"testing"
	"time"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/social/mentor"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
honorTestPlane
================
*/
func honorTestPlane(t *testing.T) (*gameplayPlane, *store.Store) {
	t.Helper()
	authority, err := store.Open(t.TempDir(), store.Options{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(authority.Close)
	deps := &enterworld.Deps{Characters: authority.Characters()}
	game := &gameplayPlane{
		divisionID:    "honor-division",
		deps:          deps,
		items:         &action.Runtime{},
		mentorInvites: &mentor.InviteRuntime{},
	}
	return game, authority
}

/*
================
TestHonorSourceOffKeepsTheNativeHooks
================
*/
func TestHonorSourceOffKeepsTheNativeHooks(t *testing.T) {
	for _, value := range []string{"", "0", "off"} {
		t.Setenv(honor.EnvEnabled, value)
		game, authority := honorTestPlane(t)
		engine, err := openHonorEngine(game, authority)
		if err != nil || engine != nil {
			t.Fatalf("SRO_ACTIVITY_HONOR=%q opened an engine (%v, %v)", value, engine, err)
		}
		game.installHonorSource()
		if game.items.HonorWallet != nil || game.items.HonorBuffRank != nil || game.items.HonorAwards != nil {
			t.Fatalf("SRO_ACTIVITY_HONOR=%q set an activity shop or arrival hook", value)
		}
		if game.mentorInvites.HonorRankRows != nil || game.mentorInvites.HonorRankPointsColumn {
			t.Fatalf("SRO_ACTIVITY_HONOR=%q replaced the camp ranking", value)
		}
		if game.deps.ActivityHonor {
			t.Fatalf("SRO_ACTIVITY_HONOR=%q told the client to list honor prices", value)
		}
		if game.items.HonorPoints == nil || game.items.SpendHonorPointsInDoor == nil || game.items.NotifyHonorPointsSpent == nil || game.mentorInvites.SyncMasterHonorBuffs == nil {
			t.Fatalf("SRO_ACTIVITY_HONOR=%q left a native hook unset", value)
		}
	}
}

/*
================
TestHonorSourceOnReadsTheEngine
================
*/
func TestHonorSourceOnReadsTheEngine(t *testing.T) {
	t.Setenv(honor.EnvEnabled, "1")
	game, authority := honorTestPlane(t)
	engine, err := openHonorEngine(game, authority)
	if err != nil || engine == nil {
		t.Fatalf("SRO_ACTIVITY_HONOR=1 opened no engine: %v", err)
	}
	game.honorEngine = engine
	game.installHonorSource()
	if game.items.HonorWallet == nil || game.items.HonorBuffRank == nil || game.items.HonorAwards == nil {
		t.Fatal("the activity shop or arrival hook is unset")
	}
	if game.mentorInvites.HonorRankRows == nil || !game.mentorInvites.HonorRankPointsColumn {
		t.Fatal("the ranking window still ranks the camps")
	}
	if !game.deps.ActivityHonor {
		t.Fatal("the client is not told to list honor prices")
	}
	if rows := game.mentorInvites.HonorRankRows(game.divisionID); len(rows) != 0 {
		t.Fatalf("an empty week ranks %d rows", len(rows))
	}

	// The schedule's frame reconciles once per evaluation, and is paced.
	ticker := &simulation.Ticker{Source: &tierTickSource{}, Push: &tierTickPush{}}
	game.activityHonorTick(ticker, time.Now().UnixMilli())
	first := game.honorReconciledGeneration
	if first != engine.EntitlementGeneration() || first == 0 {
		t.Fatalf("reconciled generation %d, engine generation %d", first, engine.EntitlementGeneration())
	}
	// A GM re-run of the same period publishes again: the next frame
	// reconciles everyone online once more.
	if _, err := engine.EvaluateNow("GameMaster"); err != nil {
		t.Fatal(err)
	}
	game.honorNextTickMs = 0
	game.activityHonorTick(ticker, time.Now().UnixMilli())
	if game.honorReconciledGeneration != first+1 {
		t.Fatalf("a GM re-run was not reconciled: generation %d after %d", game.honorReconciledGeneration, first)
	}
	if engine.Entitlement(1) != domain.HonorTierNone {
		t.Fatal("an empty ranking granted a buff")
	}
}

/*
================
TestHonorBuffRankFollowsTheBootMode

The Academy's reconciles grant the camp rank natively and the activity grant
with SRO_ACTIVITY_HONOR on, so a buff the other mode granted before a restart
is retired at its holder's next login.
================
*/
func TestHonorBuffRankFollowsTheBootMode(t *testing.T) {
	t.Setenv(honor.EnvEnabled, "")
	native, _ := honorTestPlane(t)
	native.installHonorSource()
	if got := native.honorBuffRankFor(native.divisionID, 1, domain.HonorTierKing); got != domain.HonorTierKing {
		t.Fatalf("native camp King reconciles to %d", got)
	}

	t.Setenv(honor.EnvEnabled, "1")
	activity, authority := honorTestPlane(t)
	engine, err := openHonorEngine(activity, authority)
	if err != nil || engine == nil {
		t.Fatalf("open: %v", err)
	}
	activity.honorEngine = engine
	activity.installHonorSource()
	if got := activity.honorBuffRankFor(activity.divisionID, 1, domain.HonorTierKing); got != domain.HonorTierNone {
		t.Fatalf("a camp King without an activity grant reconciles to %d under Activity Honor", got)
	}
}

/*
================
TestHonorWeeklyResetOnTheRealStore

On the authority store across a restart: Monday 00:00 UTC archives the
week, the weekly score reads zero, the permanent balance and the
archive survive the restart, and the next award starts the new week.
================
*/
func TestHonorWeeklyResetOnTheRealStore(t *testing.T) {
	const division = "honor-division"
	dir := t.TempDir()
	options := store.Options{DefaultSkills: func(_ string, learned []uint32) ([]uint32, error) {
		if len(learned) == 0 {
			return []uint32{1}, nil
		}
		return learned, nil
	}}
	authority, err := store.Open(dir, options)
	if err != nil {
		t.Fatal(err)
	}
	level := int64(30)
	c := &domain.Character{Name: "WeeklyHero", ModelCodename: "CHAR_CH_MAN_ADVENTURER", Level: &level}
	if err := authority.CreateCharacter(division, "weekly-account", c); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)
	open := func(s *store.Store) *honor.Engine {
		t.Helper()
		engine, err := honor.Open(honor.Deps{
			Division:  division,
			Store:     s,
			Character: func(id int64) *domain.Character { return c },
			Now:       func() time.Time { return now },
		}, honor.Config{Enabled: true, MinPoints: 1, EvaluationHours: 12, WeekDays: 7})
		if err != nil {
			t.Fatal(err)
		}
		return engine
	}
	engine := open(authority)
	if _, err := engine.Award(honor.Award{CharacterID: c.ID, Source: "test", Ref: "w1", Points: 70}); err != nil {
		t.Fatal(err)
	}
	spent := false
	authority.UpdateCharacter(c, "shop", func() bool { spent = engine.SpendInDoor(c, 20, honor.SourceShop, "buy"); return spent })
	if !spent {
		t.Fatal("the purchase was refused")
	}

	now = time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)
	if err := engine.Tick(); err != nil {
		t.Fatal(err)
	}
	if engine.Weekly(c) != 0 || engine.Balance(c) != 50 {
		t.Fatalf("after the reset: weekly %d, balance %d", engine.Weekly(c), engine.Balance(c))
	}
	authority.Close()

	authority, err = store.Open(dir, options)
	if err != nil {
		t.Fatal(err)
	}
	defer authority.Close()
	c = authority.Characters().CharactersForDivision(division)[0]
	engine = open(authority)
	archived, err := authority.LoadHonorWeekArchive(division, time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC).UnixMilli())
	if err != nil || len(archived) != 1 || archived[0].Points != 70 || archived[0].Tier != domain.HonorTierKing {
		t.Fatalf("archive after the restart = %+v, %v", archived, err)
	}
	if engine.Balance(c) != 50 || engine.Weekly(c) != 0 {
		t.Fatalf("after the restart: balance %d, weekly %d", engine.Balance(c), engine.Weekly(c))
	}
	if got, err := engine.Award(honor.Award{CharacterID: c.ID, Source: "test", Ref: "w2", Points: 5}); err != nil || got.Weekly != 5 || got.Balance != 55 {
		t.Fatalf("first award of the new week = %+v, %v", got, err)
	}
	ledger, _ := authority.HonorLedger(division, c.ID)
	if len(ledger) != 3 || ledger[1].BalanceDelta != -20 || ledger[1].WeeklyDelta != 0 {
		t.Fatalf("ledger = %+v", ledger)
	}
}
