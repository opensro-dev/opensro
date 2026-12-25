/*
===========================================================================

caravan_test.go - a loaded transport draws bandits on a battlefield

Drives the caravan owner through the runtime: registration by summoning a
transport with goods, the native timer, the town refusal, and thief
bandits around the vehicle once it stands in a battlefield region.

===========================================================================
*/
package action

import (
	"errors"
	"fmt"
	"math"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/caravan"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/platform/jobhonor"
)

// caravanBattlefield is a CHINA battlefield region (23196) of zone 0.
const caravanBattlefield = uint16(23196)

/*
================
caravanFixture

The combat fixture with thief references in its catalog, the COS item
source and a trader whose transport carries Chinese goods.
================
*/
func caravanFixture(t *testing.T) (*Runtime, *fakeClock, *enterworld.Character) {
	t.Helper()
	rt, clock, c, target := newCombatTestRuntime(t, 100)
	refs := map[uint32]monster.MonsterRef{target.Ref.RefObjID: target.Ref}
	for level := uint8(1); level <= 99; level++ {
		for family, prefix := range []string{"MOB_THIEF", "MOB_EU_THIEF", "MOB_HUNTER", "MOB_EU_HUNTER"} {
			id := 40000 + uint32(family)*100 + uint32(level)
			refs[id] = monster.MonsterRef{RefObjID: id, Codename: fmt.Sprintf("%s_NPC_%04d", prefix, level),
				TidWord: 0x00c6, TypeID4: uint8(2 + family/2), Level: level, MaxHP: 200,
				BodyRadius: 5, WalkSpeed: 16, RunSpeed: 50}
		}
	}
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(refs, []monster.NestRow{{
		SpawnPoint: target.Spawn, RetailEvidence: true, MaxCount: 1,
	}}))
	rt.Monsters.SetTimeSource(clock.Now)
	rt.Monsters.StartDivision(testDivision)
	rt.Monsters.AdvancePopulation(rt.Monsters.CurrentTimeMillis())
	deps := rt.deps.(*enterworld.Deps)
	deps.Items = testCosSource(deps.Items.(staticItemSource))
	// Level 20 is the cargo floor; a basis of 2784 prices the death EXP at 3480.
	levels := testCombatRewardLevels()
	levels.gold = map[int64]int64{20: 2784}
	deps.Levels = levels
	rt.CaravanRoll = func() (uint32, error) { return 50, nil }
	c.Job.Type = domain.JobTrader
	gid, _ := enterworld.CosObjectIDForCharacter(c)
	c.ActiveCOS = &enterworld.CharacterCOS{GID: gid, RefObjID: 3914, Codename: "COS_T_DHORSE3", CurrentHP: 100,
		Summoned: true, Mounted: true, Container: &domain.COSContainer{Capacity: 40, Rows: []domain.InventoryRow{{
			Slot: 0, RefObjID: 9001, Codename: "ITEM_ETC_TRADE_CH_01",
			TypeFlags: wire.PackTypeFlags(3, 3, 8, 2), StackCount: 20,
		}}}}
	rt.BindPetSession(testDivision, c, 1)
	if err := rt.admitPopulationSession(testDivision, c.Name, 1); err != nil {
		t.Fatal(err)
	}
	return rt, clock, c
}

/*
================
TestCaravanUsesTraderContinentAndJobFamily

The native bandit spawn passes the trader to the continent-zone lookup, while placing each bandit around the
vehicle. Both imported tactics families must reach the population owner.
================
*/
func TestCaravanUsesTraderContinentAndJobFamily(t *testing.T) {
	for _, job := range []uint8{domain.JobTrader, domain.JobThief, domain.JobHunter} {
		for _, western := range []bool{false, true} {
			rt, clock, c := caravanFixture(t)
			c.Job.Type = job
			vehicle := simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960}
			player := vehicle
			prefix := "MOB_"
			if western {
				player.RegionID = 24900
				prefix += "EU_"
			}
			flags := uint32(542)
			if job == domain.JobTrader {
				prefix += "THIEF_"
			} else {
				prefix += "HUNTER_"
				flags = 666
			}
			rideCaravanTo(rt, c, player)
			if err := rt.spawnCaravanBandits(testDivision, c, vehicle, clock.Now().UnixMilli()); err != nil {
				t.Fatal(err)
			}
			count := 0
			for _, actor := range rt.Monsters.InstancesInRegions(testDivision, []uint16{vehicle.RegionID}) {
				if !actor.ThiefMonster() && !actor.HunterMonster() {
					continue
				}
				count++
				if !strings.HasPrefix(actor.Ref.Codename, prefix) || actor.Nest.NativeTacticsFlags != flags {
					t.Fatalf("job %d west %v: wrong bandit %+v", job, western, actor)
				}
			}
			if count == 0 {
				t.Fatalf("job %d west %v spawned no bandits", job, western)
			}
		}
	}
}

