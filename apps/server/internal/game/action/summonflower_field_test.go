/*
===========================================================================

summonflower_field_test.go - the summon flowers once they stand

The planted field's recipients: the party buffs of flowers 04/05 while a
member stands inside, the life flower's percent-of-max pulse, the slow
flower's monster set (its cap, a leaver, another caster's slow), the two
halves' linked retirement, and the untargetable flower itself.

===========================================================================
*/
package action

import (
	"math"
	"testing"
	"time"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/skillobject"
)

/*
================
TestSummonFlowerFieldHoldsItsRecipients

The planted field admits the caster who stands in it, drops the instance
when they leave, and drops the whole field when the flower's own life ends.
================
*/
func TestSummonFlowerFieldHoldsItsRecipients(t *testing.T) {
	skill := summonFlowerSkillRow(enterworld.SelectCaster|enterworld.SelectParty, 0)
	rt, clock, c, ref := summonFlowerFixture(t, skill)
	point := flowerClickPoint(rt, c, 2, 0)
	if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), point)); !summonFlowerSuccess(result, 23) {
		t.Fatalf("use refused: %q", result.DiagnosticRefusal)
	}
	objects := rt.SkillObjects.Snapshot()
	if len(objects) != 1 {
		t.Fatalf("%d fields, want one", len(objects))
	}
	fieldGID, flowerGID := objects[0].Spawn.GID, objects[0].AnchorGID
	if !rt.Monsters.QuestMonsterAlive(testDivision, flowerGID) {
		t.Fatal("the field has no live flower")
	}
	fieldPass(rt, clock)
	if len(fieldsOf(rt, fieldGID).Tracked) == 0 {
		t.Fatal("the field admitted nobody")
	}
	if _, held := rt.fieldInstance(testDivision, c.Name, skill.ID); !held {
		t.Fatal("the caster holds no instance of the field's skill")
	}
	// Leaving the radius retires the instance.
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name),
		func() simulation.WorldState { return simulation.SeedWorldState(c) },
		func(world *simulation.WorldState) { world.Spawn.X += 1000 })
	fieldPass(rt, clock)
	if held := fieldsOf(rt, fieldGID).Tracked; len(held) != 0 {
		t.Fatalf("the leaver is still tracked: %+v", held)
	}
	if _, live := rt.fieldInstance(testDivision, c.Name, skill.ID); live {
		t.Fatal("the instance outlived the field's radius")
	}
	// The flower's own removal timer retires the field on the next pass.
	rt.Monsters.ExpireQuestMonster(testDivision, flowerGID, clock.NowMs())
	clock.Advance(time.Millisecond)
	rt.Monsters.ExpireMonsterLifetimes(clock.NowMs())
	fieldPass(rt, clock)
	if len(rt.SkillObjects.Snapshot()) != 0 {
		t.Fatal("the field outlived its flower")
	}
}

/*
================
TestSummonFlowerFieldDurationRetiresBothHalves

The field's ten minutes end the field and its flower together.
================
*/
func TestSummonFlowerFieldDurationRetiresBothHalves(t *testing.T) {
	rt, clock, c, ref := summonFlowerFixture(t, summonFlowerSkillRow(enterworld.SelectCaster|enterworld.SelectParty, 0))
	if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), flowerClickPoint(rt, c, 2, 0))); !summonFlowerSuccess(result, 23) {
		t.Fatalf("use refused: %q", result.DiagnosticRefusal)
	}
	objects := rt.SkillObjects.Snapshot()
	flowerGID := objects[0].AnchorGID
	clock.Advance((600000 + enterworld.SkillFieldScanMs + 1) * time.Millisecond)
	rt.Monsters.ExpireMonsterLifetimes(clock.NowMs())
	rt.AdvanceSkillObjects(clock.NowMs(), nil)
	clock.Advance(time.Millisecond)
	rt.Monsters.ExpireMonsterLifetimes(clock.NowMs())
	if len(rt.SkillObjects.Snapshot()) != 0 {
		t.Fatal("the field outlived its duration")
	}
	if rt.Monsters.QuestMonsterAlive(testDivision, flowerGID) {
		// The field's retirement arms the flower's own removal timer, which
		// the next population pass takes, as a timed-out monster leaves.
		rt.Monsters.AdvancePopulation(clock.NowMs())
		if rt.Monsters.QuestMonsterAlive(testDivision, flowerGID) {
			t.Fatal("the flower outlived its field")
		}
	}
}

