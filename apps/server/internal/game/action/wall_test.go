/*
===========================================================================

wall_test.go - the Chinese Force walls against monster hits

===========================================================================
*/

package action

import (
	"encoding/binary"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	crystalWallA1 = 99  // SKILL_CH_COLD_BINGBYEOK_A_01: onff 5000 41, pw 7 824 0 11
	fireWallA1    = 136 // SKILL_CH_FIRE_HWABYEOK_A_01: onff 5000 58, pw 11 1159 0 17
)

// wallFixture raises the wall and arms the monster's basic attack with the
// given lane flags.
func wallFixture(t *testing.T, id uint32, flags uint32) (*Runtime, *fakeClock, *enterworld.Character, monster.Instance) {
	t.Helper()
	rt, clock, c, mob := newCombatTestRuntime(t, 100000)
	c.BattleUntilMs = 0
	learnWall(t, rt, c, id)
	mob.Ref.DefaultSkillIDs[0] = 2
	skills := rt.deps.SkillData().(staticSkillSource)
	attack := skills[2]
	attack.Attack.Min, attack.Attack.Max, attack.Attack.Percent, attack.Attack.Flags = 60, 60, 100, flags
	skills[2] = attack
	if r := castSelf(rt, c, id); r.DiagnosticRefusal != "" || !hasSkillEffect(rt, c.Name, id) {
		t.Fatalf("wall cast: %+v", r)
	}
	if _, ok := rt.standingWallOf(testDivision, c.Name); !ok {
		t.Fatal("no wall in the slot")
	}
	clock.Advance(2 * time.Second)
	rt.drainSkillFinalizes(clock.NowMs())
	return rt, clock, c, mob
}

// learnWall learns the shipped wall at a cost the level-1 keeper can pay.
func learnWall(t *testing.T, rt *Runtime, c *enterworld.Character, id uint32) {
	t.Helper()
	row := learnShipped(t, rt, c, id)
	row.Consumption.MP = 50
	rt.deps.SkillData().(staticSkillSource)[id] = row
	c.CurrentMP = testInt64(150)
}

// wallHit is the monster's B245 against the player: its impact count, the
// player's records and the wall entry's records.
type wallRecord struct {
	tag             byte
	damage          uint32
	remaining, pool uint16
}

func wallHit(t *testing.T, rt *Runtime, clock *fakeClock, c *enterworld.Character, mob monster.Instance) (player []uint32, wall []wallRecord) {
	t.Helper()
	result := rt.MonsterBasicAttack(testDivision, mob, enterworld.ObjectIDForCharacter(c), 2, clock.NowMs())
	if !result.Accepted {
		t.Fatalf("monster hit refused: %+v", result)
	}
	p := result.Frames[0].Payload
	gid := enterworld.ObjectIDForCharacter(c)
	impacts := int(p[19])
	if p[20] != 2 || binary.LittleEndian.Uint32(p[21:]) != gid {
		t.Fatalf("result shape % X", p)
	}
	at := 25
	for range impacts {
		if p[at]&0x7f != 0 {
			t.Fatalf("player record % X", p)
		}
		player = append(player, binary.LittleEndian.Uint32(p[at+1:])>>8)
		at += 9
	}
	if binary.LittleEndian.Uint32(p[at:]) != gid {
		t.Fatalf("wall entry gid % X", p)
	}
	at += 4
	for range impacts {
		r := wallRecord{tag: p[at]}
		at++
		if r.tag&0x7f == 7 {
			r.damage = binary.LittleEndian.Uint32(p[at:]) >> 8
			r.remaining, r.pool = binary.LittleEndian.Uint16(p[at+4:]), binary.LittleEndian.Uint16(p[at+6:])
			at += 8
		}
		wall = append(wall, r)
	}
	if at != len(p) {
		t.Fatalf("trailing bytes % X", p)
	}
	return player, wall
}