/*
================
rideCaravanTo

The trader rides the transport, so the vehicle stands where the rider does.
================
*/
func rideCaravanTo(rt *Runtime, c *enterworld.Character, pose simulation.Spawn) {
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState {
		return simulation.SeedWorldState(c)
	}, func(w *simulation.WorldState) { w.Spawn = pose })
}

/*
================
caravanBandits
================
*/
func caravanBandits(rt *Runtime, region uint16) []monster.Instance {
	var bandits []monster.Instance
	for _, instance := range rt.Monsters.InstancesInRegions(testDivision, []uint16{region}) {
		if instance.ThiefMonster() {
			bandits = append(bandits, instance)
		}
	}
	return bandits
}

/*
================
TestLoadedTransportDrawsThievesOnlyOnABattlefield
================
*/
func TestLoadedTransportDrawsThievesOnlyOnABattlefield(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	town := rt.cosLiveSpawn(testDivision, c, clock.Now().UnixMilli())
	rt.rememberTransportCOS(testDivision, c, town)
	if rt.caravans.Len() != 1 {
		t.Fatal("a loaded transport did not register a caravan")
	}
	rt.advanceCaravans(clock.Now().UnixMilli())
	// Natively a roll of 50 draws float32(50/32767) x 60000 + 60000 ms.
	clock.Advance(60091 * time.Millisecond)
	rt.advanceCaravans(clock.Now().UnixMilli())
	if len(caravanBandits(rt, town.RegionID)) != 0 || rt.caravans.Len() != 1 {
		t.Fatal("a caravan in town drew bandits or was dropped")
	}

	field := simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960}
	rideCaravanTo(rt, c, field)
	clock.Advance(60091 * time.Millisecond)
	rt.advanceCaravans(clock.Now().UnixMilli())
	bandits := caravanBandits(rt, caravanBattlefield)
	if len(bandits) == 0 {
		t.Fatal("a loaded caravan on a battlefield drew no bandits")
	}
	for _, bandit := range bandits {
		// Even parity draws the last row: a trader's thieves use 2004.
		if bandit.Nest.NativeTacticsFlags != 542 || !bandit.NestDetached || bandit.Rarity() != 0 {
			t.Fatalf("bandit %+v", bandit)
		}
		if distance := math.Hypot(bandit.Spawn.X-field.X, bandit.Spawn.Z-field.Z); distance > 150 {
			t.Fatalf("bandit %.1f from the vehicle", distance)
		}
	}
}

/*
================
TestCaravanAmbushOffSkipsBanditSpawn

SRO_CARAVAN_AMBUSH_OFF suppresses the native timer spawn on a battlefield;
leaving it off keeps the native thief pack.
================
*/
func TestCaravanAmbushOffSkipsBanditSpawn(t *testing.T) {
	for _, off := range []bool{false, true} {
		rt, clock, c := caravanFixture(t)
		rt.CaravanAmbushOff = off
		field := simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960}
		rideCaravanTo(rt, c, field)
		rt.rememberTransportCOS(testDivision, c, field)
		rt.advanceCaravans(clock.Now().UnixMilli())
		clock.Advance(60091 * time.Millisecond)
		rt.advanceCaravans(clock.Now().UnixMilli())
		got := len(caravanBandits(rt, caravanBattlefield))
		if off && got != 0 {
			t.Fatalf("ambush off spawned %d bandits", got)
		}
		if !off && got == 0 {
			t.Fatal("ambush on spawned no bandits")
		}
		if off {
			if err := rt.spawnCaravanBandits(testDivision, c, field, clock.Now().UnixMilli()); err != nil {
				t.Fatal(err)
			}
			if got := len(caravanBandits(rt, caravanBattlefield)); got != 0 {
				t.Fatalf("ambush off direct spawn had %d bandits", got)
			}
		}
	}
}

