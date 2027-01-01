/*
===========================================================================

combatcopy_test.go - the combat roots read nothing from the bag (#1943)

The fixtures every combat-copy differential shares (the loaded bag,
the seams that force the whole record, the rows view), the scenario
drivers for the basic attack (engage and every continuation tick), the
projectile release, the periodic pulse and the pulse area, and the
roots with bespoke assertions: the skill press and the prepared crow
release (which take the cast copy: the combat rows plus the
companion-carrying bag rows, because their flows resolve companions
through the copy), the targeted resurrection offer, the damage
return's two defender copies, and the narrow copy's own shape -
equipment rows, the avatar inventory and the pets' bag rows. The nineteen-root
trace battery that proves the rest (the skill-object owner pass, the
attacking hawk's strike tick, the heal and resurrection roots, the
Scream Mask, the support-cast walker, the timed target) lives in
combatcopy_roots_test.go. Each scenario here runs twice on a bag loaded
with everything a root could trip on - spare ammunition, an attack pet's
summon row, a quest item - once on the narrow copy and once forced onto
the full copy, and every frame and the end state must agree. A root that
read a bag row through its copy would diverge.

===========================================================================
*/
package action

import (
	"fmt"
	"runtime"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
loadCombatBag

Fills c's bag with rows a bag reader would see: two spare arrow stacks,
an attack pet's summon row and a quest item.
================
*/
func loadCombatBag(c *enterworld.Character) {
	pet := &domain.CharacterCOS{GID: 0x7F00_0001, RefObjID: 3914, Codename: "COS_P_RAVEN", CurrentHP: 100, Summoned: true}
	c.MissionInventory = append(c.MissionInventory,
		enterworld.InventoryRow{Slot: 13, RefObjID: 62001, Codename: "ITEM_ETC_AMMO_ARROW_01", StackCount: 250},
		enterworld.InventoryRow{Slot: 14, RefObjID: 62001, Codename: "ITEM_ETC_AMMO_ARROW_01", StackCount: 250},
		enterworld.InventoryRow{Slot: 15, RefObjID: 3913, Codename: "ITEM_COS_P_RAVEN", StackCount: 1, Summon: pet},
		enterworld.InventoryRow{Slot: 16, RefObjID: 9999, Codename: "ITEM_QSP_TEST_01", StackCount: 1},
	)
}

/*
================
forceFullCombatCopy
================
*/
func forceFullCombatCopy(rt *Runtime) {
	rt.combatCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
		return rt.characterSnapshot(divisionID, character)
	}
}

/*
================
forceFullCastCopy
================
*/
func forceFullCastCopy(rt *Runtime) {
	rt.castCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
		return rt.characterSnapshot(divisionID, character)
	}
}

/*
================
combatRowsView

The rows by value: a summon row prints its companion, not its pointer.
================
*/
func combatRowsView(c *enterworld.Character) string {
	view := ""
	for _, row := range c.MissionInventory {
		summon := domain.CharacterCOS{}
		if row.Summon != nil {
			summon = *row.Summon
		}
		view += fmt.Sprintf("{%d %s x%d dur=%d plus=%d summon=%+v}", row.Slot, row.Codename, row.StackCount, row.Durability, row.Plus, summon)
	}
	return view
}

/*
================
basicAttackTrace

An engage, its release and the continuation tick that strikes again,
on a loaded bag: every frame, then the target's HP and the attacker's
rows.
================
*/
func basicAttackTrace(t *testing.T, full bool) string {
	rt, clock, character, target := newCombatTestRuntime(t, 100)
	loadCombatBag(character)
	if full {
		forceFullCombatCopy(rt)
	}
	trace := fmt.Sprintf("%+v\n", rt.HandleTargetInteract(testDivision, character, wire.BasicAttackEngage{TargetGid: target.Gid}.Encode()))
	for _, at := range []time.Duration{0, testBasicAttackActionDuration, testBasicAttackActionDuration + time.Millisecond} {
		trace += fmt.Sprintf("%+v\n", rt.TickHook()(clock.At(at).UnixMilli()))
	}
	after, _ := rt.Monsters.Get(testDivision, target.Gid)
	return trace + fmt.Sprintf("hp=%d rows=%s", after.CurrentHP, combatRowsView(character))
}

