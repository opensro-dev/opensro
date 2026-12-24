/*
===========================================================================
petwolfkit_test.go - wolf books through manual commands and real combat doors.
===========================================================================
*/
package action

import (
	"encoding/binary"
	"fmt"
	"slices"
	"testing"
	"time"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestManualRendRepeatDoesNotCancel
================
*/
func TestManualRendRepeatDoesNotCancel(t *testing.T) {
	rt, clock, c, mob := wolfFieldFixture(t, 1)
	skill := learnPetBook(t, c, 4)
	for range 2 {
		rt.manualPetSkill(testDivision, c, c, c.ActiveCOS.GID, skill.ID, mob.Gid, clock.NowMs())
		if c.ActiveCOS.Training.Queued != skill.ID {
			t.Fatal("repeated manual cast cancelled Rend")
		}
		state := rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID)
		if state.combat == nil || state.combat.target != mob.Gid {
			t.Fatal("manual cast lost its attack target")
		}
	}
}

/*
================
TestWolfHuntingHowlTargetsCooldownAndExpiry
================
*/
func TestWolfHuntingHowlTargetsCooldownAndExpiry(t *testing.T) {
	for tier := uint8(1); tier <= 3; tier++ {
		t.Run(fmt.Sprint(tier), func(t *testing.T) {
			rt, clock, c, _ := wolfFieldFixture(t, 1)
			c.MissionInventory = nil
			near := nearbyCharacter(rt, c, 21, "howl-near", 50)
			far := nearbyCharacter(rt, c, 22, "howl-far", 201)
			rt.RewardParties = func(string) []RewardParty {
				return []RewardParty{{Members: []uint32{enterworld.ObjectIDForCharacter(c), enterworld.ObjectIDForCharacter(near), enterworld.ObjectIDForCharacter(far)}}}
			}
			skill := learnPetBook(t, c, tier)
			out := rt.manualPetSkill(testDivision, c, c, c.ActiveCOS.GID, skill.ID, 0, clock.NowMs())
			state := rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID)
			step, ok := rt.wolfCompanion(testDivision, c, c.ActiveCOS.GID, clock.NowMs())
			if !ok || rt.petAttackSpeed(step) <= 1 || state.wolf.howlUntil != clock.NowMs()+8000 {
				t.Fatal("wolf not buffed")
			}
			if (rt.EntryActionSpeed(testDivision, c.Name) < 100) != (tier >= 2) || (rt.EntryActionSpeed(testDivision, near.Name) < 100) != (tier == 3) || rt.EntryActionSpeed(testDivision, far.Name) != 100 {
				t.Fatal("owner/party tier or range")
			}
			indicators := 0
			for _, frame := range out.Broadcast {
				if frame.Opcode == 0x3fbd {
					indicators++
					if len(frame.Payload) != 11 || frame.Payload[4] != tier || binary.LittleEndian.Uint32(frame.Payload[7:]) != 8000 {
						t.Fatal("invalid owner howl indicator", frame.Payload)
					}
				}
			}
			if indicators != int(tier)-1 {
				t.Fatal("howl indicator recipient count", indicators)
			}
			emotes := 0
			for _, f := range out.Broadcast {
				if f.Opcode == wire.OpSkillCastResult {
					t.Fatal("howl added a cast")
				}
				if f.Opcode == wire.OpActionEmote {
					// The emote's action is the skill ID: the client's pet-howl clip.
					if emote := (wire.ActionEmotePush{Gid: c.ActiveCOS.GID, Action: skill.ID}).Encode(); string(f.Payload) != string(emote) {
						t.Fatal("howl emote", f.Payload)
					}
					emotes++
				}
			}
			if emotes != 1 || state.wolf.howlHoldUntil != clock.NowMs()+wolfHowlHoldMs {
				t.Fatal("howl animation hold", emotes)
			}
			deadline := c.ActiveCOS.Training.Rows[0].ReadyAtMs
			if deadline != clock.NowMs()+25000 {
				t.Fatal("wrong shared cooldown", deadline-clock.NowMs())
			}
			rt.manualPetSkill(testDivision, c, c, c.ActiveCOS.GID, skill.ID, 0, clock.NowMs()+100)
			if c.ActiveCOS.Training.Rows[0].ReadyAtMs != deadline {
				t.Fatal("cooling cast spent another row")
			}
			clock.now = clock.now.Add(8 * time.Second)
			rt.advanceWolfKit(step.key, clock.NowMs())
			if rt.EntryActionSpeed(testDivision, c.Name) != 100 || rt.EntryActionSpeed(testDivision, near.Name) != 100 || len(rt.wolfHowls.rows) != 0 {
				t.Fatal("expired howl remains")
			}
			for _, frame := range rt.wolfHowlFrames(testDivision, wolfHowl{members: map[uint32]string{enterworld.ObjectIDForCharacter(c): c.Name}}) {
				if frame.Opcode == 0x3fbd && (frame.Payload[4] != 0 || binary.LittleEndian.Uint32(frame.Payload[7:]) != 0) {
					t.Fatal("expired howl indicator remains", frame.Payload)
				}
			}
		})
	}
}