/*
================
TestCaravanAmbushOffKeepsTheHonorAmbush

With SRO_CARAVAN_AMBUSH_OFF on, a loaded transport draws no native
pack, but an honor run's rolled ambush (#3530) still meets it.
================
*/
func TestCaravanAmbushOffKeepsTheHonorAmbush(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	ledger, err := jobhonor.Open(t.TempDir(), clock.Now)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ledger.Close() })
	rt.JobHonor = ledger
	rt.JobHonorRoll = func() (uint32, error) { return 9, nil }
	rt.CaravanAmbushOff = true
	rt.openHonorRun(c)
	field := simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960}
	rideCaravanTo(rt, c, field)
	rt.rememberTransportCOS(testDivision, c, field)
	rt.advanceCaravans(clock.Now().UnixMilli())
	clock.Advance(60091 * time.Millisecond)
	rt.advanceCaravans(clock.Now().UnixMilli())
	if got := len(caravanBandits(rt, caravanBattlefield)); got != honorAmbushBandits {
		t.Fatalf("ambush off with an honor run drew %d bandits, want the honor pack %d alone", got, honorAmbushBandits)
	}
}

/*
================
TestEmptiedTransportLeavesTheCaravanRegistry

The reference server drops a caravan whose vehicle no longer carries goods.
================
*/
func TestEmptiedTransportLeavesTheCaravanRegistry(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	field := simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960}
	rideCaravanTo(rt, c, field)
	rt.rememberTransportCOS(testDivision, c, field)
	rt.advanceCaravans(clock.Now().UnixMilli())
	c.ActiveCOS.Container.Rows = nil
	clock.Advance(60091 * time.Millisecond)
	rt.advanceCaravans(clock.Now().UnixMilli())
	if rt.caravans.Len() != 0 || len(caravanBandits(rt, caravanBattlefield)) != 0 {
		t.Fatal("an emptied transport kept its caravan or drew bandits")
	}
}

/*
================
TestCaravanRejectsMissingContinentEvidence

An unknown reference region cannot silently borrow CHINA's bandit table.
================
*/
func TestCaravanRejectsMissingContinentEvidence(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	field := simulation.Spawn{RegionID: 1, X: 960, Y: 20, Z: 960}
	rideCaravanTo(rt, c, field)
	if err := rt.spawnCaravanBandits(testDivision, c, field, clock.Now().UnixMilli()); err == nil {
		t.Fatal("unknown region silently selected a bandit family")
	}
	if len(caravanBandits(rt, field.RegionID)) != 0 {
		t.Fatal("unknown region spawned Chinese bandits")
	}
}

/*
================
TestCaravanReferenceDrawFailureDoesNotSpawn

The reference selection draw is fallible in the port. A failed draw must
stop before heading, rarity and population mutation, not choose bucket zero.
================
*/
func TestCaravanReferenceDrawFailureDoesNotSpawn(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	field := simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960}
	rideCaravanTo(rt, c, field)
	want := errors.New("reference entropy unavailable")
	draws := 0
	rt.CaravanRoll = func() (uint32, error) {
		draws++
		// Two count draws, tactics parity, two level draws, then reference.
		if draws == 6 {
			return 0, want
		}
		return 50, nil
	}
	if err := rt.spawnCaravanBandits(testDivision, c, field, clock.Now().UnixMilli()); !errors.Is(err, want) {
		t.Fatalf("draw failure = %v, want %v", err, want)
	}
	if draws != 6 || len(caravanBandits(rt, field.RegionID)) != 0 {
		t.Fatalf("failed reference draw continued: draws=%d", draws)
	}
}

