/*
===========================================================================

jobstones_test.go - Shining Stones by job honor (SRO_JOB_EQUIPMENT)

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/platform/jobhonor"
)

/*
================
stoneTestRig

A character of a job and level with room in the bag, on a server with job
honor and job gear, whose draws come out at draw. Nobody is in the world.
================
*/
func stoneTestRig(t *testing.T, job, level uint8, draw int) (*Runtime, *enterworld.Character) {
	t.Helper()
	c := testCharacter()
	c.AccountID = "stone-account"
	c.Job = domain.CharacterJob{Type: job, Grade: level, Alias: "Alias"}
	items := testItems()
	for i, grade := range "ABCDE" {
		code := "ITEM_TRADE_MATERIAL_LIGHTSTONE_" + string(grade)
		items[code] = &enterworld.ItemRef{RefObjID: uint32(9300 + i), Codename: code, TypeIDs: [4]int64{3, 3, 11, 12}}
	}
	rt, _ := newTestRuntime(c, items)
	ledger, err := jobhonor.Open(t.TempDir(), func() time.Time { return stoneTestDay })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ledger.Close() })
	rt.JobHonor, rt.JobGear = ledger, true
	rt.jobStones.roll = func(int) int { return draw }
	return rt, c
}

// stoneTestCargo is whose goods the stolen haul is.
const stoneTestCargo = "Victim"

var stoneTestDay = time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)

/*
================
earnStones

Points kept by c in a job, and the stones owed for them. Returns the points.
================
*/
func earnStones(rt *Runtime, c *enterworld.Character, job uint8, points int) int {
	kept := rt.JobHonor.AwardJobHonor(c.AccountID, c.ID, int(job), points, stoneTestDay)
	rt.oweJobStones(jobStonesOf(testDivision, c, job, kept))
	return kept
}

/*
================
stonesOf

The Shining Stones in c's bag, by grade.
================
*/
func stonesOf(c *enterworld.Character) map[string]int64 {
	const prefix = "ITEM_TRADE_MATERIAL_LIGHTSTONE_"
	stones := map[string]int64{}
	for _, row := range c.MissionInventory {
		if len(row.Codename) == len(prefix)+1 && row.Codename[:len(prefix)] == prefix {
			stones[row.Codename[len(prefix):]] += row.StackCount
		}
	}
	return stones
}

/*
================
TestJobHonorPaysShiningStones

A stone for each hundred points kept, and the rest is the chance of one more.
The tick pays, and pays once, also a player who has left the world since.
================
*/
func TestJobHonorPaysShiningStones(t *testing.T) {
	for _, tc := range []struct {
		points, draw int
		want         int64
	}{{250, 49, 3}, {250, 50, 2}, {20, 19, 1}, {20, 20, 0}, {200, 0, 2}} {
		rt, c := stoneTestRig(t, domain.JobThief, 3, tc.draw)
		if kept := earnStones(rt, c, domain.JobThief, tc.points); kept != tc.points {
			t.Fatalf("kept %d of %d", kept, tc.points)
		}
		if got := stonesOf(c); len(got) != 0 {
			t.Fatalf("paid before the tick: %v", got)
		}
		rt.advanceJobStones()
		rt.advanceJobStones()
		if got := stonesOf(c)["B"]; got != tc.want {
			t.Fatalf("%d points at a draw of %d: %d stones, want %d", tc.points, tc.draw, got, tc.want)
		}
	}
}

/*
================
TestShiningStonesFollowTheHonorCap

Points over the account's day are not kept, so they pay nothing.
================
*/
func TestShiningStonesFollowTheHonorCap(t *testing.T) {
	rt, c := stoneTestRig(t, domain.JobHunter, 7, 99)
	for range 6 {
		earnStones(rt, c, domain.JobHunter, 250)
	}
	rt.advanceJobStones()
	if got := stonesOf(c)["E"]; got != 8 {
		t.Fatalf("a full day paid %d stones, want 8: two for each of its four runs", got)
	}
}

/*
================
TestWhoGetsNoShiningStones

A trader has no gear, the switch may be off, and a character who left the job
since then is not paid for it.
================
*/
func TestWhoGetsNoShiningStones(t *testing.T) {
	for name, change := range map[string]func(rt *Runtime, c *enterworld.Character) uint8{
		"trader": func(_ *Runtime, c *enterworld.Character) uint8 {
			c.Job.Type = domain.JobTrader
			return domain.JobTrader
		},
		"switch off": func(rt *Runtime, _ *enterworld.Character) uint8 { rt.JobGear = false; return domain.JobThief },
		"other job":  func(_ *Runtime, c *enterworld.Character) uint8 { c.Job.Type = domain.JobHunter; return domain.JobThief },
		"AI thief":   func(_ *Runtime, c *enterworld.Character) uint8 { c.RuntimeOnly = true; return domain.JobThief },
	} {
		rt, c := stoneTestRig(t, domain.JobThief, 3, 0)
		job := change(rt, c)
		if kept := earnStones(rt, c, job, 200); kept != 200 {
			t.Fatalf("%s: kept %d", name, kept)
		}
		rt.advanceJobStones()
		if got := stonesOf(c); len(got) != 0 {
			t.Fatalf("%s: paid %v", name, got)
		}
	}
}

