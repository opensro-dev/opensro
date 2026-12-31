/*
===========================================================================

jobwar_goods_test.go - the Job War's marked goods through the native rules

Port-only, not native (SRO_JOB_WAR). The spec's goods table
(JOB_WAR.md "Goods marker"): the marker holds through drop, pickup,
merge, cargo moves, the storage refusals, the scatter and the logout
drop; the Thief Town sale keeps its native credit and tells the event,
a sale elsewhere never does.

===========================================================================
*/
package action

import (
	"encoding/binary"
	"reflect"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// jobWarTestRun and jobWarOtherRun are two runs' ids.
	jobWarTestRun  = "20261124-2000-donwhang-hotan"
	jobWarOtherRun = "20261125-2000-donwhang-hotan"
	// jobWarTestGoods is the fixtures' trade good (traderFixture's ref).
	jobWarTestGoods = "ITEM_ETC_TRADE_WC_01"
	// jobWarTestGoodsID is its reference id.
	jobWarTestGoodsID = 2151
)

/*
================
fakeJobWarSold

One GoodsSold call as the fake hooks saw it.
================
*/
type fakeJobWarSold struct {
	charID int64
	runID  string
	micro  int64
}

/*
================
fakeJobWarPaid

One Paid call as the fake hooks saw it.
================
*/
type fakeJobWarPaid struct {
	key  string
	gold int64
}

/*
================
fakeJobWarHooks

JobWarHooks recording every call. pending is what Pending returns, less
the rows Paid has marked; paidErr fails every Paid (a crash before the
ledger write); goldLeft is GoldLeft's answer.
================
*/
type fakeJobWarHooks struct {
	sold     []fakeJobWarSold
	kills    []jobWarKill
	pending  []jobwar.Payout
	paid     []fakeJobWarPaid
	paidErr  error
	goldLeft int64
}

/*
================
newFakeJobWarHooks
================
*/
func newFakeJobWarHooks() *fakeJobWarHooks {
	return &fakeJobWarHooks{goldLeft: jobWarNoGoldCap}
}

/*
================
fakeJobWarHooks.GoodsSold
================
*/
func (f *fakeJobWarHooks) GoodsSold(c *enterworld.Character, runID string, micro int64, _ time.Time) []wire.Frame {
	f.sold = append(f.sold, fakeJobWarSold{charID: c.ID, runID: runID, micro: micro})
	return nil
}

/*
================
fakeJobWarHooks.JobKill
================
*/
func (f *fakeJobWarHooks) JobKill(killer, victim *enterworld.Character, victimAt simulation.Spawn, _ time.Time) []RecipientFrames {
	f.kills = append(f.kills, jobWarKill{killer: killer, victim: victim, at: victimAt})
	return nil
}

/*
================
fakeJobWarHooks.Pending
================
*/
func (f *fakeJobWarHooks) Pending(c *enterworld.Character) []jobwar.Payout {
	var out []jobwar.Payout
	for _, p := range f.pending {
		marked := false
		for _, paid := range f.paid {
			marked = marked || paid.key == jobwar.PayoutKey(p)
		}
		if !marked && p.Account == c.AccountID {
			out = append(out, p)
		}
	}
	return out
}

/*
================
fakeJobWarHooks.Paid
================
*/
func (f *fakeJobWarHooks) Paid(p jobwar.Payout, goldCredited int64, _ time.Time) error {
	if f.paidErr != nil {
		return f.paidErr
	}
	f.paid = append(f.paid, fakeJobWarPaid{key: jobwar.PayoutKey(p), gold: goldCredited})
	return nil
}

/*
================
fakeJobWarHooks.GoldLeft
================
*/
func (f *fakeJobWarHooks) GoldLeft(string, time.Time) int64 {
	return f.goldLeft
}