/*
================
TestThiefCannotRobALevelOneCaravan

Natively a dressed thief is refused against a dressed trader carrying a
level-1 caravan (0x3024), and that trader against the thief (0x3006);
an empty transport protects nobody.
================
*/
func TestThiefCannotRobALevelOneCaravan(t *testing.T) {
	rt, _, trader := caravanFixture(t)
	if tier := caravan.DifficultyTier(rt.caravanCargoValue(trader)); tier > 1 {
		t.Fatalf("fixture cargo is tier %d, want a level-1 caravan", tier)
	}
	thief := *trader
	thief.ID, thief.Name, thief.ActiveCOS = trader.ID+1, "thief", nil
	items := rt.deps.ItemReferences().(cosTestItemSource).staticItemSource
	for i, c := range []*enterworld.Character{trader, &thief} {
		suit := &enterworld.ItemRef{RefObjID: uint32(9301 + i), Codename: []string{"ITEM_CH_M_TRADE_TRADER_05", "ITEM_CH_M_TRADE_THIEF_05"}[i],
			Country: 3, TypeIDs: [4]int64{3, 1, 7, int64(1 + i)}, ReqQuadTypes: [4]int64{-1, -1, -1, -1}, Combat: &enterworld.ItemCombatRef{}}
		items[suit.Codename] = suit
		c.MissionInventory = append(append([]enterworld.InventoryRow(nil), c.MissionInventory...), enterworld.InventoryRow{
			Slot: int64(jobSuitSlot), RefObjID: suit.RefObjID, Codename: suit.Codename, TypeFlags: suit.TypeFlags(), StackCount: 1})
	}
	if code := rt.protectedCaravanRefusal(&thief, trader); code != 0x3024 {
		t.Fatalf("thief on a level-1 caravan = %#x, want 0x3024", code)
	}
	if code := rt.protectedCaravanRefusal(trader, &thief); code != 0x3006 {
		t.Fatalf("protected trader on a thief = %#x, want 0x3006", code)
	}
	trader.ActiveCOS.Container.Rows = nil
	if code := rt.protectedCaravanRefusal(&thief, trader); code != 0 {
		t.Fatalf("thief on an empty transport = %#x, want admitted", code)
	}
}

/*
================
heavyCaravanAmbush

The caravan fixture with a heavy cargo (20 special goods in a 40-slot
transport over a base death EXP of 1), so the native bandit count rolls far more bandits
than the cap; it spawns them on a battlefield and returns the bandits and
every draw the ambush made. configure, when given, adjusts the runtime and
character just before the ambush.
================
*/
func heavyCaravanAmbush(t *testing.T, limit int, configure ...func(*Runtime, *enterworld.Character)) ([]monster.Instance, []uint32) {
	t.Helper()
	rt, clock, c := caravanFixture(t)
	deps := rt.deps.(*enterworld.Deps)
	levels := deps.Levels.(combatRewardLevels)
	levels.gold = map[int64]int64{20: 1}
	deps.Levels = levels
	// A 40-slot transport: the fixture's reference leaves the capacity 0.
	ref, ok := rt.cosCharacterRef(c)
	if !ok {
		t.Fatal("fixture: no transport reference")
	}
	capacity := ref.InventoryCapacity
	ref.InventoryCapacity = 40
	t.Cleanup(func() { ref.InventoryCapacity = capacity })
	rt.CaravanBanditCap = limit
	var draws []uint32
	next := uint32(0)
	rt.CaravanRoll = func() (uint32, error) {
		// The first two draws (the native count's half and 2%) are 50, so the count
		// is the stars; later draws spread each bandit's own values.
		value := uint32(50)
		if len(draws) >= 2 {
			next = (next*1103515245 + 12345) & 0x7fff
			value = next
		}
		draws = append(draws, value)
		return value, nil
	}
	field := simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960}
	rideCaravanTo(rt, c, field)
	for _, adjust := range configure {
		adjust(rt, c)
	}
	if err := rt.spawnCaravanBandits(testDivision, c, field, clock.Now().UnixMilli()); err != nil {
		t.Fatal(err)
	}
	return caravanBandits(rt, caravanBattlefield), draws
}

/*
================
TestCaravanBanditCapTrimsTheAmbush

Port-only, not native: SRO_CARAVAN_BANDIT_CAP 16 spawns 16 of the bandits
the cargo rolls, and the capped ambush's draws are exactly the
first draws of the native one (the native spawn draws per bandit inside the loop and
nothing after it). A cap of 0 is native.
================
*/
func TestCaravanBanditCapTrimsTheAmbush(t *testing.T) {
	native, nativeDraws := heavyCaravanAmbush(t, 0)
	if len(native) <= 16 {
		t.Fatalf("fixture: the native ambush spawned %d bandits, want more than the cap", len(native))
	}
	capped, cappedDraws := heavyCaravanAmbush(t, 16)
	if len(capped) != 16 {
		t.Fatalf("capped ambush spawned %d bandits, want 16", len(capped))
	}
	if len(cappedDraws) >= len(nativeDraws) {
		t.Fatalf("capped ambush drew %d of the native %d", len(cappedDraws), len(nativeDraws))
	}
	for i, value := range cappedDraws {
		if nativeDraws[i] != value {
			t.Fatalf("draw %d is %d capped, %d native: the cap shifted the roll stream", i, value, nativeDraws[i])
		}
	}
	above, _ := heavyCaravanAmbush(t, len(native)+1)
	if len(above) != len(native) {
		t.Fatalf("a cap above the count changed it: %d bandits, native %d", len(above), len(native))
	}
}

