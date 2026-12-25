/*
===========================================================================

reverselimits_test.go - the reverse return's waits and its use counts

===========================================================================
*/

package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
reverseLimitsFixture

The map fixture with the waits on or off and a recorded death point.
================
*/
func reverseLimitsFixture(t *testing.T, limits bool) (*Runtime, *enterworld.Character, *fakeClock) {
	t.Helper()
	rt, c, clock := reverseMapFixture(t, true)
	rt.ReverseReturnLimits = limits
	c.World.LastDeathPoint = &domain.WorldPoint{WorldSpawn: *worldSpawnFromMission(
		simulation.Spawn{RegionID: reverseMapTestRegion, X: 812, Y: 30, Z: 1204})}
	c.MissionInventory[len(c.MissionInventory)-1].StackCount = 20
	return rt, c, clock
}

/*
================
reverseArrive

Finish the cast that runs.
================
*/
func reverseArrive(rt *Runtime, clock *fakeClock) {
	clock.Advance(time.Second)
	advanceAndDrainReturns(rt, clock.NowMs())
}

/*
================
wantReverseRefusal

The use is refused with the reuse notice and a line that names the wait,
and no scroll is spent.
================
*/
func wantReverseRefusal(t *testing.T, rt *Runtime, c *enterworld.Character, line string, tail ...byte) {
	t.Helper()
	row := &c.MissionInventory[len(c.MissionInventory)-1]
	before := row.StackCount
	out := useReverseScroll(rt, c, tail...)
	assertOpcodes(t, out.Frames, wire.OpItemUseResponse, chat.OpChatBroadcast)
	if !bytes.Equal(out.Frames[0].Payload, []byte{wire.ResultError, wire.ErrCodeItemReuseDelay}) {
		t.Fatalf("answer % X, want the reuse notice", out.Frames[0].Payload)
	}
	if want := chat.EncodeChatNotice(line); !bytes.Equal(out.Frames[1].Payload, want) {
		t.Fatalf("line %q, want %q", out.Frames[1].Payload, want)
	}
	if row.StackCount != before || c.NativeTeleportMode != 0 {
		t.Fatal("a refused use spent a scroll or started a cast")
	}
}

/*
================
wantReverseCast
================
*/
func wantReverseCast(t *testing.T, rt *Runtime, c *enterworld.Character, tail ...byte) {
	t.Helper()
	if out := useReverseScroll(rt, c, tail...); c.NativeTeleportMode != teleportModeBlocking {
		t.Fatalf("the cast did not start: %+v", out.Frames)
	}
}

/*
================
TestReverseLimitsOffKeepsTheNativeRule

Off: a use in battle starts, a second follows at once and no clock is saved.
================
*/
func TestReverseLimitsOffKeepsTheNativeRule(t *testing.T) {
	rt, c, clock := reverseLimitsFixture(t, false)
	c.BattleUntilMs = clock.NowMs() + 60_000
	for range 2 {
		wantReverseCast(t, rt, c, reverseMapTail(1)...)
		reverseArrive(rt, clock)
	}
	if len(c.ItemGroupCooldowns) != 0 {
		t.Fatalf("the native rule saved clocks %v", c.ItemGroupCooldowns)
	}
}

/*
================
TestReverseLimitsRefuseInBattle
================
*/
func TestReverseLimitsRefuseInBattle(t *testing.T) {
	rt, c, clock := reverseLimitsFixture(t, true)
	c.BattleUntilMs = clock.NowMs() + battleStateMs
	wantReverseRefusal(t, rt, c, "You cannot use a reverse return in battle. Try again in 0:20.", reverseReturnLastDeath)
	clock.Advance(battleStateMs * time.Millisecond)
	wantReverseCast(t, rt, c, reverseReturnLastDeath)
	// A hit during the cast does not cancel it.
	c.BattleUntilMs = clock.NowMs() + battleStateMs
	reverseArrive(rt, clock)
	if c.NativeTeleportMode != 0 || c.ItemGroupCooldowns[domain.ReverseReturnCooldownGroup] == 0 {
		t.Fatal("a hit during the cast kept the player from arriving")
	}
}

