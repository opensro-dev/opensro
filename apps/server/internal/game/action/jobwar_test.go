/*
===========================================================================

jobwar_test.go - the job war Behemoth's strikes, and the event's seams

Port-only, not native (SRO_JOB_WAR). Who may strike the Behemoth and
what a hit shows; then the seams of jobwar.go: honor isolation (D7),
the kill hook, the idempotent payment and the world entry, and the
event off leaving every native path alone.

===========================================================================
*/
package action

import (
	"errors"
	"fmt"
	"math"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode/utf16"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/pk"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/platform/jobhonor"
)

/*
================
TestJobWarStrikeAdmission

The same attacker against the same Behemoth, undressed then in each job
suit: the job-monster validation every attack path asks admits only the
thief. The control leg (a plain monster) admits everyone, so the refusal
is the event actor's rule.
================
*/
func TestJobWarStrikeAdmission(t *testing.T) {
	for _, eventActor := range []bool{true, false} {
		rt, clock, c, mob := newCombatTestRuntimeMonsterTuned(t, 100000, 1, 0, func(ref *monster.MonsterRef) {
			ref.EventActor = eventActor
		})
		for job := uint8(0); job <= domain.JobHunter; job++ {
			c.MissionInventory = nil
			if job != 0 {
				dressJobSuit(t, rt, c, job)
			}
			target, handled, ok := rt.resolveMonsterOrPlayerTarget(testDivision, c, mob.Gid, clock.NowMs())
			if !handled || !ok {
				t.Fatalf("event actor %v job %d: target unresolved", eventActor, job)
			}
			admitted := rt.monsterTargetRefusal(testDivision, c, *target.monster, clock.NowMs()) == 0
			if want := !eventActor || job == domain.JobThief; admitted != want {
				t.Fatalf("event actor %v job %d: admitted %v, want %v", eventActor, job, admitted, want)
			}
		}
	}
}

/*
================
TestJobWarHitShowsAppliedDamage

Owner decision D11: the number a hit shows on the Behemoth is the HP it
removed. The same 10 000 credited hit, alone, at damage percent 10: the
Behemoth's hit result packs 1 000, 0 while it is immune; an ordinary
monster under the same switches packs the full 10 000 (native).
================
*/
func TestJobWarHitShowsAppliedDamage(t *testing.T) {
	const (
		monsterHP     = uint32(1_000_000)
		hitDamage     = uint32(10_000)
		damagePercent = uint32(10)
	)
	cases := []struct {
		eventActor, immune bool
		want               uint32
	}{
		{eventActor: true, want: hitDamage * damagePercent / 100},
		{eventActor: true, immune: true, want: 0},
		{eventActor: false, want: hitDamage},
		{eventActor: false, immune: true, want: hitDamage},
	}
	for _, tc := range cases {
		rt, clock, c, mob := newCombatTestRuntimeMonsterTuned(t, monsterHP, 1, 0, func(ref *monster.MonsterRef) {
			ref.EventActor = tc.eventActor
		})
		rt.Monsters.SetJobWarDamagePercent(damagePercent)
		rt.Monsters.SetJobWarImmune(tc.immune)
		row := rt.deps.SkillData().(staticSkillSource)[2]
		snapshot := rt.characterSnapshot(testDivision, c)
		formula := combat.Result{Damage: hitDamage, ResultFlags: 1}
		hit, ok := rt.commitCreditedMonsterHit(testDivision, c, snapshot, row, mob, formula, "test-hit", clock.NowMs())
		if !ok || len(hit.impacts) != 1 {
			t.Fatalf("event actor %v immune %v: the hit did not commit: %+v", tc.eventActor, tc.immune, hit)
		}
		impact := committedSkillImpact(formula, hit.impacts[0])
		if impact.Damage != tc.want || hit.impacts[0].Applied != tc.want {
			t.Fatalf("event actor %v immune %v: shows %d, removed %d; want %d", tc.eventActor, tc.immune, impact.Damage, hit.impacts[0].Applied, tc.want)
		}
	}
}

// jobWarTestNow is the payment fixtures' clock: the day after the test run.
var jobWarTestNow = time.Date(2026, 11, 25, 12, 0, 0, 0, time.UTC)

