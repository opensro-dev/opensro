/*
===========================================================================

actionspeed_test.go - effective action speed at publication and entry

Status callbacks must reach both existing viewers and replacement snapshots.
The animation denominator is independent of haste and movement speed.

===========================================================================
*/
package action

import (
	"encoding/binary"
	"math"
	"reflect"
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/paramkeeper"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
assertActionSpeed
================
*/
func assertActionSpeed(t *testing.T, frames []wire.Frame, gid uint32, want float32) {
	t.Helper()
	count := 0
	for _, frame := range frames {
		if frame.Opcode != wire.OpActionSpeed {
			continue
		}
		count++
		if len(frame.Payload) != 8 || binary.LittleEndian.Uint32(frame.Payload) != gid ||
			binary.LittleEndian.Uint32(frame.Payload[4:]) != math.Float32bits(want) {
			t.Fatalf("action speed payload %x, want GID %d denominator %v", frame.Payload, gid, want)
		}
	}
	if count != 1 {
		t.Fatalf("action speed publication count %d, want one", count)
	}
}

/*
================
TestPlayerActionSpeedPublicationAndEntry
================
*/
func TestPlayerActionSpeedPublicationAndEntry(t *testing.T) {
	for _, status := range []abnormal.Status{abnormal.Slow, abnormal.Frostbite} {
		rt, clock, c, source := newCombatTestRuntime(t, 100)
		want := float32(125)
		if status == abnormal.Frostbite {
			want = 200
		}
		record := abnormal.Record{Status: status, Level: 1, Grade: 1, DurationMs: 1000, SourceGID: source.Gid}
		owner := rt.applyPlayerAbnormalInDoor(testDivision, c, false, []abnormal.Record{record}, clock.NowMs())
		assertActionSpeed(t, rt.playerAbnormalPublication(testDivision, c, owner).public, enterworld.ObjectIDForCharacter(c), want)
		if got := rt.EntryActionSpeed(testDivision, c.Name); got != want {
			t.Fatalf("entry speed %v, want %v", got, want)
		}
		owner = rt.clearPlayerAbnormalInDoor(testDivision, c, clock.NowMs()+1)
		assertActionSpeed(t, rt.playerAbnormalPublication(testDivision, c, owner).public, enterworld.ObjectIDForCharacter(c), 100)
		if got := rt.EntryActionSpeed(testDivision, c.Name); got != 100 {
			t.Fatalf("cleared entry speed %v", got)
		}
	}
}

/*
================
TestEntryActionSpeedCastCopyMatchesFullCopy

The entry read takes the cast copy (#2140): every reader of that copy
is cleared for the dropped plain bag rows (see EntryActionSpeed). Pin
this root against the full copy over the states whose result the
copy's kept fields decide - a fattened plain record, an abnormal
haste, a wolf-howl grant, and the same grant refused by the slot-8
job suit - each also held to its known value, so the agreement
cannot be vacuous.
================
*/
func TestEntryActionSpeedCastCopyMatchesFullCopy(t *testing.T) {
	rt, clock, c, source := newCombatTestRuntime(t, 100)
	// Fatten the record the way a settled player carries it: plain bag
	// rows (the cast copy drops these) and one companion-carrying row
	// (it must not).
	for slot := int64(21); slot < 45; slot++ {
		c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: slot, RefObjID: 3632, StackCount: 1})
	}
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: 45, RefObjID: 3632, StackCount: 1,
		Summon: &enterworld.CharacterCOS{GID: 0x00C00009, Codename: "COS_P_WOLF"}})
	// A job suit ref for the dressed state below: the slot-8 verdict is
	// this root's one inventory-coupled input.
	rt.deps.(*enterworld.Deps).Items.(staticItemSource)["ITEM_TEST_JOB_SUIT"] = &enterworld.ItemRef{
		RefObjID: 90001, Codename: "ITEM_TEST_JOB_SUIT", TypeIDs: [4]int64{3, 1, 7, 3}}

	speeds := func() (float32, float32) {
		cast := rt.EntryActionSpeed(testDivision, c.Name)
		rt.castCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
			return rt.characterSnapshot(divisionID, character)
		}
		full := rt.EntryActionSpeed(testDivision, c.Name)
		rt.castCopy = nil
		return cast, full
	}
	check := func(name string, want float32) {
		t.Helper()
		cast, full := speeds()
		if cast != full || cast != want {
			t.Fatalf("%s: cast %v, full %v, want %v", name, cast, full, want)
		}
	}

	check("plain record", 100)

	record := abnormal.Record{Status: abnormal.Slow, Level: 1, Grade: 1, DurationMs: 1000, SourceGID: source.Gid}
	rt.applyPlayerAbnormalInDoor(testDivision, c, false, []abnormal.Record{record}, clock.NowMs())
	check("slowed", 125)
	rt.clearPlayerAbnormalInDoor(testDivision, c, clock.NowMs()+1)
	check("cleared", 100)

	// A wolf-howl grant reaches the owner through its companions: the
	// one stat writer that walks the copy's companion rows. The grant
	// refuses a town, so step out of the fixture's town first.
	equipStrikeTestCOS(t, rt, c)
	c.World.Spawn.RegionID = testInt64(0x62a6)
	rt.Worlds.Forget(simulation.WorldKey(testDivision, c.Name))
	rt.AttackPetExpansion = true
	if rt.wolfHowls.rows == nil {
		rt.wolfHowls.rows = map[petOwnerKey]wolfHowl{}
	}
	rt.wolfHowls.rows[petOwnerKey{division: testDivision, name: "howl", gid: 999}] = wolfHowl{
		until: clock.NowMs() + 8000, percent: 500,
		members: map[uint32]string{enterworld.ObjectIDForCharacter(c): c.Name},
	}
	check("howl grant", float32(100.0/6))
	*c.CurrentHP = 0
	check("howl grant, dead owner", 100)
	*c.CurrentHP = 100

	// An open-world job suit keeps the howl grant on both copies.
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
		Slot: enterworld.JobSuitSlot, RefObjID: 90001, Codename: "ITEM_TEST_JOB_SUIT",
		TypeFlags: wire.PackTypeFlags(3, 1, 7, 3), StackCount: 1})
	check("howl suppressed with job expansion off", 100)
	rt.JobPetExpansion = true
	check("howl grant, suited owner", float32(100.0/6))
}

