/*
===========================================================================

tradefestival_test.go - the Trade Festival's approved delivery cases

Every case goes through the trade's settlement door on a real store,
with the short configuration (5 deliveries of 5 stars in a day) and the
stand-in rating of harness_test.go (10 goods sold per star).

===========================================================================
*/
package tradefestival

import (
	"encoding/json"
	"fmt"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/servermission"
)

/*
================
TestFiveStarDeliveryCountsOnce

A run's sales add up across transactions and goods: the sale that
reaches five stars counts one, and the run's later sales never count
again.
================
*/
func TestFiveStarDeliveryCountsOnce(t *testing.T) {
	w := started(t, false)
	c := w.trader(divisionA, "Merchant", bigTransport)
	w.load(divisionA, c, t0+step)
	w.sell(divisionA, c, goodA, 20, t0+2*step)
	w.sell(divisionA, c, goodB, 20, t0+2*step)
	w.tick(t0 + 3*step)
	if m := w.mission(divisionA); m.Progress != 0 {
		t.Fatalf("a four-star run counted: %+v", m)
	}
	w.sell(divisionA, c, goodA, 10, t0+4*step)
	w.sell(divisionA, c, goodA, 40, t0+4*step)
	w.tick(t0 + 5*step)
	if m := w.mission(divisionA); m.Progress != 1 {
		t.Fatalf("the five-star run did not count once: %+v", m)
	}
	run := c.TradeDelivery
	want := []domain.TradeDeliveryGoods{{Codename: goodA, Count: 30}, {Codename: goodB, Count: 20}}
	if run == nil || !run.Counted || run.Seq != 1 || run.TransportRef != bigTransport || len(run.Goods) != len(want) ||
		run.Goods[0] != want[0] || run.Goods[1] != want[1] {
		t.Fatalf("run = %+v, want goods %+v (counted runs take no more sales)", run, want)
	}
}

/*
================
TestRunsBelowTheStarsNeverAddUp

Two runs of four stars count nothing: a load opens a new run, so the
second run starts from no sales.
================
*/
func TestRunsBelowTheStarsNeverAddUp(t *testing.T) {
	w := started(t, false)
	c := w.trader(divisionA, "Merchant", bigTransport)
	w.load(divisionA, c, t0+step)
	w.sell(divisionA, c, goodA, 40, t0+2*step)
	w.load(divisionA, c, t0+3*step)
	if run := c.TradeDelivery; run.Seq != 2 || len(run.Goods) != 0 || run.Counted {
		t.Fatalf("the second load did not open a fresh run: %+v", run)
	}
	w.sell(divisionA, c, goodA, 40, t0+4*step)
	w.tick(t0 + 5*step)
	if m := w.mission(divisionA); m.Progress != 0 {
		t.Fatalf("two four-star runs counted: %+v", m)
	}
}

/*
================
TestEachTraderCountsItsOwnRun

Four traders each delivering five stars count four.
================
*/
func TestEachTraderCountsItsOwnRun(t *testing.T) {
	w := started(t, false)
	for _, name := range []string{"Alpha", "Bravo", "Charlie", "Delta"} {
		c := w.trader(divisionA, name, bigTransport)
		w.load(divisionA, c, t0+step)
		w.sell(divisionA, c, goodA, 50, t0+2*step)
	}
	w.tick(t0 + 3*step)
	if m := w.mission(divisionA); m.Progress != 4 {
		t.Fatalf("four deliveries = %+v", m)
	}
}

/*
================
cooldown

Completes division's mission with shortTarget fresh deliveries and
returns when its cooldown ends: until then no mission is active.
================
*/
func cooldown(t *testing.T, w *world, division string) int64 {
	t.Helper()
	for i := 0; i < shortTarget; i++ {
		c := w.trader(division, fmt.Sprintf("Filler%d", i), bigTransport)
		w.load(division, c, t0+step)
		w.sell(division, c, goodA, 50, t0+step)
	}
	w.tick(t0 + 2*step)
	m := w.mission(division)
	if m.Status != domain.ServerMissionSucceeded || m.CooldownUntilMs <= t0+2*step || w.engines[division].Objective() != nil {
		t.Fatalf("mission after %d deliveries = %+v", shortTarget, m)
	}
	return m.CooldownUntilMs
}