/*
================
layTradeHeap

Lays a heap of qty goods owned by owner, lost to lostTo, at the
character's feet and picks it up through the native pickup.
================
*/
func layTradeHeap(t *testing.T, rt *Runtime, c *enterworld.Character, owner, lostTo string, qty uint16) {
	t.Helper()
	spawn := simulation.SeedWorldState(c).Spawn
	heap := rt.Ground.Add(testDivision, grounditem.Item{RefObjID: jobWarTestGoodsID, Codename: jobWarTestGoods,
		TypeFlags: wire.PackTypeFlags(3, 3, 8, 1), StackCount: qty, TradeOwner: owner, LostTo: lostTo,
		Position: grounditem.Point{RegionID: spawn.RegionID, X: float32(spawn.X), Z: float32(spawn.Z)}})
	rt.grantPickup(testDivision, simulation.WorldKey(testDivision, c.Name), c, c.Snapshot(), heap, rt.handlerDoors())
}

/*
================
honorKept

The honor points the ledger kept for c today.
================
*/
func honorKept(t *testing.T, ledger *jobhonor.Service, c *enterworld.Character) int64 {
	t.Helper()
	day := jobhonor.DayStart(jobWarTestNow)
	points, err := ledger.CharacterPoints(c.ID, day, day.AddDate(0, 0, 1))
	if err != nil {
		t.Fatal(err)
	}
	total := int64(0)
	for _, kept := range points {
		total += kept
	}
	return total
}

/*
================
TestJobWarHonorIgnoresMarkedGoods

D7 through the native paths: a thief's real steal (goods its own kill
dropped), then a marked pickup that must neither open a run nor spoil
the steal; the steal's sale scores, the marked sale scores nothing,
and marked cargo stakes no job kill.
================
*/
func TestJobWarHonorIgnoresMarkedGoods(t *testing.T) {
	marker := jobwar.Marker(jobWarTestRun)
	rt, c, _ := jobWarThief(t, "Victim")
	rt.Now = func() time.Time { return jobWarTestNow }
	c.AccountID = "thief-account"
	// A price that makes the stolen stack worth honor points (5,000 gold each).
	pricey := jobWarGoodsRef()
	pricey.NativeFields = enterworld.NewNativeFields(map[string]float64{"price": 100000, "sellPrice": 50, "maxStack": 40, "canSell": 1})
	rt.deps.ItemReferences().(cosTestItemSource).staticItemSource[jobWarTestGoods] = pricey
	ledger, err := jobhonor.Open(t.TempDir(), func() time.Time { return jobWarTestNow })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ledger.Close() })
	rt.JobHonor = ledger
	rt.deps.(*enterworld.Deps).UpdateTrade = func(_ []*enterworld.Character, _ string, update func(*domain.TradeRewardPool) bool) bool {
		return update(&domain.TradeRewardPool{})
	}
	layTradeHeap(t, rt, c, "Victim", c.AccountID, 5)
	layTradeHeap(t, rt, c, marker, "", 5)
	if got := cargoOwners(c); !reflect.DeepEqual(got, map[string]int64{"Victim": 8, marker: 5}) {
		t.Fatalf("cargo %+v", c.ActiveCOS.Container.Rows)
	}
	if !rt.honorKillStake(c, jobWarTestNow) {
		t.Fatal("the stolen goods did not stake a kill")
	}
	// The same victim with only its marked stack (no points kept yet):
	// marked cargo, loaded or carried, is no stake.
	markedOnly := c.Snapshot()
	markedOnly.ActiveCOS.Container.Rows = slices.DeleteFunc(markedOnly.ActiveCOS.Container.Rows,
		func(row domain.InventoryRow) bool { return row.TradeOwner != marker })
	markedOnly.MissionInventory = append(markedOnly.MissionInventory, markedCargo(13, 1, marker))
	if rt.honorKillStake(markedOnly, jobWarTestNow) {
		t.Fatal("marked cargo alone staked a job kill")
	}
	sell := func(owner string) {
		t.Helper()
		for _, row := range c.ActiveCOS.Container.Rows {
			if row.TradeOwner == owner {
				trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeCosShopSell, CosGID: c.ActiveCOS.GID, NpcGID: 17,
					SourceSlot: uint8(row.Slot), Quantity: uint16(row.StackCount)})
				return
			}
		}
		t.Fatalf("no %s stack to sell", owner)
	}
	sell("Victim")
	stolen := honorKept(t, ledger, c)
	if stolen <= 0 {
		t.Fatal("the real steal scored nothing: the marked pickup spoiled it")
	}
	sell(marker)
	if got := honorKept(t, ledger, c); got != stolen {
		t.Fatalf("the marked sale scored %d honor", got-stolen)
	}
}