/*
================
projectileTrace

A critical arrow from preparation to release, on a loaded bag.
================
*/
func projectileTrace(t *testing.T, full bool) string {
	rt, c, target, skill, now := arrowFixture(t)
	loadCombatBag(c)
	if full {
		forceFullCombatCopy(rt)
	}
	cast := wire.SkillAction{ActionId: skill.ID, HasTarget: true, TargetGid: target}
	start, decision := rt.acceptSkillCastAt(testDivision, c, rt.characterSnapshot(testDivision, c), cast, now, rt.handlerDoors())
	trace := fmt.Sprintf("%+v %v\n", start, decision)
	for _, at := range []int64{now + 300, now + 971, now + 2000} {
		trace += fmt.Sprintf("%+v\n", rt.advanceProjectileCasts(at))
	}
	after, _ := rt.Monsters.Get(testDivision, target)
	return trace + fmt.Sprintf("hp=%d rows=%s", after.CurrentHP, combatRowsView(c))
}

/*
================
periodicTrace

A persistent attack's cast and two pulses on a loaded bag. The pulse
root takes the combat copy of the caster; the bag carries an attack
pet's summon row, so a pulse that resolved the caster's companions
through its copy would find none on the narrow root and diverge.
================
*/
func periodicTrace(t *testing.T, full bool) string {
	rt, clock, c, target := periodicFixture(t, 10000)
	loadCombatBag(c)
	if full {
		forceFullCombatCopy(rt)
	}
	trace := fmt.Sprintf("%+v\n", rt.HandleTargetInteract(testDivision, c, wire.SkillAction{ActionId: testPeriodicSkillID, HasTarget: true, TargetGid: target.Gid}.Encode()))
	for _, at := range []int64{clock.NowMs() + 2000, clock.NowMs() + 4000} {
		trace += fmt.Sprintf("%+v\n", rt.advancePeriodicEffects(at))
	}
	after, _ := rt.Monsters.Get(testDivision, target.Gid)
	if after.CurrentHP >= 10000 {
		t.Fatal("periodic pulses never landed; the trace would agree vacuously")
	}
	return trace + fmt.Sprintf("hp=%d rows=%s", after.CurrentHP, combatRowsView(c))
}

/*
================
skillPressTrace

A persistent attack pressed through the real 0x72CD door and two
pulses, on a loaded bag. The press takes the cast copy; the bag
carries an attack pet's summon row, so a press reader that needed a
plain bag row would diverge, and one that resolved the caster's
companions through its copy still finds the raven on both copies.
================
*/
func skillPressTrace(t *testing.T, full bool) string {
	rt, clock, c, target := periodicFixture(t, 10000)
	loadCombatBag(c)
	if full {
		forceFullCastCopy(rt)
	}
	trace := fmt.Sprintf("%+v\n", rt.HandleTargetInteract(testDivision, c, wire.SkillAction{ActionId: testPeriodicSkillID, HasTarget: true, TargetGid: target.Gid}.Encode()))
	for _, at := range []int64{clock.NowMs() + 2000, clock.NowMs() + 4000} {
		trace += fmt.Sprintf("%+v\n", rt.advancePeriodicEffects(at))
	}
	after, _ := rt.Monsters.Get(testDivision, target.Gid)
	if after.CurrentHP >= 10000 {
		t.Fatal("periodic pulses never landed; the trace would agree vacuously")
	}
	return trace + fmt.Sprintf("hp=%d rows=%s", after.CurrentHP, combatRowsView(c))
}

/*
================
TestCastPressReadsNoPlainBagRows
================
*/
func TestCastPressReadsNoPlainBagRows(t *testing.T) {
	narrow, full := skillPressTrace(t, false), skillPressTrace(t, true)
	a, b := strings.Split(narrow, "\n"), strings.Split(full, "\n")
	for i := range a {
		if i >= len(b) || a[i] != b[i] {
			t.Errorf("skill press: line %d diverged\nnarrow: %.900s\nfull:   %.900s", i, a[i], b[min(i, len(b)-1)])
			break
		}
	}
}

