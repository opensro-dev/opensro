/*
===========================================================================

handler_test.go - Blacksmith's Blessing's lifecycle on a real engine

One instance, overlapping instances of different bonuses and lengths,
cancellations, a restart, a refused save and two divisions: the bonus
the board answers at each instant, the lines the players read, the
buffs the sync carries and the statistics windows.

===========================================================================
*/
package blacksmithblessing

import (
	"slices"
	"strconv"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/servermission"
)

const (
	textStarted = "Blacksmith's Blessing has started!"
	textEnded   = "Blacksmith's Blessing has ended."
	textEnds10  = "Blacksmith's Blessing ends in 10 minutes!"
	textEnds1   = "Blacksmith's Blessing ends in 1 minute!"
	textBonus3  = "Equipment reinforcement success rates increased by 3 percentage points for 60 minutes!"
)

/*
================
TestBlessingSingleInstanceLifecycle

The owner's nominal Blessing: the start and bonus lines, the bonus from
the kept start to the end instant (0 at the end even before the step
that ends it), the 10 and 1 minute reminders, one end line, the buff and
the panel row while it runs, and one statistics window.
================
*/
func TestBlessingSingleInstanceLifecycle(t *testing.T) {
	h := newHarness(t, blessingDef{minutes: 60, bonus: 3, reminders: []int{10, 1}})
	e := h.start(divisionA, t0)
	s := e.StartedAtMs
	if got := h.texts(divisionA); !slices.Equal(got, []string{textStarted, textBonus3}) {
		t.Fatalf("start lines = %q", got)
	}
	if h.board.ReinforceBonus(divisionA, s) != 3 || h.board.ReinforceBonus(divisionA, s-1) != 0 || h.board.ReinforceBonus(divisionB, s) != 0 {
		t.Fatal("the bonus is not the running instance's, in its division only")
	}
	buffs := h.buffs(divisionA, s)
	want := servermission.BuffView{Key: Kind, Icon: BuffIcon, Title: "Blacksmith's Blessing",
		Text: "Equipment reinforcement success rates are increased by 3 percentage points.", Level: 3, UntilMs: s + minutes(60)}
	if len(buffs) != 1 || buffs[e.Instance] != want {
		t.Fatalf("buffs = %+v, want %+v", buffs, want)
	}
	if summary := h.view(divisionA, s).Events[0].Summary; summary != "+3 pp reinforcement" {
		t.Fatalf("summary = %q", summary)
	}
	details := h.view(divisionA, s).Events[0].Details
	if len(details) != 1 || details[0].Label != "Reinforcement bonus" || details[0].Value != "+3 pp" || details[0].Tone != servermission.ToneGood {
		t.Fatalf("details = %+v", details)
	}
	h.clearNotices()
	h.tick(divisionA, s+minutes(50))
	h.tick(divisionA, s+minutes(59))
	if got := h.texts(divisionA); !slices.Equal(got, []string{textEnds10, textEnds1}) {
		t.Fatalf("reminders = %q", got)
	}
	if h.board.ReinforceBonus(divisionA, s+minutes(60)-1) != 3 || h.board.ReinforceBonus(divisionA, s+minutes(60)) != 0 {
		t.Fatal("the bonus outlived its end before the step that ends it")
	}
	h.tick(divisionA, s+minutes(60))
	if got := h.texts(divisionA); !slices.Equal(got, []string{textEnds10, textEnds1, textEnded}) {
		t.Fatalf("lines = %q", got)
	}
	if h.event(divisionA, e.Instance).Status != domain.ServerEventFinished || len(h.buffs(divisionA, s+minutes(60))) != 0 {
		t.Fatal("the ended Blessing still runs or shows its buff")
	}
	if got := h.summaries(); len(got) != 1 || got[0].Division != divisionA || got[0].StartedAtMs != s ||
		got[0].EndedAtMs != s+minutes(60) || got[0].MaxBonus != 3 {
		t.Fatalf("statistics windows = %+v", got)
	}
}