/*
================
TestJobWarKillHookOppositeSuits

A committed job kill between a hunter and a thief reaches the event
once, with detached copies and the victim's position; a thief's kill of
a trader and a kill within one suit never do.
================
*/
func TestJobWarKillHookOppositeSuits(t *testing.T) {
	suits := map[uint8]func(*Runtime, *enterworld.Character){
		domain.JobHunter: func(rt *Runtime, c *enterworld.Character) { dressForJob(rt, c, 9451, "ITEM_CH_M_TRADE_HUNTER_04", 3) },
		domain.JobThief:  func(rt *Runtime, c *enterworld.Character) { dressForJob(rt, c, 9452, "ITEM_CH_M_TRADE_THIEF_04", 2) },
		domain.JobTrader: func(rt *Runtime, c *enterworld.Character) { dressForJob(rt, c, 9453, "ITEM_CH_M_TRADE_TRADER_04", 1) },
	}
	for _, tc := range []struct {
		name           string
		killer, victim uint8
		hooked         bool
	}{
		{"hunter kills thief", domain.JobHunter, domain.JobThief, true},
		{"thief kills hunter", domain.JobThief, domain.JobHunter, true},
		{"thief kills trader", domain.JobThief, domain.JobTrader, false},
		{"hunter kills hunter", domain.JobHunter, domain.JobHunter, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, clock, killer, victim := newPvpPair(t)
			suits[tc.killer](rt, killer)
			suits[tc.victim](rt, victim)
			hooks := newFakeJobWarHooks()
			rt.JobWar = hooks
			now := clock.NowMs()
			kill := playerKill{kind: pk.DeathJob}.withVictim(killer, victim)
			_, _, after := rt.payPlayerKillInDoor(testDivision, killer, victim, kill, now)
			rt.payJobKillShares(after)
			if !tc.hooked {
				if len(hooks.kills) != 0 {
					t.Fatalf("hooked %+v", hooks.kills)
				}
				return
			}
			if len(hooks.kills) != 1 {
				t.Fatalf("kill hook calls %d, want 1", len(hooks.kills))
			}
			got := hooks.kills[0]
			want := rt.liveSpawn(simulation.WorldKey(testDivision, victim.Name), victim, now)
			if got.killer.ID != killer.ID || got.victim.ID != victim.ID || got.killer == killer || got.victim == victim || got.at != want {
				t.Fatalf("kill hook %+v at %+v, want detached %d->%d at %+v", got, got.at, killer.ID, victim.ID, want)
			}
		})
	}
}

/*
================
jobWarPayFixture

A character of account "acct" with 5,000 gold, a job EXP door that
counts, the clock at jobWarTestNow and the fake hooks.
================
*/
func jobWarPayFixture(t *testing.T) (*Runtime, *enterworld.Character, *fakeJobWarHooks) {
	t.Helper()
	c := testCharacter()
	c.AccountID = "acct"
	rt, _ := newTestRuntime(c, testItems())
	rt.Now = func() time.Time { return jobWarTestNow }
	rt.UpdateJobExperience = func(c *enterworld.Character, delta int64) ([]wire.Frame, bool) {
		c.Job.Exp += uint32(delta)
		return nil, true
	}
	hooks := newFakeJobWarHooks()
	rt.JobWar = hooks
	return rt, c, hooks
}

/*
================
jobWarPayout

The row kind/seq of c in the test run, paying reward to a hunter.
================
*/
func jobWarPayout(c *enterworld.Character, kind jobwar.PayoutKind, seq int, reward jobwar.Reward) jobwar.Payout {
	return jobwar.Payout{RunID: jobWarTestRun, CharID: c.ID, Account: c.AccountID, Role: jobwar.RoleHunter,
		Kind: kind, Seq: seq, Reward: reward}
}