/*
================
crowReleaseCopy

Which copy preparedCrowTrace's release takes: the production cast
copy, the full copy through the cast seam, or the combat copy through
the same seam.
================
*/
const (
	crowReleaseCast = iota
	crowReleaseFull
	crowReleaseCombat
)

/*
================
preparedCrowTrace

A prepared offensive release with a bag-row crow must no longer acquire
Precision damage or accuracy; Raven's Refuge is defensive only.
================
*/
func preparedCrowTrace(t *testing.T, copyKind int) string {
	rt, clock, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_RAVEN_040", 90)
	rt.AttackPetExpansion = true
	// The crow lane refuses town: stage in the field, follower at the
	// caster, and the strike target three metres out (roarField's shape
	// at sword reach instead of thirty metres).
	c.World.Spawn.RegionID = testInt64(0x62a6)
	rt.Worlds.Forget(simulation.WorldKey(testDivision, c.Name))
	rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID).mover.FollowFrom(c.ActiveCOS.GID, rt.LiveSpawnFor(testDivision, c))
	lease, ok := rt.casterPopulation(testDivision, c)
	if !ok {
		t.Fatal("no caster population")
	}
	at := rt.LiveSpawnFor(testDivision, c)
	at.X += 3
	if rt.Monsters.SpawnGMMonsters(simulation.GMMonsterSpawn{Division: testDivision, Population: lease, RefObjID: 1933, Count: 1, Position: at, NowMs: clock.NowMs()}) != 1 {
		t.Fatal("no strike target")
	}
	rows := rt.Monsters.CombatCandidatesInPopulation(testDivision, lease, at, 1, clock.NowMs(), true)
	if len(rows) != 1 {
		t.Fatal("strike target not found")
	}
	target := rows[0]
	learnPetBook(t, c, 50)
	learnPetBook(t, c, 59)
	crow := c.ActiveCOS
	if crow == nil || !crow.Summoned {
		t.Fatal("crow fixture pet is not a summoned active pet")
	}
	c.ActiveCOS = nil
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: 15, RefObjID: 3913, Codename: "ITEM_COS_P_RAVEN", StackCount: 1, Summon: crow})

	items := rt.deps.ItemReferences().(cosTestItemSource)
	items.staticItemSource["ITEM_CH_SWORD_01_A"] = &enterworld.ItemRef{
		RefObjID: 71,
		Codename: "ITEM_CH_SWORD_01_A",
		TypeIDs:  [4]int64{3, 1, 6, 2},
		Combat: &enterworld.ItemCombatRef{
			ActionRange:    6,
			PhysicalAttack: enterworld.ItemAttackRange{Minimum: enterworld.ItemStatRange{Min: 15, Max: 16, PerPlus: 2.4000001}, Maximum: enterworld.ItemStatRange{Min: 16, Max: 18, PerPlus: 2.4000001}},
			MagicalAttack:  enterworld.ItemAttackRange{Minimum: enterworld.ItemStatRange{Min: 25, Max: 26, PerPlus: 4.0999999}, Maximum: enterworld.ItemStatRange{Min: 28, Max: 31, PerPlus: 4.0999999}},
			HitRate:        enterworld.ItemStatRange{Min: 24, Max: 30},
			CriticalRate:   enterworld.ItemStatRange{Min: 3, Max: 15},
		},
	}
	// The shipped bow row is the prepared direct skill the projectile
	// lane already pins (arrowFixture's shape, on this runtime's items).
	weapon := items.staticItemSource[c.MissionInventory[0].Codename]
	weapon.TypeIDs[3] = 6
	weapon.Combat.ActionRange = 180
	c.MissionInventory[0].TypeFlags = weapon.TypeFlags()
	arrow := &enterworld.ItemRef{RefObjID: 62001, Codename: "ITEM_ETC_AMMO_ARROW_01", TypeIDs: [4]int64{3, 3, 4, 1}}
	items.staticItemSource[arrow.Codename] = arrow
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: 7, RefObjID: arrow.RefObjID, Codename: arrow.Codename, TypeFlags: arrow.TypeFlags(), StackCount: 10})
	skill := shippedOffense(t, "SKILL_CH_BOW_CRITICAL_A_01")
	rt.deps.SkillData().(staticSkillSource)[skill.ID] = skill
	c.Skills = append(c.Skills, skill.ID)
	c.CurrentMP = testInt64(100)
	rt.CombatRoll = func() (uint32, error) { return 10, nil }

	switch copyKind {
	case crowReleaseFull:
		forceFullCastCopy(rt)
	case crowReleaseCombat:
		rt.castCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
			return rt.characterSnapshotCombat(divisionID, character)
		}
	}

	before, _ := rt.Monsters.Get(testDivision, target.Gid)
	now := clock.NowMs()
	press, decision := rt.acceptSkillCastAt(testDivision, c, rt.characterSnapshotCast(testDivision, c), wire.SkillAction{ActionId: skill.ID, HasTarget: true, TargetGid: target.Gid}, now, rt.handlerDoors())
	trace := fmt.Sprintf("%+v %v\n", press, decision)
	prepared, _ := rt.Monsters.Get(testDivision, target.Gid)
	if prepared.CurrentHP != before.CurrentHP {
		t.Fatal("the press struck at once; the trace would pin the press copy, not the release")
	}
	trace += fmt.Sprintf("%+v\n", rt.advanceProjectileCasts(now+2000))
	after, _ := rt.Monsters.Get(testDivision, target.Gid)
	if after.CurrentHP >= before.CurrentHP {
		t.Fatal("the prepared release never landed; the trace would agree vacuously")
	}
	return trace + fmt.Sprintf("hp=%d rows=%s", after.CurrentHP, combatRowsView(c))
}

