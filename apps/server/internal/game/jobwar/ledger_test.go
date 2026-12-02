/*
===========================================================================

ledger_test.go - the participation ledger: presence, engagement, kills

The ledger is driven the way the controller drives it: Sample every
ledgerStepMs with the characters around the Behemoth, kill and sale
hooks in between. The clock is the test's own.

===========================================================================
*/
package jobwar_test

import (
	"sync"
	"testing"

	"opensro.online/server/internal/game/jobwar"
)

const (
	ledgerRunID   = "20261124-2000"
	ledgerStepMs  = 2000
	ledgerNear    = 100.0
	ledgerFar     = 900.0
	stepsPerMin   = minuteMs / ledgerStepMs
	baseMinutes   = 11
	bonusMinutes  = 14
	ferryGraceS   = 60
	killCooldownS = 300
	killCap       = 5
	saleWindowMin = 60
	readerLoops   = 2000
)

/*
================
ledgerConfigs

The defaults every ledger test runs on: radius 600, kill cap 5 with a
300 s pair cooldown, sales counting until 60 minutes past the arrival.
================
*/
func ledgerConfigs() (jobwar.Config, jobwar.RouteConfig) {
	rc := jobwar.RouteConfig{HunterBaseMinutes: baseMinutes, HunterBonusMinutes: bonusMinutes, FerryGraceS: ferryGraceS}
	return jobwar.Defaults(), rc
}

/*
================
newTestLedger
================
*/
func newTestLedger() *jobwar.Ledger {
	cfg, rc := ledgerConfigs()
	return jobwar.NewLedger(ledgerRunID, cfg, rc)
}

/*
================
member

A living character of role in the open world, near the Behemoth. Its
gid is its character id.
================
*/
func member(char int64, account string, role jobwar.Role) jobwar.Sample {
	return jobwar.Sample{
		CharID: char, Gid: uint32(char), Account: account, Role: role,
		Alive: true, OpenWorld: true, Dist: ledgerNear,
	}
}

/*
================
away

The same sample, out of the radius.
================
*/
func away(s jobwar.Sample) jobwar.Sample {
	s.Dist = ledgerFar
	return s
}

/*
================
stampedNotice

A notice and the step it came at (1-based within one sampleSteps call).
================
*/
type stampedNotice struct {
	step   int
	notice jobwar.Notice
}

/*
================
sampleSteps

Samples the same characters steps times from *nowMs, advancing the clock,
and collects the notices with their step.
================
*/
func sampleSteps(l *jobwar.Ledger, nowMs *int64, steps int, ferryGrace bool, samples ...jobwar.Sample) []stampedNotice {
	var out []stampedNotice
	for i := 1; i <= steps; i++ {
		*nowMs += ledgerStepMs
		for _, n := range l.Sample(*nowMs, ledgerStepMs, samples, ferryGrace) {
			out = append(out, stampedNotice{step: i, notice: n})
		}
	}
	return out
}

/*
================
noticesFor

The notices one character received, in order.
================
*/
func noticesFor(notices []stampedNotice, char int64) []stampedNotice {
	var out []stampedNotice
	for _, n := range notices {
		if n.notice.CharID == char {
			out = append(out, n)
		}
	}
	return out
}

/*
================
wantOneNotice

Exactly one notice for char, of text, at step.
================
*/
func wantOneNotice(t *testing.T, label string, notices []stampedNotice, char int64, text string, step int) {
	t.Helper()
	got := noticesFor(notices, char)
	if len(got) != 1 || got[0].notice.Text != text || got[0].step != step {
		t.Fatalf("%s: notices for %d = %+v, want one %q at step %d", label, char, got, text, step)
	}
}

/*
================
wantNoNotice
================
*/
func wantNoNotice(t *testing.T, label string, notices []stampedNotice, char int64) {
	t.Helper()
	if got := noticesFor(notices, char); len(got) != 0 {
		t.Fatalf("%s: notices for %d = %+v, want none", label, char, got)
	}
}

