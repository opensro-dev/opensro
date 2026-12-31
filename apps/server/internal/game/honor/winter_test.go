/*
===========================================================================

winter_test.go - wallet-only rewards across split exchanges and events

===========================================================================
*/
package honor

import (
	"errors"
	"testing"
)

func winterBatch(n uint32) WinterTrade {
	return func(credit func(uint32) error) error { return credit(n) }
}

func TestWinterWalletKeepsWeeklyStanding(t *testing.T) {
	cfg := defaultConfig()
	cfg.Rewards[SourceServerMission] = 1
	h := newHarness(t, wednesday, cfg)
	c := h.character(7, "test")
	h.award(7, "prior", 9)
	before := h.store.balances[7]
	for i := 1; i <= 5; i++ {
		r, err := h.engine.SettleWinterExchange(c, 1, winterBatch(1))
		if err != nil || r.Progress != uint64(i%5) || r.Granted != int64(i/5) {
			t.Fatalf("gift %d: %+v %v", i, r, err)
		}
	}
	r, err := h.engine.SettleWinterExchange(c, 1, winterBatch(668))
	if err != nil || r.Progress != 3 || r.Granted != 133 || r.Balance != 143 {
		t.Fatalf("bulk: %+v %v", r, err)
	}
	before.Balance += 134
	if got := h.store.balances[7]; got != before || len(h.store.ledger) != 3 {
		t.Fatalf("expected only balance change: %+v, got %+v", before, got)
	}
	// Even a stale character counter cannot repeat the same ledger credit.
	c.WinterHonorGifts = 5
	h.reopen()
	if _, err := h.engine.SettleWinterExchange(c, 1, winterBatch(668)); !errors.Is(err, ErrAwardRefused) || len(h.store.ledger) != 3 {
		t.Fatalf("duplicate award after restart: %v", err)
	}
	c.WinterHonorGifts = 673
	r, err = h.engine.SettleWinterExchange(c, 2, winterBatch(2))
	if err != nil || r.Progress != 2 || r.Granted != 0 {
		t.Fatalf("next season: %+v %v", r, err)
	}
}

func TestWinterRefusedCreditPreservesProgress(t *testing.T) {
	cfg := defaultConfig()
	cfg.Rewards[SourceServerMission] = 1
	cfg.Caps = map[string]int64{SourceServerMission: 1}
	h := newHarness(t, wednesday, cfg)
	c := h.character(7, "test")
	c.WinterHonorStart, c.WinterHonorGifts = 1, 4
	c.DeletePending = true
	_, err := h.engine.SettleWinterExchange(c, 1, winterBatch(6))
	if !errors.Is(err, ErrAwardRefused) || c.WinterHonorGifts != 4 || len(h.store.ledger) != 0 {
		t.Fatalf("refusal: %v", err)
	}
	c.DeletePending = false
	r, err := h.engine.SettleWinterExchange(c, 1, winterBatch(6))
	if err != nil || r.Granted != 1 || !r.Capped || c.WinterHonorGifts != 10 {
		t.Fatalf("retry: %+v %v", r, err)
	}
	r, err = h.engine.SettleWinterExchange(c, 1, winterBatch(5))
	if err != nil || r.Granted != 0 || !r.Capped || c.WinterHonorGifts != 15 {
		t.Fatalf("configured cap: %+v %v", r, err)
	}
}