/*
================
TestSummonFlowerSlowFieldHoldsMonsters

The slow flower's field slows a living monster in its radius, never a
player, and takes the slow back when the field retires.
================
*/
func TestSummonFlowerSlowFieldHoldsMonsters(t *testing.T) {
	skill := summonFlowerSkillRow(enterworld.SelectMonster, 2000)
	slow, known := abnormal.SourceIndex(0x736c)
	if !known {
		t.Fatal("the abnormal table has no slow source")
	}
	skill.Abnormal.Params[slow] = abnormal.Param{Present: true, Args: [6]uint32{600000, 100, 10}}
	rt, clock, c, ref := summonFlowerFixture(t, skill)
	point := flowerClickPoint(rt, c, 3, 0)
	if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), point)); !summonFlowerSuccess(result, 23) {
		t.Fatalf("use refused: %q", result.DiagnosticRefusal)
	}
	objects := rt.SkillObjects.Snapshot()
	fieldGID, flowerGID := objects[0].Spawn.GID, objects[0].AnchorGID
	victim := summonFlowerVictim(t, rt)
	applied := publishedOpcodes(fieldPassFrames(rt, clock))
	if held := fieldsOf(rt, fieldGID).Tracked; len(held) != 1 || held[0].GID != victim.Gid || !held[0].Monster {
		t.Fatalf("the field tracks %+v, want the victim %d", held, victim.Gid)
	}
	// The slow publishes as any status does: the speed pair and the mask.
	if !applied[0x376f] || !applied[simulation.OpVitalsUpdate] {
		t.Fatalf("the slow's frames %v, want 0x376F and the abnormal mask", applied)
	}
	if live, ok := rt.Monsters.Get(testDivision, victim.Gid); !ok || live.Abnormal == nil || !live.Abnormal.Has(abnormal.Slow) {
		t.Fatal("the victim is not slowed")
	}
	if _, held := rt.fieldInstance(testDivision, c.Name, skill.ID); held {
		t.Fatal("a player took the monster field's instance")
	}
	// Retirement takes the slow back and publishes the removal too.
	rt.Monsters.ExpireQuestMonster(testDivision, flowerGID, clock.NowMs())
	clock.Advance(time.Millisecond)
	rt.Monsters.ExpireMonsterLifetimes(clock.NowMs())
	removed := publishedOpcodes(fieldPassFrames(rt, clock))
	if live, ok := rt.Monsters.Get(testDivision, victim.Gid); ok && live.Abnormal != nil && live.Abnormal.Has(abnormal.Slow) {
		t.Fatal("the slow outlived the field")
	}
	if !removed[0x376f] || !removed[simulation.OpVitalsUpdate] {
		t.Fatalf("the slow's removal frames %v, want 0x376F and the abnormal mask", removed)
	}
}

/*
================
fieldPassFrames

One skill-object pass at the next deadline, returning the frames it
published.
================
*/
func fieldPassFrames(rt *Runtime, clock *fakeClock) []simulation.DivisionFrames {
	clock.Advance(enterworld.SkillFieldScanMs * time.Millisecond)
	return rt.AdvanceSkillObjects(clock.NowMs(), nil)
}

/*
================
publishedOpcodes

Every opcode the batches publish.
================
*/
func publishedOpcodes(batches []simulation.DivisionFrames) map[uint16]bool {
	out := map[uint16]bool{}
	for _, batch := range batches {
		for _, frame := range batch.Frames {
			out[frame.Opcode] = true
		}
	}
	return out
}

/*
================
fieldsOf

One registry object by gid.
================
*/
func fieldsOf(rt *Runtime, gid uint32) skillobject.Object {
	for _, object := range rt.SkillObjects.Snapshot() {
		if object.Spawn.GID == gid {
			return object
		}
	}
	return skillobject.Object{}
}