/*
==================
TestCrystalWallAbsorbsThePhysicalHit

pw 7 covers the physical lane: the player's record carries no damage and a
second target entry for the same gid carries the type-7 record - absorbed
damage, the pool it leaves and the authored 824 - and the pool drains.
==================
*/
func TestCrystalWallAbsorbsThePhysicalHit(t *testing.T) {
	rt, clock, c, mob := wallFixture(t, crystalWallA1, 5)
	hp := enterworld.CurrentHP(c)
	player, wall := wallHit(t, rt, clock, c, mob)
	for _, damage := range player {
		if damage != 0 {
			t.Fatalf("the player took %v", player)
		}
	}
	if enterworld.CurrentHP(c) != hp {
		t.Fatalf("HP %d -> %d", hp, enterworld.CurrentHP(c))
	}
	// Each impact adds to the group total; its record reports the pool that
	// total leaves.
	total := uint32(0)
	for _, r := range wall {
		total += r.damage
		if r.tag != 7 || r.damage == 0 || r.pool != 824 || uint32(r.remaining) != 824-total {
			t.Fatalf("absorb records %+v", wall)
		}
	}
	if w, _ := rt.standingWallOf(testDivision, c.Name); w.pool != 824-total {
		t.Fatalf("pool %d, want %d", w.pool, 824-total)
	}
}

/*
==================
TestFireWallLetsThePhysicalHitThrough

pw 11 covers only the magical lane: the physical hit lands on the player,
the absorb entry is a bare type 8 and the pool stays full.
==================
*/
func TestFireWallLetsThePhysicalHitThrough(t *testing.T) {
	rt, clock, c, mob := wallFixture(t, fireWallA1, 5)
	// Survive the hit: death retires every unprotected effect, the wall too.
	c.Strength = testInt64(500)
	c.CurrentHP = nil
	hp := enterworld.CurrentHP(c)
	_, wall := wallHit(t, rt, clock, c, mob)
	if !enterworld.CharacterAlive(c) {
		t.Fatal("fixture player died; the wall would retire with it")
	}
	for _, r := range wall {
		if r.tag != 8 {
			t.Fatalf("absorb records %+v", wall)
		}
	}
	if enterworld.CurrentHP(c) >= hp {
		t.Fatalf("physical through a fire wall: HP %d -> %d", hp, enterworld.CurrentHP(c))
	}
	if w, _ := rt.standingWallOf(testDivision, c.Name); w.pool != 1159 {
		t.Fatalf("pool %d, want untouched 1159", w.pool)
	}
}

/*
==================
TestWallBreaksRetiresAndBlocksASecondWall

A second ao / pw cast is refused while the wall stands (motion 0x11). The
hit that empties the pool is flagged (0x87, remaining 0); the next update
retires the wall and its instance. The onff pulse charges 41 MP per 5 s.
==================
*/
func TestWallBreaksRetiresAndBlocksASecondWall(t *testing.T) {
	rt, clock, c, mob := wallFixture(t, crystalWallA1, 5)
	learnWall(t, rt, c, fireWallA1)
	if r := castSelf(rt, c, fireWallA1); hasSkillEffect(rt, c.Name, fireWallA1) || r.DiagnosticRefusal == "" && (len(r.Frames) == 0 || r.Frames[0].Payload[0] != 2) {
		t.Fatalf("second wall while one stands: %+v", r)
	}

	c.CurrentMP = testInt64(150)
	mp := enterworld.CurrentMP(c)
	clock.Advance(5 * time.Second)
	rt.TickHook()(clock.NowMs())
	if got := enterworld.CurrentMP(c); got != mp-41 {
		t.Fatalf("MP %d after one pulse, want %d", got, mp-41)
	}

	rt.wallMu.Lock()
	rt.walls[wallKey(testDivision, c.Name)].pool = 1
	rt.wallMu.Unlock()
	_, wall := wallHit(t, rt, clock, c, mob)
	if wall[0].tag != 0x87 || wall[0].remaining != 0 {
		t.Fatalf("breaking record %+v", wall)
	}
	rt.TickHook()(clock.NowMs() + 1)
	if _, ok := rt.standingWallOf(testDivision, c.Name); ok || hasSkillEffect(rt, c.Name, crystalWallA1) {
		t.Fatal("the empty wall still stands")
	}
	hp := enterworld.CurrentHP(c)
	clock.Advance(3 * time.Second)
	if r := rt.MonsterBasicAttack(testDivision, mob, enterworld.ObjectIDForCharacter(c), 2, clock.NowMs()); !r.Accepted || r.Frames[0].Payload[20] != 1 {
		t.Fatalf("hit after the wall broke: %+v", r)
	}
	if enterworld.CurrentHP(c) >= hp {
		t.Fatal("hits still absorbed after the wall broke")
	}
}