/*
================
TestPreparedReleaseDoesNotRetainRemovedPrecision
================
*/
func TestPreparedReleaseDoesNotRetainRemovedPrecision(t *testing.T) {
	cast := preparedCrowTrace(t, crowReleaseCast)
	full := preparedCrowTrace(t, crowReleaseFull)
	if cast != full {
		a, b := strings.Split(cast, "\n"), strings.Split(full, "\n")
		for i := range a {
			if i >= len(b) || a[i] != b[i] {
				t.Fatalf("prepared release: line %d diverged\ncast: %.900s\nfull: %.900s", i, a[i], b[min(i, len(b)-1)])
			}
		}
		t.Fatal("prepared release: cast and full traces differ in length")
	}
	if combat := preparedCrowTrace(t, crowReleaseCombat); combat != cast {
		t.Fatal("removed Precision still changed the prepared offensive release")
	}
}

/*
================
pulseAreaTrace

A Soul Chaos instance installed directly, then two due pulses, on a
loaded bag. The pulse root takes the combat copy of the caster; the
bag carries an attack pet's summon row, so a pulse that resolved the
caster's companions through its copy would diverge on the narrow root.
================
*/
func pulseAreaTrace(t *testing.T, full bool) string {
	rt, _, c, row, mob := warlockFixture(t, "SKILL_EU_WARLOCK_SOULA_CHAOS_A_01")
	loadCombatBag(c)
	if full {
		forceFullCombatCopy(rt)
	}
	now := rt.Now().UnixMilli()
	if !rt.effects.Apply(statuseffect.Effect{DivisionID: testDivision, CharacterName: c.Name, SkillID: row.ID,
		SkillGroup: row.Group, InstanceToken: 9, State: statuseffect.StateActive,
		StartedAtMs: now - 2000, DurationPresent: true, ExpiresAtMs: now + 14000}) {
		t.Fatal("Soul Chaos did not install")
	}
	rt.trackPulseArea(testDivision, c.Name)
	trace := fmt.Sprintf("%+v\n", rt.advancePulseAreas(now))
	trace += fmt.Sprintf("%+v\n", rt.advancePulseAreas(now+2000))
	after, _ := rt.Monsters.Get(testDivision, mob.Gid)
	if after.CurrentHP >= 100000 {
		t.Fatal("pulse-area pulses never landed; the trace would agree vacuously")
	}
	return trace + fmt.Sprintf("hp=%d rows=%s", after.CurrentHP, combatRowsView(c))
}

