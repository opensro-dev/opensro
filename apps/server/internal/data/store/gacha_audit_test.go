/*
===========================================================================
gacha_audit_test.go - persistent, rollback-safe attribution
===========================================================================
*/
package store

import (
	"errors"
	"strconv"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
)

func countCardFacts(t *testing.T, s *Store, want int) {
	t.Helper()
	var n int
	if err := s.syncDBLocked().QueryRow("SELECT count(*) FROM gacha_card_events").Scan(&n); err != nil || n != want {
		t.Fatalf("events %d want %d: %v", n, want, err)
	}
}

func TestGachaAuditAcrossRestart(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTestCommit(t, dir, clock, true)
	c := newItemCharacter(t, s, "CardJoin")
	var selected uint64
	s.UpdateCharacter(c, "pickup-item", func() bool {
		for i, source := range []string{"attendance", "jewel-box"} {
			selected = s.NoteGachaInDoor(c, domain.GachaEvent{Stage: domain.GachaIssue, Source: source})
			c.MissionInventory = append(c.MissionInventory, domain.InventoryRow{Slot: int64(14 + i), Codename: "ITEM_MALL_GACHA_CARD", StackCount: 1, RefObjID: 900, RecordID: selected})
		}
		return true
	})
	countCardFacts(t, s, 2)
	if selected != domain.ItemRecordBase+1 {
		t.Fatalf("second ID %d", selected)
	}
	clock.Advance(time.Hour)
	s.UpdateCharacter(c, "gacha-roll", func() bool {
		v := &c.MissionInventory[len(c.MissionInventory)-1]
		v.Codename = "ITEM_MALL_GACHA_CARD_WIN"
		v.RefObjID = 901
		v.RecordID = s.NoteGachaInDoor(c, domain.GachaEvent{CardID: v.RecordID, Stage: domain.GachaRoll, Target: "sun", Won: true, Reward: "sun", Quantity: 2})
		return true
	})
	s.Close()
	s = openTest(t, dir, clock)
	if s.ItemRecordNext() != selected+1 {
		t.Fatalf("counter after restart %d", s.ItemRecordNext())
	}
	countCardFacts(t, s, 3)
	clock.Advance(time.Hour)
	// A later exchange on a different character must join on card ID alone.
	other := newItemCharacter(t, s, "CardRedeem")
	s.UpdateCharacter(other, "gacha-exchange", func() bool {
		s.NoteGachaInDoor(other, domain.GachaEvent{CardID: selected, Stage: domain.GachaRedeem, Won: true, Reward: "sun", Quantity: 2})
		s.NoteGachaInDoor(other, domain.GachaEvent{Stage: domain.GachaRedeem, Won: true, Reward: "old", Quantity: 1})
		other.MissionInventory = append(other.MissionInventory, potionRow(14, 3))
		return true
	})
	countCardFacts(t, s, 5)
	var source string
	var qty, missing int
	if err := s.syncDBLocked().QueryRow("SELECT source,delivered_quantity FROM gacha_card_history WHERE card_id=? AND won=1 AND issued_ms<rolled_ms AND rolled_ms<redeemed_ms AND redeemer<>roller", strconv.FormatUint(selected, 10)).Scan(&source, &qty); err != nil || source != "jewel-box" || qty != 2 {
		t.Fatalf("joined %q x%d %v", source, qty, err)
	}
	if err := s.syncDBLocked().QueryRow("SELECT count(*) FROM gacha_card_history WHERE source='unknown' AND rolled_ms IS NULL AND delivered='old'").Scan(&missing); err != nil || missing != 1 {
		t.Fatalf("legacy %d %v", missing, err)
	}
}

func TestGachaAuditFailureAndRetry(t *testing.T) {
	t.Parallel()
	s := openTestSync(t, t.TempDir(), newTestClock())
	c := newItemCharacter(t, s, "CardRetry")
	s.UpdateCharacter(c, "refused", func() bool {
		s.NoteGachaInDoor(c, domain.GachaEvent{Stage: domain.GachaIssue, Source: "aborted"})
		return false
	})
	s.FailCommits(errors.New("disk failure"))
	s.UpdateCharacter(c, "gacha-roll", func() bool {
		id := s.NoteGachaInDoor(c, domain.GachaEvent{Stage: domain.GachaRoll, Target: "sun", Reward: "consolation", Quantity: 1})
		row := potionRow(14, 1)
		row.RecordID = id
		c.MissionInventory = append(c.MissionInventory, row)
		return true
	})
	countCardFacts(t, s, 0)
	s.FailCommits(nil)
	for gold := range int64(2) {
		s.UpdateCharacter(c, "sale", setGold(c, gold+1))
	}
	countCardFacts(t, s, 1)
	var source string
	if err := s.syncDBLocked().QueryRow("SELECT source FROM gacha_card_history WHERE won=0 AND target='sun' AND redeemed_ms IS NULL").Scan(&source); err != nil || source != "unknown" {
		t.Fatalf("legacy %q %v", source, err)
	}
}

