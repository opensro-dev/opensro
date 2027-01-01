/*
===========================================================================

pettraining_test.go - attack-pet skills and gear through the real commands,
strikes and drops

===========================================================================
*/
package action

import (
	"encoding/binary"
	"fmt"
	"strings"
	"testing"
	"time"
	"unicode/utf16"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
trainingCommand
================
*/
func trainingCommand(gid uint32, operation, arg uint8) []byte {
	return wire.NewWriter(petTrainingLength).U32(gid).U8(petTrainingTag).U8(operation).U8(arg).Payload()
}

/*
================
makeTrainedPet

Turns the fixture's attack pet into one of the four design pets at a pet
level, with bonus points and every pet gear row known to the item source.
================
*/
func makeTrainedPet(rt *Runtime, c *enterworld.Character, codename string, level uint8) {
	c.BattleUntilMs = 0
	items := rt.deps.ItemReferences().(cosTestItemSource)
	ref := items.characters["PET"]
	delete(items.characters, "PET")
	ref.Codename = codename
	items.characters[codename] = ref
	for _, d := range companion.D.Gear {
		for _, item := range d.Items {
			items.staticItemSource[item.Codename] = &enterworld.ItemRef{RefObjID: item.ID, Codename: item.Codename,
				TypeIDs: [4]int64{3, 3, 9, 0}, NativeFields: enterworld.NewNativeFields(map[string]float64{"maxStack": 1})}
		}
	}
	c.ActiveCOS.Codename = codename
	c.ActiveCOS.Level = level
	c.ActiveCOS.Training = domain.PetTraining{BonusPoints: 30}
}

/*
================
designSkill
================
*/
func designSkill(t *testing.T, name string) companion.SkillDef {
	t.Helper()
	for _, s := range companion.D.Skills {
		if s.Name == name {
			return s
		}
	}
	t.Fatalf("no skill %q", name)
	return companion.SkillDef{}
}

/*
================
train
================
*/
func train(rt *Runtime, c *enterworld.Character, operation uint8, args ...uint8) OpResult {
	var result OpResult
	for _, arg := range args {
		result = rt.HandleCosCommand(testDivision, c, trainingCommand(c.ActiveCOS.GID, operation, arg))
	}
	return result
}

/*
================
learn

Learns a skill up to a level (the pet level must allow it).
================
*/
func learn(t *testing.T, rt *Runtime, c *enterworld.Character, name string, level int) companion.SkillDef {
	t.Helper()
	s := designSkill(t, name)
	for range level {
		train(rt, c, petTrainingLearn, s.ID)
	}
	if got := companion.Level(c.ActiveCOS, s); int(got) != level {
		t.Fatalf("%s learned to %d, want %d", name, got, level)
	}
	return s
}

/*
================
bagItem
================
*/
func bagItem(c *enterworld.Character, codename string) (enterworld.InventoryRow, bool) {
	for _, row := range c.MissionInventory {
		if row.Codename == codename && row.Slot >= int64(inventory.EquipmentSlotEnd) {
			return row, true
		}
	}
	return enterworld.InventoryRow{}, false
}

/*
================
grantGear

Puts pet gear with blue options into the bag.
================
*/
func grantGear(t *testing.T, rt *Runtime, c *enterworld.Character, id uint32, options ...uint64) {
	t.Helper()
	if !rt.deps.Update(c, "grant", func() bool {
		rows, _, err := rt.planBagChange(c, func(inv *inventory.Inventory) error {
			ref, _ := rt.deps.ItemReferences().ItemRefByID(id)
			_, fault := inv.GrantStack(inventory.Item{RefObjID: id, Codename: ref.Codename, TypeFlags: ref.TypeFlags(),
				Quantity: 1, MagicOptions: options}, 1)
			if fault != nil {
				return fmt.Errorf("grant refused")
			}
			return nil
		})
		c.MissionInventory = rows
		return err == nil
	}) {
		t.Fatal("gear grant refused")
	}
}

/*
================
stateSkills

The 0x3FB1 push among result frames: free points and the skill count.
================
*/
func stateSkills(t *testing.T, result OpResult) (points uint8, skills int) {
	t.Helper()
	for _, frame := range result.Frames {
		if frame.Opcode != wire.OpPetTrainingState {
			continue
		}
		p := frame.Payload
		at := 9
		for range 2 {
			at += 6 + 1 + int(p[at+6])
		}
		at += 3
		return p[4], int(p[at])
	}
	t.Fatalf("no training state in %d frames", len(result.Frames))
	return 0, 0
}

/*
================
TestPetTrainingAdmission
================
*/
func TestPetTrainingAdmission(t *testing.T) {
	rt, _, c, m := newPetCombatRuntime(t, 10000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_WOLF_030", 30)
	bite := designSkill(t, "Rending Bite")
	gid := c.ActiveCOS.GID
	train(rt, c, petTrainingLearn, bite.ID)
	if companion.Level(c.ActiveCOS, bite) != 0 {
		t.Fatal("off flag mutated the pet")
	}
	rt.AttackPetExpansion = true
	for _, payload := range [][]byte{trainingCommand(gid+1, petTrainingLearn, bite.ID), trainingCommand(gid, petTrainingSlot+1, bite.ID),
		append(trainingCommand(gid, petTrainingLearn, bite.ID), 0)} {
		rt.HandleCosCommand(testDivision, c, payload)
	}
	if companion.Level(c.ActiveCOS, bite) != 0 {
		t.Fatal("foreign/malformed command mutated the pet")
	}
	points, skills := stateSkills(t, train(rt, c, petTrainingLearn, bite.ID))
	if companion.Level(c.ActiveCOS, bite) != 1 || int(points) != companion.TrainingPoints(c.ActiveCOS) || skills != 15 {
		t.Fatalf("learn: level %d points %d skills %d", companion.Level(c.ActiveCOS, bite), points, skills)
	}
	rt.HandleCosCommand(testDivision, c, petAttackOrder(gid, m.Gid))
	c.BattleUntilMs = rt.Now().UnixMilli() + 10000
	state := rt.petSessionFor(testDivision, c.Name, gid)
	combat := state.combat
	if combat == nil {
		t.Fatal("fixture pet is not fighting")
	}
	beforePoints := companion.TrainingPoints(c.ActiveCOS)
	train(rt, c, petTrainingLearn, bite.ID)
	if companion.Level(c.ActiveCOS, bite) != 2 || companion.TrainingPoints(c.ActiveCOS) != beforePoints-1 {
		t.Fatal("combat did not allow a paid skill upgrade")
	}
	if state.combat != combat {
		t.Fatal("skill upgrade interrupted the pet attack")
	}
	c.BattleUntilMs = 0
	checkPetResetBlocked(t, rt, c, bite)
	train(rt, c, petTrainingUse, bite.ID)
	if c.ActiveCOS.Training.Queued != bite.ID {
		t.Fatal("an action could not be used in combat")
	}
	state.combat = nil
	c.BattleUntilMs = rt.Now().UnixMilli() + 10000
	checkPetResetBlocked(t, rt, c, bite)
	c.BattleUntilMs = 0
	points, _ = stateSkills(t, train(rt, c, petTrainingRefund, 0))
	if companion.Level(c.ActiveCOS, bite) != 0 || int(points) != beforePoints+1 || c.ActiveCOS.Training.Queued != 0 {
		t.Fatal("leaving combat did not allow a full refund")
	}
}

/*
================
checkPetResetBlocked

The private refusal must survive a hidden trainer log without spending points.
================
*/
func checkPetResetBlocked(t *testing.T, rt *Runtime, c *enterworld.Character, bite companion.SkillDef) {
	t.Helper()
	result := train(rt, c, petTrainingRefund, 0)
	if companion.Level(c.ActiveCOS, bite) != 2 {
		t.Fatal("combat allowed a skill reset")
	}
	if len(result.Frames) != 1 || result.Frames[0].Opcode != chat.OpChatBroadcast ||
		string(result.Frames[0].Payload) != string(chat.EncodeChatNotice(petResetCombatNotice)) {
		t.Fatal("missing private combat notice")
	}
}

/*
================
TestPetGearKeepsItsBlues

A worn piece keeps its blue options, comes back to the bag with them,
swaps with a second piece of its slot, and other items are refused.
================
*/
func TestPetGearKeepsItsBlues(t *testing.T) {
	rt, _, c, _ := newPetCombatRuntime(t, 10000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_BEAR_030", 30)
	rt.AttackPetExpansion = true
	c.BattleUntilMs = rt.Now().UnixMilli() + 10000
	beforeHP := c.ActiveCOS.CurrentHP
	d := companion.D.Gear[0]
	blue := companion.EncodeAffix(companion.D.Affixes[0].Code, 7)
	grantGear(t, rt, c, d.Items[0].ID, blue)
	row, _ := bagItem(c, d.Items[0].Codename)
	train(rt, c, petTrainingEquip, uint8(row.Slot))
	worn := c.ActiveCOS.Training.Gear[0]
	if worn.RefObjID != d.Items[0].ID || worn.Options[0] != blue {
		t.Fatalf("worn %+v", worn)
	}
	if _, inBag := bagItem(c, d.Items[0].Codename); inBag {
		t.Fatal("the collar stayed in the bag")
	}
	grantGear(t, rt, c, d.Items[0].ID)
	row, _ = bagItem(c, d.Items[0].Codename)
	train(rt, c, petTrainingEquip, uint8(row.Slot))
	back, ok := bagItem(c, d.Items[0].Codename)
	if !ok || len(back.MagicOptions) != 1 || back.MagicOptions[0] != blue || c.ActiveCOS.Training.Gear[0].Options[0] != 0 {
		t.Fatalf("swap lost the blues: bag %+v worn %+v", back, c.ActiveCOS.Training.Gear[0])
	}
	train(rt, c, petTrainingUnequip, 0)
	if c.ActiveCOS.Training.Gear[0].RefObjID != 0 {
		t.Fatal("unequip left the collar on")
	}
	if c.ActiveCOS.CurrentHP != beforeHP {
		t.Fatal("combat gear swap applied a hit penalty")
	}
	train(rt, c, petTrainingEquip, 0)
	if c.ActiveCOS.Training.Gear[0].RefObjID != 0 {
		t.Fatal("an equipment slot was worn")
	}
}

/*
================
TestPetSkillGearCapsRanksAndRestoresBookEligibility
================
*/
func TestPetSkillGearCapsRanksAndRestoresBookEligibility(t *testing.T) {
	for _, group := range []string{"TreeWolf", "OneSkill"} {
		t.Run(group, func(t *testing.T) {
			rt, _, c, _ := wolfFieldFixture(t, 1)
			pet := c.ActiveCOS
			first, _ := companion.PetSkill(pet, 1)
			second, _ := companion.PetSkill(pet, 2)
			passive, _ := companion.PetSkill(pet, 10)
			var blue uint64
			for _, a := range companion.D.Affixes {
				if a.Group == group && (group != "OneSkill" || a.SkillID == first.ID) {
					blue = companion.EncodeAffix(a.Code, 3)
					break
				}
			}
			if blue == 0 {
				t.Fatal("missing blue")
			}
			d := companion.D.Gear[0]
			grantGear(t, rt, c, d.Items[0].ID, blue)
			row, _ := bagItem(c, d.Items[0].Codename)
			train(rt, c, petTrainingEquip, uint8(row.Slot))
			mods := companion.ModifiersFor(pet)
			if got := companion.EffectiveLevel(pet, first, mods); got != 0 {
				t.Fatal("gear unlocked an unlearned book", got)
			}
			train(rt, c, petTrainingLearn, first.ID)
			if got := companion.EffectiveLevel(pet, first, mods); got != 4 {
				t.Fatal("gear did not add ranks to a newly learned book", got)
			}
			train(rt, c, petTrainingLearn, passive.ID)
			want := uint8(1)
			if group == "TreeWolf" {
				want = 4
			}
			if got := companion.EffectiveLevel(pet, passive, mods); got != want {
				t.Fatal("bonus applied to the wrong skill family", got, want)
			}
			for range 6 {
				train(rt, c, petTrainingLearn, first.ID)
			}
			if got := companion.EffectiveLevel(pet, first, mods); got != 10 {
				t.Fatal("gear did not reach the book cap at seven trained ranks", got)
			}
			cappedPoints := companion.TrainingPoints(pet)
			result := train(rt, c, petTrainingLearn, first.ID)
			points, _ := stateSkills(t, result)
			if companion.Level(pet, first) != 7 || int(points) != cappedPoints {
				t.Fatal("a gear-capped book consumed a skill point")
			}
			train(rt, c, petTrainingLearn, second.ID)
			if companion.Level(pet, second) != 1 || companion.EffectiveLevel(pet, second, mods) != 4 {
				t.Fatal("gear-supported rank 10 did not unlock the second book")
			}
			before := companion.TrainingPoints(pet)
			train(rt, c, petTrainingUse, second.ID)
			if pet.Training.Queued != second.ID {
				t.Fatal("usable second book could not be queued")
			}
			train(rt, c, petTrainingUnequip, 0)
			mods = companion.ModifiersFor(pet)
			if companion.EffectiveLevel(pet, first, mods) != 7 || companion.EffectiveLevel(pet, second, mods) != 0 ||
				companion.Level(pet, second) != 1 || companion.TrainingPoints(pet) != before || pet.Training.Queued != 0 {
				t.Fatal("unequipping did not remove temporary ranks and suspend the second book")
			}
			if companion.LearnRefusal(pet, first.ID) != "" {
				t.Fatal("unequipping did not restore the first book's upgrade")
			}
			train(rt, c, petTrainingUse, second.ID)
			if pet.Training.Queued != 0 {
				t.Fatal("suspended book was usable")
			}
			row, _ = bagItem(c, d.Items[0].Codename)
			train(rt, c, petTrainingEquip, uint8(row.Slot))
			if got := companion.EffectiveLevel(pet, second, companion.ModifiersFor(pet)); got != 4 {
				t.Fatal("gear did not restore the previously learned book", got)
			}
		})
	}
}

/*
================
TestPetGearSixBluesEquipAndRemove

The sixth option must survive the bag, worn state and training wire.
================
*/
func TestPetGearSixBluesEquipAndRemove(t *testing.T) {
	rt, _, c, _ := newPetCombatRuntime(t, 10000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_BEAR_090", 90)
	rt.AttackPetExpansion = true
	d := companion.D.Gear[8]
	options := make([]uint64, 6)
	for i := range options {
		options[i] = companion.EncodeAffix(companion.D.Affixes[i].Code, uint32(i+1))
	}
	grantGear(t, rt, c, d.Items[0].ID, options...)
	row, _ := bagItem(c, d.Items[0].Codename)
	train(rt, c, petTrainingEquip, uint8(row.Slot))
	if got := c.ActiveCOS.Training.Gear[0].Options; got[5] != options[5] {
		t.Fatalf("equipping lost sixth blue: %v", got)
	}
	train(rt, c, petTrainingUnequip, 0)
	back, ok := bagItem(c, d.Items[0].Codename)
	if !ok || len(back.MagicOptions) != 6 {
		t.Fatalf("unequipping lost blues: %+v", back)
	}
	for i, value := range options {
		if back.MagicOptions[i] != value {
			t.Fatalf("blue %d changed", i)
		}
	}
}

/*
================
attackUntil
================
*/
func attackUntil(t *testing.T, rt *Runtime, clock *fakeClock, c *enterworld.Character, m monster.Instance, done func() bool) {
	t.Helper()
	rt.HandleCosCommand(testDivision, c, petAttackOrder(c.ActiveCOS.GID, m.Gid))
	tickPetCombat(t, rt, clock, 100, done)
}

/*
================
TestWolfRendingBiteBleedsAndSharesItsRow
================
*/
func TestWolfRendingBiteBleedsAndSharesItsRow(t *testing.T) {
	rt, clock, c, m := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_WOLF_030", 30)
	rt.AttackPetExpansion = true
	bite := learn(t, rt, c, "Rending Bite", 1)
	attackUntil(t, rt, clock, c, m, func() bool {
		hit, _ := rt.Monsters.Get(testDivision, m.Gid)
		return hit.CurrentHP < m.CurrentHP
	})
	if c.ActiveCOS.Training.Rows[bite.Row].ReadyAtMs != 0 {
		t.Fatal("an action fired without the owner using it")
	}
	train(rt, c, petTrainingUse, bite.ID)
	attackUntil(t, rt, clock, c, m, func() bool { return c.ActiveCOS.Training.Rows[bite.Row].ReadyAtMs > clock.NowMs() })
	deadline := c.ActiveCOS.Training.Rows[bite.Row].ReadyAtMs
	live, _ := rt.Monsters.Get(testDivision, m.Gid)
	if live.Abnormal == nil || !live.Abnormal.Slots[abnormal.Bleeding].Active {
		t.Fatal("Rending Bite did not bleed")
	}
	if deadline != clock.NowMs()+int64(bite.CooldownAt(1)*1000) {
		t.Fatalf("row cooldown %d", deadline-clock.NowMs())
	}
	for range 30 {
		clock.now = clock.now.Add(100 * time.Millisecond)
		rt.TickHook()(clock.NowMs())
	}
	if c.ActiveCOS.Training.Rows[bite.Row].ReadyAtMs != deadline || c.ActiveCOS.Training.Queued != 0 {
		t.Fatal("a later attack bypassed the row cooldown or kept the queue")
	}
}

/*
================
TestBearGroundSlamStuns
================
*/
func TestBearGroundSlamStuns(t *testing.T) {
	rt, clock, c, m := newPetCombatRuntime(t, 100000, attackPetBand)
	slam := designSkill(t, "Ground Slam")
	makeTrainedPet(rt, c, "COS_P_BEAR_030", slam.UnlockLevel)
	rt.AttackPetExpansion = true
	learn(t, rt, c, "Ground Slam", 1)
	train(rt, c, petTrainingUse, slam.ID)
	attackUntil(t, rt, clock, c, m, func() bool {
		return c.ActiveCOS.Training.Rows[slam.Row].Left > 0 || c.ActiveCOS.Training.Rows[slam.Row].ReadyAtMs > 0
	})
	live, _ := rt.Monsters.Get(testDivision, m.Gid)
	if live.Abnormal == nil || !live.Abnormal.Slots[abnormal.Stun].Active {
		t.Fatal("Ground Slam did not stun")
	}
}

/*
================
TestExecuteAndShatterAdjustDamage
================
*/
func TestExecuteAndShatterAdjustDamage(t *testing.T) {
	rt := &Runtime{CombatRoll: func() (uint32, error) { return 9999, nil }}
	target := monster.Instance{CurrentHP: 500, Ref: monster.MonsterRef{MaxHP: 10000}}
	blocked := []combat.Result{{Blocked: true}}
	rt.petTrainedDamage(&petTrainedStrike{execute: 10}, target, blocked, 0)
	if blocked[0].Damage != 0 {
		t.Fatal("a blocked hit executed the monster")
	}
	formulas := []combat.Result{{Damage: 100}}
	rt.petTrainedDamage(&petTrainedStrike{execute: 5}, target, formulas, 0)
	if formulas[0].Damage != 500 {
		t.Fatalf("Execute below 5%%: damage %d", formulas[0].Damage)
	}
	formulas = []combat.Result{{Damage: 100}}
	rt.petTrainedDamage(&petTrainedStrike{execute: 3}, target, formulas, 0)
	if formulas[0].Damage != 100 {
		t.Fatal("Execute above its threshold")
	}
	target.Abnormal = &abnormal.Block{}
	target.Abnormal.Slots[abnormal.Frostbite].Active = true
	formulas = []combat.Result{{Damage: 100}}
	rt.petTrainedDamage(&petTrainedStrike{shatter: 50}, target, formulas, 0)
	if formulas[0].Damage != 150 {
		t.Fatalf("Shatter: damage %d", formulas[0].Damage)
	}
}

/*
================

# TestManualPetBuffCastsWithoutAttack

A counter starts at its full cost and each subsequent committed attack
pushes the reduced count, including the final ready state.
================
*/
func TestManualPetBuffCastsWithoutAttack(t *testing.T) {
	rt, clock, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_BEAR_040", 40)
	roarField(t, rt, c, clock)
	c.MissionInventory = nil
	rt.AttackPetExpansion = true
	skill := learn(t, rt, c, "Iron Hide", 1)
	command := append(trainingCommand(c.ActiveCOS.GID, petTrainingUse, skill.ID), 0, 0, 0, 0)
	result := rt.HandleCosCommand(testDivision, c, command)
	state := rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID)
	key := petShieldKey{testDivision, c.ActiveCOS.GID}
	if len(result.Frames) == 0 || state == nil || rt.petShields.rows[key].until <= clock.NowMs() ||
		companion.RowReady(&c.ActiveCOS.Training, skill.Row, clock.NowMs()) || c.ActiveCOS.Training.Queued != 0 {
		t.Fatal("manual buff did not apply and spend cooldown without an attack")
	}
	until := rt.petShields.rows[key].until
	rt.HandleCosCommand(testDivision, c, command)
	if rt.petShields.rows[key].until != until {
		t.Fatal("cooldown allowed a second manual cast")
	}
}

/*
================
TestManualRoarAddsPetThreatWithoutDamageOrTarget
================
*/
func TestManualRoarAddsPetThreatWithoutDamageOrTarget(t *testing.T) {
	rt, clock, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_BEAR_090", 90)
	mob := roarField(t, rt, c, clock)
	rt.AttackPetExpansion = true
	companion.UpgradeTree(c.ActiveCOS)
	if msg := companion.Learn(c.ActiveCOS, 16); msg != "" {
		t.Fatal(msg)
	}
	before, _ := rt.Monsters.Get(testDivision, mob.Gid)
	res := rt.HandleCosCommand(testDivision, c, append(trainingCommand(c.ActiveCOS.GID, petTrainingUse, 16), 0, 0, 0, 0))
	clock.now = clock.now.Add(999 * time.Millisecond)
	rt.TickHook()(clock.NowMs())
	early, _ := rt.Monsters.Get(testDivision, mob.Gid)
	if early.Opponents[0].GID != 0 {
		t.Fatal("Roar taunted before its one-second cast completed")
	}
	clock.now = clock.now.Add(time.Millisecond)
	rt.TickHook()(clock.NowMs())
	after, _ := rt.Monsters.Get(testDivision, mob.Gid)
	if companion.RowReady(&c.ActiveCOS.Training, 0, clock.NowMs()) || after.CurrentHP != before.CurrentHP || after.Opponents[0].GID != c.ActiveCOS.GID {
		t.Fatalf("roar did not taunt without damage: HP %d/%d opponents %+v", before.CurrentHP, after.CurrentHP, after.Opponents)
	}
	if len(res.Broadcast) != 1 || res.Broadcast[0].Opcode != wire.OpActionEmote || len(res.Broadcast[0].Payload) != 5 || res.Broadcast[0].Payload[4] != 16 {
		t.Fatalf("roar did not broadcast action emote 16: %+v", res.Broadcast)
	}
	for id := uint8(16); id <= 18; id++ {
		for companion.Learn(c.ActiveCOS, id) == "" {
		}
	}
	c.ActiveCOS.Training.Rows[0] = domain.PetRowCooldown{}
	lease, ok := rt.casterPopulation(testDivision, c)
	position := rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID).mover.AnyFollower().Position(clock.NowMs())
	position.X += 380
	if !ok || rt.Monsters.SpawnGMMonsters(simulation.GMMonsterSpawn{
		Division: testDivision, Population: lease, RefObjID: mob.Ref.RefObjID,
		Count: 1, Position: position, NowMs: clock.NowMs(),
	}) != 1 {
		t.Fatal("could not spawn the distant roar target")
	}
	far := rt.Monsters.CombatCandidatesInPopulation(testDivision, lease, position, 1, clock.NowMs(), false)
	if len(far) != 1 {
		t.Fatalf("distant roar target count = %d", len(far))
	}
	outsidePosition := position
	outsidePosition.X += 30
	if rt.Monsters.SpawnGMMonsters(simulation.GMMonsterSpawn{
		Division: testDivision, Population: lease, RefObjID: mob.Ref.RefObjID,
		Count: 1, Position: outsidePosition, NowMs: clock.NowMs(),
	}) != 1 {
		t.Fatal("could not spawn the out-of-range target")
	}
	outside := rt.Monsters.CombatCandidatesInPopulation(testDivision, lease, outsidePosition, 1, clock.NowMs(), false)
	if len(outside) != 1 {
		t.Fatalf("out-of-range target count = %d", len(outside))
	}
	res3 := rt.HandleCosCommand(testDivision, c, append(trainingCommand(c.ActiveCOS.GID, petTrainingUse, 18), 0, 0, 0, 0))
	clock.now = clock.now.Add(time.Second)
	rt.TickHook()(clock.NowMs())
	farAfter, _ := rt.Monsters.Get(testDivision, far[0].Gid)
	if farAfter.Opponents[0].GID != c.ActiveCOS.GID {
		t.Fatalf("level1 Roar III did not taunt at38m (39m radius): %+v", farAfter.Opponents)
	}
	if len(res3.Broadcast) != 1 || res3.Broadcast[0].Opcode != wire.OpActionEmote || res3.Broadcast[0].Payload[4] != 18 {
		t.Fatalf("Challenging Roar III did not broadcast action emote 18: %+v", res3.Broadcast)
	}
	outsideAfter, _ := rt.Monsters.Get(testDivision, outside[0].Gid)
	if outsideAfter.Opponents[0].GID != 0 {
		t.Fatal("level1 Roar III taunted a monster outside39m")
	}
	row := c.ActiveCOS.Training.Rows[0]
	again := rt.HandleCosCommand(testDivision, c, append(trainingCommand(c.ActiveCOS.GID, petTrainingUse, 16), 0, 0, 0, 0))
	if len(again.Broadcast) != 0 || c.ActiveCOS.Training.Rows[0] != row {
		t.Fatal("another Roar book bypassed or restarted the shared cooldown")
	}
	if companion.RowReady(&c.ActiveCOS.Training, 0, row.ReadyAtMs-1) || !companion.RowReady(&c.ActiveCOS.Training, 0, row.ReadyAtMs) {
		t.Fatal("Roar cooldown expiry is incorrect")
	}
}

/*
================
TestPetCounterPushAfterAttack
================
*/
func TestPetCounterPushAfterAttack(t *testing.T) {
	rt, clock, c, m := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_WOLF_060", 60)
	rt.AttackPetExpansion = true
	frenzy := learn(t, rt, c, "Frenzy", 1)
	train(rt, c, petTrainingUse, frenzy.ID)
	attackUntil(t, rt, clock, c, m, func() bool { return c.ActiveCOS.Training.Rows[frenzy.Row].Left > 0 })
	if got := c.ActiveCOS.Training.Rows[frenzy.Row].Left; got != uint16(frenzy.CooldownAt(1)) {
		t.Fatalf("cast consumed its own recharge: %d", got)
	}
	state := rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID)
	c.ActiveCOS.Training.Rows[frenzy.Row].Left = 1
	strike := &petTrainedStrike{passive: -1}
	ref, _ := rt.cosReference(c.ActiveCOS, nil)
	step := petCombatStep{pet: c.ActiveCOS, state: state, ref: ref, nowMs: clock.NowMs()}
	rt.petTrainedCommit(step, c, c.ActiveCOS, strike, 1, false, false)
	if c.ActiveCOS.Training.Rows[frenzy.Row].Left != 0 || len(strike.ownerState) == 0 {
		t.Fatal("counter completion did not publish ready state")
	}

}

/*
================
TestMonstersDropPetGearWithBlues
================
*/
func TestMonstersDropPetGearWithBlues(t *testing.T) {
	rt, _, c, _ := newPetCombatRuntime(t, 10000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_WOLF_030", 30)
	rt.DropRoll = func() (uint32, error) { return 0, nil }
	rt.PetGearDropFactor = 0.5
	ref := &enterworld.ItemRef{RefObjID: 50000, Codename: "TEST_NATIVE_GEAR", TypeIDs: [4]int64{3, 1, 6, 2}, NativeFields: enterworld.NewNativeFields(map[string]float64{"itemClass": 1})}
	rt.deps.ItemReferences().(cosTestItemSource).staticItemSource[ref.Codename] = ref
	parent := grounditem.Item{RefObjID: ref.RefObjID}
	at := simulation.Spawn{RegionID: 1}
	if _, ok := rt.preparePetGearDrop(c, parent, at, time.Now()); ok {
		t.Fatal("dropped with the expansion off")
	}
	rt.AttackPetExpansion = true
	drop, ok := rt.preparePetGearDrop(c, parent, at, time.Now())
	if !ok || !companion.IsGearRef(drop.RefObjID) || len(drop.MagicOptions) != 1 {
		t.Fatalf("drop %+v", drop)
	}
	rt.DropRoll = func() (uint32, error) { return dropRollDomain - 1, nil }
	if _, ok := rt.preparePetGearDrop(c, parent, at, time.Now()); ok {
		t.Fatal("a failed chance roll dropped gear")
	}
}

/*
================
TestPetGearBodyCarriesItsBlues
================
*/
func TestPetGearBodyCarriesItsBlues(t *testing.T) {
	blue := companion.EncodeAffix(companion.D.Affixes[0].Code, 9)
	body := wire.ItemBody{RefObjID: companion.D.Gear[0].Items[0].ID, TypeFlags: 3<<2 | 3<<5 | 9<<7, Quantity: 1, MagicOptions: []uint64{blue}}
	encoded := body.Encode()
	if len(encoded) != body.EncodedSize() || binary.LittleEndian.Uint64(encoded[len(encoded)-8:]) != blue || encoded[len(encoded)-9] != 1 {
		t.Fatalf("pet gear body % x", encoded)
	}
}

/*
================
TestPetReceiptsFitTheChatLimit
================
*/
func TestPetReceiptsFitTheChatLimit(t *testing.T) {
	message := strings.Repeat("Recall the pet and leave combat before changing its skills or gear. ", 4)
	result := petTrainingReceipt(message)
	var words []string
	for _, frame := range result.Frames {
		chatType, sender, line, ok := chat.DecodeChatBroadcastNamed(frame.Payload)
		if !ok || chatType != chat.ChatTypeWhisper || sender != "Pet trainer" || len(utf16.Encode([]rune(line))) > maxReceiptLine {
			t.Fatalf("receipt line %q (ok %t)", line, ok)
		}
		words = append(words, strings.Fields(line)...)
	}
	if len(result.Frames) < 2 || strings.Join(words, " ") != strings.Join(strings.Fields(message), " ") {
		t.Fatalf("receipt split into %d lines lost text", len(result.Frames))
	}
}

/*
================
roarField

The shared combat fixture starts in town; admit an actual field target.
================
*/
func roarField(t *testing.T, rt *Runtime, c *enterworld.Character, clock *fakeClock) monster.Instance {
	t.Helper()
	const apart = 30
	mob := fieldTarget(t, rt, c, clock, apart)
	rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID).mover.FollowFrom(c.ActiveCOS.GID, rt.LiveSpawnFor(testDivision, c))
	return mob
}

/*
================
fieldTarget

Takes the character out of town and puts a monster that far from them.
================
*/
func fieldTarget(t *testing.T, rt *Runtime, c *enterworld.Character, clock *fakeClock, apart float64) monster.Instance {
	t.Helper()
	c.World.Spawn.RegionID = testInt64(0x62a6)
	rt.Worlds.Forget(simulation.WorldKey(testDivision, c.Name))
	at := rt.LiveSpawnFor(testDivision, c)
	lease, ok := rt.casterPopulation(testDivision, c)
	at.X += apart
	if !ok || rt.Monsters.SpawnGMMonsters(simulation.GMMonsterSpawn{Division: testDivision, Population: lease, RefObjID: 1933, Count: 1, Position: at, NowMs: clock.NowMs()}) != 1 {
		t.Fatal("no field target")
	}
	rows := rt.Monsters.CombatCandidatesInPopulation(testDivision, lease, at, 1, clock.NowMs(), true)
	if len(rows) != 1 {
		t.Fatal("field target not found")
	}
	return rows[0]
}

/*
================
TestManualRoarEmptyFieldAndTown
================
*/
func TestManualRoarEmptyFieldAndTown(t *testing.T) {
	for _, town := range []bool{false, true} {
		t.Run(map[bool]string{false: "empty field", true: "town"}[town], func(t *testing.T) {
			rt, clock, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
			makeTrainedPet(rt, c, "COS_P_BEAR_090", 90)
			rt.AttackPetExpansion = true
			companion.UpgradeTree(c.ActiveCOS)
			if !town {
				roarField(t, rt, c, clock)
			}
			rt.Monsters = nil
			if msg := companion.Learn(c.ActiveCOS, 16); msg != "" {
				t.Fatal(msg)
			}
			res := rt.HandleCosCommand(testDivision, c, append(trainingCommand(c.ActiveCOS.GID, petTrainingUse, 16), 0, 0, 0, 0))
			state := rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID)
			if town {
				if len(res.Broadcast) != 0 || state.roar != nil || !companion.RowReady(&c.ActiveCOS.Training, 0, clock.NowMs()) {
					t.Fatal("town cast animated or spent cooldown")
				}
			} else {
				if len(res.Broadcast) != 1 || state.roar == nil || companion.RowReady(&c.ActiveCOS.Training, 0, clock.NowMs()) {
					t.Fatal("empty field refused the cast")
				}
				clock.now = clock.now.Add(time.Second)
				rt.advancePet(petOwnerKey{division: testDivision, name: strings.ToLower(c.Name), gid: c.ActiveCOS.GID}, clock.NowMs())
				if state.roar != nil {
					t.Fatal("empty cast did not complete")
				}
			}
		})
	}
}