/*
================
TestJobWarPendingPaidOnceToEarner

The world entry pays the entering character's unpaid rows once: an alt
of the same account never collects them, and a second entry pays
nothing again.
================
*/
func TestJobWarPendingPaidOnceToEarner(t *testing.T) {
	rt, c, hooks := jobWarPayFixture(t)
	own := jobWarPayout(c, jobwar.PayoutHunterBase, 1, jobwar.Reward{Gold: 1000, JobExp: 50})
	alt := own
	alt.CharID = c.ID + 1
	hooks.pending = []jobwar.Payout{own, alt}
	for range 2 {
		rt.EntryEventFrames(testDivision, c)
	}
	if goldOf(c) != 6000 || c.Job.Exp != 50 || len(c.PaidJobWarKeys()) != 1 || !jobWarPaidHolds(c.PaidJobWarKeys(), jobwar.PayoutKey(own)) {
		t.Fatalf("gold %d exp %d keys %q, want one payment", goldOf(c), c.Job.Exp, c.PaidJobWarKeys())
	}
	if want := []fakeJobWarPaid{{key: jobwar.PayoutKey(own), gold: 1000}}; !reflect.DeepEqual(hooks.paid, want) {
		t.Fatalf("paid rows %+v, want %+v", hooks.paid, want)
	}
}

/*
================
TestJobWarPayIdempotentAfterCrash

The credit and its key committed but the ledger write never ran (a
crash after the door): the retry finds the key, credits nothing and
only marks the row paid. An all-zero reward is never paid.
================
*/
func TestJobWarPayIdempotentAfterCrash(t *testing.T) {
	rt, c, hooks := jobWarPayFixture(t)
	p := jobWarPayout(c, jobwar.PayoutHunterBase, 1, jobwar.Reward{Gold: 1000, JobExp: 50})
	hooks.paidErr = errors.New("crash before the ledger write")
	if frames := rt.PayJobWar(testDivision, c, p); len(frames) == 0 {
		t.Fatal("the first payment showed nothing")
	}
	if goldOf(c) != 6000 || c.Job.Exp != 50 || len(hooks.paid) != 0 {
		t.Fatalf("first payment: gold %d exp %d paid %+v", goldOf(c), c.Job.Exp, hooks.paid)
	}
	hooks.paidErr = nil
	if frames := rt.PayJobWar(testDivision, c, p); frames != nil {
		t.Fatalf("the retry answered %+v", frames)
	}
	if goldOf(c) != 6000 || c.Job.Exp != 50 || len(c.PaidJobWarKeys()) != 1 {
		t.Fatalf("the retry paid again: gold %d exp %d keys %q", goldOf(c), c.Job.Exp, c.PaidJobWarKeys())
	}
	if want := []fakeJobWarPaid{{key: jobwar.PayoutKey(p), gold: 0}}; !reflect.DeepEqual(hooks.paid, want) {
		t.Fatalf("paid rows %+v, want only the mark", hooks.paid)
	}
	zero := jobWarPayout(c, jobwar.PayoutHunterBonus, 1, jobwar.Reward{})
	if rt.PayJobWar(testDivision, c, zero) != nil || len(c.PaidJobWarKeys()) != 1 || len(hooks.paid) != 1 {
		t.Fatal("an all-zero reward was paid")
	}
}

/*
================
TestJobWarPaidKeysBounded

Appending an entry prunes the entries credited more than 30 days ago,
whatever their run; an entry credited recently (even of an old run) and
an entry whose credit day does not parse are kept. The new entry
carries today's credit day.
================
*/
func TestJobWarPaidKeysBounded(t *testing.T) {
	rt, c, _ := jobWarPayFixture(t)
	stale := "20261101-2000-r|3|hunter-kill|1@20261020"
	oldRunRecent := "20260901-2000-r|3|hunter-kill|1@20261101"
	odd := "manual|3|hunter-kill|1@someday"
	c.SetPaidJobWarKeys([]string{stale, oldRunRecent, odd})
	p := jobWarPayout(c, jobwar.PayoutHunterKill, 1, jobwar.Reward{Gold: 10})
	rt.PayJobWar(testDivision, c, p)
	if want := []string{oldRunRecent, odd, jobwar.PayoutKey(p) + "@20261125"}; !slices.Equal(c.PaidJobWarKeys(), want) {
		t.Fatalf("entries %q, want %q", c.PaidJobWarKeys(), want)
	}
}