/*
================
earned
================
*/
func earned(t *testing.T, l *jobwar.Ledger, char int64) jobwar.Earned {
	t.Helper()
	e, ok := l.Earned(char)
	if !ok {
		t.Fatalf("character %d is not engaged", char)
	}
	return e
}

/*
================
TestPresenceCumulative

In 6 minutes, out 3, in again: the base comes at 11 minutes cumulated,
once; the bonus at 14, once; nothing after.
================
*/
func TestPresenceCumulative(t *testing.T) {
	l := newTestLedger()
	h := member(1, "acc-h", jobwar.RoleHunter)
	var now int64
	wantNoNotice(t, "first stint", sampleSteps(l, &now, 6*stepsPerMin, false, h), 1)
	wantNoNotice(t, "away", sampleSteps(l, &now, 3*stepsPerMin, false, away(h)), 1)
	notices := sampleSteps(l, &now, 5*stepsPerMin, false, h)
	wantOneNotice(t, "base", notices, 1, jobwar.NoticeHunterBase, 5*stepsPerMin)
	notices = sampleSteps(l, &now, 4*stepsPerMin, false, h)
	wantOneNotice(t, "bonus", notices, 1, jobwar.NoticeHunterBonus, 3*stepsPerMin)
	if e := earned(t, l, 1); !e.HunterBase || !e.HunterBonus || !e.Earning {
		t.Fatalf("earned = %+v, want base, bonus, earning", e)
	}
}

/*
================
TestPresencePausedWhenDeadOrAway

Dead, out of the open world or out of the radius, a hunter accrues
nothing: after one engaging step, the base still needs 11 minutes less
that step.
================
*/
func TestPresencePausedWhenDeadOrAway(t *testing.T) {
	l := newTestLedger()
	h := member(1, "acc-h", jobwar.RoleHunter)
	var now int64
	sampleSteps(l, &now, 1, false, h)
	dead := h
	dead.Alive = false
	closed := h
	closed.OpenWorld = false
	for _, s := range []jobwar.Sample{dead, closed, away(h)} {
		wantNoNotice(t, "paused", sampleSteps(l, &now, baseMinutes*stepsPerMin, false, s), 1)
	}
	notices := sampleSteps(l, &now, baseMinutes*stepsPerMin, false, h)
	wantOneNotice(t, "base", notices, 1, jobwar.NoticeHunterBase, baseMinutes*stepsPerMin-1)
}

/*
================
TestPresenceFerryGrace

A hunter in the radius at boarding keeps accruing while the grace is
open; one out of it at boarding does not, and nobody accrues out of the
radius once the grace closes.
================
*/
func TestPresenceFerryGrace(t *testing.T) {
	l := newTestLedger()
	a := member(1, "acc-a", jobwar.RoleHunter)
	b := member(2, "acc-b", jobwar.RoleHunter)
	var now int64
	sampleSteps(l, &now, 10*stepsPerMin, false, a, b) // both at 10:00
	sampleSteps(l, &now, 1, false, a, away(b))        // a 10:02, b 10:00
	l.BeginFerry()
	notices := sampleSteps(l, &now, stepsPerMin, true, away(a), away(b)) // a 11:02
	wantOneNotice(t, "grace base", notices, 1, jobwar.NoticeHunterBase, stepsPerMin-1)
	wantNoNotice(t, "grace b", notices, 2)
	wantNoNotice(t, "grace closed", sampleSteps(l, &now, stepsPerMin, false, away(a), away(b)), 1)
	notices = sampleSteps(l, &now, 3*stepsPerMin, false, a, b)
	wantOneNotice(t, "b base", notices, 2, jobwar.NoticeHunterBase, stepsPerMin)
	wantOneNotice(t, "a bonus", notices, 1, jobwar.NoticeHunterBonus, 3*stepsPerMin-1)
}