/*
================
TestManualRoarCancelsOnTownEntry
================
*/
func TestManualRoarCancelsOnTownEntry(t *testing.T) {
	rt, clock, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_BEAR_090", 90)
	rt.AttackPetExpansion = true
	companion.UpgradeTree(c.ActiveCOS)
	mob := roarField(t, rt, c, clock)
	if msg := companion.Learn(c.ActiveCOS, 16); msg != "" {
		t.Fatal(msg)
	}
	rt.HandleCosCommand(testDivision, c, append(trainingCommand(c.ActiveCOS.GID, petTrainingUse, 16), 0, 0, 0, 0))
	c.World.Spawn.RegionID = testInt64(0x62a7)
	rt.Worlds.Forget(simulation.WorldKey(testDivision, c.Name))
	clock.now = clock.now.Add(time.Second)
	rt.TickHook()(clock.NowMs())
	live, _ := rt.Monsters.Get(testDivision, mob.Gid)
	if rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID).roar != nil || live.Opponents[0].GID != 0 {
		t.Fatal("Roar released after its owner entered town")
	}
}

/*
================
TestPetTrainingStateFollowsServerFlag

An unconditional summon probe is silent while off and admits controls only
through the matching state push while on.
================
*/
func TestPetTrainingStateFollowsServerFlag(t *testing.T) {
	rt, _, c, _ := newPetCombatRuntime(t, 10000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_WOLF_030", 30)
	result := train(rt, c, petTrainingState, 2)
	if len(result.Frames) != 0 {
		t.Fatal("off state probe emitted a frame or trainer receipt")
	}
	if len(train(rt, c, petTrainingLearn, 1).Frames) == 0 {
		t.Fatal("disabled mutations must still be refused")
	}
	rt.AttackPetExpansion = true
	result = train(rt, c, petTrainingState, 2)
	_, skills := stateSkills(t, result)
	if skills != 15 {
		t.Fatalf("on state skills=%d, want15", skills)
	}
	for _, frame := range result.Frames {
		if frame.Opcode == wire.OpPetTrainingState && binary.LittleEndian.Uint32(frame.Payload) != c.ActiveCOS.GID {
			t.Fatal("state admitted another pet")
		}
	}
}