/*
================
TestRunLoadedBeforeTheMissionCounts

The delivery's time decides: a run loaded and partly sold with no
mission active counts when its five-star sale falls in the next one.
================
*/
func TestRunLoadedBeforeTheMissionCounts(t *testing.T) {
	w := started(t, false)
	next := cooldown(t, w, divisionA)
	c := w.trader(divisionA, "Merchant", bigTransport)
	w.load(divisionA, c, t0+3*step)
	w.sell(divisionA, c, goodA, 30, t0+4*step)
	w.tick(next)
	if m := w.mission(divisionA); m.Status != domain.ServerMissionActive || m.Progress != 0 {
		t.Fatalf("next mission = %+v", m)
	}
	w.sell(divisionA, c, goodA, 20, next+step)
	w.tick(next + 2*step)
	if m := w.mission(divisionA); m.Progress != 1 {
		t.Fatalf("the run loaded before the mission did not count: %+v", m)
	}
}

/*
================
TestRunLoadedBeforeTheFirstBootStepCounts

A run loaded between the engine's Open and its first boot step (which
resets a division never run, moving its generation) is not left behind
by that reset: its delivery in the first mission counts.
================
*/
func TestRunLoadedBeforeTheFirstBootStepCounts(t *testing.T) {
	w := newWorld(t, false)
	c := w.trader(divisionA, "Merchant", bigTransport)
	w.load(divisionA, c, t0-2*step)
	w.sell(divisionA, c, goodA, 30, t0-step)
	w.tick(t0)
	w.sell(divisionA, c, goodA, 20, t0+step)
	w.tick(t0 + 2*step)
	if m := w.mission(divisionA); m.Progress != 1 {
		t.Fatalf("the run loaded before the first boot step did not count: %+v", m)
	}
}

/*
================
TestRunDeliveredBeforeTheMissionNeverCounts

A run that reached five stars with no mission active has delivered: a
later sale of its leftover goods in the mission counts nothing.
================
*/
func TestRunDeliveredBeforeTheMissionNeverCounts(t *testing.T) {
	w := started(t, false)
	next := cooldown(t, w, divisionA)
	c := w.trader(divisionA, "Merchant", bigTransport)
	w.load(divisionA, c, t0+3*step)
	w.sell(divisionA, c, goodA, 50, t0+4*step)
	w.tick(next)
	w.sell(divisionA, c, goodA, 10, next+step)
	w.tick(next + 2*step)
	if m := w.mission(divisionA); m.Status != domain.ServerMissionActive || m.Progress != 0 {
		t.Fatalf("a run delivered before the mission counted in it: %+v", m)
	}
}

/*
================
TestCountedRunNeverCountsInALaterMission

A run counts once ever: after it counted, its leftover sales count
nothing in the next mission, while a new load counts again.
================
*/
func TestCountedRunNeverCountsInALaterMission(t *testing.T) {
	w := started(t, false)
	c := w.trader(divisionA, "Merchant", bigTransport)
	w.load(divisionA, c, t0+step)
	w.sell(divisionA, c, goodA, 50, t0+2*step)
	w.tick(t0 + 3*step)
	first := w.mission(divisionA).Instance
	w.tick(t0 + dayMs + step)
	if m := w.mission(divisionA); m.Instance == first || m.Progress != 0 {
		t.Fatalf("next mission = %+v", m)
	}
	w.sell(divisionA, c, goodA, 50, t0+dayMs+2*step)
	w.tick(t0 + dayMs + 3*step)
	if m := w.mission(divisionA); m.Progress != 0 {
		t.Fatalf("a counted run counted again: %+v", m)
	}
	w.load(divisionA, c, t0+dayMs+4*step)
	w.sell(divisionA, c, goodA, 50, t0+dayMs+5*step)
	w.tick(t0 + dayMs + 6*step)
	if m := w.mission(divisionA); m.Progress != 1 {
		t.Fatalf("a new run did not count in the later mission: %+v", m)
	}
}

/*
================
TestOtherTransportModelIsLeftOut

A sale from another transport model than the loading one joins nothing
and counts nothing; the sales kept so far stay, and the run resumes
when the loading model is back.
================
*/
func TestOtherTransportModelIsLeftOut(t *testing.T) {
	w := started(t, false)
	c := w.trader(divisionA, "Merchant", bigTransport)
	w.load(divisionA, c, t0+step)
	w.sell(divisionA, c, goodA, 30, t0+2*step)
	c.ActiveCOS = &domain.CharacterCOS{RefObjID: smallTransport, Summoned: true}
	w.sell(divisionA, c, goodA, 40, t0+3*step)
	w.tick(t0 + 4*step)
	if m := w.mission(divisionA); m.Progress != 0 || c.TradeDelivery.Goods[0].Count != 30 {
		t.Fatalf("a sale from another model joined the run: %+v, run %+v", m, c.TradeDelivery)
	}
	c.ActiveCOS = &domain.CharacterCOS{RefObjID: bigTransport, Summoned: true}
	w.sell(divisionA, c, goodA, 20, t0+5*step)
	w.tick(t0 + 6*step)
	if m := w.mission(divisionA); m.Progress != 1 {
		t.Fatalf("the run did not resume on the loading model: %+v", m)
	}
}