/*
================
TestPulseAreaReadsTheCombatCopy

Guard for the #1943 pulse-area slice: the pulse reads the caster's
combat copy, not the whole record. On this rig (bag bulked to 44 plain
rows past the combat fixture's own) one due pulse measures 59,288
allocated bytes through the combat copy and 64,383 through the former
full copy - the bag rows are the difference - so the bound sits
between them while leaving the narrow root headroom.
================
*/
func TestPulseAreaReadsTheCombatCopy(t *testing.T) {
	rt, _, c, row, _ := warlockFixture(t, "SKILL_EU_WARLOCK_SOULA_CHAOS_A_01")
	loadCombatBag(c)
	for slot := int64(20); slot < 60; slot++ {
		c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: slot, RefObjID: 9999, Codename: "ITEM_QSP_TEST_01", StackCount: 1})
	}
	now := rt.Now().UnixMilli()
	if !rt.effects.Apply(statuseffect.Effect{DivisionID: testDivision, CharacterName: c.Name, SkillID: row.ID,
		SkillGroup: row.Group, InstanceToken: 9, State: statuseffect.StateActive,
		StartedAtMs: now - 2000, DurationPresent: true, ExpiresAtMs: now + 1000000}) {
		t.Fatal("Soul Chaos did not install")
	}
	rt.trackPulseArea(testDivision, c.Name)
	at := now
	pulse := func() {
		at += 2000
		if len(rt.advancePulseAreas(at)) == 0 {
			t.Fatal("pulse produced no frames")
		}
	}
	for i := 0; i < 10; i++ {
		pulse()
	}
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	for i := 0; i < 100; i++ {
		pulse()
	}
	runtime.ReadMemStats(&after)
	if got := (after.TotalAlloc - before.TotalAlloc) / 100; got > 62000 {
		t.Fatalf("pulse allocated %d bytes, want <= 62000 (whole-record copy back?)", got)
	}
}

/*
================
targetedResurrectionRun

One Reverse Oblation (REBIRTHA_SPECIAL_A_01) cast on a dead mate
dressed with a +900 HP option and the loaded bag, and the revival
offer the proposal stores. The row heals 100 percent of the
recipient's maximum, so the offer is the derived maximum the stats
funnel computes over the recipient view's equipment band: 1100
dressed, 200 with the band stripped.
================
*/
func targetedResurrectionRun(t *testing.T, copyKind int) (string, int64) {
	skill := shippedOffense(t, "SKILL_EU_CLERIC_REBIRTHA_SPECIAL_A_01")
	affordable(&skill)
	p := newSupportPair(t, skill)
	a := p.m
	*a.CurrentHP = 0
	armor := &enterworld.ItemRef{RefObjID: 9, Codename: "TEST_HP_ARMOR", TypeIDs: [4]int64{3, 1, 1, 1}, Combat: &enterworld.ItemCombatRef{}}
	items := p.rt.deps.ItemReferences().(staticItemSource)
	items[armor.Codename] = armor
	p.rt.deps.(*enterworld.Deps).Items = items
	p.rt.deps.(*enterworld.Deps).MagicOptions = gaugeOptions{140: {ParamID: 140, OptionName: "MATTR_HP", Tag: hpTag()}}
	a.MissionInventory = append(a.MissionInventory, enterworld.InventoryRow{
		Slot: 1, RefObjID: armor.RefObjID, Codename: armor.Codename, TypeFlags: armor.TypeFlags(),
		VarianceBits: "0", Durability: 1, StackCount: 1, MagicOptions: []uint64{uint64(900)<<32 | 140},
	})
	loadCombatBag(a)
	switch copyKind {
	case resuCopyFull:
		forceFullCombatCopy(p.rt)
	case resuCopyPoisoned:
		p.rt.combatCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
			view := character.SnapshotCombat()
			view.MissionInventory = nil
			return view
		}
	}
	r, batches := p.castReleased(t, skill, wire.SkillAction{ActionId: skill.ID, HasTarget: true, TargetGid: enterworld.ObjectIDForCharacter(a)})
	trace := fmt.Sprintf("%+v %+v\n", r, batches)
	offer, ok := p.rt.resurrections.take(testDivision, a.Name, p.clock.NowMs())
	if !ok || offer.hp <= 0 {
		t.Fatal("no revival offer stored for the dead mate; the trace would agree vacuously")
	}
	return trace + fmt.Sprintf("offer hp=%d mp=%d rows=%s", offer.hp, offer.mp, combatRowsView(a)), offer.hp
}

