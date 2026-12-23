/*
===========================================================================

uniquevariant_bypass_test.go - the build lock on the indirect lanes

Port-only (SRO_STR_INT_UNIQUES, SRO_SERVER_MISSIONS: the Enraged
variants). A build-locked unique admits only its build's players on
every lane a player drives, the indirect ones included: a tempted
monster (no build at all) never strikes one, a masked member's Scream
Mask stun and a slow flower's field follow the member's and the owner's
build as their hits do. The fixture character is balanced (20 / 20):
the INT build.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
lockSTR
================
*/
func lockSTR(ref *monster.MonsterRef) {
	ref.UniqueBuild = monster.UniqueBuildSTR
}

/*
================
TestTemptedMonsterLeavesABuildLockedUniqueAlone

The tempted monster never strikes its STR-locked neighbour: the fight is
refused at its admission, so the neighbour keeps every hit point.
================
*/
func TestTemptedMonsterLeavesABuildLockedUniqueAlone(t *testing.T) {
	f := newTemptationFightTuned(t, 0, lockSTR)
	f.castTemptation(t)
	tempted, _ := f.rt.Monsters.Get(testDivision, f.a.Gid)
	if tempted.Abnormal == nil || !tempted.Abnormal.Has(abnormal.Confusion) {
		t.Fatal("Temptation did not land: the test proves nothing")
	}
	if _, admitted := f.rt.monsterFightAdmitted(testDivision, tempted, f.b.Gid); admitted {
		t.Fatal("a tempted monster was admitted against a build-locked unique")
	}
	bHP := f.hp(f.b.Gid)
	f.run(func() bool { return f.hp(f.b.Gid) < bHP })
	if f.hp(f.b.Gid) != bHP {
		t.Fatalf("the build-locked unique took a tempted monster's hit: HP %d -> %d", bHP, f.hp(f.b.Gid))
	}
}

/*
================
screamMaskOnLocked

The combat fixture with an STR-locked monster, the member standing on
it under a Warlock's Scream Mask link, and the roll always proccing.
================
*/
func screamMaskOnLocked(t *testing.T) (*Runtime, *fakeClock, *enterworld.Character, monster.Instance, monster.Pose) {
	t.Helper()
	rt, clock, c, target := newCombatTestRuntimeMonsterTuned(t, 1000000, 1, 0, lockSTR)
	rt.CombatRoll = func() (uint32, error) { return 0, nil }
	skill := shippedOffense(t, "SKILL_EU_WARLOCK_SOULA_STUNLINK_A_07")
	rt.deps.SkillData().(staticSkillSource)[skill.ID] = skill
	warlock := nearbyCharacter(rt, c, 20, "warlock", 30)
	mover, ok := rt.Monsters.Mover(testDivision, target.Gid)
	if !ok {
		t.Fatal("fixture monster has no mover")
	}
	pose := mover.LivePoseAt(clock.NowMs(), nil)
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) },
		func(w *simulation.WorldState) {
			w.Spawn = simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z}
			w.SpawnSet = true
		})
	l := statuseffect.Link{DivisionID: testDivision, SourceName: warlock.Name, TargetName: c.Name,
		SourceGID: enterworld.ObjectIDForCharacter(warlock), TargetGID: enterworld.ObjectIDForCharacter(c),
		SourceToken: 100, TargetToken: 101, SkillID: skill.ID, SkillGroup: skill.Group, MaxOutgoing: 2, MaxDistance: 1500,
		ScreamRange: skill.TimedEffect.Link.ScreamRange, ExpiresAtMs: clock.NowMs() + 60000}
	if code := rt.effects.ApplyLink(l); code != 0 {
		t.Fatal(code)
	}
	return rt, clock, c, target, pose
}

/*
================
TestScreamMaskFollowsTheMemberBuild

An INT member's Scream Mask never stuns an STR-locked attacker; once the
member is a STR build, it does.
================
*/
func TestScreamMaskFollowsTheMemberBuild(t *testing.T) {
	rt, clock, c, target, pose := screamMaskOnLocked(t)
	stunned := func() bool {
		live, _ := rt.Monsters.Get(testDivision, target.Gid)
		return live.Abnormal != nil && live.Abnormal.Slots[abnormal.Stun].Active
	}
	if out := rt.screamMaskMonster(testDivision, c, 0, target, pose, clock.NowMs()); len(out.Broadcast) != 0 || stunned() {
		t.Fatal("an INT member's Scream Mask stunned an STR-locked unique")
	}
	c.Strength = testInt64(300)
	if out := rt.screamMaskMonster(testDivision, c, 0, target, pose, clock.NowMs()); len(out.Broadcast) == 0 || !stunned() {
		t.Fatal("a STR member's Scream Mask did not stun its own build's unique")
	}
}

/*
================
TestSlowFieldFollowsTheOwnerBuild

A slow flower's field never holds an STR-locked unique for an INT owner;
the field tracks nobody and the unique keeps its pace.
================
*/
func TestSlowFieldFollowsTheOwnerBuild(t *testing.T) {
	skill := summonFlowerSkillRow(enterworld.SelectMonster, 2000)
	slow, known := abnormal.SourceIndex(0x736c)
	if !known {
		t.Fatal("the abnormal table has no slow source")
	}
	skill.Abnormal.Params[slow] = abnormal.Param{Present: true, Args: [6]uint32{600000, 100, 10}}
	rt, clock, c, ref := summonFlowerFixtureTuned(t, skill, lockSTR)
	point := flowerClickPoint(rt, c, 3, 0)
	if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), point)); !summonFlowerSuccess(result, 23) {
		t.Fatalf("use refused: %q", result.DiagnosticRefusal)
	}
	fieldGID := rt.SkillObjects.Snapshot()[0].Spawn.GID
	victim := summonFlowerVictim(t, rt)
	if victim.Ref.UniqueBuild != monster.UniqueBuildSTR {
		t.Fatal("the victim is not build-locked: the test proves nothing")
	}
	fieldPassFrames(rt, clock)
	if held := fieldsOf(rt, fieldGID).Tracked; len(held) != 0 {
		t.Fatalf("the field holds %+v, want nobody", held)
	}
	if live, ok := rt.Monsters.Get(testDivision, victim.Gid); !ok || live.Abnormal != nil && live.Abnormal.Has(abnormal.Slow) {
		t.Fatal("an INT owner's field slowed an STR-locked unique")
	}
}
