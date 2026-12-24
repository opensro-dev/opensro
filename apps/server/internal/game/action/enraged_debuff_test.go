/*
===========================================================================

enraged_debuff_test.go - the Enraged uniques' periodic debuff area

===========================================================================
*/
package action

import (
	"encoding/binary"
	"math"
	"testing"
	"time"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	debuffInsideX   = 963
	debuffOutsideX  = 1100
	debuffTestStep  = 500 * time.Millisecond
	debuffStealth   = 6
	debuffInvisible = 7
	debuffDetection = 0x200
)

/*
================
debuffFixture

A player beside one GM-spawned Enraged unique at x, whose area is 10 m wide
(100 units), cast every 8 to 12 s and never refused by the dice.
================
*/
func debuffFixture(t *testing.T, x float64, debuffs ...monster.EnragedDebuff) (*Runtime, *fakeClock, *enterworld.Character, uint32) {
	t.Helper()
	rt, clock, c, _ := newCombatTestRuntime(t, 1000)
	ref := monster.MonsterRef{RefObjID: 5002001, Codename: "MOB_CH_TIGERWOMAN_ENRAGED_STR", VariantOf: "MOB_CH_TIGERWOMAN",
		EnragedOf: 1954, UniqueBuild: monster.UniqueBuildSTR, TidWord: 0xc6, MonsterType: 3, MaxHP: 1000, Level: 90, BodyRadius: 6}
	template := monster.TemplateFromParts(map[uint32]monster.MonsterRef{ref.RefObjID: ref}, nil)
	template.EnragedScaling = &monster.EnragedScaling{DebuffArea: &monster.EnragedDebuffArea{MinIntervalMs: 8000, MaxIntervalMs: 12000,
		DurationMs: 10000, Chance: 200, Grade: 9, Radius: 100, Debuffs: debuffs}}
	rt.Monsters = simulation.NewMonsterState(template)
	rt.Monsters.SetTimeSource(clock.Now)
	rt.Monsters.StartDivision(testDivision)
	rt.Monsters.AdvancePopulation(clock.NowMs())
	lease, ok := rt.casterPopulation(testDivision, c)
	if !ok {
		t.Fatal("no population")
	}
	gids := rt.Monsters.SpawnGMMonstersTracked(simulation.GMMonsterSpawn{Division: testDivision, Population: lease, RefObjID: ref.RefObjID, Count: 1,
		Position: simulation.Spawn{RegionID: 0x62A8, X: x, Y: 20, Z: 458}, NowMs: clock.NowMs()})
	if len(gids) != 1 {
		t.Fatalf("spawned %v", gids)
	}
	standInWorld(rt, c)
	rt.CombatRoll = func() (uint32, error) { return 0, nil }
	return rt, clock, c, gids[0]
}

/*
================
provoke

The player becomes the unique's opponent.
================
*/
func provoke(t *testing.T, rt *Runtime, clock *fakeClock, c *enterworld.Character, gid uint32) {
	t.Helper()
	player := enterworld.ObjectIDForCharacter(c)
	rt.Monsters.RecordHostility(testDivision, gid, player, 10, 10,
		[3]monster.OpponentCandidate{{GID: player, Eligible: true}}, clock.NowMs())
	live := rt.Monsters.LiveEnraged()
	if len(live) != 1 || live[0].Instance.RememberedOpponents() == [2]uint32{} {
		t.Fatalf("not in combat: %+v", live)
	}
}

/*
================
castTimes

The times of the casts over the next span, ticked every 500 ms.
================
*/
func castTimes(rt *Runtime, clock *fakeClock, span time.Duration) []int64 {
	var out []int64
	for end := clock.now.Add(span); clock.now.Before(end); clock.now = clock.now.Add(debuffTestStep) {
		for _, batch := range rt.advanceEnragedDebuffs(clock.NowMs()) {
			out = appendBlastTimes(out, batch, clock.NowMs())
		}
	}
	return out
}