/*
================
targetedResurrectionTrace

The table's adapter for targetedResurrectionRun: the recipient view
on the narrow copy must propose exactly what the full copy proposes,
frame for frame and vital for vital.
================
*/
func targetedResurrectionTrace(t *testing.T, full bool) string {
	if full {
		trace, _ := targetedResurrectionRun(t, resuCopyFull)
		return trace
	}
	trace, _ := targetedResurrectionRun(t, resuCopyNarrow)
	return trace
}

/*
================
penguinInBag

Puts a summoned attack pet in the bag row of its scroll, as in play, and
grants its owner percent more magic attack.
================
*/
func penguinInBag(t *testing.T, rt *Runtime, c *enterworld.Character, percent float64) {
	t.Helper()
	items := rt.deps.ItemReferences().(staticItemSource)
	ref := equipCombatTestPet(t, rt, c, attackPetBand)
	rt.deps.(*enterworld.Deps).Items = cosTestItemSource{staticItemSource: items, characters: map[string]*enterworld.CharacterRef{ref.Codename: ref}}
	rt.AttackPetExpansion = true
	pet := c.ActiveCOS
	c.ActiveCOS = nil
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: 20, RefObjID: 3913, Codename: "ITEM_COS_P_TEST", StackCount: 1, Summon: pet})
	key := petOwnerKey{division: testDivision, name: strings.ToLower(c.Name), gid: pet.GID}
	rt.wolfHowls.arcane = map[petOwnerKey]penguinMagicGrant{key: {percent: percent, until: rt.Now().Add(time.Minute).UnixMilli()}}
}

/*
================
TestPetMagicReachesEveryHit

A penguin in the bag raises the damage of a magical basic attack and of
damage over time. Both read their stats from the combat copy. The bonus
rests in town, so they fight outside.
================
*/
func TestPetMagicReachesEveryHit(t *testing.T) {
	const percent, magical, apart = 500, 9, 5
	basic := func(percent float64) uint32 {
		rt, clock, c, _ := newCombatTestRuntime(t, 100_000)
		target := fieldTarget(t, rt, c, clock, apart)
		skills := rt.deps.SkillData().(staticSkillSource)
		row := skills[2]
		row.Attack.Flags = magical
		skills[2] = row
		c.Intellect = testInt64(2000)
		penguinInBag(t, rt, c, percent)
		rt.HandleTargetInteract(testDivision, c, wire.BasicAttackEngage{TargetGid: target.Gid}.Encode())
		rt.TickHook()(clock.NowMs())
		after, _ := rt.Monsters.Get(testDivision, target.Gid)
		return target.CurrentHP - after.CurrentHP
	}
	overTime := func(percent float64) uint32 {
		rt, clock, c, _ := periodicFixture(t, 100_000)
		target := fieldTarget(t, rt, c, clock, apart)
		c.Intellect = testInt64(2000)
		penguinInBag(t, rt, c, percent)
		rt.HandleTargetInteract(testDivision, c, wire.SkillAction{ActionId: testPeriodicSkillID, HasTarget: true, TargetGid: target.Gid}.Encode())
		rt.advancePeriodicEffects(clock.NowMs() + 2000)
		after, _ := rt.Monsters.Get(testDivision, target.Gid)
		return target.CurrentHP - after.CurrentHP
	}
	for name, hit := range map[string]func(float64) uint32{"basic attack": basic, "damage over time": overTime} {
		without, with := hit(0), hit(percent)
		t.Logf("%s: %d without the pet's magic, %d with it", name, without, with)
		if without == 0 || with <= without {
			t.Errorf("%s: %d damage without the pet's magic, %d with it", name, without, with)
		}
	}
}