/*
================
TestWolfHowlStrongestGrantAndEligibility
================
*/
func TestWolfHowlStrongestGrantAndEligibility(t *testing.T) {
	rt, clock, c, _ := wolfFieldFixture(t, 1)
	c.MissionInventory = nil
	skill := learnPetBook(t, c, 3)
	rt.castWolfHowl(testDivision, c, c.ActiveCOS.GID, skill, clock.NowMs())
	base := rt.EntryActionSpeed(testDivision, c.Name)
	other := petOwnerKey{testDivision, "other-wolf", 123}
	rt.wolfHowls.rows[other] = wolfHowl{until: clock.NowMs() + 8000, percent: 10, members: map[uint32]string{enterworld.ObjectIDForCharacter(c): c.Name}}
	if got := rt.EntryActionSpeed(testDivision, c.Name); got != base {
		t.Fatal("howls stacked", got, base)
	}
	delete(rt.wolfHowls.rows, other)
	c.ActiveCOS.Summoned = false
	key := petOwnerKey{testDivision, "asd2", c.ActiveCOS.GID}
	rt.advanceWolfKit(key, clock.NowMs())
	if rt.EntryActionSpeed(testDivision, c.Name) != 100 {
		t.Fatal("unsummoned wolf left owner buff")
	}
	c.ActiveCOS.Summoned = true
	c.World.Spawn.RegionID = testInt64(0x62a8)
	rt.Worlds.Forget(simulation.WorldKey(testDivision, c.Name))
	before := c.ActiveCOS.Training.Rows
	c.ActiveCOS.Training.Rows[0].ReadyAtMs = 0
	out := rt.castWolfHowl(testDivision, c, c.ActiveCOS.GID, skill, clock.NowMs())
	if len(out.Broadcast) != 0 || c.ActiveCOS.Training.Rows[0].ReadyAtMs != 0 {
		t.Fatal("town cast applied")
	}
	c.ActiveCOS.Training.Rows = before
	rt.AttackPetExpansion = false
	if len(rt.wolfHowlWrites(testDivision, c)) != 0 {
		t.Fatal("flag-off bonus")
	}
}

/*
================
TestWolfMaximumHowlAppliesFourfoldRate
================
*/
func TestWolfMaximumHowlAppliesFourfoldRate(t *testing.T) {
	rt, clock, c, _ := wolfFieldFixture(t, 1)
	c.MissionInventory = nil
	skill := learnPetBook(t, c, 3) // book III's only rank: +300%
	rt.castWolfHowl(testDivision, c, c.ActiveCOS.GID, skill, clock.NowMs())
	step, ok := rt.wolfCompanion(testDivision, c, c.ActiveCOS.GID, clock.NowMs())
	if !ok || rt.petAttackSpeed(step) != 4 || rt.EntryActionSpeed(testDivision, c.Name) != float32(100.0/4) {
		t.Fatal("maximum Howl did not reach +300% for wolf and owner")
	}
	if basic, cast := rt.wolfHowlActionMs(testDivision, c, 1200, true), rt.wolfHowlActionMs(testDivision, c, 1200, false); basic != 300 || cast != 1090 {
		t.Fatal("basic and skill rates", basic, cast)
	}
	rows := rt.deps.SkillData().(staticSkillSource)
	row := rows[2]
	row.ActionCastingTimeMs = 1200
	row.Codename = "SKILL_TEST_HOWL_CAST"
	rt.prepareProjectileCast(testDivision, c, wire.SkillAction{ActionId: row.ID}, row, clock.NowMs(), 0)
	if got := rt.pendingProjectileCasts[0].releaseAtMs - clock.NowMs(); got != 1091 {
		t.Fatal("skill windup deadline", got)
	}
	peer := rt.companionPresentation(testDivision, step.state, c.ActiveCOS)
	if peer == nil || peer.Row.Scale != float32(100.0/4) || rt.EntryCompanionActionSpeed(testDivision, c, c.ActiveCOS) != peer.Row.Scale {
		t.Fatal("peer/entry reset the wolf animation rate")
	}
	step.state.trained.frenzyUntil = clock.NowMs() + 1000
	step.state.trained.frenzyPercent = 250
	if rt.petAttackSpeed(step) != 5 || rt.EntryCompanionActionSpeed(testDivision, c, c.ActiveCOS) != 20 {
		t.Fatal("stacked speed exceeded five times normal")
	}
}

