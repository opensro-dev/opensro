/*
===========================================================================

bosshelpers_test.go - three Forgotten World bosses call helpers once

The published bosses and their skills, driven through the monster leg and
the action tick as production does: nothing above the share of health the
AI table names, the authored helpers at it, and never a second call.

===========================================================================
*/

package action

import (
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	helperStep = 100 * time.Millisecond
	// A boss chooses an attack every few seconds: this many ticks are several.
	helperTicks     = 200
	helperBossHP    = 100_000
	helperFighterHP = 1_000_000
	// A boss heals a little between two choices.
	helperRegen = 2_000
	// The squad rule: this many monsters fight one player, the rest wait.
	helperSquad = 6
	// Open field: a called monster vanishes inside a town's safe zone.
	helperRegion = 0x62aa
)

/*
================
helperFight

One published boss in a fight with the fixture's character.
================
*/
type helperFight struct {
	rt     *Runtime
	clock  *fakeClock
	boss   monster.Instance
	ops    *simulation.MonsterMoverOps
	viewer simulation.SessionSnapshot
	c      *enterworld.Character
}

/*
================
newHelperFight

The published references and the boss's own skill rows. Its blows are made
harmless so the fight lasts; its health is a round number.
================
*/
func newHelperFight(t *testing.T, refs map[uint32]monster.MonsterRef, published enterworld.SkillDataSource, bossRef uint32, workers int) helperFight {
	t.Helper()
	rt, clock, c, _ := newCombatTestRuntime(t, 1000)
	c.CurrentHP = testInt64(helperFighterHP)
	skills := rt.deps.SkillData().(staticSkillSource)
	world := map[uint32]monster.MonsterRef{}
	for id, ref := range refs {
		if id != bossRef && !strings.HasPrefix(ref.Codename, "MOB_GOD_") {
			continue
		}
		world[id] = ref
		for _, skill := range ref.DefaultSkillIDs {
			if row, ok := published.SkillByID(skill); ok && skill != 0 {
				row.Attack.Min, row.Attack.Max, row.Attack.Percent = 1, 1, 1
				row.RatioDamage.Present = false
				skills[skill] = row
			}
		}
	}
	boss := world[bossRef]
	boss.MaxHP = helperBossHP
	world[bossRef] = boss
	state := simulation.NewMonsterState(monster.TemplateFromParts(world, nil))
	state.SetTimeSource(clock.Now)
	state.SetRandomSource(func() float64 { return 0 })
	state.SetAbnormalContext(monsterAbnormalContext{rt})
	rt.Monsters = state
	at := monster.Pose{RegionID: helperRegion, X: 960, Y: 20, Z: 960}
	leader, err := state.DevelopmentCreateLeader(testDivision, bossRef, at, clock.NowMs())
	if err != nil {
		t.Fatal(err)
	}
	lease, ok := state.ObjectPopulation(testDivision, leader.Gid)
	if !ok {
		t.Fatal("missing population")
	}
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) },
		func(w *simulation.WorldState) {
			w.Spawn = simulation.Spawn{RegionID: at.RegionID, X: at.X - 20, Y: at.Y, Z: at.Z}
			w.SpawnSet = true
		})
	*c.World.Spawn.RegionID = helperRegion
	*c.World.Spawn.X, *c.World.Spawn.Z = at.X-20, at.Z
	viewer := simulation.SessionSnapshot{SessionID: "helpers", DivisionID: testDivision, CharacterID: c.ID,
		Population: lease, WorldInstance: uint32(lease.ID), BodyRadius: 4, CombatEligible: true, World: simulation.SeedWorldState(c)}
	ops := &simulation.MonsterMoverOps{Monsters: state, Rand: func() float64 { return 0 }, LegWorkers: workers,
		AttackPlan: rt.MonsterAttackPlan, SummonPlan: rt.MonsterSummonPlan, RunAction: rt.RunMonsterAction,
		TacticsFor: func(*monster.Instance) monster.Tactics { return monster.Tactics{Aggressive: true, SightRange: 400} }}
	return helperFight{rt: rt, clock: clock, boss: leader, ops: ops, viewer: viewer, c: c}
}

/*
================
run

Steps the fight and returns the living helpers by codename and grade.
================
*/
func (f helperFight) run(ticks int) map[string]int {
	for range ticks {
		f.clock.Advance(helperStep)
		now := f.clock.NowMs()
		f.ops.RunMonsterLeg(now, []simulation.SessionSnapshot{f.viewer}, &summonTickPusher{})
		f.rt.MonsterActionTickHook()(now)
	}
	helpers := map[string]int{}
	for _, actor := range f.rt.Monsters.MaterializedInstances(testDivision) {
		if actor.SummonerGID == f.boss.Gid {
			helpers[fmt.Sprintf("%s grade %d", actor.Ref.Codename, actor.Rarity())]++
		}
	}
	return helpers
}