func TestGachaAuditUniquePickupNeedsDrop(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTestCommit(t, dir, clock, true)
	c := newItemCharacter(t, s, "CardDrop")
	var id uint64
	s.UpdateCharacter(c, "monster-kill", func() bool {
		id = s.ReserveGachaDropInDoor()
		s.NoteGachaInDoor(c, domain.GachaEvent{CardID: id, Stage: domain.GachaDrop, Source: domain.GachaUnique})
		return true
	})
	s.Close()
	s = openTest(t, dir, clock)
	other := newItemCharacter(t, s, "CardPickup")
	for range 2 {
		s.UpdateCharacter(other, "cos-ground-item", func() bool {
			s.NoteGachaInDoor(other, domain.GachaEvent{CardID: id, Stage: domain.GachaIssue, Source: domain.GachaUnique})
			s.NoteGachaInDoor(other, domain.GachaEvent{CardID: id + 1, Stage: domain.GachaIssue, Source: domain.GachaUnique})
			return true
		})
	}
	countCardFacts(t, s, 2)
	var source string
	if err := s.syncDBLocked().QueryRow("SELECT source FROM gacha_card_history WHERE dropped_ms IS NOT NULL AND issued_ms IS NOT NULL").Scan(&source); err != nil || source != "unique" {
		t.Fatalf("source %q %v", source, err)
	}
}

func TestGachaAuditMissingDoorDoesNotInventFacts(t *testing.T) {
	t.Parallel()
	s := openTestSync(t, t.TempDir(), newTestClock())
	c := newItemCharacter(t, s, "CardGap")
	s.UpdateCharacter(c, "other", func() bool {
		detached := *c
		s.NoteGachaInDoor(&detached, domain.GachaEvent{Stage: domain.GachaRoll})
		return true
	})
	if !s.items.warnedCardGap || s.ItemRecordNext() != 0 {
		t.Fatal("missing door was silent or allocated an ID")
	}
	countCardFacts(t, s, 0)
}

/*
================
TestGachaIssuedByAccountSurvivesRestart

After a reopen the box cards of an account's two characters add up;
another account's, another source's and yesterday's stay out.
================
*/
func TestGachaIssuedByAccountSurvivesRestart(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTestCommit(t, dir, clock, true)
	issue := func(c *domain.Character, source string, cards int) {
		s.UpdateCharacter(c, "issue", func() bool {
			for range cards {
				slot := int64(14 + len(c.MissionInventory))
				id := s.NoteGachaInDoor(c, domain.GachaEvent{Stage: domain.GachaIssue, Source: source})
				c.MissionInventory = append(c.MissionInventory, domain.InventoryRow{Slot: slot, Codename: "ITEM_MALL_GACHA_CARD", StackCount: 1, RefObjID: 900, RecordID: id})
			}
			return true
		})
	}
	holder := func(name, account string) *domain.Character {
		c := newItemCharacter(t, s, name)
		s.UpdateCharacter(c, "account", func() bool { c.AccountID = account; return true })
		return c
	}
	first, second, other := holder("BoxMain", "acc-shared"), holder("BoxAlt", "acc-shared"), holder("BoxOther", "acc-other")
	issue(first, "jewel-box", 3)
	clock.Advance(24 * time.Hour)
	today := clock.Now().UnixMilli()
	issue(first, "jewel-box", 1)
	issue(second, "jewel-box", 1)
	issue(second, "attendance", 1)
	issue(other, "jewel-box", 2)
	s.Close()

	s = openTest(t, dir, clock)
	defer s.Close()
	got, err := s.GachaIssuedByAccount("jewel-box", today)
	if err != nil || len(got) != 2 || got["acc-shared"] != 2 || got["acc-other"] != 2 {
		t.Fatalf("issued today %v (%v), want two for each account", got, err)
	}
}