/*
================
TestWolfHowlExpiryBroadcastsToRecipientViewers
================
*/
func TestWolfHowlExpiryBroadcastsToRecipientViewers(t *testing.T) {
	rt, clock, c, _ := wolfFieldFixture(t, 1)
	c.MissionInventory = nil
	near := nearbyCharacter(rt, c, 21, "howl-party", 50)
	ownerGID, partyGID := enterworld.ObjectIDForCharacter(c), enterworld.ObjectIDForCharacter(near)
	rt.RewardParties = func(string) []RewardParty {
		return []RewardParty{{Members: []uint32{ownerGID, partyGID}}}
	}
	skill := learnPetBook(t, c, 3)
	rt.castWolfHowl(testDivision, c, c.ActiveCOS.GID, skill, clock.NowMs())
	clock.now = clock.now.Add(8 * time.Second)
	key := petOwnerKey{division: testDivision, name: c.Name, gid: c.ActiveCOS.GID}
	rt.advancePetInDivision(key, rt.petSessionFor(key.division, key.name, key.gid), clock.NowMs())
	seen := map[uint32]bool{}
	for _, batch := range rt.drainMonsterLegRecipients() {
		for _, frame := range batch.Frames {
			if frame.Opcode == wire.OpActionSpeed && len(frame.Payload) == 8 {
				gid := binary.LittleEndian.Uint32(frame.Payload)
				if gid == ownerGID || gid == partyGID {
					if batch.SourceGID != gid || string(frame.Payload) != string(wire.ActionSpeedFrame(gid, 100).Payload) {
						t.Fatal("expiry did not restore the recipient's own viewers")
					}
					seen[gid] = true
				}
			}
		}
	}
	if !seen[ownerGID] || !seen[partyGID] {
		t.Fatalf("missing public expiry: %v", seen)
	}
}

/*
================
TestWolfBloodscentRetargetAndExpiry
================
*/
func TestWolfBloodscentRetargetAndExpiry(t *testing.T) {
	rt, clock, c, a := wolfFieldFixture(t, 1)
	learnPetBook(t, c, 12)
	at := rt.LiveSpawnFor(testDivision, c)
	at.X += 5
	b := wolfSpawnAt(t, rt, c, at, clock.NowMs())
	step, ok := rt.wolfCompanion(testDivision, c, c.ActiveCOS.GID, clock.NowMs())
	if !ok {
		t.Fatal("wolf ineligible")
	}
	mods := companion.ModifiersFor(step.pet)
	for range 12 {
		rt.wolfBloodAttack(step, wolfBloodPet, a.Gid)
	}
	rt.wolfBloodAttack(step, wolfBloodOwner, a.Gid)
	if damage, crit := wolfBloodBonus(step, wolfBloodPet, a.Gid, mods); damage != 10 || crit != 5 {
		t.Fatal("full stacks", damage, crit)
	}
	if damage, _ := wolfBloodBonus(step, wolfBloodPet, b.Gid, mods); damage != 0 {
		t.Fatal("secondary enemy inherited the bonus")
	}
	frame := petSkillCounterFrame(step.state, c.ActiveCOS.GID)
	if frame.Payload[10] != 10 || frame.Payload[11] != 1 {
		t.Fatal("independent stacks were not published", frame.Payload)
	}
	rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, b.Gid))
	rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, a.Gid))
	if step.state.wolf.blood[wolfBloodPet].count != 0 || step.state.wolf.blood[wolfBloodOwner].count != 1 {
		t.Fatal("wolf order did not clear only the wolf's stacks")
	}
	stats := combat.Stats{PhysicalAttackMin: 100}
	if boosted := wolfOwnerBloodStats(step, a.Gid, stats); boosted.PhysicalAttackMin <= 100 {
		t.Fatal("owner attacks did not use Bloodscent")
	}
	if next := wolfOwnerBloodStats(step, b.Gid, stats); next.PhysicalAttackMin != 100 {
		t.Fatal("owner bonus followed a target change")
	}
	if back := wolfOwnerBloodStats(step, a.Gid, stats); back.PhysicalAttackMin != 100 {
		t.Fatal("owner regained previous stacks by switching back")
	}
	rt.wolfBloodAttack(step, wolfBloodPet, a.Gid)
	rt.advanceWolfKit(step.key, step.nowMs+wolfBloodWindowMs)
	if step.state.wolf.blood[wolfBloodPet].count != 0 {
		t.Fatal("expired stacks remained")
	}
}