/*
================
markedCargo

One cargo row of the fixtures' trade good owned by owner.
================
*/
func markedCargo(slot, qty int64, owner string) domain.InventoryRow {
	return domain.InventoryRow{Slot: slot, RefObjID: jobWarTestGoodsID, Codename: jobWarTestGoods,
		TypeFlags: wire.PackTypeFlags(3, 3, 8, 1), StackCount: qty, VarianceBits: "0", TradeOwner: owner}
}

/*
================
jobWarThief

traderFixture's thief, its bag goods moved into its transport as one
stack owned by owner, with the fake hooks installed.
================
*/
func jobWarThief(t *testing.T, owner string) (*Runtime, *enterworld.Character, *fakeJobWarHooks) {
	t.Helper()
	rt, c := traderFixture(t, true)
	c.MissionInventory = c.MissionInventory[:1]
	c.ActiveCOS.Container.Rows = []domain.InventoryRow{markedCargo(0, 3, owner)}
	source := rt.deps.ItemReferences().(cosTestItemSource)
	if _, err := enterworld.BuildCOSRecord(c.ActiveCOS, source.characters[c.ActiveCOS.Codename], source); err != nil {
		t.Fatal(err)
	}
	hooks := newFakeJobWarHooks()
	rt.JobWar = hooks
	return rt, c, hooks
}

/*
================
cargoOwners

The transport's rows as (owner, quantity) pairs, slot order.
================
*/
func cargoOwners(c *enterworld.Character) map[string]int64 {
	out := map[string]int64{}
	for _, row := range c.ActiveCOS.Container.Rows {
		out[row.TradeOwner] += row.StackCount
	}
	return out
}

/*
================
TestJobWarGoodsDropMarked

The shed goods land beside the Behemoth as one heap of the run's
marked trade goods, lost to no one; an item that is not a trade good
drops nothing.
================
*/
func TestJobWarGoodsDropMarked(t *testing.T) {
	rt, clock, _, mob := newCombatTestRuntimeMonsterTuned(t, 100000, 1, 0, nil)
	goods := &enterworld.ItemRef{RefObjID: jobWarTestGoodsID, Codename: jobWarTestGoods, TypeIDs: [4]int64{3, 3, 8, 1}}
	refs, ok := rt.deps.ItemReferences().(staticItemSource)
	if !ok {
		t.Fatal("fixture: item references are not a static source")
	}
	refs[goods.Codename] = goods
	at := simulation.Spawn{RegionID: mob.Spawn.RegionID, X: mob.Spawn.X, Y: mob.Spawn.Y, Z: mob.Spawn.Z}
	if frames := rt.JobWarDropGoods(testDivision, mob.Gid, at, []string{"SWORD_NOT_GOODS"}, 5, jobWarTestRun, clock.NowMs()); frames != nil {
		t.Fatal("a non-goods item dropped", frames)
	}
	if frames := rt.JobWarDropGoods(testDivision, mob.Gid, at, []string{goods.Codename}, 5, jobWarTestRun, clock.NowMs()); len(frames) == 0 {
		t.Fatal("no drop frames")
	}
	heaps := rt.Ground.AllInPopulation(testDivision, grounditem.Population{})
	if len(heaps) != 1 || heaps[0].Codename != goods.Codename || heaps[0].StackCount != 5 ||
		heaps[0].TradeOwner != jobwar.Marker(jobWarTestRun) || heaps[0].LostTo != "" || !inventory.IsTradeGoods(heaps[0].TypeFlags) {
		t.Fatalf("ground %+v", heaps)
	}
}