/*
================
TestWallRootsItsCasterUntilItRetires

The reference server's persistent cast releases the wall's stage-0 WAIT
at ActionCastingTimeMs with a single mode-1 B505 (its cancel action
send (1, 0, castToken, 0)), so the client completes ANI_SKILL_4 to idle
and extinguishes the READY hand effects (client 8E2C90 -> 8DF180 -> 8DF480). No
mode-2 B505 is sent while the wall stands. Natively the wall roots
through motion state 11 (the skill engage); the attack lock
reads char+C08 / char+C44, so the port folds char+C0C
into PlayerAttackLocked for the wall's lifetime: both ground clicks and
auto-navigator pursuit/pickup walks are dropped until the wall retires,
an in-range basic attack is held, and an in-range skill
cast still fires in place.
================
*/
func TestWallRootsItsCasterUntilItRetires(t *testing.T) {
	rt, clock, c, mob := newCombatTestRuntime(t, 100000)
	c.BattleUntilMs = 0
	c.Strength = testInt64(500)
	c.CurrentHP = nil
	learnWall(t, rt, c, crystalWallA1)
	mob.Ref.DefaultSkillIDs[0] = 2
	skills := rt.deps.SkillData().(staticSkillSource)
	attack := skills[2]
	attack.Attack.Min, attack.Attack.Max, attack.Attack.Percent, attack.Attack.Flags = 60, 60, 100, 5
	skills[2] = attack

	if r := castSelf(rt, c, crystalWallA1); r.DiagnosticRefusal != "" || !hasSkillEffect(rt, c.Name, crystalWallA1) {
		t.Fatalf("wall cast: %+v", r)
	}
	wall, ok := rt.standingWallOf(testDivision, c.Name)
	if !ok {
		t.Fatal("no wall in the slot")
	}
	mode1Releases := 0
	for i := 0; i < 50; i++ {
		clock.Advance(100 * time.Millisecond)
		for _, burst := range rt.TickHook()(clock.NowMs()) {
			for _, f := range burst.Frames {
				if f.Opcode != wire.OpSkillEffectControl || len(f.Payload) < 6 {
					continue
				}
				switch f.Payload[0] {
				case 1:
					if len(f.Payload) >= 5 && binary.LittleEndian.Uint32(f.Payload[1:]) == wall.token {
						mode1Releases++
					}
				case 2:
					if len(f.Payload) >= 6 && binary.LittleEndian.Uint32(f.Payload[2:]) == wall.token {
						t.Fatal("the standing wall's cast was closed with mode-2 B505")
					}
				}
			}
		}
	}
	if mode1Releases != 1 {
		t.Fatalf("wall mode-1 B505 releases = %d, want 1 (the native persistent release)", mode1Releases)
	}
	if !rt.PlayerAttackLocked(testDivision, c.Name) {
		t.Fatal("the caster may walk out of a standing wall")
	}

	// Out-of-range combat pursuit and out-of-range ground-item pickup must
	// not walk the caster out of the standing wall (pursuit tick -> move command, dropped).
	worldKey := simulation.WorldKey(testDivision, c.Name)
	start := rt.liveSpawn(worldKey, c.Snapshot(), clock.NowMs())
	farDrop := rt.Ground.Add(testDivision, grounditem.Item{
		RefObjID:   62,
		Codename:   "ITEM_ETC_GOLD_02",
		TypeFlags:  wire.PackTypeFlags(3, 3, 5, 2),
		GoldAmount: 5,
		Position:   grounditem.Point{RegionID: start.RegionID, X: float32(start.X + 80), Z: float32(start.Z)},
	})
	pickupRes := rt.HandleTargetInteract(testDivision, c, wire.TargetInteract{Gid: farDrop.Gid}.Encode())
	if len(pickupRes.Broadcast) != 0 || len(pickupRes.Frames) != 0 {
		t.Fatalf("out-of-range pickup moved the caster out of a standing wall: %+v", pickupRes)
	}
	if after := rt.liveSpawn(worldKey, c.Snapshot(), clock.NowMs()); after.X != start.X || after.Z != start.Z {
		t.Fatalf("pickup moved caster from (%v,%v) to (%v,%v)", start.X, start.Z, after.X, after.Z)
	}
	pursuitRes := rt.commitIntentMovement(c, c.Snapshot(), intentMovement{
		intent: basicAttackIntent{DivisionID: testDivision, CharacterName: c.Name, TargetGid: mob.Gid},
		from:   start,
		target: start,
		goal:   simulation.Spawn{RegionID: start.RegionID, X: start.X + 80, Y: start.Y, Z: start.Z},
		nowMs:  clock.NowMs(),
	}, rt.tickDoors())
	if len(pursuitRes.Broadcast) != 0 || len(pursuitRes.Frames) != 0 {
		t.Fatalf("combat pursuit moved the caster out of a standing wall: %+v", pursuitRes)
	}
	if after := rt.liveSpawn(worldKey, c.Snapshot(), clock.NowMs()); after.X != start.X || after.Z != start.Z {
		t.Fatalf("combat pursuit moved caster from (%v,%v) to (%v,%v)", start.X, start.Z, after.X, after.Z)
	}

	// The in-range intent is held by the same lock: no
	// B245 opens and the monster keeps its HP while the wall stands.
	before, _ := rt.Monsters.Get(testDivision, mob.Gid)
	held := rt.advanceBasicAttackIntent(c, basicAttackIntent{
		DivisionID: testDivision, CharacterName: c.Name, TargetGid: mob.Gid, SkillID: 2,
	}, clock.NowMs(), rt.tickDoors())
	if len(held.Frames) != 0 || len(held.Broadcast) != 0 {
		t.Fatalf("basic attack fired through a standing wall: %+v", held)
	}
	if after, _ := rt.Monsters.Get(testDivision, mob.Gid); after.CurrentHP != before.CurrentHP {
		t.Fatalf("held basic attack damaged the monster: %d -> %d", before.CurrentHP, after.CurrentHP)
	}

	// An in-range skill cast still fires in place: the SingleCast
	// exemption opens its cast and the monster loses HP.
	smash := shippedOffense(t, "SKILL_CH_SWORD_SMASH_A_01")
	smash.ChainNext = 0
	rt.deps.SkillData().(staticSkillSource)[smash.ID] = smash
	c.Skills = append(c.Skills, smash.ID)
	c.CurrentMP = testInt64(150)
	fired := rt.advanceBasicAttackIntent(c, basicAttackIntent{
		DivisionID: testDivision, CharacterName: c.Name, TargetGid: mob.Gid, SkillID: smash.ID, SingleCast: true,
	}, clock.NowMs(), rt.tickDoors())
	if smash.ActionCastingTimeMs > 0 {
		clock.Advance(time.Duration(smash.ActionCastingTimeMs+1) * time.Millisecond)
		releasePreparedSkillForTest(t, rt, clock.NowMs())
	}
	if len(fired.Frames) == 0 || fired.DiagnosticRefusal != "" {
		t.Fatalf("in-range skill cast refused through a standing wall: %+v", fired)
	}
	if after, _ := rt.Monsters.Get(testDivision, mob.Gid); after.CurrentHP >= before.CurrentHP {
		t.Fatal("in-range skill cast dealt no damage through a standing wall")
	}
	rt.ClearCombatIntent(testDivision, c.Name)
	clock.Advance(time.Duration(smash.ActionDurationMs+1) * time.Millisecond)
	rt.drainSkillFinalizes(clock.NowMs())

	rt.wallMu.Lock()
	rt.walls[wallKey(testDivision, c.Name)].pool = 1
	rt.wallMu.Unlock()
	wallHit(t, rt, clock, c, mob)
	clock.Advance(time.Millisecond)
	rt.TickHook()(clock.NowMs())
	if rt.PlayerAttackLocked(testDivision, c.Name) {
		t.Fatal("the caster stays rooted after the wall broke")
	}

	// With the wall retired the held lane opens: a fresh basic intent
	// swings in range and the monster loses HP.
	before, _ = rt.Monsters.Get(testDivision, mob.Gid)
	swung := rt.advanceBasicAttackIntent(c, basicAttackIntent{
		DivisionID: testDivision, CharacterName: c.Name, TargetGid: mob.Gid, SkillID: 2,
	}, clock.NowMs(), rt.tickDoors())
	_, damage, _ := assertSkillDamageOpen(t, swung.Frames, 2, enterworld.ObjectIDForCharacter(c), mob.Gid)
	if damage == 0 {
		t.Fatal("basic attack after the wall retired dealt no damage")
	}
	if after, _ := rt.Monsters.Get(testDivision, mob.Gid); after.CurrentHP >= before.CurrentHP {
		t.Fatal("basic attack after the wall retired left the monster's HP untouched")
	}
}