/*
================
woundTo

Brings the boss to this many health points.
================
*/
func (f helperFight) woundTo(t *testing.T, hp uint32) {
	t.Helper()
	live, ok := f.rt.Monsters.Get(testDivision, f.boss.Gid)
	if !ok {
		t.Fatal("the boss is gone")
	}
	if _, ok := f.rt.Monsters.ApplyDamage(testDivision, f.boss.Gid, live.CurrentHP-hp); !ok {
		t.Fatal("the blow was refused")
	}
}

/*
================
authoredHelpers

The helpers the boss's own published summon names.
================
*/
func authoredHelpers(t *testing.T, refs map[uint32]monster.MonsterRef, published enterworld.SkillDataSource, boss monster.MonsterRef) map[string]int {
	t.Helper()
	want := map[string]int{}
	for _, skill := range boss.DefaultSkillIDs {
		row, ok := published.SkillByID(skill)
		if !ok || !row.Summon.Present {
			continue
		}
		for _, entry := range row.Summon.Entries {
			if entry.RefObjID != 0 {
				want[fmt.Sprintf("%s grade %d", refs[entry.RefObjID].Codename, entry.Grade)] += int(entry.Minimum)
			}
		}
	}
	if len(want) == 0 {
		t.Fatalf("%s names no helpers", boss.Codename)
	}
	return want
}

/*
================
TestPublishedBossesCallHelpersOnce

Every tier of the three bosses, on the serial leg and on the worker pool.
================
*/
func TestPublishedBossesCallHelpersOnce(t *testing.T) {
	clientdata.RequireGameDataImport(t, "god")
	dir := gamedatatest.TextdataDir(t)
	refs := monster.LoadMonsterRefs(dir)
	published := enterworld.NewTextdataSkills(dir)
	shares := map[string]uint32{"MOB_GOD_TOGUI_TOGUICAPTAIN_": 50, "MOB_GOD_TOGUI_TOGUIELDER_": 20, "MOB_GOD_FLAME_COWKING_": 20}
	fought := 0
	for id, ref := range refs {
		share, calls := shares[ref.Codename[:max(0, len(ref.Codename)-len("A1"))]]
		if !calls {
			continue
		}
		fought++
		want := authoredHelpers(t, refs, published, ref)
		for _, workers := range []int{0, 2} {
			t.Run(fmt.Sprintf("%s-%d", ref.Codename, workers), func(t *testing.T) {
				fightForHelpers(t, newHelperFight(t, refs, published, id, workers), helperBossHP*share/100, want)
			})
		}
	}
	if fought != 20 {
		t.Fatalf("%d bosses fought, want 20", fought)
	}
}

/*
================
fightForHelpers
================
*/
func fightForHelpers(t *testing.T, f helperFight, threshold uint32, want map[string]int) {
	t.Helper()
	// More than a tenth of its health is gone, the wave uniques' own rule.
	f.woundTo(t, threshold+1)
	if got := f.run(helperTicks); len(got) != 0 {
		t.Fatalf("helpers above the share of health: %v", got)
	}
	f.woundTo(t, threshold-helperRegen)
	if got := f.run(helperTicks); fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("helpers = %v, want %v", got, want)
	}
	fighter := enterworld.ObjectIDForCharacter(f.c)
	actors, fighting := f.rt.Monsters.MaterializedInstances(testDivision), 0
	for _, actor := range actors {
		if mover, _ := f.rt.Monsters.Mover(testDivision, actor.Gid); mover.TargetGID() == fighter {
			fighting++
		}
	}
	if fighting < min(len(actors), helperSquad) {
		t.Fatalf("%d of %d monsters fight the player", fighting, len(actors))
	}
	f.woundTo(t, threshold/2)
	if got := f.run(helperTicks); fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("a second call: %v, want still %v", got, want)
	}
}

/*
================
helperKillDrops

bossKillDrops of one boss-grade Flame Captain: from its own nest or called
by a boss, with this server's extras on or off.
================
*/
func helperKillDrops(t *testing.T, summoner uint32, extras bool) []string {
	t.Helper()
	return bossKillDrops(t, "MOB_GOD_FLAME_CAPTAIN_B4", 8, summoner, extras)
}