/*
================
TestSummonFlowerHealsItsRecipientsEveryPulse

The life flower's field installs a timed heal on its recipients; each
puls restores its percent.
================
*/
func TestSummonFlowerHealsItsRecipientsEveryPulse(t *testing.T) {
	// The staged SKILL_SUMMON_FLOWER_03 program's heal(0,3,0,3): three
	// percent of maximum HP and MP, no flat amount.
	skill := summonFlowerSkillRow(enterworld.SelectCaster|enterworld.SelectParty, 5000)
	skill.Heal = enterworld.SkillHeal{Present: true, HPPercent: 3, MPPercent: 3}
	rt, clock, c, ref := summonFlowerFixture(t, skill)
	c.CurrentHP, c.CurrentMP = testInt64(10), testInt64(10)
	if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), flowerClickPoint(rt, c, 2, 0))); !summonFlowerSuccess(result, 23) {
		t.Fatalf("use refused: %q", result.DiagnosticRefusal)
	}
	type pushed struct {
		name   string
		frames []wire.Frame
	}
	var recipients, peers []pushed
	rt.PushCharacterFrames = func(_ string, name string, frames []wire.Frame) {
		recipients = append(recipients, pushed{name, frames})
	}
	rt.PushDivisionPeerFrames = func(_ string, name string, frames []wire.Frame) {
		peers = append(peers, pushed{name, frames})
	}
	batches := fieldPassFrames(rt, clock)
	if _, held := rt.fieldInstance(testDivision, c.Name, skill.ID); !held {
		t.Fatal("the field installed no heal instance")
	}
	// The install is the recipient's own effect, published to it and its
	// observers, never as a division-wide batch.
	hasOpcode := func(list []pushed, name string, opcode uint16) bool {
		for _, batch := range list {
			if batch.name != name {
				continue
			}
			for _, frame := range batch.frames {
				if frame.Opcode == opcode {
					return true
				}
			}
		}
		return false
	}
	if !hasOpcode(recipients, c.Name, wire.OpAttachedEffect) {
		t.Fatalf("the field published no buff install to the recipient: %+v", recipients)
	}
	if !hasOpcode(peers, c.Name, wire.OpAttachedEffect) {
		t.Fatalf("the field published no buff install to observers: %+v", peers)
	}
	if publishedOpcodes(batches)[wire.OpAttachedEffect] {
		t.Fatal("the install frame was published to the whole division")
	}
	stats, _, err := rt.playerCombatStats(testDivision, c)
	if err != nil {
		t.Fatal(err)
	}
	maxHP, maxMP, _, _ := keeperVitalsFrom(c, stats, nil)
	expectedHP := crtFtol(float64(int32(maxHP)) * 3 / 100)
	expectedMP := crtFtol(float64(uint32(int32(maxMP)*3)) / 100)
	if expectedHP <= 0 || expectedMP <= 0 {
		t.Fatalf("the fixture's maxima are too small: hp %d mp %d", maxHP, maxMP)
	}
	c.CurrentHP, c.CurrentMP = testInt64(1), testInt64(1)
	clock.Advance(5000 * time.Millisecond)
	rt.advanceHealsOverTime(clock.NowMs())
	if got := *c.CurrentHP - 1; got != expectedHP {
		t.Fatalf("the pulse healed %d HP, want the 3%% share %d", got, expectedHP)
	}
	if got := *c.CurrentMP - 1; got != expectedMP {
		t.Fatalf("the pulse restored %d MP, want the 3%% share %d", got, expectedMP)
	}
	// Leaving the radius tears down the heal instance, published only to the
	// recipient and its observers, never as a division-wide batch.
	recipients, peers = nil, nil
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name),
		func() simulation.WorldState { return simulation.SeedWorldState(c) },
		func(world *simulation.WorldState) { world.Spawn.X += 1000 })
	batches = fieldPassFrames(rt, clock)
	if _, held := rt.fieldInstance(testDivision, c.Name, skill.ID); held {
		t.Fatal("the heal instance outlived the leaver")
	}
	if !hasOpcode(recipients, c.Name, wire.OpEndedEffectInstances) {
		t.Fatalf("the field published no buff teardown to the recipient: %+v", recipients)
	}
	if !hasOpcode(peers, c.Name, wire.OpEndedEffectInstances) {
		t.Fatalf("the field published no buff teardown to observers: %+v", peers)
	}
	if publishedOpcodes(batches)[wire.OpEndedEffectInstances] {
		t.Fatal("the teardown frame was published to the whole division")
	}
}

/*
================
TestSummonFlowerDelayIsKeyedByDivision

The cooldown key names the division and the character, so a same-named
character of another division starts over, as the runtime-only map promises.
================
*/
func TestSummonFlowerDelayIsKeyedByDivision(t *testing.T) {
	rt, _, c, ref := summonFlowerFixture(t, summonFlowerSkillRow(enterworld.SelectCaster|enterworld.SelectParty, 0))
	key := summonFlowerCooldownKey{division: testDivision, name: c.Name, refObjID: ref.RefObjID}
	if !rt.summonFlowerUsable(key, 1000) {
		t.Fatal("a fresh row is not usable")
	}
	rt.startSummonFlowerCooldown(key, 1000, 2000)
	if rt.summonFlowerUsable(key, 1999) {
		t.Fatal("the delay did not hold")
	}
	if !rt.summonFlowerUsable(key, 2000) {
		t.Fatal("the delay outlived its deadline")
	}
	other := key
	other.division = "another"
	if !rt.summonFlowerUsable(other, 1999) {
		t.Fatal("another division shares the delay")
	}
}

/*
================
summonFlowerVictimKind

The fixture's ordinary monster, the victim every field test uses.
================
*/
const summonFlowerVictimKind = "MOB_CH_MANGNYANG"

/*
================
spawnVictimAt

One extra ordinary monster at a named point in the owner's population, as
a field target.
================
*/
func spawnVictimAt(t *testing.T, rt *Runtime, c *enterworld.Character, at simulation.Spawn) uint32 {
	t.Helper()
	lease, ok := rt.EntryPopulationLease(testDivision, c.Name)
	if !ok {
		t.Fatal("the owner has no population")
	}
	gid, spawned := rt.Monsters.SpawnQuestMonsterGID(simulation.QuestMonsterSpawn{
		Division: testDivision, Population: lease, Codename: summonFlowerVictimKind,
		Position: at, FixedPosition: true, NowMs: rt.Now().UnixMilli(),
	})
	if !spawned {
		t.Fatal("a victim could not spawn")
	}
	return gid
}