/*
================
TestStandingWallHoldsItsCasterAgainstAPush

A knockback that always lands pushes a bare player and nobody behind a
standing wall. A row the wall never takes (the bypass tag) still pushes.
================
*/
func TestStandingWallHoldsItsCasterAgainstAPush(t *testing.T) {
	rt, clock, c, mob := wallFixture(t, fireWallA1, 4)
	rt.CombatRoll = func() (uint32, error) { return 0, nil }
	at := rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, clock.NowMs())
	from := at
	from.X -= 10
	push := func(name string, bypass, want bool) {
		t.Helper()
		row := enterworld.SkillRow{ID: 9, ActionDurationMs: 1000, WallBypass: bypass,
			Knockback: enterworld.SkillKnockback{Present: true, Chance: 100, Distance: 30}}
		plan, err := rt.planPlayerDisplacement(displacementRoll{division: testDivision,
			actor: criticalActor{division: testDivision, monster: mob.Gid}, from: from, skill: row, victim: c, at: at, now: clock.NowMs()})
		if err != nil || (plan != nil) != want {
			t.Fatalf("%s: plan %+v, %v, want a push %v", name, plan, err, want)
		}
	}
	push("behind the wall", false, false)
	push("a row past the wall", true, true)
	rt.wallMu.Lock()
	delete(rt.walls, wallKey(testDivision, c.Name))
	rt.wallMu.Unlock()
	push("no wall", false, true)
}

