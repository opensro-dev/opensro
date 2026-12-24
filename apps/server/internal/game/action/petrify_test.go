/*
===========================================================================

petrify_test.go - the stone curse: its instance frame, its refusal and fitp

Two native contracts share the curse: the skill instance it installs on the
victim (0xB0BD) and the mob target checks that refuse a petrified player
(char+0xC44). The fitp cast is the third: a shape-3 release selects from the
point stored at preparation.

===========================================================================
*/

package action

import (
	"encoding/binary"
	"testing"
	"time"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
stoneCurseTestRow

The fixture's basic attack row carrying the Undine stone curse: the snts
pulses of MSKILL_GOD_GHOST_UNDINE_A1_ATTACK03 (5000 5 3000) with its dura
lifetime. Its att values stay the fixture's own, so a landed hit is damage
one and the test reads the status, not the formula.
================
*/
func stoneCurseTestRow(rt *Runtime) enterworld.SkillRow {
	skills := rt.deps.SkillData().(staticSkillSource)
	row := skills[2]
	row.Attack.Min, row.Attack.Max = 1, 1
	row.Abnormal.Stone = abnormal.StoneCurse{
		Present: true, SkillID: row.ID,
		DelayMs: 5000, Percent: 5, PeriodMs: 3000, DurationMs: 30000,
	}
	skills[row.ID] = row
	return row
}

/*
================
findAttachedEffect

The first attached-effect frame in a publication, decoded: the wire names
the victim, the skill row and the instance token (wire.AttachedEffect).
================
*/
func findAttachedEffect(frames []simulation.Frame) (gid, skillID, token uint32, ok bool) {
	for _, frame := range frames {
		if frame.Opcode != wire.OpAttachedEffect || len(frame.Payload) < 12 {
			continue
		}
		return binary.LittleEndian.Uint32(frame.Payload[0:]),
			binary.LittleEndian.Uint32(frame.Payload[4:]),
			binary.LittleEndian.Uint32(frame.Payload[8:]), true
	}
	return 0, 0, 0, false
}

/*
================
endedEffectTokens

Every ended-instance token in a publication, in frame order.
================
*/
func endedEffectTokens(t *testing.T, frames []simulation.Frame) []uint32 {
	t.Helper()
	var tokens []uint32
	for _, frame := range frames {
		if frame.Opcode != wire.OpEndedEffectInstances {
			continue
		}
		ended, err := wire.DecodeEndedEffectInstances(frame.Payload)
		if err != nil {
			t.Fatalf("ended-instance frame: %v", err)
		}
		tokens = append(tokens, ended.InstanceTokens...)
	}
	return tokens
}

/*
================
divisionFrames

Every frame of a tick's routed bursts, whatever the recipient.
================
*/
func divisionFrames(bursts []simulation.DivisionFrames) []simulation.Frame {
	var out []simulation.Frame
	for _, burst := range bursts {
		out = append(out, burst.Frames...)
	}
	return out
}

/*
================
TestMonsterStoneCursePublishesAttachedInstance

A landed monster snts hit installs the skill instance on the victim: the
publication names the victim's gid, the skill row's id and the instance
token. The slot's natural expiry retires the same token.
================
*/
func TestMonsterStoneCursePublishesAttachedInstance(t *testing.T) {
	rt, clock, c, mob := newCombatTestRuntime(t, 1000)
	row := stoneCurseTestRow(rt)
	mob.Ref.DefaultSkillIDs[0] = row.ID
	gid := enterworld.ObjectIDForCharacter(c)
	result := rt.MonsterBasicAttack(testDivision, mob, gid, row.ID, clock.NowMs())
	if !result.Accepted {
		t.Fatalf("stone hit refused: %+v", result)
	}
	if block := rt.playerAbnormal(testDivision, c.Name); block == nil || block.Mask&abnormal.Petrify.Bit() == 0 {
		t.Fatal("the stone curse did not land")
	}
	attachedGID, skillID, token, ok := findAttachedEffect(result.Frames)
	if !ok || attachedGID != gid || skillID != row.ID || token == 0 {
		t.Fatalf("attached effect = gid %d skill %d token %d ok %v, want gid %d skill %d with a token",
			attachedGID, skillID, token, ok, gid, row.ID)
	}
	tokens := endedEffectTokens(t, divisionFrames(rt.advancePlayerAbnormals(clock.NowMs()+30001)))
	if len(tokens) != 1 || tokens[0] != token {
		t.Fatalf("expiry ended %v, want the standing instance %d", tokens, token)
	}
}

/*
================
TestMonsterStoneCurseClearAllEndsInstance

Death and a town teleport clear every slot; the stone's instance retires
under the token it was attached with.
================
*/
func TestMonsterStoneCurseClearAllEndsInstance(t *testing.T) {
	rt, clock, c, mob := newCombatTestRuntime(t, 1000)
	row := stoneCurseTestRow(rt)
	mob.Ref.DefaultSkillIDs[0] = row.ID
	result := rt.MonsterBasicAttack(testDivision, mob, enterworld.ObjectIDForCharacter(c), row.ID, clock.NowMs())
	if !result.Accepted {
		t.Fatalf("stone hit refused: %+v", result)
	}
	_, _, token, ok := findAttachedEffect(result.Frames)
	if !ok {
		t.Fatal("no attached effect to end")
	}
	owner := rt.clearPlayerAbnormalInDoor(testDivision, c, clock.NowMs()+1)
	if owner == nil {
		t.Fatal("clear-all found no block")
	}
	tokens := endedEffectTokens(t, simFrames(rt.playerAbnormalPublication(testDivision, c, owner).public))
	if len(tokens) != 1 || tokens[0] != token {
		t.Fatalf("clear-all ended %v, want the standing instance %d", tokens, token)
	}
}

/*
================
TestPetrifiedPlayerSpawnRowCarriesTheCurse

#5282: the curse stands in the abnormal block, outside the effect
registry the spawn projection reads, so a peer who comes into view
after it landed saw neither stone nor icon. The spawn row a new
observer receives must carry the curse's skill id, instance token and
remaining time, and must drop it once the curse's time runs out.
================
*/
func TestPetrifiedPlayerSpawnRowCarriesTheCurse(t *testing.T) {
	rt, clock, c, mob := newCombatTestRuntime(t, 1000)
	row := stoneCurseTestRow(rt)
	skills := rt.deps.SkillData().(staticSkillSource)
	spawnRow := skills[row.ID]
	spawnRow.SpawnToken, spawnRow.SpawnStatus = true, true
	skills[row.ID] = spawnRow
	mob.Ref.DefaultSkillIDs[0] = row.ID
	landed := clock.NowMs()
	result := rt.MonsterBasicAttack(testDivision, mob, enterworld.ObjectIDForCharacter(c), row.ID, landed)
	if !result.Accepted {
		t.Fatalf("stone hit refused: %+v", result)
	}
	_, _, token, ok := findAttachedEffect(result.Frames)
	if !ok || token == 0 {
		t.Fatal("the curse published no instance")
	}
	rows := rt.spawnEntrySkillsAt(testDivision, c.Name, landed+1000)
	if len(rows) != 1 || rows[0].ID != row.ID {
		t.Fatalf("spawn row after the curse landed: %+v, want the curse skill %d", rows, row.ID)
	}
	if rows[0].Token == nil || *rows[0].Token != token {
		t.Fatalf("spawn row token %+v, want the standing instance %d", rows[0].Token, token)
	}
	if rows[0].Remaining == nil || *rows[0].Remaining != 29000 {
		t.Fatalf("spawn row remaining %+v, want 29000 of the 30000 ms curse", rows[0].Remaining)
	}
	if got := rt.spawnEntrySkillsAt(testDivision, c.Name, landed+30001); len(got) != 0 {
		t.Fatalf("spawn row kept the expired curse: %+v", got)
	}
}

/*
================
TestPetrifyRefusedSecondCursePublishesNothing

A same-grade curse does not replace the standing one (Block.Apply), and an
instance the block refused must not reach the wire: no second attach and
no retirement of the first.
================
*/
func TestPetrifyRefusedSecondCursePublishesNothing(t *testing.T) {
	rt, clock, c, mob := newCombatTestRuntime(t, 1000)
	row := stoneCurseTestRow(rt)
	mob.Ref.DefaultSkillIDs[0] = row.ID
	result := rt.MonsterBasicAttack(testDivision, mob, enterworld.ObjectIDForCharacter(c), row.ID, clock.NowMs())
	if !result.Accepted {
		t.Fatalf("stone hit refused: %+v", result)
	}
	_, _, token, ok := findAttachedEffect(result.Frames)
	if !ok {
		t.Fatal("the first curse published no instance")
	}
	// The monster lane would now refuse the command (part B), so replay the
	// hit the way a second caster's roll would: a fresh record and token.
	owner := rt.newPlayerAbnormalOwner(testDivision, c, clock.NowMs()+1)
	self := enterworld.ObjectIDForCharacter(c)
	owner.applyHit(abnormal.HitContext{}, []abnormal.Record{{
		Status: abnormal.Petrify, Grade: 1, DurationMs: 30000,
		SourceGID: self, SkillID: row.ID, InstanceToken: token + 1,
	}})
	published := simFrames(rt.playerAbnormalPublication(testDivision, c, owner).public)
	if gid, skillID, second, attached := findAttachedEffect(published); attached {
		t.Fatalf("refused curse attached gid %d skill %d token %d", gid, skillID, second)
	}
	if ended := endedEffectTokens(t, published); len(ended) != 0 {
		t.Fatalf("refused curse ended instances %v", ended)
	}
	if got := rt.playerAbnormal(testDivision, c.Name).Slots[abnormal.Petrify].InstanceToken; got != token {
		t.Fatalf("standing instance token %d, want the first %d", got, token)
	}
}

/*
================
TestMonsterAttackCommandRefusesPetrifiedPlayer

The mob target checks refuse a player whose stone instance stands; the
command lands nothing. Natively these are selection checks, so a release
is not re-checked - only the command path is.
================
*/
func TestMonsterAttackCommandRefusesPetrifiedPlayer(t *testing.T) {
	rt, clock, c, mob := newCombatTestRuntime(t, 1000)
	mob.Ref.DefaultSkillIDs[0] = 2
	block := &abnormal.Block{Mask: abnormal.Petrify.Bit()}
	block.Slots[abnormal.Petrify] = abnormal.Slot{
		Record: abnormal.Record{Status: abnormal.Petrify, Grade: 1, DurationMs: 30000},
		Active: true, StartedAt: clock.NowMs(),
	}
	rt.storePlayerAbnormal(testDivision, c.Name, block)
	hp := enterworld.CurrentHP(c)
	result := rt.MonsterBasicAttack(testDivision, mob, enterworld.ObjectIDForCharacter(c), 2, clock.NowMs()+1)
	if result.Accepted || result.Refusal != simulation.MonsterAttackCommandRejected {
		t.Fatalf("petrified target admitted: %+v", result)
	}
	if enterworld.CurrentHP(c) != hp {
		t.Fatalf("petrified target took damage: %d -> %d", hp, enterworld.CurrentHP(c))
	}
}

/*
================
fitpTestRow

The Undine stone skill as the shard authors it: preparing 3000, dura 2000,
range 200, att, efr kind 1 shape 3 width 20 for 3 targets, stns and fitp.
================
*/
func fitpTestRow(id uint32) enterworld.SkillRow {
	return enterworld.SkillRow{
		ID:                      id,
		Codename:                "MSKILL_TEST_UNDINE_ATTACK03",
		CombatPinned:            true,
		TargetRequired:          true,
		TimingPinned:            true,
		ActionCastingTimeMs:     3000,
		ActionCastingTimePinned: true,
		ActionDurationMs:        2000,
		ActionDurationPinned:    true,
		CoolTimeMs:              5000,
		ActionRange:             200,
		ActionRangePinned:       true,
		AIWeight:                100,
		Attack: enterworld.SkillAttack{
			Present: true, Flags: 5, Percent: 100, Min: 1, Max: 1, Value5: 100, ImpactCount: 1,
		},
		ActionArea: enterworld.SkillOffensiveArea{
			Radius: 20, MaxTargets: 3, Shape: 3, Select: 24,
		},
		Abnormal: abnormal.SkillParams{Stone: abnormal.StoneCurse{
			Present: true, SkillID: id,
			DelayMs: 5000, Percent: 5, PeriodMs: 3000, DurationMs: 30000,
		}},
		FixTargetPosition: true,
	}
}

/*
================
addPetrifyTestPlayer

A second player beside the fixture's caster, in its own world entry so
movement of one leaves the other where it was.
================
*/
func addPetrifyTestPlayer(door *storeDoor, caster *enterworld.Character, id int64, name string, x, z float64) *enterworld.Character {
	player := *caster
	player.ID, player.Name = id, name
	player.CurrentHP, player.CurrentMP = testInt64(100), testInt64(10000)
	world := *caster.World
	spawn := *caster.World.Spawn
	spawn.X, spawn.Z = &x, &z
	world.Spawn = &spawn
	player.World = &world
	door.inner[testDivision] = append(door.inner[testDivision], &player)
	return &player
}

/*
================
moveTestPlayer

Move one player's live world position, the walk the release reads.
================
*/
func moveTestPlayer(rt *Runtime, c *enterworld.Character, x, z float64) {
	moveTestPlayerRegion(rt, c, uint16(*c.World.Spawn.RegionID), x, z)
}

/*
================
moveTestPlayerRegion

Move one player to a region on another plane, the floor change a prepared
cast no longer follows.
================
*/
func moveTestPlayerRegion(rt *Runtime, c *enterworld.Character, region uint16, x, z float64) {
	key := simulation.WorldKey(testDivision, c.Name)
	rt.Worlds.Update(key,
		func() simulation.WorldState { return simulation.SeedWorldState(c) },
		func(world *simulation.WorldState) { world.Spawn.RegionID, world.Spawn.X, world.Spawn.Z = region, x, z })
}

/*
================
sawCastRelease

Whether a publication carries a mode-1 release, as opposed to the mode-2
finalize a cancelled cast gets.
================
*/
func sawCastRelease(frames []simulation.Frame) bool {
	for _, frame := range frames {
		if frame.Opcode == wire.OpSkillEffectControl && len(frame.Payload) > 0 && frame.Payload[0] == 1 {
			return true
		}
	}
	return false
}

/*
================
releaseFrameTarget

The target word of a cast release frame, or -1 for another frame.
================
*/
func releaseFrameTarget(frame simulation.Frame) int64 {
	if frame.Opcode != wire.OpSkillEffectControl || len(frame.Payload) != 10 || frame.Payload[0] != 1 {
		return -1
	}
	return int64(binary.LittleEndian.Uint32(frame.Payload[5:]))
}

/*
================
prepareFitpCast

The fixture's monster holding the Undine-shaped fitp skill, at rest, with
its target in range: the shared setup of the stored-point release tests.
================
*/
func prepareFitpCast(t *testing.T) (*Runtime, *fakeClock, *enterworld.Character, monster.Instance, enterworld.SkillRow) {
	t.Helper()
	rt, clock, c, mob := newCombatTestRuntime(t, 1000)
	skill := fitpTestRow(990001)
	rt.deps.SkillData().(staticSkillSource)[skill.ID] = skill
	mob.Ref.DefaultSkillIDs[0] = skill.ID
	return rt, clock, c, mob, skill
}

/*
================
TestFitpReleaseSelectsTheStoredPoint

A fitp shape-3 release takes its direction from the point stored at
preparation: the target that stayed is struck and petrified, the target
that stepped aside is not and the cast still releases with a zero target,
and a player standing on the stored line is struck with it.
================
*/
func TestFitpReleaseSelectsTheStoredPoint(t *testing.T) {
	t.Run("struck", func(t *testing.T) {
		rt, clock, c, mob, skill := prepareFitpCast(t)
		if start := rt.MonsterBasicAttack(testDivision, mob, enterworld.ObjectIDForCharacter(c), skill.ID, clock.NowMs()); !start.Accepted {
			t.Fatalf("preparation refused: %+v", start)
		}
		clock.Advance(3001 * time.Millisecond)
		frames := divisionFrames(rt.advanceMonsterCasts(clock.NowMs()))
		if got := enterworld.CurrentHP(c); got >= 100 {
			t.Fatalf("a target that stayed was not struck: hp %d, frames %+v", got, frames)
		}
		if block := rt.playerAbnormal(testDivision, c.Name); block == nil || block.Mask&abnormal.Petrify.Bit() == 0 {
			t.Fatal("the struck target was not petrified")
		}
	})

	t.Run("stepped aside", func(t *testing.T) {
		rt, clock, c, mob, skill := prepareFitpCast(t)
		if start := rt.MonsterBasicAttack(testDivision, mob, enterworld.ObjectIDForCharacter(c), skill.ID, clock.NowMs()); !start.Accepted {
			t.Fatalf("preparation refused: %+v", start)
		}
		// 30 units off the stored line is beyond the efr width (20) plus
		// the body radius: the directional test refuses the original target.
		moveTestPlayer(rt, c, 960, 488)
		clock.Advance(3001 * time.Millisecond)
		frames := divisionFrames(rt.advanceMonsterCasts(clock.NowMs()))
		if got := enterworld.CurrentHP(c); got != 100 {
			t.Fatalf("a target off the stored line was struck: hp %d", got)
		}
		if len(frames) == 0 || releaseFrameTarget(frames[0]) != 0 {
			t.Fatalf("empty release did not publish a zero-target release: %+v", frames)
		}
	})

	t.Run("second player on the line", func(t *testing.T) {
		rt, clock, c, mob, skill := prepareFitpCast(t)
		door := installStoreDoor(t, rt)
		second := addPetrifyTestPlayer(door, c, 4, "stone-mate", 961, 458)
		standInWorld(rt, second)
		if start := rt.MonsterBasicAttack(testDivision, mob, enterworld.ObjectIDForCharacter(c), skill.ID, clock.NowMs()); !start.Accepted {
			t.Fatalf("preparation refused: %+v", start)
		}
		clock.Advance(3001 * time.Millisecond)
		frames := divisionFrames(rt.advanceMonsterCasts(clock.NowMs()))
		if got := enterworld.CurrentHP(second); got >= 100 {
			t.Fatalf("a player on the stored line was not struck: hp %d, frames %+v", got, frames)
		}
	})
}

/*
================
TestFitpReleaseOutlivesItsOriginalTarget

A prepared fitp cast is a ground cast: the original target's death no
longer cancels it, a player on the stored line is still struck, and
TargetAlive is read back as dead.
================
*/
func TestFitpReleaseOutlivesItsOriginalTarget(t *testing.T) {
	t.Run("strikes the line player", func(t *testing.T) {
		rt, clock, c, mob, skill := prepareFitpCast(t)
		door := installStoreDoor(t, rt)
		second := addPetrifyTestPlayer(door, c, 4, "stone-mate", 961, 458)
		standInWorld(rt, second)
		if start := rt.MonsterBasicAttack(testDivision, mob, enterworld.ObjectIDForCharacter(c), skill.ID, clock.NowMs()); !start.Accepted {
			t.Fatalf("preparation refused: %+v", start)
		}
		// The original target dies before the wind-up ends.
		c.CurrentHP = testInt64(0)
		clock.Advance(3001 * time.Millisecond)
		frames := divisionFrames(rt.advanceMonsterCasts(clock.NowMs()))
		if !sawCastRelease(frames) {
			t.Fatalf("the cast was cancelled with its original target: %+v", frames)
		}
		if got := enterworld.CurrentHP(second); got >= 100 {
			t.Fatalf("a player on the stored line was not struck: hp %d, frames %+v", got, frames)
		}
	})

	t.Run("target alive false", func(t *testing.T) {
		rt, clock, c, mob, skill := prepareFitpCast(t)
		if start := rt.MonsterBasicAttack(testDivision, mob, enterworld.ObjectIDForCharacter(c), skill.ID, clock.NowMs()); !start.Accepted {
			t.Fatalf("preparation refused: %+v", start)
		}
		rt.pendingSkillFinalizesMu.Lock()
		pending := rt.pendingMonsterCasts[0]
		rt.pendingSkillFinalizesMu.Unlock()
		c.CurrentHP = testInt64(0)
		result := rt.monsterAttackStage(testDivision, mob, enterworld.ObjectIDForCharacter(c), skill.ID, clock.NowMs()+3001, &pending)
		if !result.Accepted || result.TargetAlive {
			t.Fatalf("dead original target: accepted %v, alive %v", result.Accepted, result.TargetAlive)
		}
	})
}

/*
================
TestFitpReleaseOutlivesATargetFloorChange

The original target leaving for another plane does not cancel the prepared
ground cast; the stored-point release still strikes a player on the line.
================
*/
func TestFitpReleaseOutlivesATargetFloorChange(t *testing.T) {
	rt, clock, c, mob, skill := prepareFitpCast(t)
	door := installStoreDoor(t, rt)
	second := addPetrifyTestPlayer(door, c, 4, "stone-mate", 961, 458)
	standInWorld(rt, second)
	if start := rt.MonsterBasicAttack(testDivision, mob, enterworld.ObjectIDForCharacter(c), skill.ID, clock.NowMs()); !start.Accepted {
		t.Fatalf("preparation refused: %+v", start)
	}
	// 0x8001 is a dungeon region: another coordinate plane.
	moveTestPlayerRegion(rt, c, 0x8001, 960, 458)
	clock.Advance(3001 * time.Millisecond)
	frames := divisionFrames(rt.advanceMonsterCasts(clock.NowMs()))
	if !sawCastRelease(frames) {
		t.Fatalf("the target's floor change cancelled the cast: %+v", frames)
	}
	if got := enterworld.CurrentHP(second); got >= 100 {
		t.Fatalf("a player on the stored line was not struck: hp %d, frames %+v", got, frames)
	}
}

/*
================
TestFitpReleaseAgainstACompanionUsesTheStoredPoint

A fitp cast prepared against a companion is a ground cast too. The fixture
has no pet movement owner, so the companion's projected pose follows its
owner: stepped off the stored line, it is not struck (the release names no
target instead of striking the pet directly).
================
*/
func TestFitpReleaseAgainstACompanionUsesTheStoredPoint(t *testing.T) {
	rt, clock, c, mob, skill := prepareFitpCast(t)
	petGID, ok := enterworld.CosObjectIDForCharacter(c)
	if !ok {
		t.Fatal("fixture has no companion gid")
	}
	equipCombatTestPet(t, rt, c, 3)
	pet := c.CompanionByGID(petGID)
	if pet == nil {
		t.Fatal("fixture companion is not summoned")
	}
	if start := rt.MonsterBasicAttack(testDivision, mob, petGID, skill.ID, clock.NowMs()); !start.Accepted {
		t.Fatalf("preparation against the companion refused: %+v", start)
	}
	hp := pet.CurrentHP
	moveTestPlayer(rt, c, 960, 488)
	clock.Advance(3001 * time.Millisecond)
	frames := divisionFrames(rt.advanceMonsterCasts(clock.NowMs()))
	if pet.CurrentHP != hp {
		t.Fatalf("a companion off the stored line was struck: hp %d -> %d", hp, pet.CurrentHP)
	}
	if !sawCastRelease(frames) {
		t.Fatalf("the companion's cast was cancelled: %+v", frames)
	}
}

/*
================
TestFitpReleaseOutlivesItsTargetsDeparture

The original target's session teardown (clearSkillFinalizes, run on a
disconnect or a world change) drops the casts addressed to him, but a fitp
cast is a ground cast: it stays and strikes the player on its stored line.
================
*/
func TestFitpReleaseOutlivesItsTargetsDeparture(t *testing.T) {
	rt, clock, c, mob, skill := prepareFitpCast(t)
	door := installStoreDoor(t, rt)
	second := addPetrifyTestPlayer(door, c, 4, "stone-mate", 961, 458)
	standInWorld(rt, second)
	if start := rt.MonsterBasicAttack(testDivision, mob, enterworld.ObjectIDForCharacter(c), skill.ID, clock.NowMs()); !start.Accepted {
		t.Fatalf("preparation refused: %+v", start)
	}
	rt.clearSkillFinalizes(testDivision, c.Name)
	clock.Advance(3001 * time.Millisecond)
	frames := divisionFrames(rt.advanceMonsterCasts(clock.NowMs()))
	if !sawCastRelease(frames) {
		t.Fatalf("the cast ended with its departing target: %+v", frames)
	}
	if got := enterworld.CurrentHP(second); got >= 100 {
		t.Fatalf("a player on the stored line was not struck: hp %d", got)
	}
}