/*
================
TestSummonFlowerInRangePointsAreServed

The placement radius is ten metres, in the native world units the ground
pick carries (ten units to a metre): three metres and nine metres are both
served, and the eleven-metre refusal above keeps one outside.
================
*/
func TestSummonFlowerInRangePointsAreServed(t *testing.T) {
	for _, metres := range []float64{3, 9} {
		rt, _, c, ref := summonFlowerFixture(t, summonFlowerSkillRow(enterworld.SelectCaster|enterworld.SelectParty, 0))
		// One metre is ten world units.
		units := metres * 10
		result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), flowerClickPoint(rt, c, units, 0)))
		if !summonFlowerSuccess(result, 23) {
			t.Fatalf("%v m refused: %q", metres, result.DiagnosticRefusal)
		}
		flower := summonFlowerActor(t, rt, summonFlowerTestKind)
		if math.Abs(flower.Spawn.X-(960+units)) > 0.01 {
			t.Fatalf("%v m landed at %+v", metres, flower.Spawn)
		}
	}
}

/*
================
TestSummonFlowerRefusedInTheSokArena

An arena run refuses the flower with nothing spent.
================
*/
func TestSummonFlowerRefusedInTheSokArena(t *testing.T) {
	rt, _, c, ref := summonFlowerFixture(t, summonFlowerSkillRow(enterworld.SelectCaster|enterworld.SelectParty, 0))
	lease, ok := rt.EntryPopulationLease(testDivision, c.Name)
	if !ok {
		t.Fatal("the owner has no population")
	}
	rt.sookArena = &sookArenaRuntime{}
	rt.sookArena.runs.Store(simulation.WorldKey(testDivision, c.Name), &sookArenaRun{lease: lease})
	summonFlowerRefused(t, rt, c, ref, flowerClickPoint(rt, c, 1, 0))
	if held := summonScrollRowLeft(c, ref.Codename); held != 2 {
		t.Fatalf("the arena refusal spent a flower: %d left", held)
	}
}

/*
================
TestSummonFlowerOwnerLeavingRetiresBoth

The owner leaving the division (logout, disconnect, a division transfer)
retires the field, and the field's retirement takes its flower.
================
*/
func TestSummonFlowerOwnerLeavingRetiresBoth(t *testing.T) {
	rt, clock, c, ref := summonFlowerFixture(t, summonFlowerSkillRow(enterworld.SelectCaster|enterworld.SelectParty, 0))
	if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), flowerClickPoint(rt, c, 2, 0))); !summonFlowerSuccess(result, 23) {
		t.Fatalf("use refused: %q", result.DiagnosticRefusal)
	}
	objects := rt.SkillObjects.Snapshot()
	flowerGID := objects[0].AnchorGID
	// The owner's division membership ends before the next skill-object pass.
	rt.characterAdmissions.Delete(simulation.WorldKey(testDivision, c.Name))
	fieldPass(rt, clock)
	if len(rt.SkillObjects.Snapshot()) != 0 {
		t.Fatal("the field outlived its owner's membership")
	}
	clock.Advance(time.Millisecond)
	rt.Monsters.ExpireMonsterLifetimes(clock.NowMs())
	if rt.Monsters.QuestMonsterAlive(testDivision, flowerGID) {
		t.Fatal("the flower outlived its owner's membership")
	}
}

/*
================
TestSummonFlowerSlowFieldCapsAtMaxTargets

The field slows at most its row's eight targets, nearest first; the ninth
monster in radius stays untouched.
================
*/
func TestSummonFlowerSlowFieldCapsAtMaxTargets(t *testing.T) {
	skill := summonFlowerSkillRow(enterworld.SelectMonster, 2000)
	slow, known := abnormal.SourceIndex(0x736c)
	if !known {
		t.Fatal("the abnormal table has no slow source")
	}
	skill.Abnormal.Params[slow] = abnormal.Param{Present: true, Args: [6]uint32{600000, 100, 10}}
	rt, clock, c, ref := summonFlowerFixture(t, skill)
	point := flowerClickPoint(rt, c, 3, 0)
	if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), point)); !summonFlowerSuccess(result, 23) {
		t.Fatalf("use refused: %q", result.DiagnosticRefusal)
	}
	// Nine more monsters beside the fixture's victim: ten candidates for
	// eight slots.
	for i := 0; i < 9; i++ {
		at := point
		at.X += float64(10 + i)
		at.Z += float64(i % 3)
		spawnVictimAt(t, rt, c, at)
	}
	fieldGID := rt.SkillObjects.Snapshot()[0].Spawn.GID
	fieldPass(rt, clock)
	tracked := fieldsOf(rt, fieldGID).Tracked
	if len(tracked) != int(skill.TimedEffect.Field.MaxTargets) {
		t.Fatalf("the field tracks %d monsters, want the row's %d", len(tracked), skill.TimedEffect.Field.MaxTargets)
	}
	slowed := 0
	for _, actor := range rt.Monsters.InstancesInRegions(testDivision, []uint16{summonFlowerTestRegion}) {
		if actor.Abnormal != nil && actor.Abnormal.Has(abnormal.Slow) {
			slowed++
		}
	}
	if slowed != len(tracked) {
		t.Fatalf("%d monsters are slowed, want the %d tracked", slowed, len(tracked))
	}
}