/*
================
TestActionSpeedWritesMatchTheFullList

actionSpeedWrites leaves out the writers that never name the action speed.
Hold that claim with every one of them writing at once: the full list,
filtered to the one parameter, is the short list.
================
*/
func TestActionSpeedWritesMatchTheFullList(t *testing.T) {
	rt, clock, c, _ := newCombatTestRuntime(t, 100)
	equipCombatTestPet(t, rt, c, attackPetBand)
	c.World.Spawn.RegionID = testInt64(0x62a6)
	rt.Worlds.Forget(simulation.WorldKey(testDivision, c.Name))
	rt.AttackPetExpansion, rt.JobPetExpansion, rt.MostWanted, rt.JobSuitTiers = true, true, true, true
	// A wanted player at the top suit tier in Blue Berserk.
	suit := wire.PackTypeFlags(3, 1, 7, 3)
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
		Slot: enterworld.JobSuitSlot, RefObjID: 90001, Codename: "ITEM_TEST_JOB_SUIT", TypeFlags: suit, StackCount: 1})
	c.Job.Type, c.Job.Grade = enterworld.JobSuitJob(suit), 7
	c.MostWanted = &domain.MostWanted{Streak: mostWantedKillsPerLevel * mostWantedMaxLevel}
	c.NativeBodyStatus = 1
	rt.HwanLevel = func(*enterworld.Character) uint8 { return 3 }

	modifiers, err := statuseffect.NewModifiers([]paramkeeper.Write{
		{Parameter: 5, Value: 10}, {Parameter: actionSpeedParameter, Channel: paramkeeper.Flat, Value: 3}})
	if err != nil {
		t.Fatal(err)
	}
	if !rt.effects.Apply(statuseffect.Effect{DivisionID: testDivision, CharacterName: c.Name, SkillID: 1, SkillGroup: 1,
		InstanceToken: 7, Modifiers: modifiers}) {
		t.Fatal("the effect did not install")
	}
	until := clock.NowMs() + 8000
	rt.wolfHowls.rows = map[petOwnerKey]wolfHowl{{division: testDivision, name: "howl", gid: 999}: {
		until: until, percent: 500, members: map[uint32]string{enterworld.ObjectIDForCharacter(c): c.Name}}}
	rt.wolfHowls.arcane = map[petOwnerKey]penguinMagicGrant{
		{division: testDivision, name: strings.ToLower(c.Name), gid: c.ActiveCOS.GID}: {percent: 25, until: until}}

	full := rt.statModifierWrites(testDivision, c)
	for name, writes := range map[string][]paramkeeper.Write{
		"wanted streak": rt.mostWantedWrites(c), "job suit": rt.jobSuitWrites(c), "Berserk": rt.hwanWrites(c),
		"wolf": rt.wolfHowlWrites(testDivision, c), "penguin": rt.penguinMagicWrites(testDivision, c),
	} {
		if len(writes) == 0 {
			t.Fatalf("the %s writer writes nothing here, so the comparison proves nothing about it", name)
		}
	}
	var want []paramkeeper.Write
	for _, w := range full {
		if w.Parameter == actionSpeedParameter {
			want = append(want, w)
		}
	}
	got := rt.actionSpeedWrites(testDivision, c)
	if len(want) != 2 || !reflect.DeepEqual(got, want) {
		t.Fatalf("action speed writes %v, want %v", got, want)
	}
}