/*
================
TestReverseLimitsTimeTheNextUse

An ordinary arrival waits 30 seconds; a map arrival waits ten minutes for
the map and still 30 seconds for the rest.
================
*/
func TestReverseLimitsTimeTheNextUse(t *testing.T) {
	rt, c, clock := reverseLimitsFixture(t, true)
	wantReverseCast(t, rt, c, reverseMapTail(1)...)
	reverseArrive(rt, clock)
	wantReverseRefusal(t, rt, c, "You can use a reverse return again in 0:30.", reverseReturnLastDeath)
	wantReverseRefusal(t, rt, c, "You can go to a map location again in 10:00.", reverseMapTail(1)...)
	clock.Advance(reverseReuseMs * time.Millisecond)
	wantReverseCast(t, rt, c, reverseReturnLastDeath)
	reverseArrive(rt, clock)
	if _, set := c.ItemGroupCooldowns[domain.ReverseMapCooldownGroup]; !set {
		t.Fatal("the map wait was lost")
	}
	clock.Advance((reverseMapReuseMs - reverseReuseMs) * time.Millisecond)
	wantReverseCast(t, rt, c, reverseMapTail(1)...)
}

/*
================
TestReverseLimitsNameTheLongestWait

A fight after a map jump: each destination names the wait that really ends
last, so the use works once the named time is over.
================
*/
func TestReverseLimitsNameTheLongestWait(t *testing.T) {
	rt, c, clock := reverseLimitsFixture(t, true)
	wantReverseCast(t, rt, c, reverseMapTail(1)...)
	reverseArrive(rt, clock)
	c.BattleUntilMs = clock.NowMs() + battleStateMs
	wantReverseRefusal(t, rt, c, "You can use a reverse return again in 0:30.", reverseReturnLastDeath)
	wantReverseRefusal(t, rt, c, "You can go to a map location again in 10:00.", reverseMapTail(1)...)
	// The fight goes on past the 30 seconds.
	clock.Advance(25 * time.Second)
	c.BattleUntilMs = clock.NowMs() + battleStateMs
	wantReverseRefusal(t, rt, c, "You cannot use a reverse return in battle. Try again in 0:20.", reverseReturnLastDeath)
	wantReverseRefusal(t, rt, c, "You can go to a map location again in 9:35.", reverseMapTail(1)...)
	clock.Advance(battleStateMs * time.Millisecond)
	wantReverseCast(t, rt, c, reverseReturnLastDeath)
}

/*
================
TestReverseLimitsStartOnlyOnArrival

A cancelled cast, a death during it and an arrival the server undoes start
no wait; the undone one also keeps the clocks that were there.
================
*/
func TestReverseLimitsStartOnlyOnArrival(t *testing.T) {
	const earlier = int64(7)
	for name, spoil := range map[string]func(rt *Runtime, c *enterworld.Character){
		"cancel": func(rt *Runtime, c *enterworld.Character) { rt.HandleReturnCancel(testDivision, c, nil) },
		"death": func(rt *Runtime, c *enterworld.Character) {
			rt.deps.Update(c, "test-death", func() bool { rt.cancelReturnOnDeathInDoor(testDivision, c); return true })
		},
		"undone": func(rt *Runtime, _ *enterworld.Character) {
			rt.deps = &failedWarpEntry{rt.deps.(*enterworld.Deps)}
		},
	} {
		t.Run(name, func(t *testing.T) {
			rt, c, clock := reverseLimitsFixture(t, true)
			c.ItemGroupCooldowns = map[uint32]int64{domain.ReverseReturnCooldownGroup: earlier, domain.ReverseMapCooldownGroup: earlier}
			wantReverseCast(t, rt, c, reverseMapTail(1)...)
			spoil(rt, c)
			reverseArrive(rt, clock)
			for group, until := range c.ItemGroupCooldowns {
				if until != earlier {
					t.Fatalf("group %#x runs until %d, want it untouched", group, until)
				}
			}
			if len(rt.reverseCounts.arrivals) != 0 {
				t.Fatal("a jump that never arrived was counted")
			}
		})
	}
}