/*
================
TestSummonFlowerSlowFieldDropsALeaver

A monster that walks out of the radius loses the slow the field placed and
stops being a recipient.
================
*/
func TestSummonFlowerSlowFieldDropsALeaver(t *testing.T) {
	skill := summonFlowerSkillRow(enterworld.SelectMonster, 2000)
	slow, known := abnormal.SourceIndex(0x736c)
	if !known {
		t.Fatal("the abnormal table has no slow source")
	}
	skill.Abnormal.Params[slow] = abnormal.Param{Present: true, Args: [6]uint32{600000, 100, 10}}
	rt, clock, c, ref := summonFlowerFixture(t, skill)
	victim := summonFlowerVictim(t, rt)
	point := flowerClickPoint(rt, c, 3, 0)
	if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), point)); !summonFlowerSuccess(result, 23) {
		t.Fatalf("use refused: %q", result.DiagnosticRefusal)
	}
	fieldGID := rt.SkillObjects.Snapshot()[0].Spawn.GID
	fieldPass(rt, clock)
	if held := fieldsOf(rt, fieldGID).Tracked; len(held) != 1 || held[0].GID != victim.Gid {
		t.Fatalf("the field tracks %+v, want the victim %d", held, victim.Gid)
	}
	// The victim walks a kilometre away before the next pass.
	mover, ok := rt.Monsters.Mover(testDivision, victim.Gid)
	if !ok {
		t.Fatal("the victim has no mover")
	}
	mover.Pose = monster.Pose{RegionID: victim.Spawn.RegionID, X: victim.Spawn.X + 1000, Y: victim.Spawn.Y, Z: victim.Spawn.Z,
		Heading: victim.SpawnHeading}
	if !rt.Monsters.CommitMover(testDivision, victim.Gid, mover) {
		t.Fatal("the victim could not move")
	}
	fieldPass(rt, clock)
	if held := fieldsOf(rt, fieldGID).Tracked; len(held) != 0 {
		t.Fatalf("the leaver is still tracked: %+v", held)
	}
	if live, ok := rt.Monsters.Get(testDivision, victim.Gid); ok && live.Abnormal != nil && live.Abnormal.Has(abnormal.Slow) {
		t.Fatal("the slow outlived the victim's stay")
	}
}

/*
================
TestSummonFlowerPartyBuffsWhileInside

The damage flower's (04) and barrier flower's (05) fields hold their party
instances only while a member stands inside.
================
*/
func TestSummonFlowerPartyBuffsWhileInside(t *testing.T) {
	for _, tc := range []struct {
		name     string
		damage   bool
		incoming bool
	}{
		{"04 damage rate", true, false},
		{"05 incoming reduction", false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			skill := summonFlowerSkillRow(enterworld.SelectCaster|enterworld.SelectParty, 0)
			skill.TimedEffect.Attributes.DamageRate = tc.damage
			skill.TimedEffect.IncomingReduction = tc.incoming
			rt, clock, c, ref := summonFlowerFixture(t, skill)
			mate := nearbyCharacter(rt, c, 12, "flower-mate", 5)
			rt.RewardParties = func(string) []RewardParty {
				return []RewardParty{{Members: []uint32{enterworld.ObjectIDForCharacter(c), enterworld.ObjectIDForCharacter(mate)}}}
			}
			if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), flowerClickPoint(rt, c, 2, 0))); !summonFlowerSuccess(result, 23) {
				t.Fatalf("use refused: %q", result.DiagnosticRefusal)
			}
			fieldGID := rt.SkillObjects.Snapshot()[0].Spawn.GID
			fieldPass(rt, clock)
			if _, held := rt.fieldInstance(testDivision, mate.Name, skill.ID); !held {
				t.Fatal("the party member holds no instance while inside")
			}
			// The member walks out of the radius.
			rt.Worlds.Update(simulation.WorldKey(testDivision, mate.Name),
				func() simulation.WorldState { return simulation.SeedWorldState(mate) },
				func(world *simulation.WorldState) { world.Spawn.X += 1000 })
			fieldPass(rt, clock)
			if _, held := rt.fieldInstance(testDivision, mate.Name, skill.ID); held {
				t.Fatal("the instance outlived the member's stay")
			}
			if held := fieldsOf(rt, fieldGID).Tracked; len(held) != 1 || held[0].GID != enterworld.ObjectIDForCharacter(c) {
				t.Fatalf("the field tracks %+v, want only the caster", held)
			}
		})
	}
}