/*
================
TestPenguinMagicNeedsALivingPetOutsideTown

The grant lookup runs before the other questions; each of them still
refuses the bonus.
================
*/
func TestPenguinMagicNeedsALivingPetOutsideTown(t *testing.T) {
	rt, clock, c, _ := newCombatTestRuntime(t, 100)
	equipCombatTestPet(t, rt, c, attackPetBand)
	pet, town := c.ActiveCOS, c.World.Spawn.RegionID
	field := testInt64(0x62a6)
	place := func(region *int64) {
		c.World.Spawn.RegionID = region
		rt.Worlds.Forget(simulation.WorldKey(testDivision, c.Name))
	}
	place(field)
	rt.AttackPetExpansion = true
	key := petOwnerKey{division: testDivision, name: strings.ToLower(c.Name), gid: pet.GID}
	rt.wolfHowls.arcane = map[petOwnerKey]penguinMagicGrant{key: {percent: 25, until: clock.NowMs() + 8000}}
	hp := pet.CurrentHP

	for _, state := range []struct {
		name       string
		apply      func()
		undo       func()
		wantWrites int
	}{
		{"granted", func() {}, func() {}, 2},
		{"in town", func() { place(town) }, func() { place(field) }, 0},
		{"dead pet", func() { pet.CurrentHP = 0 }, func() { pet.CurrentHP = hp }, 0},
		{"recalled pet", func() { pet.Summoned = false }, func() { pet.Summoned = true }, 0},
		{"expansion off", func() { rt.AttackPetExpansion = false }, func() { rt.AttackPetExpansion = true }, 0},
		{"expired", func() { rt.wolfHowls.arcane[key] = penguinMagicGrant{percent: 25, until: clock.NowMs()} }, func() {}, 0},
	} {
		state.apply()
		if got := rt.penguinMagicWrites(testDivision, c); len(got) != state.wantWrites {
			t.Fatalf("%s: %d writes, want %d", state.name, len(got), state.wantWrites)
		}
		state.undo()
	}
}

/*
================
TestCompanionActionSpeedPublicationAndEntry
================
*/
func TestCompanionActionSpeedPublicationAndEntry(t *testing.T) {
	for _, mounted := range []bool{false, true} {
		rt, clock, c, source := newCombatTestRuntime(t, 100)
		equipCombatTestPet(t, rt, c, 2)
		pet := c.ActiveCOS
		pet.Mounted = mounted
		owner := rt.newCosAbnormalOwner(testDivision, c, clock.NowMs())
		record := abnormal.Record{Status: abnormal.Frostbite, Grade: 1, DurationMs: 1000, SourceGID: source.Gid}
		owner.sources = rt.captureAbnormalSources(testDivision, owner.block, []abnormal.Record{record})
		owner.changed = owner.block.Apply(owner, record, clock.NowMs())
		owner.commit()
		assertActionSpeed(t, rt.cosAbnormalPublication(pet.GID, owner), pet.GID, 200)
		if got := rt.EntryCompanionActionSpeed(testDivision, c, pet); got != 200 {
			t.Fatalf("mounted %v entry speed %v", mounted, got)
		}
		owner = rt.newCosAbnormalOwner(testDivision, c, clock.NowMs()+1)
		owner.changed = owner.block.ClearAll(owner)
		owner.commit()
		assertActionSpeed(t, rt.cosAbnormalPublication(pet.GID, owner), pet.GID, 100)
	}
}

/*
================
TestMonsterActionSpeedPublicationAndScopeEntry
================
*/
func TestMonsterActionSpeedPublicationAndScopeEntry(t *testing.T) {
	rt, clock, _, instance := newCombatTestRuntime(t, 100)
	for _, denominator := range []float32{200, 100, 20, 10} {
		instance.Abnormal = &abnormal.Block{}
		instance.Abnormal.Modifiers[0] = abnormal.Modifier{Used: true, Param: actionSpeedParameter, Value: denominator}
		frames := rt.monsterAbnormalFrames(testDivision, instance, simulation.MonsterAbnormalEffects{SpeedChanged: true})
		assertActionSpeed(t, frames, instance.Gid, denominator)
		if got := simulation.MonsterWireDefFromInstance(instance, clock.NowMs()).ScaleDenom; got != float64(denominator) {
			t.Fatalf("scope entry speed %v, want %v", got, denominator)
		}
	}
}