/*
================
TestRestartKeepsTheRun

The run is on the character: sales before a restart add up with the
sales after it, in both commit modes, and the delivery counts once.
================
*/
func TestRestartKeepsTheRun(t *testing.T) {
	for _, async := range []bool{false, true} {
		w := started(t, async)
		c := w.trader(divisionA, "Merchant", bigTransport)
		w.load(divisionA, c, t0+step)
		w.sell(divisionA, c, goodA, 30, t0+2*step)
		w.restart()
		again := w.reloaded(divisionA, "Merchant", bigTransport)
		if run := again.TradeDelivery; run == nil || run.Seq != 1 || run.Counted || len(run.Goods) != 1 || run.Goods[0].Count != 30 {
			t.Fatalf("async=%v: the run did not survive the restart: %+v", async, run)
		}
		w.sell(divisionA, again, goodA, 20, t0+3*step)
		w.tick(t0 + 4*step)
		if m := w.mission(divisionA); m.Progress != 1 {
			t.Fatalf("async=%v: the run did not count after the restart: %+v", async, m)
		}
		w.restart()
		again = w.reloaded(divisionA, "Merchant", bigTransport)
		w.sell(divisionA, again, goodA, 50, t0+5*step)
		w.tick(t0 + 6*step)
		if m := w.mission(divisionA); m.Progress != 1 || !again.TradeDelivery.Counted {
			t.Fatalf("async=%v: the counted run counted again after a restart: %+v", async, m)
		}
	}
}

/*
================
TestCargoWithoutARunNeverCounts

Goods loaded with the switch off left no run (or one of an older
generation, before the F6 reset): their sales count nothing.
================
*/
func TestCargoWithoutARunNeverCounts(t *testing.T) {
	w := started(t, false)
	c := w.trader(divisionA, "Merchant", bigTransport)
	w.sell(divisionA, c, goodA, 50, t0+step)
	stale := w.trader(divisionA, "Stale", bigTransport)
	stale.TradeDelivery = &domain.TradeDeliveryRun{Seq: 4, TransportRef: bigTransport, Generation: w.engines[divisionA].Generation() - 1}
	w.sell(divisionA, stale, goodA, 50, t0+step)
	w.tick(t0 + 2*step)
	if m := w.mission(divisionA); m.Progress != 0 || c.TradeDelivery != nil || len(stale.TradeDelivery.Goods) != 0 {
		t.Fatalf("cargo without a current run counted: %+v, runs %+v / %+v", m, c.TradeDelivery, stale.TradeDelivery)
	}
}

/*
================
TestDeadlineBoundary

A five-star sale before the deadline counts, even when the engine
applies it after; one at the deadline does not.
================
*/
func TestDeadlineBoundary(t *testing.T) {
	w := started(t, false)
	deadline := w.mission(divisionA).ExpiresAtMs
	early := w.trader(divisionA, "Early", bigTransport)
	late := w.trader(divisionA, "Late", bigTransport)
	w.load(divisionA, early, t0+step)
	w.load(divisionA, late, t0+step)
	w.sell(divisionA, early, goodA, 50, deadline-1)
	w.sell(divisionA, late, goodA, 50, deadline)
	plane := w.store.ServerMissions(divisionA)
	if len(plane.Outbox) != 1 || plane.Outbox[0].Key != Key(early.ID, 1) {
		t.Fatalf("outbox %+v", plane.Outbox)
	}
	w.tick(deadline + step)
	if previous := w.store.ServerMissions(divisionA).State.Previous; previous == nil || previous.Progress != 1 {
		t.Fatalf("expired mission = %+v", previous)
	}
}

/*
================
TestDivisionsAreIsolated

A division's sales feed only its own mission, and an observer ignores
another division's door.
================
*/
func TestDivisionsAreIsolated(t *testing.T) {
	w := started(t, false)
	c := w.trader(divisionA, "Merchant", bigTransport)
	w.load(divisionA, c, t0+step)
	w.trade(c, "trade-sale", func() {
		w.watchers[divisionB].SoldInDoor(divisionA, c, domain.TradeDeliveryGoods{Codename: goodA, Count: 50}, t0+2*step)
		w.watchers[divisionB].LoadedInDoor(divisionA, c, t0+2*step)
	})
	if len(c.TradeDelivery.Goods) != 0 || c.TradeDelivery.Seq != 1 || len(w.store.ServerMissions(divisionB).Outbox) != 0 {
		t.Fatalf("division B's observer acted on division A's door: %+v", c.TradeDelivery)
	}
	w.sell(divisionA, c, goodA, 50, t0+3*step)
	w.tick(t0 + 4*step)
	if a, b := w.mission(divisionA).Progress, w.mission(divisionB).Progress; a != 1 || b != 0 {
		t.Fatalf("progress A=%d B=%d", a, b)
	}
}