/*
================
TestJobWarGoodsPickupRules

The native goods pickup on a marked heap: a thief with a transport out
loads it, marker kept; a trader is refused (not its alias), a hunter is
refused.
================
*/
func TestJobWarGoodsPickupRules(t *testing.T) {
	marker := jobwar.Marker(jobWarTestRun)
	for _, tc := range []struct {
		name string
		job  uint8
		code uint8
	}{
		{"thief loads", domain.JobThief, 0},
		{"trader refused", domain.JobTrader, tradePickupErrNotBuyer},
		{"hunter refused", domain.JobHunter, tradePickupErrNotBuyer},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt, c := traderFixture(t, tc.job == domain.JobThief)
			c.MissionInventory[0].TypeFlags = wire.PackTypeFlags(3, 1, 7, tc.job)
			out, heap := pickTradeGoods(t, rt, c, marker)
			_, left := rt.Ground.Get(testDivision, heap.Gid)
			if tc.code == 0 {
				rows := c.ActiveCOS.Container.Rows
				if left || len(rows) != 1 || rows[0].TradeOwner != marker {
					t.Fatalf("heap left %v, cargo %+v", left, rows)
				}
				return
			}
			if want := pickupRefusal(tc.code).Frames; !reflect.DeepEqual(out.Frames, want) || !left {
				t.Fatalf("frames %+v (heap left %v), want refusal %#x", out.Frames, left, tc.code)
			}
		})
	}
}

/*
================
TestJobWarGoodsMergeOnlySameRun

A marked heap merges into the same run's stack; native goods and
another run's goods take their own slots.
================
*/
func TestJobWarGoodsMergeOnlySameRun(t *testing.T) {
	marker, other := jobwar.Marker(jobWarTestRun), jobwar.Marker(jobWarOtherRun)
	rt, c, _ := jobWarThief(t, marker)
	for _, owner := range []string{marker, "Other", other} {
		pickTradeGoods(t, rt, c, owner)
	}
	want := map[string]int64{marker: 8, "Other": 5, other: 5}
	if got := cargoOwners(c); len(c.ActiveCOS.Container.Rows) != 3 || !reflect.DeepEqual(got, want) {
		t.Fatalf("cargo %+v, want %v in three stacks", c.ActiveCOS.Container.Rows, want)
	}
}

/*
================
TestJobWarGoodsCargoSplitKeepsMarker

A split inside the transport keeps the marker on both parts, and
moving the part back merges it again.
================
*/
func TestJobWarGoodsCargoSplitKeepsMarker(t *testing.T) {
	marker := jobwar.Marker(jobWarTestRun)
	rt, c, _ := jobWarThief(t, marker)
	move := func(from, to uint8, qty uint16) {
		t.Helper()
		p, err := wire.ItemMoveRequest{MovementType: wire.MoveTypeCosInventory, CosGID: c.ActiveCOS.GID,
			SourceSlot: from, DestSlot: to, Quantity: qty}.Encode()
		if err != nil {
			t.Fatal(err)
		}
		if out := rt.HandleItemMove(testDivision, c, p); len(out.Frames) == 0 || out.Frames[0].Payload[0] != 1 {
			t.Fatalf("move %d->%d refused: %+v", from, to, out)
		}
	}
	move(0, 1, 1)
	rows := c.ActiveCOS.Container.Rows
	if len(rows) != 2 || rows[0].TradeOwner != marker || rows[1].TradeOwner != marker || rows[0].StackCount+rows[1].StackCount != 3 {
		t.Fatalf("split cargo %+v", rows)
	}
	move(1, 0, 1)
	if rows = c.ActiveCOS.Container.Rows; len(rows) != 1 || rows[0].TradeOwner != marker || rows[0].StackCount != 3 {
		t.Fatalf("merged cargo %+v", rows)
	}
}

/*
================
TestJobWarGoodsStorageRefusedNatively

Marked goods cannot leave the transport for the bag, as no trade good
can (#3144): the cargo and the bag stay as they were.
================
*/
func TestJobWarGoodsStorageRefusedNatively(t *testing.T) {
	rt, c, _ := jobWarThief(t, jobwar.Marker(jobWarTestRun))
	before := c.Snapshot()
	p, err := wire.ItemMoveRequest{MovementType: wire.MoveTypeCosToPlayer, CosGID: c.ActiveCOS.GID, SourceSlot: 0, DestSlot: 13}.Encode()
	if err != nil {
		t.Fatal(err)
	}
	if out := rt.HandleItemMove(testDivision, c, p); len(out.Frames) == 0 || out.Frames[0].Payload[0] == 1 {
		t.Fatalf("the transfer was admitted: %+v", out)
	}
	if !reflect.DeepEqual(before.ActiveCOS.Container.Rows, c.ActiveCOS.Container.Rows) || !reflect.DeepEqual(before.MissionInventory, c.MissionInventory) {
		t.Fatal("the refused transfer moved the goods")
	}
}