/*
================
TestOneRoleOneCharacterPerAccount

Hunter A1 engages; thief A2 and hunter A3 of the same account are
refused, told once each, and earn nothing.
================
*/
func TestOneRoleOneCharacterPerAccount(t *testing.T) {
	l := newTestLedger()
	a1 := member(1, "acc", jobwar.RoleHunter)
	a2 := member(2, "acc", jobwar.RoleThief)
	a3 := member(3, "acc", jobwar.RoleHunter)
	var now int64
	sampleSteps(l, &now, 1, false, a1)
	if !l.Engage(a1) {
		t.Fatal("A1 refused, want engaged")
	}
	if l.Engage(a2) {
		t.Fatal("A2 engaged, want refused")
	}
	notices := sampleSteps(l, &now, 1, false, a1)
	wantOneNotice(t, "A2 refusal", notices, 2, jobwar.NoticeAccountTaken, 1)
	notices = sampleSteps(l, &now, baseMinutes*stepsPerMin, false, a1, a2, a3)
	wantNoNotice(t, "A2 told once", notices, 2)
	wantOneNotice(t, "A3 refusal", notices, 3, jobwar.NoticeAccountTaken, 1)
	if l.Engage(a2) || l.Engage(a3) {
		t.Fatal("a refused character engaged later")
	}
	wantNoNotice(t, "no repeat", sampleSteps(l, &now, 1, false, a2, a3), 3)
	if _, ok := l.Earned(3); ok {
		t.Fatal("A3 is engaged, want refused")
	}
	if e := earned(t, l, 1); !e.HunterBase {
		t.Fatalf("A1 earned = %+v, want base", e)
	}
}

/*
================
TestTraderNeverEngages

A trader (RoleNone) in the radius never engages, earns nothing and
leaves the account free for its hunter.
================
*/
func TestTraderNeverEngages(t *testing.T) {
	l := newTestLedger()
	trader := member(1, "acc", jobwar.RoleNone)
	var now int64
	wantNoNotice(t, "trader", sampleSteps(l, &now, bonusMinutes*stepsPerMin, false, trader), 1)
	if l.Engage(trader) {
		t.Fatal("trader engaged")
	}
	if _, ok := l.Earned(1); ok {
		t.Fatal("trader has a ledger row")
	}
	victim := member(9, "acc-v", jobwar.RoleThief)
	if _, ok := l.CreditKill(jobwar.Kill{Killer: trader, Victim: victim}, now); ok {
		t.Fatal("trader credited a kill")
	}
	if !l.Engage(member(2, "acc", jobwar.RoleHunter)) {
		t.Fatal("the account's hunter refused after its trader")
	}
}

/*
================
TestSuitSwapStopsEarning

A hunter with its base acquired swaps to thief: earning stops, the base
stays. RoleNone while alive is a swap too; RoleNone while dead is not.
================
*/
func TestSuitSwapStopsEarning(t *testing.T) {
	l := newTestLedger()
	h := member(1, "acc-1", jobwar.RoleHunter)
	var now int64
	wantOneNotice(t, "base", sampleSteps(l, &now, baseMinutes*stepsPerMin, false, h), 1, jobwar.NoticeHunterBase, baseMinutes*stepsPerMin)
	swapped := h
	swapped.Role = jobwar.RoleThief
	sampleSteps(l, &now, 1, false, swapped)
	wantNoNotice(t, "after swap", sampleSteps(l, &now, bonusMinutes*stepsPerMin, false, h), 1)
	if l.Engage(h) {
		t.Fatal("swapped hunter engaged again")
	}
	if e := earned(t, l, 1); !e.HunterBase || e.HunterBonus || e.Earning {
		t.Fatalf("earned = %+v, want base kept, no bonus, not earning", e)
	}

	stripped := member(2, "acc-2", jobwar.RoleHunter)
	sampleSteps(l, &now, 1, false, stripped)
	stripped.Role = jobwar.RoleNone
	sampleSteps(l, &now, 1, false, stripped)
	if e := earned(t, l, 2); e.Earning {
		t.Fatal("hunter out of suit while alive still earning")
	}

	fallen := member(3, "acc-3", jobwar.RoleHunter)
	sampleSteps(l, &now, 1, false, fallen)
	corpse := fallen
	corpse.Role, corpse.Alive = jobwar.RoleNone, false
	sampleSteps(l, &now, 1, false, corpse)
	if e := earned(t, l, 3); !e.Earning {
		t.Fatal("dead hunter reported without suit stopped earning")
	}
}