/*
==================
TestWallRefusesTeleports

The standing wall (char+0xC0C) refuses tele, tel2 and tel3 with 0x3009; a
skill without a teleport gate is not refused by this check.
==================
*/
func TestWallRefusesTeleports(t *testing.T) {
	rt, clock, c, _ := wallFixture(t, crystalWallA1, 5)
	now := clock.NowMs()
	if rt.casterRooted(testDivision, c) {
		t.Fatal("wall fixture unexpectedly has the rooted abnormal")
	}
	for i, tc := range []struct {
		name string
		gate enterworld.SkillCastGate
	}{
		{"tele", enterworld.SkillCastGate{Tele: true}},
		{"tel2", enterworld.SkillCastGate{Tel2: true}},
		{"tel3", enterworld.SkillCastGate{Tel3: true}},
	} {
		skill := enterworld.SkillRow{ID: uint32(7100 + i), RequiredWeaponKinds: [2]uint8{0xff, 0xff}, CastGate: tc.gate}
		if got := rt.skillAdmission(testDivision, c, skill, now, nil, nil, admitExecution); got != 0x3009 {
			t.Fatalf("%s while wall stands: %#x, want 0x3009", tc.name, got)
		}
	}
	plain := enterworld.SkillRow{ID: 7110, RequiredWeaponKinds: [2]uint8{0xff, 0xff}}
	if got := rt.skillAdmission(testDivision, c, plain, now, nil, nil, admitExecution); got != 0 {
		t.Fatalf("plain skill while wall stands: %#x", got)
	}
}

/*
==================
TestWallRefusesASecondWallUnderAnotherMotion

The thaw after a freeze holds its own motion for a moment. It must not hide
the standing wall from the footing gate, or a second wall would take the slot.
==================
*/
func TestWallRefusesASecondWallUnderAnotherMotion(t *testing.T) {
	rt, clock, c, _ := wallFixture(t, crystalWallA1, 5)
	now := clock.NowMs()
	const thawMotion uint8 = 0xa
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name),
		func() simulation.WorldState { return simulation.SeedWorldState(c) },
		func(world *simulation.WorldState) {
			world.AbnormalMotion = monster.MotionHold{State: thawMotion, UntilMs: now + 1500}
		})
	wall := enterworld.SkillRow{ID: 7120, RequiredWeaponKinds: [2]uint8{0xff, 0xff}, CastGate: enterworld.SkillCastGate{Pw: true}}
	if got := rt.skillAdmission(testDivision, c, wall, now, nil, nil, admitExecution); got != 0x3009 {
		t.Fatalf("second wall during the thaw: %#x, want 0x3009", got)
	}
}