/*
================
jobWarGoodsRef

The fixtures' trade good reference (traderFixture's row).
================
*/
func jobWarGoodsRef() *enterworld.ItemRef {
	return &enterworld.ItemRef{RefObjID: jobWarTestGoodsID, Codename: jobWarTestGoods, TypeIDs: [4]int64{3, 3, 8, 1},
		NativeFields: enterworld.NewNativeFields(map[string]float64{"price": 101, "sellPrice": 50, "maxStack": 40, "canSell": 1})}
}

/*
================
markedCargoRuntime

newCargoTestRuntime (the cargo drop on) with its transport carrying
marked goods instead of potions, and the fake hooks installed.
================
*/
func markedCargoRuntime(t *testing.T, mounted bool) (*Runtime, *enterworld.Character, *fakeJobWarHooks) {
	t.Helper()
	_, field := regionsByCombat(t)
	rt, c := newCargoTestRuntime(t, true, field, cosBandTransport, mounted)
	rt.deps.ItemReferences().(cosTestItemSource).staticItemSource[jobWarTestGoods] = jobWarGoodsRef()
	c.ActiveCOS.Container.Rows = []domain.InventoryRow{markedCargo(0, cargoTestUnits, jobwar.Marker(jobWarTestRun))}
	hooks := newFakeJobWarHooks()
	rt.JobWar = hooks
	return rt, c, hooks
}

/*
================
markedHeap

The one heap on the ground, which must carry the run's marker.
================
*/
func markedHeap(t *testing.T, rt *Runtime) grounditem.Item {
	t.Helper()
	ground := rt.Ground.All(testDivision)
	if len(ground) != 1 || ground[0].TradeOwner != jobwar.Marker(jobWarTestRun) || ground[0].StackCount != cargoTestUnits {
		t.Fatalf("ground %+v, want one marked heap", ground)
	}
	return ground[0]
}

/*
================
TestJobWarGoodsScatterKeepsMarker

A ridden transport dies with its rider: the cargo scatters with its
marker (unsold, it earns nothing; the event is told nothing), and a
thief with a transport out picks the heap up again, marker kept.
================
*/
func TestJobWarGoodsScatterKeepsMarker(t *testing.T) {
	rt, c, hooks := markedCargoRuntime(t, true)
	killRider(rt, c)
	heap := markedHeap(t, rt)
	if len(hooks.sold) != 0 {
		t.Fatalf("a lost cargo reached the event: %+v", hooks.sold)
	}
	// The rider comes back as a thief with a fresh transport.
	c.CurrentHP = testInt64(100)
	equipCombatTestPet(t, rt, c, cosBandTransport)
	c.ActiveCOS.Container = &domain.COSContainer{Capacity: 4}
	rt.deps.ItemReferences().(cosTestItemSource).staticItemSource[jobWarTestGoods] = jobWarGoodsRef()
	dressJobSuit(t, rt, c, domain.JobThief)
	rt.grantPickup(testDivision, simulation.WorldKey(testDivision, c.Name), c, c.Snapshot(), heap, rt.handlerDoors())
	if got := cargoOwners(c); !reflect.DeepEqual(got, map[string]int64{jobwar.Marker(jobWarTestRun): cargoTestUnits}) {
		t.Fatalf("picked cargo %+v", c.ActiveCOS.Container.Rows)
	}
}