/*
================
TestSummonFlowerIsNoTarget

The flower is no victim to any area, pet or monster path: no candidate
scan hands it back, and the direct attack refusal answers it. The target
resolver still resolves it, as it always did for a protected actor, so the
attack path reaches that 0x3020 refusal (see the basic-attack test).
================
*/
func TestSummonFlowerIsNoTarget(t *testing.T) {
	rt, clock, c, ref := summonFlowerFixture(t, summonFlowerSkillRow(enterworld.SelectCaster|enterworld.SelectParty, 0))
	if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), flowerClickPoint(rt, c, -20, 0))); !summonFlowerSuccess(result, 23) {
		t.Fatalf("use refused: %q", result.DiagnosticRefusal)
	}
	flower := summonFlowerActor(t, rt, summonFlowerTestKind)
	if !monsterBodyProtected(flower) {
		t.Fatal("the flower is not protected")
	}
	if code := rt.monsterTargetRefusal(testDivision, c, flower, clock.NowMs()); code != 0x3020 {
		t.Fatalf("the attack refusal = %#x, want 0x3020", code)
	}
	if target, handled, ok := rt.resolveMonsterOrPlayerTarget(testDivision, c, flower.Gid, clock.NowMs()); !ok || !handled ||
		target.monster == nil || target.monster.Gid != flower.Gid {
		t.Fatal("the target resolver no longer resolves the flower, so its 0x3020 answer is unreachable")
	}
	lease, ok := rt.EntryPopulationLease(testDivision, c.Name)
	if !ok {
		t.Fatal("the owner has no population")
	}
	flowerAt := simulation.Spawn{RegionID: flower.Spawn.RegionID, X: flower.Spawn.X, Y: flower.Spawn.Y, Z: flower.Spawn.Z}
	for _, candidate := range rt.Monsters.CombatCandidatesInPopulation(testDivision, lease,
		flowerAt, 100, clock.NowMs(), false) {
		if candidate.Gid == flower.Gid {
			t.Fatal("a candidate scan handed the flower back")
		}
	}
	for _, area := range rt.areaCandidates(areaQuery{
		division: testDivision, lease: lease, caster: c, center: flowerAt, reach: 100,
		selects: areaSelectObjects, now: clock.NowMs(),
	}) {
		if area.target.gid == flower.Gid {
			t.Fatal("an area query admitted the flower")
		}
	}
	// A combat trap planted right on the flower never triggers on it (radius 10
	// covers the flower at distance 0 while leaving the fixture victim 23 units away).
	trap, err := rt.SkillObjects.Create(skillobject.Object{
		Division: testDivision, Population: lease, OwnerGID: enterworld.ObjectIDForCharacter(c), OwnerName: c.Name,
		CreatedMs: clock.NowMs(),
		Program:   skillobject.Program{SkillID: 1, DurationMs: 60000, ScanMs: 100, Radius: 10, Combat: true, OwnerDistance: 1000},
		Spawn:     wire.SkillObjectSpawn{Region: flower.Spawn.RegionID, X: float32(flower.Spawn.X), Y: float32(flower.Spawn.Y), Z: float32(flower.Spawn.Z)},
	})
	if err != nil {
		t.Fatalf("trap create failed: %v", err)
	}
	clock.Advance(101 * time.Millisecond)
	rt.AdvanceSkillObjects(clock.NowMs(), nil)
	if fieldsOf(rt, trap.Spawn.GID).Spawn.GID == 0 {
		t.Fatal("the combat trap triggered on the inert flower")
	}
}

/*
================
TestSummonFlowerSlowFieldLeavesAnotherCastersSlow

The field clears only the slot its own source placed. A stronger slow from
another caster survives the field's retirement, so one flower never strips
a player's slow.
================
*/
func TestSummonFlowerSlowFieldLeavesAnotherCastersSlow(t *testing.T) {
	skill := summonFlowerSkillRow(enterworld.SelectMonster, 2000)
	slow, known := abnormal.SourceIndex(0x736c)
	if !known {
		t.Fatal("the abnormal table has no slow source")
	}
	skill.Abnormal.Params[slow] = abnormal.Param{Present: true, Args: [6]uint32{600000, 100, 10}}
	rt, clock, c, ref := summonFlowerFixture(t, skill)
	mate := nearbyCharacter(rt, c, 13, "other-caster", 6)
	victim := summonFlowerVictim(t, rt)
	if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), flowerClickPoint(rt, c, 3, 0))); !summonFlowerSuccess(result, 23) {
		t.Fatalf("use refused: %q", result.DiagnosticRefusal)
	}
	objects := rt.SkillObjects.Snapshot()
	fieldGID, flowerGID := objects[0].Spawn.GID, objects[0].AnchorGID
	fieldPass(rt, clock)
	if held := fieldsOf(rt, fieldGID).Tracked; len(held) != 1 || held[0].GID != victim.Gid {
		t.Fatalf("the field tracks %+v, want the victim %d", held, victim.Gid)
	}
	// Another caster's stronger slow replaces the field's slot.
	other := []abnormal.Record{{
		Status: abnormal.Slow, DurationMs: 600000, Chance: 100, Grade: 11,
		SourceGID: enterworld.ObjectIDForCharacter(mate), SourceName: mate.Name,
	}}
	if _, _, held := rt.Monsters.ApplyFieldStatus(testDivision, victim.Gid, other[0]); !held {
		t.Fatal("the other caster's slow did not land")
	}
	// The field retires: its own source no longer holds the slot.
	rt.Monsters.ExpireQuestMonster(testDivision, flowerGID, clock.NowMs())
	clock.Advance(time.Millisecond)
	rt.Monsters.ExpireMonsterLifetimes(clock.NowMs())
	fieldPass(rt, clock)
	live, ok := rt.Monsters.Get(testDivision, victim.Gid)
	if !ok || live.Abnormal == nil || !live.Abnormal.Has(abnormal.Slow) {
		t.Fatal("the field stripped another caster's slow")
	}
	if slot := live.Abnormal.Slots[abnormal.Slow]; slot.SourceGID != enterworld.ObjectIDForCharacter(mate) {
		t.Fatalf("the surviving slow names %d, want the other caster %d", slot.SourceGID, enterworld.ObjectIDForCharacter(mate))
	}
}