/*
================
TestBlessingLateStepSendsOnlyTheLatestReminder

A step that comes after both leads sends the 1 minute reminder alone.
================
*/
func TestBlessingLateStepSendsOnlyTheLatestReminder(t *testing.T) {
	h := newHarness(t, blessingDef{minutes: 60, bonus: 3, reminders: []int{10, 1}})
	s := h.start(divisionA, t0).StartedAtMs
	h.clearNotices()
	h.tick(divisionA, s+minutes(59)+30_000)
	h.tick(divisionA, s+minutes(59)+40_000)
	if got := h.texts(divisionA); !slices.Equal(got, []string{textEnds1}) {
		t.Fatalf("reminders = %q", got)
	}
}

/*
================
TestBlessingOverlapHighestBonusWins

The owner's example: A +3 for 60 minutes, B +5 from minute 15 for 30.
The bonus is 3, then 5, then 3, then none; B announces the increase,
its end says nothing, its reminders are not sent (A ends the window),
and A's reminders and one end line close the window; one statistics
window with the highest bonus.
================
*/
func TestBlessingOverlapHighestBonusWins(t *testing.T) {
	h := newHarness(t, blessingDef{minutes: 60, bonus: 3, reminders: []int{10, 1}},
		blessingDef{minutes: 30, bonus: 5, reminders: []int{10, 1}})
	a := h.start(divisionA, t0)
	sa := a.StartedAtMs
	h.clearNotices()
	b := h.start(divisionA, sa+minutes(15))
	sb := b.StartedAtMs
	if got := h.texts(divisionA); !slices.Equal(got, []string{"Blacksmith's Blessing increased to 5 percentage points for 30 minutes!"}) {
		t.Fatalf("second start lines = %q", got)
	}
	for _, c := range []struct {
		at   int64
		want int
	}{{sa + minutes(10), 3}, {sb, 5}, {sb + minutes(30) - 1, 5}, {sb + minutes(30), 3}, {sa + minutes(60) - 1, 3}, {sa + minutes(60), 0}} {
		if got := h.board.ReinforceBonus(divisionA, c.at); got != c.want {
			t.Fatalf("bonus at +%d ms = %d, want %d", c.at-sa, got, c.want)
		}
	}
	if buffs := h.buffs(divisionA, sb); len(buffs) != 2 || buffs[a.Instance].Level != 3 || buffs[b.Instance].Level != 5 {
		t.Fatalf("buffs = %+v", buffs)
	}
	h.clearNotices()
	h.tick(divisionA, sb+minutes(20))
	h.tick(divisionA, sb+minutes(29))
	h.tick(divisionA, sb+minutes(30))
	if got := h.texts(divisionA); len(got) != 0 {
		t.Fatalf("the weaker window's lines leaked: %q", got)
	}
	if h.event(divisionA, b.Instance).Status != domain.ServerEventFinished || h.board.ReinforceBonus(divisionA, sb+minutes(30)) != 3 {
		t.Fatal("B did not end back to A's bonus")
	}
	if buffs := h.buffs(divisionA, sb+minutes(30)); len(buffs) != 1 || buffs[a.Instance].Level != 3 {
		t.Fatalf("buffs after B = %+v", buffs)
	}
	h.tick(divisionA, sa+minutes(50))
	h.tick(divisionA, sa+minutes(59))
	h.tick(divisionA, sa+minutes(60))
	if got := h.texts(divisionA); !slices.Equal(got, []string{textEnds10, textEnds1, textEnded}) {
		t.Fatalf("window end lines = %q", got)
	}
	if got := h.summaries(); len(got) != 1 || got[0].StartedAtMs != sa || got[0].EndedAtMs != sa+minutes(60) || got[0].MaxBonus != 5 {
		t.Fatalf("statistics windows = %+v", got)
	}
}