/*
================
TestStonesReachTheirEarnerAlone

A character's id is its own only within a division, and its record may have
gone to another account.
================
*/
func TestStonesReachTheirEarnerAlone(t *testing.T) {
	const earlierDivision = "a-division"
	rt, c := stoneTestRig(t, domain.JobThief, 3, 0)
	twin := testCharacter()
	twin.ID, twin.AccountID, twin.Job = c.ID, "twin-account", domain.CharacterJob{Type: domain.JobThief, Grade: 7, Alias: "Twin"}
	fixtureCharacters(rt.deps.(*enterworld.Deps).Characters)[earlierDivision] = []*enterworld.Character{twin}
	earnStones(rt, c, domain.JobThief, 100)
	rt.advanceJobStones()
	if own, other := stonesOf(c), stonesOf(twin); own["B"] != 1 || len(other) != 0 {
		t.Fatalf("the earner has %v, its twin %v", own, other)
	}
	earnStones(rt, c, domain.JobThief, 100)
	c.AccountID = "next-account"
	rt.advanceJobStones()
	if own := stonesOf(c); own["B"] != 1 {
		t.Fatalf("another account was paid: %v", own)
	}
}

/*
================
owedStones

The one payment waiting in rt, checked against the points the ledger kept.
================
*/
func owedStones(t *testing.T, rt *Runtime, c *enterworld.Character, job uint8) {
	t.Helper()
	kept := rt.JobHonor.(*jobhonor.Service).Used(c.AccountID)
	due := rt.jobStones.take()
	if want := jobStonesOf(testDivision, c, job, kept); kept <= 0 || len(due) != 1 || due[0] != want {
		t.Fatalf("kept %d points and owes %+v, want %+v", kept, due, want)
	}
}

/*
================
haulRig

A thief with trade goods on the transport, worth points at the den, stolen by
its own kill.
================
*/
func haulRig(t *testing.T) (*Runtime, *enterworld.Character) {
	t.Helper()
	const goodsRef = 2151
	rt, c := traderFixture(t, true)
	c.AccountID = "thief-account"
	deps := rt.deps.(*enterworld.Deps)
	deps.UpdateTrade = func(_ []*enterworld.Character, _ string, update func(*domain.TradeRewardPool) bool) bool {
		return update(&domain.TradeRewardPool{})
	}
	ref := rt.deps.ItemReferences().(cosTestItemSource).staticItemSource["ITEM_ETC_TRADE_WC_01"]
	ref.NativeFields = enterworld.NewNativeFields(map[string]float64{"price": 833340, "sellPrice": 50, "maxStack": 40, "canSell": 1})
	c.ActiveCOS.Container.Rows = []domain.InventoryRow{{Slot: 0, RefObjID: goodsRef, Codename: ref.Codename,
		TypeFlags: ref.TypeFlags(), StackCount: 3, VarianceBits: "0", TradeOwner: stoneTestCargo}}
	rt.JobHonor, rt.JobGear = honorRuntime(t, rt.Now()).JobHonor, true
	return rt, c
}

/*
================
TestEveryWayToJobHonorOwesStones

A thief's sale, a hired AI Thief's haul, a guard's escort and a job kill.
================
*/
func TestEveryWayToJobHonorOwesStones(t *testing.T) {
	t.Run("sale", func(t *testing.T) {
		rt, c := haulRig(t)
		rt.openCargoRun(c, hireTestVictim, c.AccountID, stoneTestCargo, stoneTestCargo, rt.Now())
		trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeCosShopSell, CosGID: c.ActiveCOS.GID, NpcGID: 17, SourceSlot: 0, Quantity: 3})
		owedStones(t, rt, c, domain.JobThief)
	})
	t.Run("hired haul", func(t *testing.T) {
		rt, thief := haulRig(t)
		thief.RuntimeOnly, thief.AccountID = true, ""
		hirer := honorDressed(hireTestHirerID+1, hireTestAccount, domain.JobThief)
		hirer.Name = "Hirer"
		roster := fixtureCharacters(rt.deps.(*enterworld.Deps).Characters)
		roster[testDivision] = append(roster[testDivision], hirer)
		rt.openStealRun(thief, hireTestVictim, honorAccount(thief), stoneTestCargo, rt.Now())
		rt.ScoreHiredThiefSale(testDivision, thief.Name, hirer.Name, rt.NpcRoster[0].Codename)
		owedStones(t, rt, hirer, domain.JobThief)
	})
	t.Run("escort", func(t *testing.T) {
		rt := honorRuntime(t, stoneTestDay)
		rt.JobGear = true
		trader := honorDressed(1, "trader-account", domain.JobTrader)
		thief := honorDressed(2, "thief-account", domain.JobThief)
		hunter := honorDressed(3, "hunter-account", domain.JobHunter)
		rt.noteHonorCaravanAttack(thief, trader, 1)
		rt.noteHonorEscortDamage(hunter, thief, 100*honorHunterDamagePerPoint, 1)
		rt.payHonorEscorts(testDivision, trader, false, stoneTestDay)
		owedStones(t, rt, hunter, domain.JobHunter)
	})
	t.Run("kill", func(t *testing.T) {
		rt, _, hunter, thief := newPvpPair(t)
		hunter.AccountID, thief.AccountID = "hunter-account", "thief-account"
		dressForJob(rt, hunter, 9301, "HUNTER_SUIT", int64(domain.JobHunter))
		dressForJob(rt, thief, 9302, "THIEF_SUIT", int64(domain.JobThief))
		rt.JobHonor, rt.JobGear = honorRuntime(t, stoneTestDay).JobHonor, true
		rt.Now = func() time.Time { return stoneTestDay }
		rt.JobHonor.AwardJobHonor(thief.AccountID, thief.ID, int(domain.JobThief), 10, stoneTestDay)
		rt.payPlayerKillInDoor(testDivision, hunter, thief, rt.classifyPlayerKill(testDivision, hunter, thief), 1)
		owedStones(t, rt, hunter, domain.JobHunter)
	})
}