/*
================
TestSummonFlowerSlowFieldLeavesOwnersOwnSlow

The slow flower stamps its slow with the field object's GID, not the owner's
character GID. When the owner's own stronger slow lands on the same monster,
later field passes drop it from Tracked and leaving/retiring never strips
the owner's slow.
================
*/
func TestSummonFlowerSlowFieldLeavesOwnersOwnSlow(t *testing.T) {
	skill := summonFlowerSkillRow(enterworld.SelectMonster, 2000)
	slow, known := abnormal.SourceIndex(0x736c)
	if !known {
		t.Fatal("the abnormal table has no slow source")
	}
	skill.Abnormal.Params[slow] = abnormal.Param{Present: true, Args: [6]uint32{600000, 100, 10}}
	rt, clock, c, ref := summonFlowerFixture(t, skill)
	victim := summonFlowerVictim(t, rt)
	if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), flowerClickPoint(rt, c, 3, 0))); !summonFlowerSuccess(result, 23) {
		t.Fatalf("use refused: %q", result.DiagnosticRefusal)
	}
	objects := rt.SkillObjects.Snapshot()
	fieldGID, flowerGID := objects[0].Spawn.GID, objects[0].AnchorGID
	fieldPass(rt, clock)
	if held := fieldsOf(rt, fieldGID).Tracked; len(held) != 1 || held[0].GID != victim.Gid {
		t.Fatalf("the field tracks %+v, want the victim %d", held, victim.Gid)
	}
	// The owner's own stronger slow (SourceGID == character GID) replaces the field's slot.
	ownerGID := enterworld.ObjectIDForCharacter(c)
	ownerSlow := abnormal.Record{
		Status: abnormal.Slow, DurationMs: 600000, Chance: 100, Grade: 11,
		SourceGID: ownerGID, SourceName: c.Name,
	}
	if _, _, held := rt.Monsters.ApplyFieldStatus(testDivision, victim.Gid, ownerSlow); !held {
		t.Fatal("the owner's stronger slow did not land")
	}
	// Another pass sees the slot is held by the owner, not the field, so it drops tracking.
	fieldPass(rt, clock)
	if held := fieldsOf(rt, fieldGID).Tracked; len(held) != 0 {
		t.Fatalf("the field still tracks %+v while owner holds the slow", held)
	}
	if live, ok := rt.Monsters.Get(testDivision, victim.Gid); !ok || live.Abnormal == nil || !live.Abnormal.Has(abnormal.Slow) {
		t.Fatal("the owner's slow vanished on the next field pass")
	}
	// Retiring the flower never strips the owner's stronger slow.
	rt.Monsters.ExpireQuestMonster(testDivision, flowerGID, clock.NowMs())
	clock.Advance(time.Millisecond)
	rt.Monsters.ExpireMonsterLifetimes(clock.NowMs())
	fieldPass(rt, clock)
	live, ok := rt.Monsters.Get(testDivision, victim.Gid)
	if !ok || live.Abnormal == nil || !live.Abnormal.Has(abnormal.Slow) {
		t.Fatal("the field stripped the owner's own slow on retirement")
	}
	if slot := live.Abnormal.Slots[abnormal.Slow]; slot.SourceGID != ownerGID {
		t.Fatalf("the surviving slow names %d, want the owner %d", slot.SourceGID, ownerGID)
	}
}