/*
================
TestBlessingSameBonusLaterEndExtends

A second +3 halfway through announces the extension; the first's end
and reminders say nothing, the second's close the window.
================
*/
func TestBlessingSameBonusLaterEndExtends(t *testing.T) {
	h := newHarness(t, blessingDef{minutes: 60, bonus: 3, reminders: []int{10, 1}},
		blessingDef{minutes: 60, bonus: 3, reminders: []int{10, 1}})
	sa := h.start(divisionA, t0).StartedAtMs
	h.clearNotices()
	sb := h.start(divisionA, sa+minutes(30)).StartedAtMs
	if got := h.texts(divisionA); !slices.Equal(got, []string{"Blacksmith's Blessing extended by 30 minutes!"}) {
		t.Fatalf("second start lines = %q", got)
	}
	h.clearNotices()
	h.tick(divisionA, sa+minutes(50))
	h.tick(divisionA, sa+minutes(59))
	h.tick(divisionA, sa+minutes(60))
	if got := h.texts(divisionA); len(got) != 0 || h.board.ReinforceBonus(divisionA, sa+minutes(60)) != 3 {
		t.Fatalf("the first instance's end spoke (%q) or took the bonus", got)
	}
	h.tick(divisionA, sb+minutes(50))
	h.tick(divisionA, sb+minutes(59))
	h.tick(divisionA, sb+minutes(60))
	if got := h.texts(divisionA); !slices.Equal(got, []string{textEnds10, textEnds1, textEnded}) {
		t.Fatalf("window end lines = %q", got)
	}
	if len(h.summaries()) != 1 {
		t.Fatalf("statistics windows = %+v", h.summaries())
	}
}

/*
================
TestBlessingWeakerInstanceAnnouncesOnlyWhatItChanges

A weaker instance that ends later announces the extension at its own
bonus; one that ends sooner says nothing.
================
*/
func TestBlessingWeakerInstanceAnnouncesOnlyWhatItChanges(t *testing.T) {
	h := newHarness(t, blessingDef{minutes: 60, bonus: 5, reminders: []int{10, 1}},
		blessingDef{minutes: 60, bonus: 3, reminders: []int{10, 1}}, blessingDef{minutes: 10, bonus: 2, reminders: []int{1}})
	sa := h.start(divisionA, t0).StartedAtMs
	h.clearNotices()
	h.start(divisionA, sa+minutes(30))
	if got := h.texts(divisionA); !slices.Equal(got, []string{"Blacksmith's Blessing extended by 30 minutes at 3 percentage points!"}) {
		t.Fatalf("weaker, longer start lines = %q", got)
	}
	h.clearNotices()
	sc := h.start(divisionA, sa+minutes(35)).StartedAtMs
	h.tick(divisionA, sc+minutes(9))
	h.tick(divisionA, sc+minutes(10))
	if got := h.texts(divisionA); len(got) != 0 {
		t.Fatalf("a weaker, shorter instance spoke: %q", got)
	}
	if h.board.ReinforceBonus(divisionA, sc) != 5 {
		t.Fatal("the weaker instances lowered the bonus")
	}
}

/*
================
TestBlessingCancelStrongestKeepsTheOthers

Cancelling the strongest instance falls back to the other's bonus and
buff; cancelling the last ends the bonus and the window. Cancellations
are silent (the engine's policy).
================
*/
func TestBlessingCancelStrongestKeepsTheOthers(t *testing.T) {
	h := newHarness(t, blessingDef{minutes: 60, bonus: 3, reminders: []int{10, 1}},
		blessingDef{minutes: 30, bonus: 5, reminders: []int{10, 1}})
	a := h.start(divisionA, t0)
	b := h.start(divisionA, a.StartedAtMs+minutes(15))
	now := b.StartedAtMs + minutes(1)
	h.clearNotices()
	h.gm(divisionA, "cancel "+itoa(b.Instance), now)
	if h.board.ReinforceBonus(divisionA, now+stepMs) != 3 || h.event(divisionA, a.Instance).Status != domain.ServerEventRunning {
		t.Fatal("cancelling the strongest did not fall back to the other")
	}
	if buffs := h.buffs(divisionA, now+stepMs); len(buffs) != 1 || buffs[a.Instance].Level != 3 {
		t.Fatalf("buffs = %+v", buffs)
	}
	h.gm(divisionA, "cancel "+itoa(a.Instance), now+2*stepMs)
	if h.board.ReinforceBonus(divisionA, now+3*stepMs) != 0 || len(h.buffs(divisionA, now+3*stepMs)) != 0 {
		t.Fatal("the last cancellation left a bonus or a buff")
	}
	if got := h.texts(divisionA); len(got) != 0 {
		t.Fatalf("a cancellation spoke: %q", got)
	}
	if got := h.summaries(); len(got) != 1 || got[0].EndedAtMs != now+2*stepMs {
		t.Fatalf("statistics windows = %+v", got)
	}
}