/*
================
creditAt

CreditKill, failing the test when the outcome is not want.
================
*/
func creditAt(t *testing.T, l *jobwar.Ledger, label string, k jobwar.Kill, nowMs int64, wantCount int, want bool) {
	t.Helper()
	count, ok := l.CreditKill(k, nowMs)
	if count != wantCount || ok != want {
		t.Fatalf("%s: CreditKill = (%d, %v), want (%d, %v)", label, count, ok, wantCount, want)
	}
}

/*
================
TestKillRules

Opposite suits only, victim in the radius, different accounts, the pair
cooldown, the cap, and a killer who earns.
================
*/
func TestKillRules(t *testing.T) {
	l := newTestLedger()
	h := member(1, "acc-h", jobwar.RoleHunter)
	t1 := member(11, "acc-t1", jobwar.RoleThief)
	var now int64
	sampleSteps(l, &now, 1, false, h, t1)

	creditAt(t, l, "first", jobwar.Kill{Killer: h, Victim: t1}, now, 1, true)
	creditAt(t, l, "pair cooldown", jobwar.Kill{Killer: h, Victim: t1}, now+(killCooldownS-1)*1000, 1, false)
	creditAt(t, l, "pair again", jobwar.Kill{Killer: h, Victim: t1}, now+killCooldownS*1000, 2, true)
	creditAt(t, l, "same suit", jobwar.Kill{Killer: h, Victim: member(12, "acc-x", jobwar.RoleHunter)}, now, 2, false)
	creditAt(t, l, "trader victim", jobwar.Kill{Killer: h, Victim: member(13, "acc-x", jobwar.RoleNone)}, now, 2, false)
	creditAt(t, l, "victim away", jobwar.Kill{Killer: h, Victim: away(member(14, "acc-x", jobwar.RoleThief))}, now, 2, false)
	creditAt(t, l, "same account", jobwar.Kill{Killer: h, Victim: member(15, "acc-h", jobwar.RoleThief)}, now, 2, false)
	for i, want := range []int{3, 4, 5} {
		victim := member(int64(20+i), "acc-v"+string(rune('a'+i)), jobwar.RoleThief)
		creditAt(t, l, "toward the cap", jobwar.Kill{Killer: h, Victim: victim}, now, want, true)
	}
	creditAt(t, l, "cap", jobwar.Kill{Killer: h, Victim: member(30, "acc-cap", jobwar.RoleThief)}, now, killCap, false)

	creditAt(t, l, "thief kills hunter", jobwar.Kill{Killer: t1, Victim: h}, now, 1, true)

	// The kill engages a free killer (JOB_WAR.md "scores an event kill").
	fresh := away(member(40, "acc-fresh", jobwar.RoleHunter))
	creditAt(t, l, "fresh killer", jobwar.Kill{Killer: fresh, Victim: t1}, now, 1, true)

	// A killer whose account earns with another character never earns.
	sampleSteps(l, &now, 1, false, member(50, "acc-alt", jobwar.RoleThief))
	alt := member(51, "acc-alt", jobwar.RoleHunter)
	creditAt(t, l, "alt killer", jobwar.Kill{Killer: alt, Victim: t1}, now, 0, false)

	// Nor does a killer out of the suit it engaged in.
	swapped := t1
	swapped.Role = jobwar.RoleHunter
	creditAt(t, l, "swapped killer", jobwar.Kill{Killer: swapped, Victim: member(60, "acc-y", jobwar.RoleThief)}, now, 1, false)
	creditAt(t, l, "after the swap", jobwar.Kill{Killer: t1, Victim: member(61, "acc-z", jobwar.RoleHunter)}, now, 1, false)
	if e := earned(t, l, 1); e.Kills != killCap {
		t.Fatalf("hunter kills = %d, want %d", e.Kills, killCap)
	}
}