/*
================
bossKillDrops

The drops of one level-90 monster of a boss grade, sorted, on rolls that win
everything.
================
*/
func bossKillDrops(t *testing.T, codename string, grade uint8, summoner uint32, extras bool) []string {
	t.Helper()
	rt, c, target := uniqueKillFixture(t, codename, 90, grade, 90)
	installLootReferences(t, rt)
	items := rt.deps.ItemReferences().(staticItemSource)
	stones := EarnRowCodenames(EarnDropRow{Family: EarnFamilyStone}, earnStoneDegree(90))
	for i, code := range stones {
		items[code] = &enterworld.ItemRef{RefObjID: uint32(earnTestStoneRef + i), Codename: code, TypeIDs: [4]int64{3, 3, 11, 7},
			NativeFields: enterworld.NewNativeFields(map[string]float64{"itemClass": 9})}
	}
	rt.UniqueRules = progression.UniqueRules{GapExempt: true, MaxLevelLoot: true, PopTicket: extras, SealDrops: extras}
	rt.EarnDropRows = extras
	// The cap brakes the scaled passes, so what is left is the native round
	// and what is appended after it.
	rt.DropCap = 1
	target.SummonerGID = summoner
	var out []string
	for _, drop := range planUniqueKill(rt, c, target) {
		out = append(out, drop.Codename)
	}
	slices.Sort(out)
	return out
}

/*
================
TestCaveGeneralLeavesNoServerExtras

A general of the Cave of Discipline wears the unique grade and stands with
seventeen others, so it leaves its native drops alone, and the catalogue
publishes none of the extras for it.
================
*/
func TestCaveGeneralLeavesNoServerExtras(t *testing.T) {
	const general, grade = "MOB_SIEGE_DUNGEON_HYEONGCHEON_090", 3
	native := bossKillDrops(t, general, grade, 0, false)
	if len(native) == 0 {
		t.Fatal("a general leaves nothing at all")
	}
	if got := bossKillDrops(t, general, grade, 0, true); !slices.Equal(got, native) {
		t.Errorf("a general with the extras on leaves %v, want its native %v", got, native)
	}
	if guard := bossKillDrops(t, "MOB_FW_HYEONGCHEON_090", grade, 0, true); len(guard) <= len(native) {
		t.Errorf("another unique leaves %v, want the extras over %v", guard, native)
	}
	if tickets := UniquePopTickets(grade, general); tickets != 0 {
		t.Errorf("the catalogue publishes %d tickets for a general", tickets)
	}
	if rows := EarnDropsFor(general, 90, grade, 0); len(rows) != 0 {
		t.Errorf("the catalogue publishes extra rows for a general: %v", rows)
	}
}

/*
================
TestCaveGeneralLootsAtItsOwnLevel

With the gap exemption and the top-level loot on, a level-90 hunter still
gets nothing from a level-60 general, and its tables stay those of level 60.
Another unique of that level drops for the same hunter.
================
*/
func TestCaveGeneralLootsAtItsOwnLevel(t *testing.T) {
	const own, hunter = 60, 90
	kill := func(codename string) (drops int, table uint8) {
		rt, c, target := uniqueKillFixture(t, codename, own, 3, hunter)
		rt.UniqueRules = progression.UniqueRules{GapExempt: true, MaxLevelLoot: true, PopTicket: true, SealDrops: true}
		return len(planUniqueKill(rt, c, target)), rt.uniqueDropTableLevel(target)
	}
	if drops, table := kill("MOB_SIEGE_DUNGEON_MUJIGI_060"); drops != 0 || table != own {
		t.Errorf("a general leaves %d drops at table level %d, want none and %d", drops, table, own)
	}
	if drops, table := kill("MOB_CH_TIGERWOMAN"); drops == 0 || table == own {
		t.Errorf("another unique leaves %d drops at table level %d, want some at the cap", drops, table)
	}
}

/*
================
TestBossHelperLeavesNoServerExtras

A helper with the boss grade leaves exactly its native drops: no ticket, no
guaranteed seal, no extra row. The same monster from its own nest leaves
them all.
================
*/
func TestBossHelperLeavesNoServerExtras(t *testing.T) {
	const boss = monster.GidBase + 1
	native := helperKillDrops(t, boss, false)
	if len(native) == 0 {
		t.Fatal("a helper leaves nothing at all")
	}
	if got := helperKillDrops(t, boss, true); !slices.Equal(got, native) {
		t.Errorf("a helper with the extras on leaves %v, want its native %v", got, native)
	}
	if plain := helperKillDrops(t, 0, false); !slices.Equal(plain, native) {
		t.Errorf("a helper's native drops %v differ from the monster's own %v", native, plain)
	}
	nest := helperKillDrops(t, 0, true)
	for name, part := range map[string]string{"ticket": gacha.CardCodename, "seal": "_RARE", "extra row": "STONE"} {
		if !slices.ContainsFunc(nest, func(code string) bool { return strings.Contains(code, part) }) {
			t.Errorf("the monster's own nest leaves no %s: %v", name, nest)
		}
	}
	if len(nest) <= len(native)+1 {
		t.Errorf("the monster's own nest leaves %v, want the extras over %v", nest, native)
	}
}
