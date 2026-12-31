/*
===========================================================================

fortress_quests_test.go - who a siege deed belongs to and what it pays

===========================================================================
*/
package action

import (
	"bytes"
	"maps"
	"slices"
	"testing"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	questTestBasis   = int64(24)
	questTestGuards  = 10
	questTestParry   = "ITEM_ETC_SIEGE_EVATION_SCROLL"
	questTestOutside = 5000
)

// A guard's type word lies in the 1/2/4 band (monster.SiegeGuardTidGate).
var questTestGuard = monster.MonsterRef{TidWord: 0x0a46, TypeID4: 1}

/*
================
siegeQuestTest
================
*/
type siegeQuestTest struct {
	rt     *Runtime
	clock  *fakeClock
	doer   *enterworld.Character
	other  *enterworld.Character
	points map[string]int64
	lost   map[string]int
	busy   map[string]int
}

/*
================
siegeQuestFixture

Two players inside Jangan at war, with the switch on and the level basis
and the parry scroll staged.
================
*/
func siegeQuestFixture(t *testing.T) *siegeQuestTest {
	t.Helper()
	rt, clock, doer, other, _ := fortressBattlePair(t)
	f := &siegeQuestTest{rt: rt, clock: clock, doer: doer, other: other, points: map[string]int64{}, lost: map[string]int{}, busy: map[string]int{}}
	rt.FortressQuests = true
	deps := rt.deps.(*enterworld.Deps)
	deps.Levels = combatRewardLevels{exp: map[int64]int64{1: 118}, basis: map[int64]int64{1: questTestBasis}}
	items := testItems()
	maps.Copy(items, deps.Items.(staticItemSource)) // the pair's weapon
	items[questTestParry] = &enterworld.ItemRef{RefObjID: 900093, Codename: questTestParry, TypeIDs: [4]int64{3, 3, 13, 1},
		Country: 3, NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": 5, "canUse": 1})}
	deps.Items = items
	rt.GrantFixedSkillExperience = func(c *enterworld.Character, amount int64) ([]wire.Frame, bool) {
		f.points[c.Name] += amount
		return nil, true
	}
	rt.PushCharacterFrames = func(_, name string, frames []wire.Frame) {
		for _, frame := range frames {
			if frame.Opcode != opFortressWarState || frame.Payload[0] != siegeRewardLost {
				continue
			}
			// Receipts go out with the division lock released.
			rt.lockDivision(testDivision)()
			if bytes.Equal(frame.Payload, []byte{siegeRewardLost, siegeRewardBusy}) {
				f.busy[name]++
			} else {
				f.lost[name]++
			}
		}
	}
	return f
}

/*
================
siegeQuestTest.deed

Queues one deed for the doers and pays it.
================
*/
func (f *siegeQuestTest) deed(kind fortress.SiegeDeed, doers ...*enterworld.Character) {
	deed := siegeDeed{division: testDivision, kind: kind}
	for _, doer := range doers {
		deed.doers = append(deed.doers, enterworld.ObjectIDForCharacter(doer))
	}
	f.rt.siegeQuests.queue(deed)
	f.rt.paySiegeDeeds(f.clock.NowMs())
}

/*
================
siegeQuestTest.dies
================
*/
func (f *siegeQuestTest) dies(killer deathKiller) {
	f.rt.settlePlayerDeathInDoor(testDivision, f.other, killer, f.clock.NowMs())
}

/*
================
siegeQuestTest.party
================
*/
func (f *siegeQuestTest) party(members ...uint32) {
	f.rt.RewardParties = func(string) []RewardParty { return []RewardParty{{LeaderID: members[0], Members: members}} }
}

/*
================
questScrolls
================
*/
func questScrolls(c *enterworld.Character) int64 {
	var count int64
	for _, row := range c.MissionInventory {
		if row.Codename == questTestParry {
			count += row.StackCount
		}
	}
	return count
}

/*
================
TestSiegeDeedPaysItsDoerAlone
================
*/
func TestSiegeDeedPaysItsDoerAlone(t *testing.T) {
	f := siegeQuestFixture(t)
	f.deed(fortress.DeedGate, f.doer)
	if want := map[string]int64{f.doer.Name: 15 * questTestBasis}; len(f.points) != 1 || f.points[f.doer.Name] != want[f.doer.Name] {
		t.Fatalf("a gate paid %v, want %v", f.points, want)
	}
	for range questTestGuards - 1 {
		f.deed(fortress.DeedGuard, f.doer)
	}
	if questScrolls(f.doer) != 0 || f.points[f.doer.Name] != 15*questTestBasis {
		t.Fatal("nine guards already paid")
	}
	f.deed(fortress.DeedGuard, f.doer)
	if questScrolls(f.doer) != 1 || f.points[f.doer.Name] != (15+3)*questTestBasis {
		t.Fatalf("ten guards paid %d scrolls and %d points", questScrolls(f.doer), f.points[f.doer.Name])
	}
}

/*
================
TestSiegeDeedPassesToTheNextDoerPresent
================
*/
func TestSiegeDeedPassesToTheNextDoerPresent(t *testing.T) {
	f := siegeQuestFixture(t)
	f.doer.World.PackedInstance = nil // left the fortress
	f.deed(fortress.DeedGate, f.doer, f.other)
	if f.points[f.doer.Name] != 0 || f.points[f.other.Name] != 15*questTestBasis {
		t.Fatalf("paid %v", f.points)
	}
	f.other.World.PackedInstance = nil
	f.deed(fortress.DeedGate, f.doer, f.other)
	if f.points[f.other.Name] != 15*questTestBasis {
		t.Fatal("a deed with nobody left in the fortress still paid")
	}
}

/*
================
TestSiegeDeedSharesWithTheParty

Every member present takes a scroll and an equal share; a dead or distant
member takes nothing but still divides the points.
================
*/
func TestSiegeDeedSharesWithTheParty(t *testing.T) {
	for _, test := range []struct {
		name   string
		absent func(*siegeQuestTest)
		scroll int64
	}{
		{"near", func(*siegeQuestTest) {}, 1},
		{"dead", func(f *siegeQuestTest) { f.other.CurrentHP = testInt64(0) }, 0},
		{"another world", func(f *siegeQuestTest) { f.other.World.PackedInstance = nil }, 0},
		{"too far", func(f *siegeQuestTest) {
			f.rt.Worlds.Update(simulation.WorldKey(testDivision, f.other.Name),
				func() simulation.WorldState { return simulation.SeedWorldState(f.other) },
				func(w *simulation.WorldState) { w.Spawn.X += questTestOutside })
		}, 0},
	} {
		t.Run(test.name, func(t *testing.T) {
			f := siegeQuestFixture(t)
			f.party(enterworld.ObjectIDForCharacter(f.doer), enterworld.ObjectIDForCharacter(f.other))
			test.absent(f)
			for range questTestGuards {
				f.deed(fortress.DeedGuard, f.doer)
			}
			share := 3 * questTestBasis / 2
			if questScrolls(f.doer) != 1 || f.points[f.doer.Name] != share {
				t.Fatalf("doer: %d scrolls, %d points", questScrolls(f.doer), f.points[f.doer.Name])
			}
			if questScrolls(f.other) != test.scroll || f.points[f.other.Name] != share*test.scroll {
				t.Fatalf("member: %d scrolls, %d points", questScrolls(f.other), f.points[f.other.Name])
			}
		})
	}
}

/*
================
TestSiegeScrollIsLostWithoutRoom
================
*/
func TestSiegeScrollIsLostWithoutRoom(t *testing.T) {
	f := siegeQuestFixture(t)
	for slot := int64(13); slot < int64(f.doer.InventoryCapacity()); slot++ {
		f.doer.MissionInventory = append(f.doer.MissionInventory, enterworld.InventoryRow{
			Slot: slot, RefObjID: 11459, Codename: "ITEM_CH_SWORD_01_A_RARE", TypeFlags: wire.PackTypeFlags(3, 1, 6, 2), StackCount: 1})
	}
	for range questTestGuards {
		f.deed(fortress.DeedGuard, f.doer)
	}
	if questScrolls(f.doer) != 0 || f.lost[f.doer.Name] != 1 || f.points[f.doer.Name] != 3*questTestBasis {
		t.Fatalf("full bag: %d scrolls, %d notices, %d points", questScrolls(f.doer), f.lost[f.doer.Name], f.points[f.doer.Name])
	}
}

/*
================
TestSiegeScrollIsLostToAnOpenStallOrExchange

The points still arrive, and the notice does not claim a full bag.
================
*/
func TestSiegeScrollIsLostToAnOpenStallOrExchange(t *testing.T) {
	for name, open := range map[string]func(*siegeQuestTest) error{
		"stall": func(f *siegeQuestTest) error { return f.rt.Stalls.Open(testDivision, f.doer.Name, "wares", 0) },
		"exchange": func(f *siegeQuestTest) error {
			f.rt.Exchanges.Open(testDivision, f.doer.Name, f.other.Name)
			return nil
		},
	} {
		t.Run(name, func(t *testing.T) {
			f := siegeQuestFixture(t)
			if err := open(f); err != nil {
				t.Fatal(err)
			}
			for range questTestGuards {
				f.deed(fortress.DeedGuard, f.doer)
			}
			if questScrolls(f.doer) != 0 || f.busy[f.doer.Name] != 1 || f.lost[f.doer.Name] != 0 || f.points[f.doer.Name] != 3*questTestBasis {
				t.Fatalf("%d scrolls, %d busy and %d full notices, %d points",
					questScrolls(f.doer), f.busy[f.doer.Name], f.lost[f.doer.Name], f.points[f.doer.Name])
			}
		})
	}
}

/*
================
TestPlayerKillBelongsToTheTopDamager
================
*/
func TestPlayerKillBelongsToTheTopDamager(t *testing.T) {
	f := siegeQuestFixture(t)
	helper := *f.doer
	helper.ID, helper.Name = 9, "helper"
	f.rt.noteSiegeDamage(testDivision, f.other, &helper, 60)
	f.rt.noteSiegeDamage(testDivision, f.other, f.doer, 40)
	f.rt.settlePlayerDeathInDoor(testDivision, f.other, deathKiller{player: f.doer}, f.clock.NowMs())
	due := f.rt.siegeQuests.due()
	want := []uint32{enterworld.ObjectIDForCharacter(&helper), enterworld.ObjectIDForCharacter(f.doer)}
	if len(due) != 1 || due[0].kind != fortress.DeedPlayer || !slices.Equal(due[0].doers, want) {
		t.Fatalf("due %+v, want one player deed for %v", due, want)
	}
}

/*
================
TestSiegeDamageEndsWithTheLife

Whatever ends a life, its attackers have no claim on the next one's deed.
================
*/
func TestSiegeDamageEndsWithTheLife(t *testing.T) {
	for _, test := range []struct {
		name  string
		end   func(*siegeQuestTest)
		deeds int
	}{
		{"player", func(f *siegeQuestTest) { f.dies(deathKiller{player: f.doer}) }, 1},
		{"guard", func(f *siegeQuestTest) { f.dies(deathKiller{monster: &monster.Instance{Ref: questTestGuard}}) }, 0},
		{"nobody", func(f *siegeQuestTest) { f.dies(deathKiller{}) }, 0},
		{"self", func(f *siegeQuestTest) { f.dies(deathKiller{player: f.other}) }, 0},
		{"murderer drain", func(f *siegeQuestTest) { f.dies(deathKiller{murdererDrain: true}) }, 0},
		{"deferred hit", func(f *siegeQuestTest) {
			f.other.CurrentHP = testInt64(1)
			f.rt.debitPlayerDeferredHit(testDivision, f.other, 5, f.clock.NowMs())
		}, 0},
	} {
		t.Run(test.name, func(t *testing.T) {
			f := siegeQuestFixture(t)
			earlier := *f.doer
			earlier.ID, earlier.Name = 9, "earlier"
			f.rt.noteSiegeDamage(testDivision, f.other, &earlier, 60)
			test.end(f)
			if due := f.rt.siegeQuests.due(); len(due) != test.deeds || len(f.rt.siegeQuests.damage) != 0 {
				t.Fatalf("after the first life: due %+v, damage %v", due, f.rt.siegeQuests.damage)
			}
			f.rt.noteSiegeDamage(testDivision, f.other, f.doer, 40)
			f.dies(deathKiller{player: f.doer})
			doer := enterworld.ObjectIDForCharacter(f.doer)
			if due := f.rt.siegeQuests.due(); len(due) != 1 || !slices.Equal(due[0].doers, []uint32{doer, doer}) {
				t.Fatalf("second life: due %+v, want only %d", due, doer)
			}
		})
	}
}

/*
================
TestSiegeDamageStaysInItsFortress
================
*/
func TestSiegeDamageStaysInItsFortress(t *testing.T) {
	var ledger siegeQuestLedger
	victim := siegeVictim{testDivision, 1}
	ledger.hurt(victim, 1, 2, 60)
	ledger.hurt(victim, 2, 3, 40)
	if row := ledger.endLife(victim); row == nil || row.fortress != 2 || row.top != 3 || len(row.byAttacker) != 1 {
		t.Fatalf("row %+v, want the second fortress alone", row)
	}
}

/*
================
TestStatusTickKillCountsItsOwnDamage

The lethal tick is noted before the death it causes, and nothing is noted
after it.
================
*/
func TestStatusTickKillCountsItsOwnDamage(t *testing.T) {
	f := siegeQuestFixture(t)
	f.other.CurrentHP = testInt64(1)
	source := enterworld.ObjectIDForCharacter(f.doer)
	owner := &playerAbnormalOwner{rt: f.rt, division: testDivision, c: f.other, now: f.clock.NowMs(),
		sources: map[uint32]abnormalSourceState{source: {killer: deathKiller{player: f.doer}}}}
	owner.Hit(source, true, 5, abnormalDamageOverTimeReason, abnormal.TimeBomb)
	f.rt.playerAbnormalPublication(testDivision, f.other, owner)
	if due := f.rt.siegeQuests.due(); len(due) != 1 || !slices.Equal(due[0].doers, []uint32{source, source}) {
		t.Fatalf("due %+v, want the tick's source as top damager and killer", due)
	}
	if len(f.rt.siegeQuests.damage) != 0 {
		t.Fatalf("damage left after the death: %v", f.rt.siegeQuests.damage)
	}
}

/*
================
TestBasicAttackCountsAsSiegeDamage
================
*/
func TestBasicAttackCountsAsSiegeDamage(t *testing.T) {
	f := siegeQuestFixture(t)
	f.other.CurrentHP = testInt64(1)
	f.rt.HandleTargetInteract(testDivision, f.doer, wire.BasicAttackEngage{TargetGid: enterworld.ObjectIDForCharacter(f.other)}.Encode())
	due := f.rt.siegeQuests.due()
	if len(due) != 1 || len(due[0].doers) != 2 || due[0].doers[0] != enterworld.ObjectIDForCharacter(f.doer) {
		t.Fatalf("due %+v, want the attacker as top damager and killer", due)
	}
}

/*
================
TestSiegeDeedsNeedTheSwitchAndTheWar
================
*/
func TestSiegeDeedsNeedTheSwitchAndTheWar(t *testing.T) {
	for _, test := range []struct {
		name string
		off  func(*siegeQuestTest)
	}{
		{"switch off", func(f *siegeQuestTest) { f.rt.FortressQuests = false }},
		{"no war", func(f *siegeQuestTest) { f.rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, false) }},
	} {
		t.Run(test.name, func(t *testing.T) {
			f := siegeQuestFixture(t)
			test.off(f)
			f.rt.noteSiegeDamage(testDivision, f.other, f.doer, 40)
			f.dies(deathKiller{player: f.doer})
			f.rt.noteSiegeObjectDeath(testDivision, monster.Instance{Ref: questTestGuard})
			if due := f.rt.siegeQuests.due(); len(due) != 0 || len(f.rt.siegeQuests.damage) != 0 {
				t.Fatalf("noted %+v and %v", due, f.rt.siegeQuests.damage)
			}
		})
	}
}