/*
================
TestJobWarPaidKeyPrunedByCreditDate

The review's double payment: a row of a run older than 30 days is paid
today (its owner was away), its Paid fails, and a second payment is
appended in the same entry. The first row's guard must survive that
append, so its retry credits nothing and only marks the row.
================
*/
func TestJobWarPaidKeyPrunedByCreditDate(t *testing.T) {
	rt, c, hooks := jobWarPayFixture(t)
	old := jobWarPayout(c, jobwar.PayoutHunterBase, 1, jobwar.Reward{Gold: 1000})
	old.RunID = "20261001-2000-donwhang-hotan"
	hooks.paidErr = errors.New("crash before the ledger write")
	rt.PayJobWar(testDivision, c, old)
	hooks.paidErr = nil
	rt.PayJobWar(testDivision, c, jobWarPayout(c, jobwar.PayoutHunterKill, 1, jobwar.Reward{Gold: 10}))
	if frames := rt.PayJobWar(testDivision, c, old); frames != nil || goldOf(c) != 6010 {
		t.Fatalf("the old run's row paid twice: gold %d, frames %+v", goldOf(c), frames)
	}
	if want := []fakeJobWarPaid{{key: jobwar.PayoutKey(jobWarPayout(c, jobwar.PayoutHunterKill, 1, jobwar.Reward{})), gold: 10},
		{key: jobwar.PayoutKey(old), gold: 0}}; !reflect.DeepEqual(hooks.paid, want) {
		t.Fatalf("paid rows %+v, want %+v", hooks.paid, want)
	}
}

/*
================
TestJobWarPayJobExpRefusedLeavesRowPending

A job EXP door that refuses (and had already touched the job record)
aborts the whole payment: no gold, no key, the job record as it was,
no paid mark. Once the EXP is accepted again, the retry pays it all.
================
*/
func TestJobWarPayJobExpRefusedLeavesRowPending(t *testing.T) {
	rt, c, hooks := jobWarPayFixture(t)
	accept := rt.UpdateJobExperience
	rt.UpdateJobExperience = func(c *enterworld.Character, delta int64) ([]wire.Frame, bool) {
		c.Job.WeeklyReward += int32(delta)
		return nil, false
	}
	job := c.Job
	p := jobWarPayout(c, jobwar.PayoutHunterBase, 1, jobwar.Reward{Gold: 1000, JobExp: 50})
	if frames := rt.PayJobWar(testDivision, c, p); frames != nil {
		t.Fatalf("a refused payment answered %+v", frames)
	}
	if goldOf(c) != 5000 || c.Job != job || len(c.PaidJobWarKeys()) != 0 || len(hooks.paid) != 0 {
		t.Fatalf("refused: gold %d job %+v keys %q paid %+v", goldOf(c), c.Job, c.PaidJobWarKeys(), hooks.paid)
	}
	rt.UpdateJobExperience = accept
	rt.PayJobWar(testDivision, c, p)
	if goldOf(c) != 6000 || c.Job.Exp != 50 || len(c.PaidJobWarKeys()) != 1 || len(hooks.paid) != 1 {
		t.Fatalf("retry: gold %d exp %d keys %q paid %+v", goldOf(c), c.Job.Exp, c.PaidJobWarKeys(), hooks.paid)
	}
}