/*
================
TestTargetedResurrectionOfferReadsTheEquipmentBand

The seeing-eye for the recipient view's resurrection leg, shipped:
stripping the view's equipment band drops the stored offer by
exactly the dressed option (1100 to 200). A root that sized the
offer from anything but the copy's band - or lost the band on the
way - fails here even though the differential above still agrees.
================
*/
func TestTargetedResurrectionOfferReadsTheEquipmentBand(t *testing.T) {
	_, armed := targetedResurrectionRun(t, resuCopyNarrow)
	_, poisoned := targetedResurrectionRun(t, resuCopyPoisoned)
	if armed-poisoned != 900 {
		t.Fatalf("offer hp armed %d, band-stripped %d: the revival vitals do not read the view's equipment band", armed, poisoned)
	}
}

/*
================
TestSnapshotCombatKeepsEquipmentAvatarAndPets

The narrow copy's shape: the equipment rows, the whole avatar inventory and
of the bag only the rows that carry a companion.
================
*/
func TestSnapshotCombatKeepsEquipmentAvatarAndPets(t *testing.T) {
	_, _, c, _ := newCombatTestRuntime(t, 100)
	loadCombatBag(c)
	c.AvatarInventory = &domain.AvatarInventory{Rows: []domain.InventoryRow{{Slot: 0, RefObjID: 7, Codename: "ITEM_AVATAR_TEST"}}}
	copy := c.SnapshotCombat()
	for _, row := range copy.MissionInventory {
		if row.Slot >= 13 && row.Summon == nil {
			t.Fatalf("plain bag row %d in the combat copy", row.Slot)
		}
	}
	if copy.AvatarInventory == nil || len(copy.AvatarInventory.Rows) != 1 {
		t.Fatalf("avatar inventory = %+v, want the one row", copy.AvatarInventory)
	}
	kept := 0
	for _, row := range c.MissionInventory {
		if row.Slot < 13 || row.Summon != nil {
			kept++
		}
	}
	if len(copy.MissionInventory) != kept {
		t.Fatalf("combat copy has %d rows, want %d worn and pet rows", len(copy.MissionInventory), kept)
	}
}

/*
================
teachTwoHandReturn

The defender learns the two-hand return tuned to fire on every hit at
half physical in range, the way TestTwoHandReturnStrikesTheAttacker's
fixture teaches it.
================
*/
func teachTwoHandReturn(t *testing.T, rt *Runtime, c *enterworld.Character) {
	t.Helper()
	row := shippedOffense(t, "SKILL_EU_WARRIOR_TWOHANDP_RETURN_A_01")
	row.Reqi = enterworld.SkillReqi{}
	row.PassiveParameters.DamageReturn = enterworld.SkillDamageReturn{Present: true, Chance: 100, Physical: 50, Range: 1000}
	rt.deps.SkillData().(staticSkillSource)[row.ID] = row
	c.Skills = append(c.Skills, row.ID)
}