/*
================
appendBlastTimes

Record one timestamp for each burst in this batch.
================
*/
func appendBlastTimes(out []int64, batch simulation.DivisionFrames, now int64) []int64 {
	for _, frame := range batch.Frames {
		if frame.Opcode == wire.OpEnragedBlast {
			out = append(out, now)
		}
	}
	return out
}

/*
================
TestEnragedDebuffAreaCastsOnlyInCombat
================
*/
func TestEnragedDebuffAreaCastsOnlyInCombat(t *testing.T) {
	rt, clock, c, gid := debuffFixture(t, debuffInsideX, monster.EnragedDebuff{Name: "division", Words: []uint32{35}})
	if times := castTimes(rt, clock, time.Minute); len(times) != 0 {
		t.Fatalf("cast out of combat at %v", times)
	}
	provoke(t, rt, clock, c, gid)
	start := clock.NowMs()
	times := castTimes(rt, clock, time.Minute)
	if len(times) < 4 || len(times) > 7 {
		t.Fatalf("%d casts in a minute", len(times))
	}
	previous := start
	for _, at := range times {
		if gap := at - previous; gap < 8000 || gap > 12500 {
			t.Fatalf("gap %d ms in %v from %d", gap, times, start)
		}
		previous = at
	}
}

/*
================
TestEnragedDebuffLandsInsideTheArea

Each debuff lands as its native status, for its time and without damage;
a player past the radius sees the area but takes nothing.
================
*/
func TestEnragedDebuffLandsInsideTheArea(t *testing.T) {
	cases := []struct {
		name   string
		words  []uint32
		status abnormal.Status
	}{
		{"dull", nil, abnormal.Slow}, {"impotent", []uint32{35}, abnormal.Impotent}, {"division", []uint32{35}, abnormal.Division},
		{"decay", []uint32{331}, abnormal.Decay}, {"weaken", []uint32{530}, abnormal.Weaken},
		{"panic", []uint32{0, 50, 0}, abnormal.Panic}, {"combustion", []uint32{30, 50, 5}, abnormal.Combustion},
	}
	if len(cases) != len(monster.EnragedDebuffKinds) {
		t.Fatalf("%d cases for %d debuffs", len(cases), len(monster.EnragedDebuffKinds))
	}
	for _, tc := range cases {
		effect := monster.EnragedDebuff{Name: tc.name, Words: tc.words}
		checkDebuffRange(t, effect, tc.status, debuffInsideX)
		checkDebuffRange(t, effect, tc.status, debuffOutsideX)
	}
}

/*
================
checkDebuffRange

Check visual, status and HP for one effect at a known range.
================
*/
func checkDebuffRange(t *testing.T, effect monster.EnragedDebuff, status abnormal.Status, x float64) {
	t.Helper()
	rt, clock, c, _ := debuffFixture(t, x, effect)
	hp, area := *c.CurrentHP, *rt.Monsters.EnragedScaling().DebuffArea
	out := rt.castEnragedDebuff(rt.Monsters.LiveEnraged()[0], area, area.Debuffs[0], clock.NowMs())
	if len(out) == 0 || len(out[0].Frames) == 0 || out[0].Frames[0].Opcode != wire.OpEnragedBlast ||
		math.Float32frombits(binary.LittleEndian.Uint32(out[0].Frames[0].Payload[4:])) != 100 {
		t.Fatalf("%s: area not shown: %+v", effect.Name, out)
	}
	block := rt.playerAbnormal(testDivision, c.Name)
	if x == debuffOutsideX {
		if block != nil && block.Mask != 0 || len(out) != 1 {
			t.Fatalf("%s landed outside: %+v", effect.Name, block)
		}
		return
	}
	if block == nil || block.Mask != status.Bit() || block.Slots[status].Grade != area.Grade {
		t.Fatalf("%s: block %+v", effect.Name, block)
	}
	if len(out) < 2 {
		t.Fatalf("%s: status not published", effect.Name)
	}
	if *c.CurrentHP != hp {
		t.Fatalf("%s: HP %d -> %d", effect.Name, hp, *c.CurrentHP)
	}
}