/*
================
TestStarAmbushFixesTheCountPerStar

Port-only, not native: with SRO_CARAVAN_STAR_AMBUSH the heavy cargo's
ambush is the table's count for its stars, above the shard's cap and
without the native roll's extra or doubling; off, the capped native count
stands.
================
*/
func TestStarAmbushFixesTheCountPerStar(t *testing.T) {
	var stars uint32
	table, _ := heavyCaravanAmbush(t, 8, func(rt *Runtime, c *enterworld.Character) {
		rt.CaravanStarAmbush = true
		_, stars = rt.caravanTier(c)
	})
	if want := caravan.StarAmbushCount(stars); len(table) != want {
		t.Fatalf("%d stars: %d bandits, want the table's %d", stars, len(table), want)
	}
	native, _ := heavyCaravanAmbush(t, 8)
	if len(native) != 8 {
		t.Fatalf("off: %d bandits, want the capped 8", len(native))
	}
}

/*
================
TestAHonorAmbushMeetsTheCaravanOnTheRoad

The honor run's rolled ambush (#3530) beside the native pack: the
same drive onto a battlefield spawns the native bandits and, when
the run rolled one, honorAmbushBandits more; a run that rolled none,
and every run with the flag off, draws the native pack alone, and
the mark fires once per run.
================
*/
func TestAHonorAmbushMeetsTheCaravanOnTheRoad(t *testing.T) {
	drive := func(t *testing.T, honorRoll uint32, honor bool) int {
		rt, clock, c := caravanFixture(t)
		if honor {
			ledger, err := jobhonor.Open(t.TempDir(), clock.Now)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = ledger.Close() })
			rt.JobHonor = ledger
			rt.JobHonorRoll = func() (uint32, error) { return honorRoll, nil }
			rt.openHonorRun(c)
		}
		town := rt.cosLiveSpawn(testDivision, c, clock.Now().UnixMilli())
		rt.rememberTransportCOS(testDivision, c, town)
		rt.advanceCaravans(clock.Now().UnixMilli())
		clock.Advance(60091 * time.Millisecond)
		rt.advanceCaravans(clock.Now().UnixMilli())
		rideCaravanTo(rt, c, simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960})
		clock.Advance(60091 * time.Millisecond)
		rt.advanceCaravans(clock.Now().UnixMilli())
		return len(caravanBandits(rt, caravanBattlefield))
	}

	native := drive(t, 0, false)
	if native == 0 {
		t.Fatal("the drive drew no native bandits; the fixture cannot judge the ambush")
	}
	if got := drive(t, 9, true); got != native+honorAmbushBandits {
		t.Fatalf("a rolled ambush drew %d bandits, want the native %d + %d", got, native, honorAmbushBandits)
	}
	if got := drive(t, 50, true); got != native {
		t.Fatalf("an unrolled run drew %d bandits, want the native %d alone", got, native)
	}
}

/*
================
TestIdleCaravanBanditsLeave

The reference server's monster spawn gives a bandit the job monster's idle timer:
an ambush that never strikes leaves 20 s after it spawned, as every other
thief or hunter monster does.
================
*/
func TestIdleCaravanBanditsLeave(t *testing.T) {
	rt, clock, c := caravanFixture(t)
	vehicle := simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960}
	rideCaravanTo(rt, c, vehicle)
	spawnedAt := clock.Now().UnixMilli()
	if err := rt.spawnCaravanBandits(testDivision, c, vehicle, spawnedAt); err != nil {
		t.Fatal(err)
	}
	ambush := len(caravanBandits(rt, vehicle.RegionID))
	if ambush == 0 {
		t.Fatal("no bandits spawned")
	}
	if left := rt.Monsters.ExpireMonsterLifetimes(spawnedAt + 19999); left != 0 {
		t.Fatalf("%d bandits left before their idle timer", left)
	}
	if left := rt.Monsters.ExpireMonsterLifetimes(spawnedAt + 20000); left != ambush {
		t.Fatalf("%d of %d idle bandits left at 20 s", left, ambush)
	}
	if len(caravanBandits(rt, vehicle.RegionID)) != 0 {
		t.Fatal("an idle bandit stayed in the world")
	}
}