/*
================
damageReturnMonsterRun

One monster strike on the returning defender holding the combat bag.
The trace is the monster's HP transition, the strike's whole outcome
and the defender's rows; copiedDefender says whether the combat seam
copied the defender, landed whether the return reached the monster.
================
*/
func damageReturnMonsterRun(t *testing.T, full bool) (string, bool, bool) {
	t.Helper()
	rt, clock, c, mob := newCombatTestRuntime(t, 5000)
	mob.Ref.DefaultSkillIDs[0] = 2
	c.CurrentHP = testInt64(100000)
	skills := rt.deps.SkillData().(staticSkillSource)
	strike := skills[2]
	strike.Attack.Min, strike.Attack.Max, strike.Attack.Percent = 100, 100, 100
	skills[2] = strike
	loadCombatBag(c)
	teachTwoHandReturn(t, rt, c)

	copiedDefender := false
	if full {
		forceFullCombatCopy(rt)
	} else {
		rt.combatCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
			if character == c {
				copiedDefender = true
			}
			return character.SnapshotCombat()
		}
	}
	before, _ := rt.Monsters.Get(testDivision, mob.Gid)
	result := rt.MonsterBasicAttack(testDivision, mob, enterworld.ObjectIDForCharacter(c), 2, clock.NowMs())
	if !result.Accepted {
		t.Fatal("monster attack refused")
	}
	after, _ := rt.Monsters.Get(testDivision, mob.Gid)
	trace := fmt.Sprintf("mob %d->%d\n%+v\nrows %s", before.CurrentHP, after.CurrentHP, result, combatRowsView(c))
	return trace, copiedDefender, after.CurrentHP < before.CurrentHP
}

/*
================
damageReturnPlayerRun

One player's basic attack on the returning defender holding the combat
bag. The trace is the attacker's HP transition, the attack's whole
outcome and the defender's rows; copiedDefender and landed as in the
monster run.
================
*/
func damageReturnPlayerRun(t *testing.T, full bool) (string, bool, bool) {
	t.Helper()
	rt, _, a, v := newPvpPair(t)
	loadCombatBag(v)
	teachTwoHandReturn(t, rt, v)

	copiedDefender := false
	if full {
		forceFullCombatCopy(rt)
	} else {
		rt.combatCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
			if character == v {
				copiedDefender = true
			}
			return character.SnapshotCombat()
		}
	}
	before := *a.CurrentHP
	out := rt.HandleTargetInteract(testDivision, a, wire.BasicAttackEngage{TargetGid: enterworld.ObjectIDForCharacter(v)}.Encode())
	trace := fmt.Sprintf("attacker %d->%d\n%+v\nrows %s", before, *a.CurrentHP, out, combatRowsView(v))
	return trace, copiedDefender, *a.CurrentHP < before
}

/*
================
TestDamageReturnTakesTheCombatCopy

Both damage-return branches re-read the defender through the combat
copy (#3164). Each branch runs twice on the combat bag - once on the
narrow copy, once forced onto the whole record - and every frame, HP
transition and row must agree; the return must land in both runs (the
comparison would otherwise agree vacuously), and the narrow run's
combat seam must have copied the defender, which a branch that falls
back to the whole record never reaches.
================
*/
func TestDamageReturnTakesTheCombatCopy(t *testing.T) {
	monsterNarrow, monsterCopied, monsterLanded := damageReturnMonsterRun(t, false)
	monsterFull, _, monsterFullLanded := damageReturnMonsterRun(t, true)
	if monsterNarrow != monsterFull {
		t.Fatalf("monster-branch damage return diverged on the combat copy:\nnarrow:\n%s\nfull:\n%s", monsterNarrow, monsterFull)
	}
	if !monsterLanded || !monsterFullLanded {
		t.Fatal("the return did not reach the monster; the comparison would agree vacuously")
	}
	if !monsterCopied {
		t.Fatal("the monster branch never took the defender's combat copy")
	}

	playerNarrow, playerCopied, playerLanded := damageReturnPlayerRun(t, false)
	playerFull, _, playerFullLanded := damageReturnPlayerRun(t, true)
	if playerNarrow != playerFull {
		t.Fatalf("player-branch damage return diverged on the combat copy:\nnarrow:\n%s\nfull:\n%s", playerNarrow, playerFull)
	}
	if !playerLanded || !playerFullLanded {
		t.Fatal("the return did not reach the attacking player; the comparison would agree vacuously")
	}
	if !playerCopied {
		t.Fatal("the player branch never took the defender's combat copy")
	}
}