/*
================
TestJobWarGoodsLogoutDropKeepsMarker

A field logout drops the transport's marked cargo with its marker, and
so does a dismiss of the parked transport; neither tells the event
anything (only a sale earns).
================
*/
func TestJobWarGoodsLogoutDropKeepsMarker(t *testing.T) {
	rt, c, hooks := markedCargoRuntime(t, false)
	rt.DropDisconnectedCargo(testDivision, c.Name, 1, errFieldDisconnect)
	markedHeap(t, rt)
	if len(hooks.sold) != 0 {
		t.Fatalf("logout: the event was told %+v", hooks.sold)
	}

	rt, c, hooks = markedCargoRuntime(t, false)
	gid := make([]byte, 4)
	binary.LittleEndian.PutUint32(gid, c.ActiveCOS.GID)
	if out := rt.HandleCosTerminate(testDivision, c, gid); c.ActiveCOS != nil {
		t.Fatalf("the dismiss was refused: %+v", out)
	}
	markedHeap(t, rt)
	if len(hooks.sold) != 0 {
		t.Fatalf("dismiss: the event was told %+v", hooks.sold)
	}
}

/*
================
jobWarSale

One thief's sale of its whole marked stack (3 units, the fixture's
quote) at npcFlags, with the event on or off; returns the seller, the
pool and the hooks' record.
================
*/
func jobWarSaleRun(t *testing.T, owner string, on bool, npcFlags uint32) (*enterworld.Character, domain.TradeRewardPool, *fakeJobWarHooks, OpResult) {
	t.Helper()
	rt, c, hooks := jobWarThief(t, owner)
	if !on {
		rt.JobWar = nil
	}
	rt.NpcRoster[0].TalkFlags = npcFlags
	pool := domain.TradeRewardPool{}
	rt.deps.(*enterworld.Deps).UpdateTrade = func(_ []*enterworld.Character, _ string, update func(*domain.TradeRewardPool) bool) bool {
		return update(&pool)
	}
	out := trade(t, rt, c, wire.ItemMoveRequest{MovementType: wire.MoveTypeCosShopSell, CosGID: c.ActiveCOS.GID, NpcGID: 17, SourceSlot: 0, Quantity: 2})
	return c, pool, hooks, out
}

// thiefTownFlags is the fixture merchant's Thief Town talk flags.
const thiefTownFlags = simulation.NpcTalkFlagSpecialTrade | simulation.NpcTalkFlagThiefBuy

/*
================
TestJobWarSaleNativeCreditUnchanged

A Thief Town sale of marked goods pays the native credit, job EXP and
pool share - the same as the same sale of native goods, event on or
off - and, with the event on, tells it the run and the micro-stars of
the two units sold: 2 x 101 gold over the reference load (101 stacks of
40 at 101), times five stars.
================
*/
func TestJobWarSaleNativeCreditUnchanged(t *testing.T) {
	marker := jobwar.Marker(jobWarTestRun)
	native, nativePool, _, _ := jobWarSaleRun(t, "Victim", true, thiefTownFlags)
	if goldOf(native) <= 5000 || native.Job.Exp == 0 || nativePool.Thieves == 0 {
		t.Fatalf("the native sale paid nothing: gold %d exp %d pool %+v", goldOf(native), native.Job.Exp, nativePool)
	}
	for _, on := range []bool{false, true} {
		c, pool, hooks, out := jobWarSaleRun(t, marker, on, thiefTownFlags)
		if goldOf(c) != goldOf(native) || c.Job.Exp != native.Job.Exp || pool != nativePool {
			t.Fatalf("on=%v: gold %d exp %d pool %+v, native %d %d %+v (%+v)", on, goldOf(c), c.Job.Exp, pool,
				goldOf(native), native.Job.Exp, nativePool, out)
		}
		if !on {
			continue
		}
		if len(hooks.sold) != 1 {
			t.Fatalf("sale hook calls %+v, want one", hooks.sold)
		}
		got := hooks.sold[0]
		want := int64(2*101) * jobWarStarsFull * jobwar.MicroStarsPerStar / (mallTierReferenceSlots * 101 * 40)
		if got.charID != c.ID || got.runID != jobWarTestRun || got.micro != want || want == 0 {
			t.Fatalf("sale hook %+v, want %d micro-stars", got, want)
		}
	}
}