/*
================
TestBlessingGoesOnAfterARestart

A restart keeps the running Blessing, silently: the same bonuses, buff
and end, then its reminder and its end line.
================
*/
func TestBlessingGoesOnAfterARestart(t *testing.T) {
	h := newHarness(t, blessingDef{minutes: 60, bonus: 3, exp: 50, reminders: []int{10, 1}})
	e := h.start(divisionA, t0)
	ends := e.StartedAtMs + minutes(60)
	h.clearNotices()
	h.restart()
	back := e.StartedAtMs + minutes(20)
	h.tick(divisionA, back)
	if got := h.event(divisionA, e.Instance); got.Status != domain.ServerEventRunning {
		t.Fatalf("after a restart the Blessing is %s", got.Status)
	}
	if h.board.ReinforceBonus(divisionA, back) != 3 || h.board.KillExpBonus(divisionA, back) != 50 {
		t.Fatal("a bonus did not survive the restart")
	}
	if buffs := h.buffs(divisionA, back); len(buffs) != 1 || buffs[e.Instance].UntilMs != ends {
		t.Fatalf("buffs = %+v, want one until %d", buffs, ends)
	}
	h.tick(divisionA, ends-minutes(10))
	h.tick(divisionA, ends)
	if got := h.texts(divisionA); !slices.Equal(got, []string{textEnds10, textEnded}) {
		t.Fatalf("lines after the restart = %q", got)
	}
	if h.board.ReinforceBonus(divisionA, ends) != 0 {
		t.Fatal("the Blessing outlived its end")
	}
}

/*
================
TestBlessingRestartSkipsAMissedReminder

F8: the 10-minute reminder passed while the server was down is not sent
late; the next one is.
================
*/
func TestBlessingRestartSkipsAMissedReminder(t *testing.T) {
	h := newHarness(t, blessingDef{minutes: 60, bonus: 3, reminders: []int{10, 1}})
	e := h.start(divisionA, t0)
	ends := e.StartedAtMs + minutes(60)
	h.clearNotices()
	h.restart()
	h.tick(divisionA, ends-minutes(5))
	h.tick(divisionA, ends-minutes(4))
	h.tick(divisionA, ends-minutes(1))
	if got := h.texts(divisionA); !slices.Equal(got, []string{textEnds1}) {
		t.Fatalf("lines after the restart = %q", got)
	}
}

/*
================
TestBlessingOverDuringTheDowntime

A Blessing whose end passed while the server was down is cancelled at the
boot, without a line or a bonus.
================
*/
func TestBlessingOverDuringTheDowntime(t *testing.T) {
	h := newHarness(t, blessingDef{minutes: 60, bonus: 3, reminders: []int{10, 1}})
	e := h.start(divisionA, t0)
	h.clearNotices()
	h.restart()
	back := e.StartedAtMs + minutes(60)
	h.tick(divisionA, back)
	h.tick(divisionA, back+stepMs)
	if got := h.event(divisionA, e.Instance); got.Status != domain.ServerEventCancelled || got.CancelReason != servermission.CancelRestart {
		t.Fatalf("after its end the Blessing is %s (%s)", got.Status, got.CancelReason)
	}
	if got := h.texts(divisionA); len(got) != 0 || h.board.ReinforceBonus(divisionA, back) != 0 {
		t.Fatalf("a Blessing over during the downtime spoke or paid: %q", got)
	}
}