/*
================
TestEnragedDebuffRespectsHostility

The cast is visible even when the target is protected. A monster with
detection can still hit a hidden target.
================
*/
func TestEnragedDebuffRespectsHostility(t *testing.T) {
	for _, status := range []uint8{debuffStealth, debuffInvisible} {
		rt, clock, c, _ := debuffFixture(t, debuffInsideX, monster.EnragedDebuff{Name: "dull"})
		c.NativeBodyStatus = status
		unique := rt.Monsters.LiveEnraged()[0]
		area := *rt.Monsters.EnragedScaling().DebuffArea
		out := rt.castEnragedDebuff(unique, area, area.Debuffs[0], clock.NowMs())
		if len(out) != 1 || out[0].Frames[0].Opcode != wire.OpEnragedBlast {
			t.Fatalf("status %d without detection: expected only the burst, got %+v", status, out)
		}
		unique.Instance.Nest.NativeTacticsFlags |= debuffDetection
		rt.castEnragedDebuff(unique, area, area.Debuffs[0], clock.NowMs())
		if block := rt.playerAbnormal(testDivision, c.Name); block == nil || !block.Has(abnormal.Slow) {
			t.Fatalf("status %d with detection: missing debuff", status)
		}
	}
}

/*
================
TestEnragedDebuffPreservesStoneCurse

An area cast must leave a petrified player's existing status untouched.
================
*/
func TestEnragedDebuffPreservesStoneCurse(t *testing.T) {
	rt, clock, c, gid := debuffFixture(t, debuffInsideX, monster.EnragedDebuff{Name: "dull"})
	area := *rt.Monsters.EnragedScaling().DebuffArea
	params := abnormal.SkillParams{Stone: abnormal.StoneCurse{Present: true, DurationMs: area.DurationMs}}
	curse, ok := params.StoneRecord(gid, enterworld.ObjectIDForCharacter(c), "")
	if !ok {
		t.Fatal("fixture did not create a stone curse")
	}
	rt.applyPlayerAbnormalInDoor(testDivision, c, false, []abnormal.Record{curse}, clock.NowMs())
	if !rt.PlayerStoneCursed(testDivision, enterworld.ObjectIDForCharacter(c)) {
		t.Fatal("fixture did not petrify the player")
	}
	out := rt.castEnragedDebuff(rt.Monsters.LiveEnraged()[0], area, area.Debuffs[0], clock.NowMs())
	if block := rt.playerAbnormal(testDivision, c.Name); block == nil || block.Mask != abnormal.Petrify.Bit() || len(out) != 1 {
		t.Fatalf("cast changed a petrified player: %+v, frames %d", block, len(out))
	}
}

/*
================
TestEnragedDebuffAlwaysLands

On the worst dice (100), at any level, bare or under a Holy Spell of 100,
every cast lands for its full time.
================
*/
func TestEnragedDebuffAlwaysLands(t *testing.T) {
	for _, level := range []int64{1, 90, 91, 100, 110} {
		for _, flat := range []int32{0, 50, 100} {
			checkDebuffResistance(t, level, flat)
		}
	}
}

/*
================
checkDebuffResistance

Check the full configured duration at one level and resistance pair.
================
*/
func checkDebuffResistance(t *testing.T, level int64, flat int32) {
	t.Helper()
	rt, clock, c, _ := debuffFixture(t, debuffInsideX, monster.EnragedDebuff{Name: "division", Words: []uint32{35}})
	rt.CombatRoll = func() (uint32, error) { return 100, nil }
	c.Level, c.MaxLevel = testInt64(level), testInt64(level)
	area := *rt.Monsters.EnragedScaling().DebuffArea
	// A flat resistance is taken off the chance as is.
	area.Chance -= uint32(flat)
	rt.castEnragedDebuff(rt.Monsters.LiveEnraged()[0], area, area.Debuffs[0], clock.NowMs())
	block := rt.playerAbnormal(testDivision, c.Name)
	if block == nil || !block.Has(abnormal.Division) || block.Slots[abnormal.Division].DurationMs != area.DurationMs {
		t.Fatalf("level %d, resistance %d: %+v", level, flat, block)
	}
}