/*
================
TestWolfSavageRendRealCleaveAndBleed
================
*/
func TestWolfSavageRendRealCleaveAndBleed(t *testing.T) {
	for tier := uint8(1); tier <= 3; tier++ {
		t.Run(fmt.Sprint(tier), func(t *testing.T) {
			rt, clock, c, mob := wolfFieldFixture(t, 1)
			skill := learnPetBook(t, c, 3+tier)
			at := rt.LiveSpawnFor(testDivision, c)
			at.X += 35
			for range 6 {
				wolfSpawnAt(t, rt, c, at, clock.NowMs())
				at.X++
			}
			payload := binary.LittleEndian.AppendUint32(trainingCommand(c.ActiveCOS.GID, petTrainingUse, skill.ID), mob.Gid)
			rt.HandleCosCommand(testDivision, c, payload)
			frames := tickPetCombat(t, rt, clock, 100, func() bool { return !companion.RowReady(&c.ActiveCOS.Training, 1, clock.NowMs()) })
			emote := (wire.ActionEmotePush{Gid: c.ActiveCOS.GID, Action: skill.ID}).Encode()
			if !slices.ContainsFunc(frames, func(f simulation.Frame) bool {
				return f.Opcode == wire.OpActionEmote && string(f.Payload) == string(emote)
			}) {
				t.Fatal("the owner did not see the rend emote")
			}
			hit := 0
			for _, m := range rt.Monsters.InstancesInRegions(testDivision, []uint16{uint16(*c.World.Spawn.RegionID)}) {
				if m.CurrentHP < m.Ref.MaxHP {
					hit++
				}
			}
			want := []int{1, 3, 5}[tier-1]
			if hit != want {
				t.Fatalf("cleave hit%d want%d", hit, want)
			}
			live, _ := rt.Monsters.Get(testDivision, mob.Gid)
			if live.Abnormal == nil || !live.Abnormal.Slots[abnormal.Bleeding].Active {
				t.Fatal("bleed missing")
			}
			if c.ActiveCOS.Training.Rows[1].ReadyAtMs-clock.NowMs() != 12000 {
				t.Fatal("rend cooldown")
			}
		})
	}
}

/*
================
TestWolfRendBleedingKillWithoutChargingAttackPassives
================
*/
func TestWolfRendBleedingKillWithoutChargingAttackPassives(t *testing.T) {
	rt, clock, c, mob := wolfFieldFixture(t, 1)
	rt.Monsters.SetAbnormalContext(monsterAbnormalContext{rt})
	learnPetBook(t, c, 4)
	learnPetBook(t, c, 10)
	learnPetBook(t, c, 15)
	payload := binary.LittleEndian.AppendUint32(trainingCommand(c.ActiveCOS.GID, petTrainingUse, 4), mob.Gid)
	rt.HandleCosCommand(testDivision, c, payload)
	tickPetCombat(t, rt, clock, 100, func() bool { return !companion.RowReady(&c.ActiveCOS.Training, 1, clock.NowMs()) })
	rt.HandleCosCommand(testDivision, c, wire.NewWriter(5).U32(c.ActiveCOS.GID).U8(wire.CosCommandFollowTag).Payload())
	live, _ := rt.Monsters.Get(testDivision, mob.Gid)
	wolfWeaken(t, rt, live, 1)
	step, _ := rt.wolfCompanion(testDivision, c, c.ActiveCOS.GID, clock.NowMs())
	before, charges := step.state.wolfHits, step.state.wolf.blood[wolfBloodPet].count
	clock.now = clock.now.Add(2100 * time.Millisecond)
	rt.advanceMonsterAbnormal(testDivision, mob.Gid, clock.NowMs())
	dead, _ := rt.Monsters.Get(testDivision, mob.Gid)
	if dead.CurrentHP != 0 || step.state.wolf.blood[wolfBloodPet].count != charges {
		t.Fatal("bleed kill charged Bloodscent", dead.CurrentHP, step.state.wolf.blood[wolfBloodPet].count)
	}
	if step.state.wolfHits != before {
		t.Fatal("bleed kill charged an attack")
	}
	shield := rt.petShields.huntRows[petShieldKey{testDivision, enterworld.ObjectIDForCharacter(c)}]
	if shield.amount != 1 || shield.until != clock.NowMs()+wolfHuntShieldMs {
		t.Fatal("Rend bleed kill shield", shield)
	}
}