/*
================
engagedThief

A thief engaged by one step in the radius.
================
*/
func engagedThief(l *jobwar.Ledger, now *int64, char int64, account string) jobwar.Sample {
	th := member(char, account, jobwar.RoleThief)
	sampleSteps(l, now, 1, false, th)
	return th
}

/*
================
TestLedgerSnapshotRoundTrip

Every piece of state survives Snapshot and RestoreLedger: the bytes
match, and the restored ledger carries on where the first stopped.
================
*/
func TestLedgerSnapshotRoundTrip(t *testing.T) {
	l := newTestLedger()
	h := member(1, "acc-h", jobwar.RoleHunter)
	alt := member(2, "acc-h", jobwar.RoleThief)
	th := member(3, "acc-t", jobwar.RoleThief)
	th2 := member(4, "acc-t2", jobwar.RoleThief)
	var now int64
	sampleSteps(l, &now, 10*stepsPerMin, false, h, alt, th, th2) // h at 10:00, alt refused and told
	l.BeginFerry()
	creditAt(t, l, "kill", jobwar.Kill{Killer: h, Victim: th}, now, 1, true)
	arrival := now
	l.MarkArrived(arrival)
	sellStars(t, l, "sale before the restore", th, 3*jobwar.MicroStarsPerStar, now, true)

	data, err := l.Snapshot()
	if err != nil {
		t.Fatalf("Snapshot: %v", err)
	}
	cfg, rc := ledgerConfigs()
	back, err := jobwar.RestoreLedger(data, cfg, rc)
	if err != nil {
		t.Fatalf("RestoreLedger: %v", err)
	}
	again, err := back.Snapshot()
	if err != nil {
		t.Fatalf("Snapshot after restore: %v", err)
	}
	if string(again) != string(data) {
		t.Fatalf("round trip differs:\n%s\n%s", data, again)
	}

	notices := sampleSteps(back, &now, stepsPerMin, true, away(h), alt)
	wantOneNotice(t, "ferry grace and presence kept", notices, 1, jobwar.NoticeHunterBase, stepsPerMin)
	wantNoNotice(t, "refusal told once", notices, 2)
	creditAt(t, back, "pair cooldown kept", jobwar.Kill{Killer: h, Victim: th}, now, 1, false)
	sellStars(t, back, "sale after the restore", th, jobwar.MicroStarsPerStar, now, true)
	if got := back.ThiefMicroStars(th.CharID); got != 4*jobwar.MicroStarsPerStar {
		t.Fatalf("restored micro-stars = %d, want 4 stars", got)
	}
	sellStars(t, back, "arrival kept", th2, jobwar.MicroStarsPerStar, arrival+saleWindowMin*minuteMs+1, false)
	if e := earned(t, back, 1); e.Kills != 1 || e.HunterBonus {
		t.Fatalf("restored hunter earned = %+v, want one kill, no bonus", e)
	}

	if _, err := jobwar.RestoreLedger([]byte("{"), cfg, rc); err == nil {
		t.Fatal("RestoreLedger accepted a torn snapshot")
	}
}