/*
================
TestMissionParams
================
*/
func TestMissionParams(t *testing.T) {
	for raw, ok := range map[string]bool{
		`{"stars":5}`:       true,
		`{"stars":1}`:       true,
		`{"stars":0}`:       false,
		`{"stars":6}`:       false,
		`{"stars":5,"x":1}`: false,
		`{}`:                false,
		``:                  false,
	} {
		err := Mission{}.Validate(servermission.MissionDef{ID: "m", Params: json.RawMessage(raw)})
		if (err == nil) != ok {
			t.Errorf("params %q: err = %v", raw, err)
		}
	}
}

/*
================
TestThiefHaulCountsOnce

A thief's real theft opens a haul; its sales at the thieves' merchant
add up as a trader's run does, and the sale that reaches five stars
counts one, once.
================
*/
func TestThiefHaulCountsOnce(t *testing.T) {
	w := started(t, false)
	c := w.trader(divisionA, "Thief", bigTransport)
	w.steal(divisionA, c, true, true, t0+step)
	w.steal(divisionA, c, false, true, t0+step)
	w.sell(divisionA, c, goodA, 30, t0+2*step)
	w.tick(t0 + 3*step)
	if m := w.mission(divisionA); m.Progress != 0 {
		t.Fatalf("a short haul counted: %+v", m)
	}
	w.sell(divisionA, c, goodB, 20, t0+4*step)
	w.sell(divisionA, c, goodB, 20, t0+4*step)
	w.tick(t0 + 5*step)
	if m := w.mission(divisionA); m.Progress != 1 {
		t.Fatalf("the five-star haul did not count once: %+v", m)
	}
	if run := c.TradeDelivery; run == nil || !run.Counted || run.Seq != 1 || run.TransportRef != bigTransport {
		t.Fatalf("haul = %+v", run)
	}
}

/*
================
TestSpoiledHaulNeverCounts

One pickup that is not a real theft (an AI caravan's goods, goods found
on the ground) spoils the haul it joins or opens: its sales never count.
A later fresh real theft opens a new haul that does.
================
*/
func TestSpoiledHaulNeverCounts(t *testing.T) {
	w := started(t, false)
	joined := w.trader(divisionA, "Joined", bigTransport)
	w.steal(divisionA, joined, true, true, t0+step)
	w.steal(divisionA, joined, false, false, t0+step)
	w.sell(divisionA, joined, goodA, 50, t0+step)
	opened := w.trader(divisionA, "Opened", bigTransport)
	w.steal(divisionA, opened, true, false, t0+step)
	w.steal(divisionA, opened, false, true, t0+step)
	w.sell(divisionA, opened, goodA, 50, t0+step)
	w.tick(t0 + 2*step)
	if m := w.mission(divisionA); m.Progress != 0 {
		t.Fatalf("a spoiled haul counted: %+v", m)
	}
	w.steal(divisionA, opened, true, true, t0+3*step)
	w.sell(divisionA, opened, goodA, 50, t0+3*step)
	w.tick(t0 + 4*step)
	if m := w.mission(divisionA); m.Progress != 1 || opened.TradeDelivery.Seq != 2 {
		t.Fatalf("the new haul = %+v, run %+v", m, opened.TradeDelivery)
	}
}

/*
================
TestUntrackedCargoCannotBecomeEligible

One valid pickup cannot qualify goods already aboard after a cart
change, a reset or a missing run.
================
*/
func TestUntrackedCargoCannotBecomeEligible(t *testing.T) {
	w := started(t, false)
	generation := w.engines[divisionA].Generation()
	cases := map[string]*domain.TradeDeliveryRun{
		"Missing": nil,
		"Changed": {TransportRef: smallTransport, Generation: generation},
		"Reset":   {TransportRef: bigTransport, Generation: generation - 1},
	}
	for name, run := range cases {
		c := w.trader(divisionA, name, bigTransport)
		c.TradeDelivery = run
		w.steal(divisionA, c, false, true, t0+step)
		w.sell(divisionA, c, goodA, maxTier*starGoods, t0+step)
	}
	w.tick(t0 + 2*step)
	if m := w.mission(divisionA); m.Progress != 0 {
		t.Fatalf("unverified cargo counted: %+v", m)
	}
}