/*
================
TestJobWarPayCapsGold

The gold credited stops at what the daily cap leaves the account and
at the character's gold ceiling; the job EXP still pays, and Paid
records the gold actually credited.
================
*/
func TestJobWarPayCapsGold(t *testing.T) {
	rt, c, hooks := jobWarPayFixture(t)
	hooks.goldLeft = 300
	rt.PayJobWar(testDivision, c, jobWarPayout(c, jobwar.PayoutHunterKill, 1, jobwar.Reward{Gold: 1000, JobExp: 5}))
	hooks.goldLeft = 0
	rt.PayJobWar(testDivision, c, jobWarPayout(c, jobwar.PayoutHunterKill, 2, jobwar.Reward{Gold: 1000, JobExp: 5}))
	if goldOf(c) != 5300 || c.Job.Exp != 10 || len(c.PaidJobWarKeys()) != 2 {
		t.Fatalf("capped: gold %d exp %d keys %q", goldOf(c), c.Job.Exp, c.PaidJobWarKeys())
	}
	hooks.goldLeft = jobWarNoGoldCap
	rich := int64(math.MaxInt64 - 10)
	c.Gold = &rich
	rt.PayJobWar(testDivision, c, jobWarPayout(c, jobwar.PayoutHunterKill, 3, jobwar.Reward{Gold: 1000}))
	if goldOf(c) != math.MaxInt64 {
		t.Fatalf("ceiling: gold %d", goldOf(c))
	}
	if len(hooks.paid) != 3 {
		t.Fatalf("paid rows %+v", hooks.paid)
	}
	if got := []int64{hooks.paid[0].gold, hooks.paid[1].gold, hooks.paid[2].gold}; !slices.Equal(got, []int64{300, 0, 10}) {
		t.Fatalf("paid gold %v", got)
	}
}

/*
================
fakeHonorAwards

An Activity Honor engine as the payment sees it: it keeps every award,
refuses a duplicate (source, reference, character) and answers behind
while behind is set.
================
*/
type fakeHonorAwards struct {
	awards  []honor.Award
	seen    map[string]bool
	behind  bool
	rewards map[string]int64
}

/*
================
fakeHonorAwards.Earn

Prices an earning from the fake's rewards, as the engine does from
SRO_ACTIVITY_HONOR_REWARDS, and awards it; unpriced earns nothing.
================
*/
func (f *fakeHonorAwards) Earn(e honor.Earning) (honor.AwardResult, error) {
	keys := e.Keys
	if len(keys) == 0 {
		keys = []string{e.Source}
	}
	var points int64
	for _, key := range keys {
		points += f.rewards[key]
	}
	if points <= 0 {
		return honor.AwardResult{}, nil
	}
	return f.Award(honor.Award{CharacterID: e.CharacterID, Source: e.Source, Ref: e.Ref, Points: points})
}

/*
================
fakeHonorAwards.Award
================
*/
func (f *fakeHonorAwards) Award(a honor.Award) (honor.AwardResult, error) {
	if f.behind {
		return honor.AwardResult{}, honor.ErrScheduleBehind
	}
	key := fmt.Sprintf("%s|%s|%d", a.Source, a.Ref, a.CharacterID)
	if f.seen[key] {
		return honor.AwardResult{Duplicate: true}, nil
	}
	if f.seen == nil {
		f.seen = map[string]bool{}
	}
	f.seen[key] = true
	f.awards = append(f.awards, a)
	return honor.AwardResult{Granted: a.Points}, nil
}

/*
================
fakeHonorAwards.AwardedBetween

The fake's window total: its awards carry no time, so the whole
source's granted points stand in for any window.
================
*/
func (f *fakeHonorAwards) AwardedBetween(source string, charID, fromMs, toMs int64) (int64, error) {
	var total int64
	for _, a := range f.awards {
		if a.Source == source && a.CharacterID == charID {
			total += a.Points
		}
	}
	return total, nil
}

/*
================
TestJobWarPayHonorThroughActivityHonor

With Activity Honor off the reward is the classic one: gold and job EXP,
no honor, and a notice that names none; with it on, the points go to
the payout's character under the payout's key, once, however often the
payment runs, and the notice names them.
================
*/
func TestJobWarPayHonorThroughActivityHonor(t *testing.T) {
	rt, c, _ := jobWarPayFixture(t)
	reward := jobwar.Reward{Gold: 100, JobExp: 5, Honor: 7}
	off := jobWarNoticeTexts(t, rt.PayJobWar(testDivision, c, jobWarPayout(c, jobwar.PayoutHunterBase, 1, reward)))
	if goldOf(c) != 5100 || c.Job.Exp != 5 {
		t.Fatalf("honor off: gold %d exp %d", goldOf(c), c.Job.Exp)
	}
	if want := []string{"Caravan reward: 100 gold, 5 job EXP."}; !reflect.DeepEqual(off, want) {
		t.Fatalf("honor off: notice %q, want %q", off, want)
	}
	awards := &fakeHonorAwards{}
	rt.HonorAwards = awards
	p := jobWarPayout(c, jobwar.PayoutHunterBonus, 1, reward)
	on := jobWarNoticeTexts(t, rt.PayJobWar(testDivision, c, p))
	if want := []string{"Caravan reward: 100 gold, 5 job EXP, 7 honor."}; !reflect.DeepEqual(on, want) {
		t.Fatalf("honor on: notice %q, want %q", on, want)
	}
	rt.PayJobWar(testDivision, c, p)
	want := []honor.Award{{CharacterID: c.ID, Source: jobWarHonorSource, Ref: jobwar.PayoutKey(p), Points: 7}}
	if !reflect.DeepEqual(awards.awards, want) {
		t.Fatalf("honor awards %+v, want %+v", awards.awards, want)
	}
}