/*
================
TestLedgerAccountOfConcurrent

The simulation reads AccountOf under its own lock while the controller
samples: run with -race. A sampled gid answers its account, an unknown
one nothing.
================
*/
func TestLedgerAccountOfConcurrent(t *testing.T) {
	l := newTestLedger()
	h := member(1, "acc-h", jobwar.RoleHunter)
	th := member(2, "acc-t", jobwar.RoleThief)
	var now int64
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; i < readerLoops; i++ {
			l.AccountOf(h.Gid)
			l.AccountOf(th.Gid)
		}
	}()
	for i := 0; i < readerLoops/10; i++ {
		sampleSteps(l, &now, 1, false, h, th)
		l.CreditKill(jobwar.Kill{Killer: h, Victim: th}, now)
	}
	wg.Wait()
	if acct, ok := l.AccountOf(th.Gid); !ok || acct != "acc-t" {
		t.Fatalf("AccountOf(%d) = (%q, %v), want acc-t", th.Gid, acct, ok)
	}
	if _, ok := l.AccountOf(999); ok {
		t.Fatal("AccountOf answered an unknown gid")
	}
}

/*
================
TestLedgerSetRadiusRetunesSampling

A GM retune of the radius applies to the next Sample: a hunter just
outside it is inside the wider one.
================
*/
func TestLedgerSetRadiusRetunesSampling(t *testing.T) {
	l := newTestLedger()
	hunter := away(member(1, "acct-1", jobwar.RoleHunter))
	l.Sample(ledgerStepMs, ledgerStepMs, []jobwar.Sample{hunter}, false)
	if _, engaged := l.Earned(1); engaged {
		t.Fatal("engaged outside the radius")
	}
	l.SetRadius(hunter.Dist)
	l.Sample(2*ledgerStepMs, ledgerStepMs, []jobwar.Sample{hunter}, false)
	if _, engaged := l.Earned(1); !engaged {
		t.Fatal("not engaged inside the retuned radius")
	}
}

/*
================
TestDailyCappedCharacterEarnsNothing

A character the day's run cap holds (SetDailyCapped) never engages and
is told once; it does not take its account's slot, so another
character of the account still earns; the cap survives a snapshot.
================
*/
func TestDailyCappedCharacterEarnsNothing(t *testing.T) {
	cfg, rc := ledgerConfigs()
	cfg.DailyRunCap = 3
	l := jobwar.NewLedger(ledgerRunID, cfg, rc)
	l.SetDailyCapped([]int64{1})
	capped := member(1, "acc", jobwar.RoleHunter)
	alt := member(2, "acc", jobwar.RoleHunter)
	var now int64
	if l.Engage(capped) {
		t.Fatal("a capped character engaged")
	}
	notices := sampleSteps(l, &now, 1, false, capped)
	wantOneNotice(t, "cap refusal", notices, 1, jobwar.DailyCapNotice(3), 1)
	notices = sampleSteps(l, &now, baseMinutes*stepsPerMin, false, capped, alt)
	wantNoNotice(t, "told once", notices, 1)
	if _, ok := l.Earned(1); ok {
		t.Fatal("the capped character is engaged")
	}
	if e := earned(t, l, 2); !e.HunterBase {
		t.Fatalf("the account's other character earned %+v, want base", e)
	}
	data, err := l.Snapshot()
	if err != nil {
		t.Fatalf("Snapshot: %v", err)
	}
	back, err := jobwar.RestoreLedger(data, cfg, rc)
	if err != nil {
		t.Fatalf("RestoreLedger: %v", err)
	}
	if back.Engage(capped) {
		t.Fatal("the restored ledger lost the cap")
	}
}

/*
================
TestDailyCapNoticeNamesTheCap
================
*/
func TestDailyCapNoticeNamesTheCap(t *testing.T) {
	want := "Caravan: this character already earned from 3 caravans today; it earns nothing in this one."
	if got := jobwar.DailyCapNotice(3); got != want {
		t.Fatalf("notice = %q, want %q", got, want)
	}
}