/*
================
TestBlessingRestartKeepsTheOverlap

Two running instances both come back, and the highest bonus still wins.
================
*/
func TestBlessingRestartKeepsTheOverlap(t *testing.T) {
	h := newHarness(t, blessingDef{minutes: 60, bonus: 3}, blessingDef{minutes: 30, bonus: 5})
	a := h.start(divisionA, t0)
	b := h.start(divisionA, a.StartedAtMs+minutes(15))
	h.restart()
	h.tick(divisionA, b.StartedAtMs+minutes(5))
	if got := h.board.ReinforceBonus(divisionA, b.StartedAtMs+minutes(5)); got != 5 {
		t.Fatalf("while both run the bonus is %d, want 5", got)
	}
	if got := h.board.ReinforceBonus(divisionA, b.StartedAtMs+minutes(31)); got != 3 {
		t.Fatalf("after the stronger one the bonus is %d, want 3", got)
	}
}

/*
================
TestBlessingRefusedSaveGrantsNothing

A start whose save is refused leaves the board empty and says nothing;
the next kept step starts it.
================
*/
func TestBlessingRefusedSaveGrantsNothing(t *testing.T) {
	h := newHarness(t, blessingDef{prep: 1, minutes: 60, bonus: 3, reminders: []int{10, 1}})
	h.tick(divisionA, t0)
	h.gm(divisionA, "complete", t0)
	h.clearNotices()
	startAt := h.events(divisionA)[0].StartAtMs
	h.store.fail.Store(true)
	h.tick(divisionA, startAt)
	if h.board.ReinforceBonus(divisionA, startAt) != 0 || len(h.texts(divisionA)) != 0 {
		t.Fatal("a refused start granted the bonus or spoke")
	}
	h.store.fail.Store(false)
	h.tick(divisionA, startAt+stepMs)
	if h.board.ReinforceBonus(divisionA, startAt+stepMs) != 3 || h.countWith(divisionA, textStarted) != 1 {
		t.Fatal("the kept start did not grant the bonus")
	}
}

/*
================
TestBlessingRefusedEndKeepsTheInstance

An end whose save is refused keeps the instance on the board (its end
instant still stops the bonus) and says nothing; the next kept step
ends it once.
================
*/
func TestBlessingRefusedEndKeepsTheInstance(t *testing.T) {
	h := newHarness(t, blessingDef{minutes: 60, bonus: 3, reminders: []int{10, 1}})
	s := h.start(divisionA, t0).StartedAtMs
	h.clearNotices()
	h.store.fail.Store(true)
	h.tick(divisionA, s+minutes(60))
	if len(h.texts(divisionA)) != 0 || len(h.summaries()) != 0 || h.board.ReinforceBonus(divisionA, s+minutes(60)) != 0 {
		t.Fatal("a refused end spoke, closed the window, or the bonus outlived its end")
	}
	h.store.fail.Store(false)
	h.tick(divisionA, s+minutes(60)+stepMs)
	if got := h.texts(divisionA); !slices.Equal(got, []string{textEnded}) || len(h.summaries()) != 1 {
		t.Fatalf("lines = %q, windows %d", got, len(h.summaries()))
	}
}

/*
================
TestBlessingDivisionsAreIsolated

Each division's Blessing raises its own division only, and ending one
touches nothing in the other.
================
*/
func TestBlessingDivisionsAreIsolated(t *testing.T) {
	h := newHarness(t, blessingDef{minutes: 60, bonus: 3, reminders: []int{10, 1}},
		blessingDef{minutes: 30, bonus: 5, reminders: []int{10, 1}})
	a := h.start(divisionA, t0)
	if h.board.ReinforceBonus(divisionB, a.StartedAtMs) != 0 {
		t.Fatal("division A's Blessing raised division B")
	}
	b := h.start(divisionB, t0+minutes(10))
	h.gm(divisionA, "cancel "+itoa(a.Instance), t0+minutes(20))
	if h.board.ReinforceBonus(divisionA, t0+minutes(21)) != 0 || h.board.ReinforceBonus(divisionB, b.StartedAtMs+minutes(1)) != 3 {
		t.Fatal("the divisions' bonuses leaked into each other")
	}
}