/*
================
TestSiegeDeedOfEachTarget
================
*/
func TestSiegeDeedOfEachTarget(t *testing.T) {
	structure := func(kind uint8) monster.MonsterRef { return monster.MonsterRef{Structure: true, TypeID4: kind} }
	flag := questTestGuard
	flag.TypeID4 = monster.SiegeFlagTID4
	for _, test := range []struct {
		ref  monster.MonsterRef
		want fortress.SiegeDeed
	}{
		{structure(structureKindGuardTower), fortress.DeedGuardTower},
		{structure(structureKindGate), fortress.DeedGate},
		{structure(structureKindFortStone), fortress.DeedFortStone},
		{structure(structureKindHeadquarters), fortress.DeedHeadquarters},
		{structure(structureKindBarricade), fortress.DeedNone},
		{questTestGuard, fortress.DeedGuard},
		{flag, fortress.DeedFlag},
		{monster.MonsterRef{TidWord: structureTestTidWord}, fortress.DeedNone},
		{monster.MonsterRef{TidWord: 0x00c6, TypeID4: 1}, fortress.DeedNone},
	} {
		if got := siegeDeedOf(test.ref); got != test.want {
			t.Errorf("%+v is deed %d, want %d", test.ref, got, test.want)
		}
	}
}

/*
================
TestFortStoneDeedIsPaidToTheTopDamager

The stone's own fall resets the attackers, so its deed is queued and paid
first; the war's end then clears the counts.
================
*/
func TestFortStoneDeedIsPaidToTheTopDamager(t *testing.T) {
	rt, c, now := openStone(t)
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	rt.FortressQuests = true
	rt.deps.(*enterworld.Deps).Levels = combatRewardLevels{exp: map[int64]int64{1: 118}, basis: map[int64]int64{rewardLevel(c): questTestBasis}}
	points := map[string]int64{}
	rt.GrantFixedSkillExperience = func(c *enterworld.Character, amount int64) ([]wire.Frame, bool) {
		points[c.Name] += amount
		return nil, true
	}
	last := seatAtTheStone(t, rt, c, 9201, "LastHit", 88)
	strikeStone(t, rt, c, 500)
	gid := standingStone(t, rt)
	row, _ := rt.Monsters.Get(testDivision, gid)
	if !strikeStone(t, rt, last, row.CurrentHP) {
		t.Fatal("the stone survived")
	}
	rt.queueMonsterDefeat(testDivision, gid, now)
	rt.paySiegeDeeds(now)
	if len(points) != 1 || points[c.Name] != 25*questTestBasis {
		t.Fatalf("the stone paid %v, want 25 steps to %s", points, c.Name)
	}
	rt.siegeQuests.hurt(siegeVictim{testDivision, 1}, 1, 2, 3)
	rt.siegeQuests.queue(siegeDeed{division: testDivision, kind: fortress.DeedGate})
	rt.FortressWarChanged(testDivision, now, false)
	if len(rt.siegeQuests.damage) != 0 || len(rt.siegeQuests.due()) != 0 {
		t.Fatal("the war's end kept a deed or its damage")
	}
}