/*
================
TestJobWarPayHonorBehindRetries

An honor award the engine delays leaves the row unpaid while the gold
and job EXP stand; the retry credits nothing again, awards the honor
and only then marks the row paid.
================
*/
func TestJobWarPayHonorBehindRetries(t *testing.T) {
	rt, c, hooks := jobWarPayFixture(t)
	awards := &fakeHonorAwards{behind: true}
	rt.HonorAwards = awards
	p := jobWarPayout(c, jobwar.PayoutHunterBase, 1, jobwar.Reward{Gold: 100, JobExp: 5, Honor: 7})
	rt.PayJobWar(testDivision, c, p)
	if goldOf(c) != 5100 || c.Job.Exp != 5 || len(hooks.paid) != 0 || len(awards.awards) != 0 {
		t.Fatalf("delayed honor: gold %d exp %d paid %+v awards %+v", goldOf(c), c.Job.Exp, hooks.paid, awards.awards)
	}
	awards.behind = false
	rt.PayJobWar(testDivision, c, p)
	if goldOf(c) != 5100 || c.Job.Exp != 5 {
		t.Fatalf("the retry credited again: gold %d exp %d", goldOf(c), c.Job.Exp)
	}
	if len(awards.awards) != 1 || awards.awards[0].Points != 7 || len(hooks.paid) != 1 {
		t.Fatalf("after the retry: awards %+v, paid %+v", awards.awards, hooks.paid)
	}
}

/*
================
TestJobWarSeamsOffAreNative

With the event off (nil hooks) every seam is native: a hunter's kill of
a thief captures nothing, the world entry and a payment change nothing,
and a marked sale pays as a native one (the pickup tests run without
hooks: marked goods load as any goods).
================
*/
func TestJobWarSeamsOffAreNative(t *testing.T) {
	rt, clock, hunter, thief := newPvpPair(t)
	dressForJob(rt, hunter, 9451, "ITEM_CH_M_TRADE_HUNTER_04", 3)
	dressForJob(rt, thief, 9452, "ITEM_CH_M_TRADE_THIEF_04", 2)
	kill := playerKill{kind: pk.DeathJob}.withVictim(hunter, thief)
	_, _, after := rt.payPlayerKillInDoor(testDivision, hunter, thief, kill, clock.NowMs())
	if len(after.jobWar) != 0 || rt.payJobKillShares(after) != nil {
		t.Fatal("the kill seam ran with the event off")
	}

	pay, c, _ := jobWarPayFixture(t)
	pay.JobWar = nil
	before := c.Snapshot()
	pay.EntryEventFrames(testDivision, c)
	if frames := pay.PayJobWar(testDivision, c, jobWarPayout(c, jobwar.PayoutHunterBase, 1, jobwar.Reward{Gold: 1})); frames != nil {
		t.Fatalf("paid with the event off: %+v", frames)
	}
	if !reflect.DeepEqual(before, c.Snapshot()) {
		t.Fatal("the entry or payment changed the record with the event off")
	}

	seller, pool, _, _ := jobWarSaleRun(t, jobwar.Marker(jobWarTestRun), false, thiefTownFlags)
	native, nativePool, _, _ := jobWarSaleRun(t, "Victim", false, thiefTownFlags)
	if goldOf(seller) != goldOf(native) || seller.Job.Exp != native.Job.Exp || pool != nativePool {
		t.Fatal("a marked sale differs from a native one with the event off")
	}
}