/*
================
TestJobWarSaleElsewhereNoBonus

Marked goods offered anywhere but Thief Town answer as native goods
do, and the event is never told.
================
*/
func TestJobWarSaleElsewhereNoBonus(t *testing.T) {
	native, nativePool, _, nativeOut := jobWarSaleRun(t, "Victim", true, simulation.NpcTalkFlagSpecialTrade)
	c, pool, hooks, out := jobWarSaleRun(t, jobwar.Marker(jobWarTestRun), true, simulation.NpcTalkFlagSpecialTrade)
	if len(hooks.sold) != 0 {
		t.Fatalf("a sale elsewhere reached the event: %+v", hooks.sold)
	}
	if goldOf(c) != goldOf(native) || pool != nativePool || !reflect.DeepEqual(out.Frames, nativeOut.Frames) {
		t.Fatalf("elsewhere: gold %d pool %+v frames %+v, native %d %+v %+v", goldOf(c), pool, out.Frames,
			goldOf(native), nativePool, nativeOut.Frames)
	}
}

/*
================
TestJobWarSaleStarsIgnoreTheTransport

A sale's stars read only the goods sold: the same quantity is worth the
same micro-stars whatever else the transport holds (ordinary goods,
another run's), a full reference load (101 stacks of 40) is five stars,
and two sales of one unit never add up to more than one sale of two.
An unmarked sale or one away from Thief Town captures nothing.
================
*/
func TestJobWarSaleStarsIgnoreTheTransport(t *testing.T) {
	marker := jobwar.Marker(jobWarTestRun)
	rt, c, _ := jobWarThief(t, marker)
	flags := wire.PackTypeFlags(3, 3, 8, 1)
	alone := rt.jobWarSaleInDoor(rt.NpcRoster[0], marker, jobWarTestGoods, flags, 2)
	c.ActiveCOS.Container.Rows = append(c.ActiveCOS.Container.Rows, markedCargo(1, 40, "Other"),
		markedCargo(2, 40, jobwar.Marker(jobWarOtherRun)))
	mixed := rt.jobWarSaleInDoor(rt.NpcRoster[0], marker, jobWarTestGoods, flags, 2)
	if alone.runID != jobWarTestRun || alone.micro == 0 || mixed != alone {
		t.Fatalf("alone %+v, beside other cargo %+v: the stars must read the sold goods only", alone, mixed)
	}
	if full := rt.jobWarSaleMicroStars(jobWarTestGoods, flags, mallTierReferenceSlots*40); full != jobWarStarsFull*jobwar.MicroStarsPerStar {
		t.Fatalf("a full reference load is %d micro-stars, want five stars", full)
	}
	one := rt.jobWarSaleMicroStars(jobWarTestGoods, flags, 1)
	if 2*one > alone.micro {
		t.Fatalf("two sales of one (%d each) outweigh one sale of two (%d)", one, alone.micro)
	}
	if plain := rt.jobWarSaleInDoor(rt.NpcRoster[0], "Victim", jobWarTestGoods, flags, 2); plain != (jobWarSale{}) {
		t.Fatalf("an unmarked sale captured %+v", plain)
	}
	elsewhere := rt.NpcRoster[0]
	elsewhere.TalkFlags = simulation.NpcTalkFlagSpecialTrade
	if away := rt.jobWarSaleInDoor(elsewhere, marker, jobWarTestGoods, flags, 2); away != (jobWarSale{}) {
		t.Fatalf("a sale away from Thief Town captured %+v", away)
	}
}