func TestJobWarSpawnsThievesInOpenPopulation(t *testing.T) {
	rt, clock, _ := caravanFixture(t)
	at := simulation.Spawn{RegionID: caravanBattlefield, X: 960, Y: 20, Z: 960}
	wave := simulation.CaravanRaid{}
	n, err := rt.JobWarAmbush(testDivision, at, 1, clock.Now().UnixMilli(), &wave)
	if len(wave.Raiders) != n {
		t.Fatal("wave lost its spawned thieves")
	}
	if err != nil || n != 2 {
		t.Fatalf("solo ambush = %d, %v", n, err)
	}
	found := 0
	for _, m := range rt.Monsters.InstancesInRegions(testDivision, []uint16{at.RegionID}) {
		if !m.ThiefMonster() {
			continue
		}
		if m.JobTargetRefused(domain.JobHunter) || !m.JobTargetRefused(domain.JobThief) {
			t.Fatal("wrong allegiance")
		}
		found++
	}
	if found != n {
		t.Fatalf("thieves=%d", found)
	}
}

/*
================
TestJobWarRaidStrikesTheEventActor

Real population, mover state, skill lookup, cast and HP publication.
================
*/
func TestJobWarRaidStrikesTheEventActor(t *testing.T) {
	rt, clock, _, m := newCombatTestRuntimeBandit(t, 200, 2)
	m.Ref.DefaultSkillIDs[0] = 2
	template, err := monster.AppendJobWarActor(monster.TemplateFromParts(map[uint32]monster.MonsterRef{1933: m.Ref}, []monster.NestRow{{SpawnPoint: m.Spawn, RetailEvidence: true, MaxCount: 1}}), true)
	if err != nil {
		t.Fatal(err)
	}
	rt.Monsters = simulation.NewMonsterState(template)
	rt.Monsters.SetTimeSource(clock.Now)
	rt.Monsters.StartDivision(testDivision)
	rt.Monsters.AdvancePopulation(clock.NowMs())
	rows := rt.Monsters.InstancesInRegions(testDivision, []uint16{m.Spawn.RegionID})
	if len(rows) != 1 {
		t.Fatal("missing bandit")
	}
	at := simulation.Spawn{RegionID: m.Spawn.RegionID, X: m.Spawn.X + 30, Y: m.Spawn.Y, Z: m.Spawn.Z}
	gid, ok := rt.Monsters.SpawnJobWar(testDivision, at, 35)
	if !ok {
		t.Fatal("missing event animal")
	}
	wave := simulation.CaravanRaid{Target: gid, Raiders: []uint32{rows[0].Gid}, SpawnMs: clock.NowMs()}
	now := clock.NowMs() + 4000
	if len(rt.JobWarRaid(testDivision, at, &wave, now)) != 1 {
		t.Fatal("no raid cast")
	}
	hp, maximum, _ := rt.Monsters.JobWarHP(gid)
	if hp != maximum-maximum/20 || len(rt.JobWarRaid(testDivision, at, &wave, now)) != 0 {
		t.Fatalf("raid repeated or wrong damage %d/%d", hp, maximum)
	}
	rt.Monsters.SetJobWarImmune(true)
	if len(rt.JobWarRaid(testDivision, at, &wave, now+6000)) != 0 {
		t.Fatal("ignored protection")
	}
	rt.Monsters.SetJobWarImmune(false)
	rt.Monsters.SetJobWarHP(gid, maximum/2+2)
	if d := rt.Monsters.RaidCaravan(testDivision, &wave, 0, now+10000, 0); d != 1 {
		t.Fatalf("half bar hit = %d", d)
	}
	rt.Monsters.SetJobWarHP(gid, 2)
	if d := rt.Monsters.RaidCaravan(testDivision, &wave, 0, now+13000, 0); d != 0 {
		t.Fatal("bandit triggered a load")
	}
	if hp, _, _ := rt.Monsters.JobWarHP(gid); hp != 2 {
		t.Fatal("raid healed a player-damaged animal")
	}
	rt.Monsters.HealJobWar(gid)
	if len(rt.JobWarRaid(testDivision, at, &wave, now+21000)) != 0 {
		t.Fatal("expired wave struck")
	}
}