/*
================
jobWarNoticeTexts

The text of every chat notice frame ({u8 type, u16 units, UTF-16LE}).
================
*/
func jobWarNoticeTexts(t *testing.T, frames []wire.Frame) []string {
	t.Helper()
	var out []string
	for _, frame := range frames {
		if frame.Opcode != chat.OpChatBroadcast {
			continue
		}
		p := frame.Payload
		if len(p) < 3 {
			t.Fatalf("short notice %x", p)
		}
		n := int(p[1]) | int(p[2])<<8
		if len(p) != 3+2*n {
			t.Fatalf("notice length %d for %d units", len(p), n)
		}
		units := make([]uint16, n)
		for i := range units {
			units[i] = uint16(p[3+2*i]) | uint16(p[4+2*i])<<8
		}
		out = append(out, string(utf16.Decode(units)))
	}
	return out
}

/*
================
TestJobWarPayoutNoticeIsForPlayers

The private line a payment shows names the caravan, never the
feature's internal name.
================
*/
func TestJobWarPayoutNoticeIsForPlayers(t *testing.T) {
	rt, c, _ := jobWarPayFixture(t)
	texts := jobWarNoticeTexts(t, rt.PayJobWar(testDivision, c, jobWarPayout(c, jobwar.PayoutHunterBase, 1, jobwar.Reward{Gold: 1000, JobExp: 50})))
	if len(texts) != 1 {
		t.Fatalf("payout notices = %q, want one", texts)
	}
	if !strings.HasPrefix(texts[0], "Caravan reward: 1000 gold, 50 job EXP") || strings.Contains(texts[0], "Job War") {
		t.Fatalf("payout notice = %q", texts[0])
	}
}

/*
================
TestJobWarRewardNoticeNamesOnlyWhatItPays

The payment line leaves out every part at zero: a kill's gold-only row,
a thief sale's gold and honor (no job EXP), a full row.
================
*/
func TestJobWarRewardNoticeNamesOnlyWhatItPays(t *testing.T) {
	for _, c := range []struct {
		gold, exp, honor int64
		want             string
	}{
		{10_000_000, 0, 0, "Caravan reward: 10000000 gold."},
		{24_000_000, 0, 4, "Caravan reward: 24000000 gold, 4 honor."},
		{100, 5, 7, "Caravan reward: 100 gold, 5 job EXP, 7 honor."},
	} {
		got := jobWarNoticeTexts(t, []wire.Frame{jobWarRewardFrame(c.gold, c.exp, c.honor)})
		if len(got) != 1 || got[0] != c.want {
			t.Fatalf("reward %d/%d/%d: %q, want %q", c.gold, c.exp, c.honor, got, c.want)
		}
	}
}

/*
================
TestPayJobWarRefreshesQuestObjective

A credited payout runs the quest updater inside the payment door, after
the key is written, and its frames travel with the payment's; review
focus 4: a retry that finds the key credits nothing and refreshes
nothing.
================
*/
func TestPayJobWarRefreshesQuestObjective(t *testing.T) {
	rt, c, _ := jobWarPayFixture(t)
	p := jobWarPayout(c, jobwar.PayoutHunterBase, 1, jobwar.Reward{Gold: 10})
	quest := wire.Frame{Opcode: 0x30d5}
	var seen [][]string
	rt.UpdateQuestJobWar = func(live *enterworld.Character) ([]wire.Frame, bool) {
		seen = append(seen, append([]string(nil), live.PaidJobWarKeys()...))
		return []wire.Frame{quest}, true
	}
	frames := rt.PayJobWar(testDivision, c, p)
	if len(seen) != 1 || !jobWarPaidHolds(seen[0], jobwar.PayoutKey(p)) {
		t.Fatalf("the updater saw %v, want the new key once", seen)
	}
	found := false
	for _, frame := range frames {
		found = found || frame.Opcode == quest.Opcode
	}
	if !found {
		t.Fatalf("the quest frame is not in the payment's frames: %+v", frames)
	}
	rt.PayJobWar(testDivision, c, p)
	if len(seen) != 1 {
		t.Fatalf("a repaid payout refreshed the quest again (%d calls)", len(seen))
	}
}