/*
================
itoa
================
*/
func itoa(n int64) string {
	return strconv.FormatInt(n, 10)
}

/*
================
TestBlessingInstancesEndingInOneStepEndOnce

Two instances that end at one instant, or a late step past both ends,
send one end line, never two.
================
*/
func TestBlessingInstancesEndingInOneStepEndOnce(t *testing.T) {
	h := newHarness(t, blessingDef{minutes: 60, bonus: 3, reminders: []int{10, 1}},
		blessingDef{minutes: 30, bonus: 5, reminders: []int{10, 1}})
	a := h.start(divisionA, t0)
	b := h.start(divisionA, a.StartedAtMs+minutes(30))
	h.clearNotices()
	h.tick(divisionA, b.StartedAtMs+minutes(31))
	if got := h.texts(divisionA); !slices.Equal(got, []string{textEnded}) {
		t.Fatalf("a late step past both ends sent %q", got)
	}
	if h.event(divisionA, a.Instance).Status != domain.ServerEventFinished || h.event(divisionA, b.Instance).Status != domain.ServerEventFinished ||
		len(h.summaries()) != 1 {
		t.Fatal("both instances did not end in one window")
	}
}

/*
================
TestBlessingExpBonusLifecycle

The owner's nominal Blessing (2026-12-21): 120 minutes, +5 points and
+200% kill EXP and SP. The start says both; the EXP bonus runs from the
kept start to the end; the panel and the buff show it. A later instance
with a higher EXP bonus says its EXP line.
================
*/
func TestBlessingExpBonusLifecycle(t *testing.T) {
	h := newHarness(t, blessingDef{minutes: 120, bonus: 5, exp: 200, reminders: []int{10, 1}},
		blessingDef{minutes: 30, bonus: 5, exp: 300, reminders: []int{}})
	e := h.start(divisionA, t0)
	s := e.StartedAtMs
	want := []string{textStarted, "Equipment reinforcement success rates increased by 5 percentage points for 120 minutes!",
		"EXP and SP from monsters increased by 200% for 120 minutes!"}
	if got := h.texts(divisionA); !slices.Equal(got, want) {
		t.Fatalf("start lines = %q, want %q", got, want)
	}
	if h.board.KillExpBonus(divisionA, s) != 200 || h.board.KillExpBonus(divisionA, s-1) != 0 || h.board.KillExpBonus(divisionB, s) != 0 {
		t.Fatal("the EXP bonus is not the running instance's, in its division only")
	}
	details := h.view(divisionA, s).Events[0].Details
	if len(details) != 2 || details[1].Label != "EXP and SP bonus" || details[1].Value != "+200%" {
		t.Fatalf("details = %+v", details)
	}
	buff := h.buffs(divisionA, s)[e.Instance]
	if buff.Text != "Equipment reinforcement success rates are increased by 5 percentage points. EXP and SP from monsters are increased by 200%." {
		t.Fatalf("buff = %+v", buff)
	}
	h.clearNotices()
	sb := h.start(divisionA, s+minutes(10)).StartedAtMs
	if got := h.texts(divisionA); !slices.Equal(got, []string{"EXP and SP from monsters increased by 300% for 30 minutes!"}) {
		t.Fatalf("overlap lines = %q", got)
	}
	if h.board.KillExpBonus(divisionA, sb) != 300 || h.board.KillExpBonus(divisionA, sb+minutes(30)) != 200 || h.board.KillExpBonus(divisionA, s+minutes(120)) != 0 {
		t.Fatal("the highest EXP bonus in force does not win")
	}
}
