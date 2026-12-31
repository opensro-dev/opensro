package abnormal

import "testing"

func TestUpdateDue(t *testing.T) {
	for _, status := range []Status{Freeze, Burn, Poison, Bleeding, Panic, Combustion, Slow, Petrify, TimeBomb} {
		block := Block{Mask: status.Bit()}
		slot := &block.Slots[status]
		slot.Active, slot.Status, slot.DurationMs = true, status, 8000
		slot.LastTickAt, slot.PeriodMs, slot.StartedAt = 1000, 2000, 1000
		if block.UpdateDue(2999) {
			t.Fatalf("early callback %v", status)
		}
		if block.UpdateDue(3000) != (status == Petrify) {
			t.Fatalf("equality %v", status)
		}
		periodic := status != Freeze && status != Slow && status != TimeBomb
		if block.UpdateDue(3001) != periodic {
			t.Fatalf("pulse %v", status)
		}
		if !block.UpdateDue(9001) {
			t.Fatalf("expiry %v", status)
		}
		slot.Refreshed = true
		if !block.UpdateDue(1500) {
			t.Fatalf("refresh %v", status)
		}
		slot.Refreshed = false
		slot.Active = false
		if !block.UpdateDue(1500) {
			t.Fatalf("stale mask %v", status)
		}
	}
}

func TestUpdateDueSlowHandoff(t *testing.T) {
	block := Block{Mask: Slow.Bit(), SpeedOwner: 1}
	slot := &block.Slots[Slow]
	slot.Active, slot.Status, slot.DurationMs = true, Slow, 2000
	if !block.UpdateDue(100) {
		t.Fatal("lost slow after frostbite")
	}
}
