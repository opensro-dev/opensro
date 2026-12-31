/*
===========================================================================
pettailwind_test.go - travel timing, real speed/stun publication and party isolation.
===========================================================================
*/
package action

import (
	"fmt"
	"math"
	"testing"
	"time"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestTailwindInterceptsBeforeDamageAndRecoversAfterThirtySeconds
================
*/
func TestTailwindInterceptsBeforeDamageAndRecoversAfterThirtySeconds(t *testing.T) {
	rt, clock, c, mob, key := tailwindFixture(t, 2)
	chargeTailwind(rt, clock, key, 10)
	c.CurrentHP = testInt64(1000)
	strike := playerStrike{division: testDivision, victim: c, killer: deathKiller{monster: &mob}, now: clock.NowMs(), impacts: 1}
	resolve := func(*enterworld.SkillWall) (combat.WallOutcome, error) {
		return combat.WallOutcome{Defender: combat.Result{Damage: 100}}, nil
	}
	roll := func(*enterworld.SkillWall, combat.Result) ([]abnormal.Record, error) { return nil, nil }
	if rt.planPlayerStrike(&strike, resolve, roll) || *c.CurrentHP != 1000 {
		t.Fatal("charged Tailwind allowed the incoming damage plan")
	}
	if rt.tailwindView(testDivision, enterworld.ObjectIDForCharacter(c), clock.NowMs()).stacks != 10 {
		t.Fatal("interception spent travel stacks")
	}
	clock.now = clock.now.Add(29999 * time.Millisecond)
	rt.advanceTailwind(key, clock.NowMs())
	if rt.tailwindIntercept(testDivision, c, mob.Gid, clock.NowMs()) {
		t.Fatal("stun recovered early")
	}
	clock.now = clock.now.Add(time.Millisecond)
	rt.advanceTailwind(key, clock.NowMs())
	if !rt.tailwindIntercept(testDivision, c, mob.Gid, clock.NowMs()) {
		t.Fatal("stun did not recover at thirty seconds")
	}
}

/*
================
TestTailwindSurvivesOwnerBlink
================
*/
func TestTailwindSurvivesOwnerBlink(t *testing.T) {
	rt, clock, c, _, key := tailwindFixture(t, 1)
	chargeTailwind(rt, clock, key, 10)
	x := *c.World.Spawn.X + 250
	c.World.Spawn.X = &x
	rt.Worlds.Forget(simulation.WorldKey(testDivision, c.Name))
	rt.advanceTailwind(key, clock.NowMs())
	if rt.tailwindView(testDivision, enterworld.ObjectIDForCharacter(c), clock.NowMs()).stacks != 10 {
		t.Fatal("non-damaging blink removed stacks")
	}
	if _, ok := rt.elementalCompanion(testDivision, c, key.gid, "Crow", clock.NowMs()); ok {
		t.Fatal("travel support relaxed combat range")
	}
}

/*
================
tailwindFixture / chargeTailwind
================
*/
func tailwindFixture(t *testing.T, tier uint8) (*Runtime, *fakeClock, *enterworld.Character, monster.Instance, petOwnerKey) {
	t.Helper()
	rt, clock, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_RAVEN_040", 90)
	rt.AttackPetExpansion = true
	rt.petSessions[petOwnerKey{division: testDivision, name: c.Name}] = &petSession{character: c, ready: true}
	mob := roarField(t, rt, c, clock)
	learnPetBook(t, c, 54+tier)
	step, ok := rt.elementalCompanion(testDivision, c, c.ActiveCOS.GID, "Crow", clock.NowMs())
	if !ok {
		t.Fatal("crow fixture not eligible")
	}
	rt.advanceTailwind(step.key, clock.NowMs())
	return rt, clock, c, mob, step.key
}
func chargeTailwind(rt *Runtime, clock *fakeClock, key petOwnerKey, count int) {
	for range count {
		clock.now = clock.now.Add(3 * time.Second)
		rt.advanceTailwind(key, clock.NowMs())
	}
}

/*
================
TestTailwindDoesNotRepublishUnchangedRecipients
================
*/
func TestTailwindDoesNotRepublishUnchangedRecipients(t *testing.T) {
	rt, clock, _, _, key := tailwindFixture(t, 3)
	rt.drainMonsterLegRecipients()
	for range 10 {
		rt.advanceTailwind(key, clock.NowMs())
	}
	if frames := rt.drainMonsterLegRecipients(); len(frames) != 0 {
		t.Fatal("unchanged Tailwind flooded recipient queue", len(frames))
	}
}

/*
================
TestTailwindTimingAndDamageConsumeAllTiers
================
*/
func TestTailwindTimingAndDamageConsumeAllTiers(t *testing.T) {
	for tier := uint8(1); tier <= 3; tier++ {
		t.Run(fmt.Sprint(tier), func(t *testing.T) {
			rt, clock, c, mob, key := tailwindFixture(t, tier)
			gid := enterworld.ObjectIDForCharacter(c)
			if rt.tailwindSpeedFactor(testDivision, c, clock.NowMs()) != 1.15 {
				t.Fatal("missing initial bonus")
			}
			clock.now = clock.now.Add(2999 * time.Millisecond)
			rt.advanceTailwind(key, clock.NowMs())
			if rt.tailwindView(testDivision, gid, clock.NowMs()).stacks != 0 {
				t.Fatal("early stack")
			}
			clock.now = clock.now.Add(time.Millisecond)
			rt.advanceTailwind(key, clock.NowMs())
			if got := rt.tailwindView(testDivision, gid, clock.NowMs()).stacks; got != 1 {
				t.Fatal("first stack", got)
			}
			chargeTailwind(rt, clock, key, 12)
			rt.tailwindDamage(testDivision, c, gid, clock.NowMs()) // Non-monster damage leaves travel stacks intact.
			row := rt.tailwindView(testDivision, gid, clock.NowMs())
			if row.stacks != 10 {
				t.Fatal("stack cap", row.stacks)
			}
			rt.playerStruckFrames(testDivision, c, playerStruck{attacker: mob.Gid, impacts: []wire.SkillCastTargetImpact{{Blocked: true}}}, clock.NowMs())
			if rt.tailwindView(testDivision, gid, clock.NowMs()).stacks != 10 {
				t.Fatal("blocked hit consumed charges")
			}
			_, speed := rt.EntryMovementSpeeds(testDivision, c.Name)
			want := float32(simulation.RunSpeed) * (1.15 + float32(row.percent)/10)
			if math.Abs(float64(speed-want)) > .001 {
				t.Fatalf("movement speed %v want %v", speed, want)
			}
			if rt.tailwindIntercept(testDivision, c, mob.Gid, clock.NowMs()) != (tier >= 2) {
				t.Fatal("pre-hit interception tier", tier)
			}
			live, _ := rt.Monsters.Get(testDivision, mob.Gid)
			stunned := live.Abnormal != nil && live.Abnormal.Slots[abnormal.Stun].Active
			if stunned != (tier >= 2) {
				t.Fatal("tier stun", stunned)
			}
			if rt.tailwindView(testDivision, gid, clock.NowMs()).stacks != 10 {
				t.Fatal("intercepted damage consumed stacks")
			}
			if rt.tailwindIntercept(testDivision, c, mob.Gid, clock.NowMs()) {
				t.Fatal("stun ignored thirty-second cooldown")
			}
			// A hit that actually commits during the stun cooldown consumes only the stacks.
			rt.playerStruckFrames(testDivision, c, playerStruck{attacker: mob.Gid, impacts: []wire.SkillCastTargetImpact{{Damage: 1}}}, clock.NowMs())
			if rt.tailwindView(testDivision, gid, clock.NowMs()).stacks != 0 {
				t.Fatal("damage did not consume stacks")
			}
			_, speed = rt.EntryMovementSpeeds(testDivision, c.Name)
			if math.Abs(float64(speed)-1.15*float64(simulation.RunSpeed)) > .001 {
				t.Fatal("base speed bonus lost", speed)
			}
			clock.now = clock.now.Add(2999 * time.Millisecond)
			rt.advanceTailwind(key, clock.NowMs())
			if rt.tailwindView(testDivision, gid, clock.NowMs()).stacks != 0 {
				t.Fatal("damage did not restart timer")
			}
			clock.now = clock.now.Add(time.Millisecond)
			rt.advanceTailwind(key, clock.NowMs())
			if rt.tailwindView(testDivision, gid, clock.NowMs()).stacks != 1 {
				t.Fatal("stack did not return after three seconds")
			}
			chargeTailwind(rt, clock, key, 9)
			if rt.tailwindView(testDivision, gid, clock.NowMs()).stacks != 10 {
				t.Fatal("Tailwind not full after thirty seconds")
			}
		})
	}
}

/*
================
TestTailwindPartyIsolationRangeAndRetirement
================
*/
func TestTailwindPartyIsolationRangeAndRetirement(t *testing.T) {
	rt, clock, c, mob, key := tailwindFixture(t, 3)
	member := nearbyCharacter(rt, c, 21, "tailwind-party", 50)
	far := nearbyCharacter(rt, c, 22, "tailwind-far", 201)
	memberGID := enterworld.ObjectIDForCharacter(member)
	rt.petSessions[petOwnerKey{division: testDivision, name: member.Name}] = &petSession{character: member, ready: true}
	rt.petSessions[petOwnerKey{division: testDivision, name: far.Name}] = &petSession{character: far, ready: true}
	rt.RewardParties = func(string) []RewardParty {
		return []RewardParty{{Members: []uint32{enterworld.ObjectIDForCharacter(c), memberGID, enterworld.ObjectIDForCharacter(far)}}}
	}
	rt.advanceTailwind(key, clock.NowMs())
	chargeTailwind(rt, clock, key, 10)
	if rt.tailwindView(testDivision, memberGID, clock.NowMs()).stacks != 10 {
		t.Fatal("party did not charge")
	}
	if rt.tailwindView(testDivision, enterworld.ObjectIDForCharacter(far), clock.NowMs()).book != 0 {
		t.Fatal("far party member received buff")
	}
	if !rt.tailwindIntercept(testDivision, member, mob.Gid, clock.NowMs()) {
		t.Fatal("party incoming attack did not stun")
	}
	if rt.tailwindView(testDivision, memberGID, clock.NowMs()).stacks != 10 {
		t.Fatal("party interception consumed stacks")
	}
	rt.tailwindDamage(testDivision, member, mob.Gid, clock.NowMs())
	if rt.tailwindView(testDivision, memberGID, clock.NowMs()).stacks != 0 || rt.tailwindView(testDivision, enterworld.ObjectIDForCharacter(c), clock.NowMs()).stacks != 10 {
		t.Fatal("party counters were shared")
	}
	rt.RewardParties = nil
	rt.advanceTailwind(key, clock.NowMs())
	if rt.tailwindView(testDivision, memberGID, clock.NowMs()).book != 0 {
		t.Fatal("party departure retained buff")
	}
	c.ActiveCOS.Summoned = false
	rt.advanceTailwind(key, clock.NowMs())
	if len(rt.tailwinds.sources) != 0 {
		t.Fatal("unsummon retained grants")
	}
	_, speed := rt.EntryMovementSpeeds(testDivision, c.Name)
	if speed != simulation.RunSpeed {
		t.Fatal("unsummon retained speed")
	}
}

/*
================
TestTailwindFlagOffBookChangeAndPartialCharges
================
*/
func TestTailwindFlagOffBookChangeAndPartialCharges(t *testing.T) {
	rt, clock, c, mob, key := tailwindFixture(t, 2)
	chargeTailwind(rt, clock, key, 9)
	if rt.tailwindIntercept(testDivision, c, mob.Gid, clock.NowMs()) {
		t.Fatal("partial charges stunned")
	}
	chargeTailwind(rt, clock, key, 10)
	c.ActiveCOS.Training.Levels[10] = 0
	rt.advanceTailwind(key, clock.NowMs())
	if rt.tailwindView(testDivision, enterworld.ObjectIDForCharacter(c), clock.NowMs()).stacks != 0 {
		t.Fatal("book change retained charges")
	}
	rt.AttackPetExpansion = false
	rt.advanceTailwind(key, clock.NowMs())
	if len(rt.tailwinds.sources) != 0 {
		t.Fatal("disabled feature retained grant")
	}
}

/*
================
TestTailwindSafeZoneOwnerAndParty
================
*/
func TestTailwindSafeZoneOwnerAndParty(t *testing.T) {
	for tier := uint8(1); tier <= 3; tier++ {
		t.Run(fmt.Sprint(tier), func(t *testing.T) {
			rt, clock, c, _, key := tailwindFixture(t, tier)
			c.World.Spawn.RegionID = testInt64(23687)
			rt.Worlds.Forget(simulation.WorldKey(testDivision, c.Name))
			rt.petSessionFor(testDivision, c.Name, key.gid).mover.FollowFrom(key.gid, rt.LiveSpawnFor(testDivision, c))
			member := nearbyCharacter(rt, c, 21, "town-party", 50)
			memberGID := enterworld.ObjectIDForCharacter(member)
			rt.petSessions[petOwnerKey{division: testDivision, name: member.Name}] = &petSession{character: member, ready: true}
			rt.RewardParties = func(string) []RewardParty {
				return []RewardParty{{Members: []uint32{enterworld.ObjectIDForCharacter(c), memberGID}}}
			}
			if !rt.inTown(testDivision, c) || !rt.inTown(testDivision, member) {
				t.Fatal("fixture not in town")
			}
			if _, allowed := rt.elementalCompanion(testDivision, c, key.gid, "Crow", clock.NowMs()); allowed {
				t.Fatal("combat town gate opened")
			}
			rt.advanceTailwind(key, clock.NowMs())
			chargeTailwind(rt, clock, key, 10)
			if got := rt.tailwindView(testDivision, enterworld.ObjectIDForCharacter(c), clock.NowMs()).stacks; got != 10 {
				t.Fatal("town owner stacks", got)
			}
			skill, _ := companion.PetSkill(c.ActiveCOS, 54+tier)
			wantSpeed := float32(1.15 + skill.ValueAt(1)/10)
			if got := rt.tailwindSpeedFactor(testDivision, c, clock.NowMs()); got != wantSpeed {
				t.Fatal("town owner speed", got)
			}
			want := uint8(0)
			if tier == 3 {
				want = 10
			}
			if got := rt.tailwindView(testDivision, memberGID, clock.NowMs()).stacks; got != want {
				t.Fatal("town party stacks", got)
			}
			if tier == 3 && rt.tailwindSpeedFactor(testDivision, member, clock.NowMs()) != wantSpeed {
				t.Fatal("town party speed")
			}
			rt.AttackPetExpansion = false
			rt.advanceTailwind(key, clock.NowMs())
			if rt.tailwindSpeedFactor(testDivision, c, clock.NowMs()) != 1 || len(rt.tailwinds.sources) != 0 {
				t.Fatal("disabled feature retained town speed")
			}
		})
	}
}

/*
================
TestPetPassiveStateIgnoresSavedLowerTier
================
*/
func TestPetPassiveStateIgnoresSavedLowerTier(t *testing.T) {
	rt, clock, c, _, _ := tailwindFixture(t, 1)
	learnPetBook(t, c, 54)
	c.ActiveCOS.Training.Slotted[0] = 1
	frames := rt.petTrainingStateFrames(c.ActiveCOS, clock.NowMs(), nil)
	p := frames[len(frames)-1].Payload
	at := 9
	for range companion.ActiveRowCount {
		at += 7 + int(p[at+6])
	}
	if p[at] != 3 {
		t.Fatal("wire state retained lower passive tier", p[at])
	}
	at += 3
	count := int(p[at])
	at++
	selected := 0
	for range count {
		id, flags := p[at], p[at+4]
		if id >= 52 && id <= 54 && flags&wire.PetSkillSlotted != 0 {
			selected++
			if id != 54 {
				t.Fatal("lower tier highlighted", id)
			}
		}
		at += 9
	}
	if selected != 1 {
		t.Fatal("expected exactly one active tier", selected)
	}
	rt.HandleCosCommand(testDivision, c, trainingCommand(c.ActiveCOS.GID, petTrainingSlot, 52))
	skill, _, ok := companion.Passive(c.ActiveCOS, "Mana Spring", companion.ModifiersFor(c.ActiveCOS))
	if !ok || skill.ID != 54 {
		t.Fatal("old client downgraded passive")
	}
}

/*
================
TestPetRecipientBuffSelectionAndPublicUpdates
================
*/
func TestPetRecipientBuffSelectionAndPublicUpdates(t *testing.T) {
	rt, clock, c, _, key := tailwindFixture(t, 3)
	rt.drainMonsterLegRecipients()
	chargeTailwind(rt, clock, key, 2)
	gid := enterworld.ObjectIDForCharacter(c)
	found := false
	for _, batch := range rt.drainMonsterLegRecipients() {
		for _, frame := range batch.Frames {
			if frame.Opcode == tailwindOpcode && batch.SourceGID == gid && batch.OnlyCharacterID == 0 {
				found = true
			}
		}
	}
	if !found {
		t.Fatal("Tailwind was not published to observers")
	}
	snapshot := rt.petRecipientBuffFrames(testDivision, gid, clock.NowMs())
	if len(snapshot) != 3 || snapshot[0].Payload[4] != 57 || snapshot[0].Payload[5] != 2 {
		t.Fatal("selection missed active Tailwind", snapshot)
	}
	rt.clearTailwindSource(key, clock.NowMs())
	snapshot = rt.petRecipientBuffFrames(testDivision, gid, clock.NowMs())
	if snapshot[0].Payload[5] != 0 {
		t.Fatal("expired stacks survived selection")
	}
	rt.AttackPetExpansion = false
	if rt.petRecipientBuffFrames(testDivision, gid, clock.NowMs()) != nil {
		t.Fatal("extension leaked while disabled")
	}
}

func TestTailwindLegacyFrame(t *testing.T) {
	row := tailwindCharge{book: 57, percent: 5}
	p := tailwindFrame(1, row).Payload
	if row.speedPercent() != 15 || p[4] != 57 || p[5] != 0 || p[6] != 0 || p[7] != 0 {
		t.Fatal("base speed must preserve the zero-stack frame", p)
	}
	row.stacks = 1
	p = tailwindFrame(1, row).Payload
	if p[5] != 1 || p[6] != 200 || p[7] != 0 {
		t.Fatal("charged frame must include base speed", p)
	}
}