/*
================
TestSummonFlowerSlowFieldOwnerLeavingClearsSlow

When the owner leaves the division (ForgetCharacter -> ForgetAbnormalSource
by character GID and name), the field's slow record carries SourceName == ""
so ForgetAbnormalSource cannot zero the field's SourceGID; on the next pass
the field retires and clears the monster's slow.
================
*/
func TestSummonFlowerSlowFieldOwnerLeavingClearsSlow(t *testing.T) {
	skill := summonFlowerSkillRow(enterworld.SelectMonster, 2000)
	slow, known := abnormal.SourceIndex(0x736c)
	if !known {
		t.Fatal("the abnormal table has no slow source")
	}
	skill.Abnormal.Params[slow] = abnormal.Param{Present: true, Args: [6]uint32{600000, 100, 10}}
	rt, clock, c, ref := summonFlowerFixture(t, skill)
	victim := summonFlowerVictim(t, rt)
	if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), flowerClickPoint(rt, c, 3, 0))); !summonFlowerSuccess(result, 23) {
		t.Fatalf("use refused: %q", result.DiagnosticRefusal)
	}
	objects := rt.SkillObjects.Snapshot()
	fieldGID, flowerGID := objects[0].Spawn.GID, objects[0].AnchorGID
	fieldPass(rt, clock)
	if held := fieldsOf(rt, fieldGID).Tracked; len(held) != 1 || held[0].GID != victim.Gid {
		t.Fatalf("the field tracks %+v, want the victim %d", held, victim.Gid)
	}
	live, ok := rt.Monsters.Get(testDivision, victim.Gid)
	if !ok || live.Abnormal == nil || !live.Abnormal.Has(abnormal.Slow) {
		t.Fatal("the victim is not slowed")
	}
	slot := live.Abnormal.Slots[abnormal.Slow]
	if slot.SourceGID != fieldGID || slot.SourceName != "" {
		t.Fatalf("the field slow slot = {GID:%d Name:%q}, want {GID:%d Name:\"\"}", slot.SourceGID, slot.SourceName, fieldGID)
	}
	// Owner logs out / leaves the division: ForgetCharacter runs ForgetAbnormalSource
	// with the owner's GID and name and drops the population lease.
	rt.ForgetCharacter(testDivision, c.Name)
	if live, ok := rt.Monsters.Get(testDivision, victim.Gid); !ok || live.Abnormal == nil ||
		live.Abnormal.Slots[abnormal.Slow].SourceGID != fieldGID {
		t.Fatalf("ForgetCharacter zeroed the field's SourceGID: %+v", live.Abnormal)
	}
	removed := publishedOpcodes(fieldPassFrames(rt, clock))
	if len(rt.SkillObjects.Snapshot()) != 0 {
		t.Fatal("the field outlived its owner's departure")
	}
	if live, ok := rt.Monsters.Get(testDivision, victim.Gid); ok && live.Abnormal != nil && live.Abnormal.Has(abnormal.Slow) {
		t.Fatal("the monster's slow survived the owner leaving and field retiring")
	}
	if !removed[0x376f] || !removed[simulation.OpVitalsUpdate] {
		t.Fatalf("the slow's removal frames %v, want 0x376F and the abnormal mask", removed)
	}
	clock.Advance(time.Millisecond)
	rt.Monsters.ExpireMonsterLifetimes(clock.NowMs())
	if rt.Monsters.QuestMonsterAlive(testDivision, flowerGID) {
		t.Fatal("the flower outlived its field")
	}
}

/*
================
TestSummonFlowerBasicAttackIsRefused0x3020

A direct basic attack on the flower answers the native 0x3020 refusal, as
it does on any protected actor: the unscannable scenery flag is not a new
refusal, and a spawned body-mode-2 non-inert monster keeps the same 0x3020
answer through beginBasicAttack.
================
*/
func TestSummonFlowerBasicAttackIsRefused0x3020(t *testing.T) {
	rt, clock, c, ref := summonFlowerFixture(t, summonFlowerSkillRow(enterworld.SelectCaster|enterworld.SelectParty, 0))
	point := flowerClickPoint(rt, c, 2, 0)
	if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), point)); !summonFlowerSuccess(result, 23) {
		t.Fatalf("use refused: %q", result.DiagnosticRefusal)
	}
	flower := summonFlowerActor(t, rt, summonFlowerTestKind)
	result := rt.beginBasicAttack(testDivision, c, wire.BasicAttackEngage{TargetGid: flower.Gid}, clock.NowMs(), rt.handlerDoors())
	// The 0xB245 failure carries one notice byte: 0x3020's low byte 0x20.
	if len(result.Frames) != 1 || result.Frames[0].Opcode != wire.OpSkillCastResult ||
		len(result.Frames[0].Payload) != 2 || result.Frames[0].Payload[0] != 2 ||
		result.Frames[0].Payload[1] != 0x20 {
		t.Fatalf("a basic attack on the flower answered %+v, want the 0x3020 refusal (%#x)", result, 0x20)
	}
	// A spawned non-inert body-mode-2 monster (the Pandora box) answers the same 0x3020.
	lease, ok := rt.EntryPopulationLease(testDivision, c.Name)
	if !ok {
		t.Fatal("the owner has no population")
	}
	boxGID, spawned := rt.Monsters.SpawnQuestMonsterGID(simulation.QuestMonsterSpawn{
		Division: testDivision, Population: lease, Codename: summonFlowerVictimKind,
		Position: point, FixedPosition: true, NowMs: clock.NowMs(), BodyStatus: 2,
	})
	if !spawned {
		t.Fatal("the body-mode-2 monster did not spawn")
	}
	boxResult := rt.beginBasicAttack(testDivision, c, wire.BasicAttackEngage{TargetGid: boxGID}, clock.NowMs(), rt.handlerDoors())
	if len(boxResult.Frames) != 1 || boxResult.Frames[0].Opcode != wire.OpSkillCastResult ||
		len(boxResult.Frames[0].Payload) != 2 || boxResult.Frames[0].Payload[0] != 2 ||
		boxResult.Frames[0].Payload[1] != 0x20 {
		t.Fatalf("a basic attack on the body-mode-2 monster answered %+v, want the 0x3020 refusal (%#x)", boxResult, 0x20)
	}
}