/*
================
TestWolfHowlAcceleratesRealAttackCadence

A wire-value check alone missed the original inverted denominator.
================
*/
func TestWolfHowlAcceleratesRealAttackCadence(t *testing.T) {
	for _, owner := range []bool{false, true} {
		t.Run(fmt.Sprint(owner), func(t *testing.T) {
			interval := func(boost bool) int64 {
				rt, clock, c, mob := wolfFieldFixture(t, 1)
				rows := rt.deps.SkillData().(staticSkillSource)
				row := rows[2]
				row.ActionKind = 2
				rows[2] = row
				if owner {
					armed, _, _, _ := newCombatTestRuntime(t, 100000)
					weapon, _ := armed.deps.ItemReferences().ItemRefByCodename("ITEM_CH_SWORD_01_A")
					rt.deps.ItemReferences().(cosTestItemSource).staticItemSource[weapon.Codename] = weapon
				}
				if boost {
					skill := learnPetBook(t, c, 3)
					c.ActiveCOS.Training.Levels[skill.Index()] = 10
					rt.castWolfHowl(testDivision, c, c.ActiveCOS.GID, skill, clock.NowMs())
				}
				if owner {
					rt.HandleTargetInteract(testDivision, c, wire.BasicAttackEngage{TargetGid: mob.Gid}.Encode())
				} else {
					rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, mob.Gid))
				}
				hp, first, second := mob.CurrentHP, int64(0), int64(0)
				tickPetCombat(t, rt, clock, 100, func() bool {
					after, _ := rt.Monsters.Get(testDivision, mob.Gid)
					if after.CurrentHP < hp {
						if first == 0 {
							first = clock.NowMs()
						} else {
							second = clock.NowMs()
						}
						hp = after.CurrentHP
					}
					return second > first
				})
				return second - first
			}
			normal, boosted := interval(false), interval(true)
			t.Logf("owner=%v interval normal=%dms Howl=%dms", owner, normal, boosted)
			if boosted <= 0 || boosted >= normal {
				t.Fatalf("Howl slowed attacks: normal=%d boosted=%d", normal, boosted)
			}
		})
	}
}

/*
================
TestPetSpeedLimitIncludesStatus
================
*/
func TestPetSpeedLimitIncludesStatus(t *testing.T) {
	if petActionDuration(50, 4) != 20 || petRateWithStatus(50, 4) != 2.5 {
		t.Fatal("Howl stacked with a double-speed status exceeded 500%")
	}
	if petActionDuration(120, 4) != 30 {
		t.Fatal("lost the effect of a slow")
	}
}

/*
================
TestWolfBloodscentSharedScaling

Compare the same target at one and ten stacks, including the owner stat
projection and the independent critical rate bonus.
================
*/
func TestWolfBloodscentSharedScaling(t *testing.T) {
	rt, clock, c, mob := wolfFieldFixture(t, 1)
	learnPetBook(t, c, 12)
	step, ok := rt.wolfCompanion(testDivision, c, c.ActiveCOS.GID, clock.NowMs())
	if !ok {
		t.Fatal("wolf ineligible")
	}
	mods := companion.ModifiersFor(step.pet)
	for n := 1; n <= 12; n++ {
		rt.wolfBloodAttack(step, wolfBloodPet, mob.Gid)
		rt.wolfBloodAttack(step, wolfBloodOwner, mob.Gid)
		stacks := float64(min(n, 10))
		owner, ownerCrit := wolfBloodBonus(step, wolfBloodOwner, mob.Gid, mods)
		wolf, wolfCrit := wolfBloodBonus(step, wolfBloodPet, mob.Gid, mods)
		if owner != stacks || wolf != stacks || ownerCrit != stacks/2 || wolfCrit != ownerCrit {
			t.Fatalf("attack %d: owner %v/%v, wolf %v/%v", n, owner, ownerCrit, wolf, wolfCrit)
		}
	}
	stats := wolfOwnerBloodStats(step, mob.Gid, combat.Stats{PhysicalAttackMin: 1000, MagicalAttackMax: 2000})
	if stats.PhysicalAttackMin != 1100 || stats.MagicalAttackMax != 2200 || stats.CriticalRate != 5 {
		t.Fatal("incorrect owner projection", stats)
	}
}