/*
================
TestReverseLimitsEnrollIsFree

Saving a location is no travel: it works in battle and starts no wait.
================
*/
func TestReverseLimitsEnrollIsFree(t *testing.T) {
	rt, c, clock := reverseLimitsFixture(t, true)
	c.BattleUntilMs = clock.NowMs() + battleStateMs
	useReverseScroll(rt, c, reverseReturnEnrollChoice)
	if c.ReverseUserPoint == nil || len(c.ItemGroupCooldowns) != 0 {
		t.Fatalf("enroll saved %v and started %v", c.ReverseUserPoint, c.ItemGroupCooldowns)
	}
}

/*
================
TestReverseLimitsCoverTheDailyUse

The premium package's /Reverse Return shares the scroll's wait, says how
long it is and keeps its daily use when refused.
================
*/
func TestReverseLimitsCoverTheDailyUse(t *testing.T) {
	const pack, uses = 9001, 3
	rt, c, clock := reverseLimitsFixture(t, true)
	c.CompositeJobs = []domain.CompositeJob{{Kind: domain.CompositeUsedItemLimit, PackageRefObjID: pack, Target: 3800,
		TargetCodename: "ITEM_MALL_REVERSE_RETURN_SCROLL", Uses: uses, MaxUses: uses, PeriodSeconds: 86400,
		NextRefillUnixMs: testFarFutureMs, EndUnixMs: testFarFutureMs}}
	use := wire.NewWriter(9).U32(pack).U32(3800).U8(reverseReturnLastDeath).Payload()
	if out := rt.HandleCountJobUse(testDivision, c, use); out.Frames[0].Payload[0] != wire.ResultSuccess {
		t.Fatalf("daily use refused: % X", out.Frames[0].Payload)
	}
	reverseArrive(rt, clock)
	wantReverseRefusal(t, rt, c, "You can use a reverse return again in 0:30.", reverseReturnLastDeath)
	out := rt.HandleCountJobUse(testDivision, c, use)
	assertOpcodes(t, out.Frames, wire.OpCountJobAnswer, chat.OpChatBroadcast)
	if c.CompositeJobs[0].Uses != uses-1 {
		t.Fatalf("%d uses left, want the refused one kept", c.CompositeJobs[0].Uses)
	}
}

/*
================
TestReverseWaitTextNeverReadsZero
================
*/
func TestReverseWaitTextNeverReadsZero(t *testing.T) {
	for wait, want := range map[int64]string{1: "0:01", 1000: "0:01", 59_001: "1:00", 125_000: "2:05", 600_000: "10:00"} {
		if got := reverseWaitText(wait); got != want {
			t.Fatalf("%d ms reads %q, want %q", wait, got, want)
		}
	}
}

/*
================
TestReverseCountsNameNobody

One line an hour, by destination; a pair is two characters of one account
inside the window, never one character twice nor two accounts.
================
*/
func TestReverseCountsNameNobody(t *testing.T) {
	const start = int64(1_000_000)
	var counts reverseCounts
	first := &enterworld.Character{ID: 1, AccountID: "a"}
	second := &enterworld.Character{ID: 2, AccountID: "a"}
	other := &enterworld.Character{ID: 3, AccountID: "b"}
	if line := counts.take(start); line != "" {
		t.Fatalf("reported %q before an hour", line)
	}
	counts.note(first, 0, start)
	counts.note(first, reverseReturnLastRecall, start)
	counts.note(first, reverseReturnMapChoice, start)
	counts.note(first, reverseReturnMapChoice, start+1)
	counts.note(other, reverseReturnMapChoice, start+2)
	counts.note(second, reverseReturnMapChoice, start+3)
	counts.note(first, reverseReturnMapChoice, start+3+reverseSiblingWindowMs)
	want := "recall=1 death=0 party=0 saved=0 map=5 map_same_account=1"
	if line := counts.take(start + reverseReportEveryMs); line != want {
		t.Fatalf("line %q, want %q", line, want)
	}
	if line := counts.take(start + 2*reverseReportEveryMs); line != "" || len(counts.lastJump) != 0 {
		t.Fatalf("an empty hour reported %q and kept %d jumps", line, len(counts.lastJump))
	}
}
