/*
===========================================================================

legacy_build.go - atomic pre-admission SP restoration and stat reset entitlement

===========================================================================
*/
package store

import (
	"database/sql"
	"errors"
	"fmt"
	"opensro.online/server/internal/domain"
)

const (
	rebuildDoor    = "beta-mastery-rebuild"
	waitingForSlot = "waiting"
	deliveredReset = "delivered"
)

// Include earlier boots so players who were offline still get the explanation.
// The report never escapes a failed transaction.
type RebuildReport struct {
	RebuildTotals
	Receipts map[int64]RebuildReceipt
}

type RebuildReceipt struct {
	WaitingForSlot bool
}

type RebuildTotals struct {
	Rebuilt, Granted, Waiting int
}

type LegacyRebuild struct {
	Division string
	Plan     func(*domain.Character) (*domain.Character, error)
	Grant    func(*domain.Character) bool
}

// The shard lease is held, before any admission. A receipt per character
// also covers a pending deletion restored after the first migration boot.
func (s *Store) RebuildLegacyBuilds(cfg LegacyRebuild) (RebuildReport, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	report := RebuildReport{Receipts: make(map[int64]RebuildReceipt)}
	tx, err := s.beginCharacterTxLocked(rebuildDoor)
	if err != nil {
		return report, err
	}
	defer func() { _ = tx.Rollback() }()
	changes := map[*domain.Character]*domain.Character{}
	for _, c := range s.characters[cfg.Division] {
		next, err := stageLegacyBuild(tx, c, cfg, &report)
		if err != nil {
			return RebuildReport{}, fmt.Errorf("character %d rebuild: %w", c.ID, err)
		}
		if next != nil {
			changes[c] = next
		}
	}
	if len(changes) == 0 {
		return report, nil
	}
	if err := s.commitMarketTxLocked(tx, rebuildDoor); err != nil {
		return RebuildReport{}, err
	}
	for live, next := range changes {
		live.Masteries, live.Skills, live.SkillPoints = next.Masteries, next.Skills, next.SkillPoints
		live.MissionInventory, live.QuickSlots, live.TimedSkillJobs = next.MissionInventory, next.QuickSlots, next.TimedSkillJobs
		s.bumpCharacterRevisionLocked(live)
	}
	s.recordWriteSuccessLocked()
	return report, nil
}

/*
================
stageLegacyBuild
================
*/
func stageLegacyBuild(tx *characterRowTx, c *domain.Character, cfg LegacyRebuild, r *RebuildReport) (*domain.Character, error) {
	key := fmt.Sprintf("%s/%s/%d", rebuildDoor, cfg.Division, c.ID)
	var receipt string
	err := tx.QueryRow("SELECT value FROM meta WHERE key=?", key).Scan(&receipt)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	if receipt == deliveredReset {
		r.Receipts[c.ID] = RebuildReceipt{}
		return nil, nil
	}
	var next *domain.Character
	if receipt == "" {
		next, err = cfg.Plan(c)
		if err != nil || next == nil {
			return nil, err
		}
		r.Rebuilt++
	} else if receipt != waitingForSlot {
		return nil, fmt.Errorf("invalid rebuild receipt")
	}
	if receipt == waitingForSlot {
		next = domain.CloneCharacter(c)
	}
	state := waitingForSlot
	granted := cfg.Grant(next)
	r.Receipts[c.ID] = RebuildReceipt{WaitingForSlot: !granted}
	if granted {
		state = deliveredReset
		r.Granted++
	} else {
		r.Waiting++
		if receipt == waitingForSlot {
			return nil, nil
		}
	}
	if err := tx.upsertCharacter(cfg.Division, next); err != nil {
		return nil, err
	}
	_, err = tx.Exec("INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", key, state)
	return next, err
}
