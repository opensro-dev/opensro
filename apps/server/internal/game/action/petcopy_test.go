/*
===========================================================================

petcopy_test.go - the pet tick reads nothing outside its narrow copy (#2030)

The pet tick took the owner's whole record per summoned pet per tick.
advancePet and the elemental eligibility walk now take the companion
copy (domain SnapshotCompanion): equipment and companion rows, no
plain bag rows, no avatar inventory. The
scenario here runs twice on a bag loaded with plain rows - once on
the narrow copy and once forced onto the full copy - and every frame
and the follower state must agree. A reader that reached a plain bag
row or an avatar row through its copy would diverge or lose it.

===========================================================================
*/
package action

import (
	"fmt"
	"sort"
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/pk"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
petCopyTrace

A bag-row pet takes up its follow over three ticks, the owner fattened
with plain bag rows the narrow copy drops.
================
*/
func petCopyTrace(t *testing.T, full bool) string {
	c := testCharacter()
	c.ID, c.Name = 77, "bagowner"
	refs := testCosSource(testItems())
	refs.characters["PET"] = &enterworld.CharacterRef{Codename: "PET", RefObjID: 9, TidWord: 0x21c6, RunSpeed: 80}
	rt, _ := newTestRuntime(c, refs)
	rt.CompanionRoll = func() (uint32, error) { return 0, nil }
	rt.CompanionSurfaceHeight = func(_ uint16, _ float64, y float64, _ float64) (float64, bool) { return y, true }
	rt.ConstrainMovement = func(_ string, from, to simulation.Spawn) (simulation.Spawn, *simulation.MoveError) { return to, nil }
	const petGID = uint32(60001)
	pet := &enterworld.CharacterCOS{GID: petGID, RefObjID: 9, Codename: "PET", CurrentHP: 100, Summoned: true}
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: 13, Summon: pet})
	c.AvatarInventory = &enterworld.AvatarInventory{Rows: []enterworld.InventoryRow{{Slot: 0, Codename: "ITEM_AVATAR_TEST"}}}
	petPeriodicFatten(c)
	if full {
		rt.companionCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
			return rt.characterSnapshot(divisionID, character)
		}
	}
	rt.BindPetSession(testDivision, c, 101)
	key := petOwnerKey{division: testDivision, name: strings.ToLower(c.Name), gid: petGID}

	trace := ""
	for _, nowMs := range []int64{1000, 1100, 1300} {
		trace += fmt.Sprintf("%+v\n", rt.advancePet(key, nowMs))
	}
	state := rt.petSessionFor(testDivision, c.Name, petGID)
	if state == nil || state.mover.AnyFollower() == nil {
		t.Fatal("pet never took up its follow; the trace would agree vacuously")
	}
	return trace + fmt.Sprintf("follower gid=%d pos=%+v", state.mover.AnyFollower().GID(), state.mover.AnyFollower().Position(1300))
}

/*
================
TestCharacterSnapshotCompanionAdmittedReadsOnTheGuard

The companion-admitted snapshot answers as it did through the
callback door: an admitted record yields its companion copy, a
refused one no copy at all, and no predicate yields the copy -
now read on the stack guard, so the per-tick door pass boxes no
closure (#2033).
================
*/
func TestCharacterSnapshotCompanionAdmittedReadsOnTheGuard(t *testing.T) {
	c := testCharacter()
	pet := &enterworld.CharacterCOS{GID: 60001, RefObjID: 9, Codename: "PET", CurrentHP: 100, Summoned: true}
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: 13, Summon: pet})
	rt, _ := newTestRuntime(c, testCosSource(testItems()))

	if snapshot := rt.characterSnapshotCompanionAdmitted(testDivision, c, nil); snapshot == nil || snapshot.CompanionByGID(60001) == nil {
		t.Fatal("an unpredicated read lost the companion copy")
	}
	admitLive := func(live *enterworld.Character) bool {
		found := live.CompanionByGID(60001)
		return found != nil && found.Summoned
	}
	if snapshot := rt.characterSnapshotCompanionAdmitted(testDivision, c, admitLive); snapshot == nil {
		t.Fatal("an admitted record yielded no copy")
	}
	if snapshot := rt.characterSnapshotCompanionAdmitted(testDivision, c, func(*enterworld.Character) bool { return false }); snapshot != nil {
		t.Fatal("a refused record yielded a copy")
	}
	if snapshot := rt.characterSnapshotCompanionAdmitted(testDivision, nil, nil); snapshot != nil {
		t.Fatal("a missing owner yielded a copy")
	}
}

/*
================
TestPetPassReadsNothingOutsideTheCompanionCopy
================
*/
func TestPetPassReadsNothingOutsideTheCompanionCopy(t *testing.T) {
	narrow, full := petCopyTrace(t, false), petCopyTrace(t, true)
	a, b := strings.Split(narrow, "\n"), strings.Split(full, "\n")
	for i := range a {
		if i >= len(b) || a[i] != b[i] {
			t.Fatalf("line %d diverged\nnarrow: %.900s\nfull:   %.900s", i, a[i], b[min(i, len(b)-1)])
		}
	}
}

/*
================
petShieldTrace

A tier-2 party shield cast on a fattened owner, partly absorbed, then
advanced past expiry: the shield tick revalidates the owner and the
recipient through its copy and retires both shields. (The tier-3
burst settlement runs through the same copies and is covered by
TestPetShieldTiersAndExpiry and TestPetShieldBurstKillCreditsNoQuest;
its combat rolls make two fixture runs disagree with each other, so
it cannot anchor a trace.) Run narrow and forced-full: every batch
must agree, in any order - the tick walks its rows map.
================
*/
func petShieldTrace(t *testing.T, full bool) string {
	rt, clock, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_BEAR_090", 90)
	roarField(t, rt, c, clock)
	c.MissionInventory = nil
	rt.AttackPetExpansion = true
	near := nearbyCharacter(rt, c, 21, "shield-near", 50)
	rt.RewardParties = func(string) []RewardParty {
		return []RewardParty{{Members: []uint32{enterworld.ObjectIDForCharacter(c), enterworld.ObjectIDForCharacter(near)}}}
	}
	petPeriodicFatten(c)
	if full {
		rt.companionCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
			return rt.characterSnapshot(divisionID, character)
		}
	}
	skill := learnPetBook(t, c, 20)
	result := rt.castPetShield(testDivision, c, c, c.ActiveCOS, skill, clock.NowMs())
	if len(result.Broadcast) < 2 {
		t.Fatalf("no shields: %+v", result)
	}
	self := petShieldKey{testDivision, enterworld.ObjectIDForCharacter(c)}
	rt.absorbPetShield(testDivision, self.gid, rt.petShields.rows[self].amount-20, clock.NowMs())
	var lines []string
	for _, now := range []int64{clock.NowMs() + 4999, clock.NowMs() + 5000} {
		for _, batch := range rt.advancePetShields(now) {
			lines = append(lines, fmt.Sprintf("%+v", batch))
		}
	}
	if len(rt.petShields.rows) != 0 {
		t.Fatal("shield retained; the trace would agree vacuously")
	}
	if len(lines) == 0 {
		t.Fatal("shield tick produced no batches; the trace would agree vacuously")
	}
	sort.Strings(lines)
	return strings.Join(lines, "\n")
}

/*
================
TestPetShieldTickReadsNothingOutsideTheCompanionCopy
================
*/
func TestPetShieldTickReadsNothingOutsideTheCompanionCopy(t *testing.T) {
	narrow, full := petShieldTrace(t, false), petShieldTrace(t, true)
	a, b := strings.Split(narrow, "\n"), strings.Split(full, "\n")
	if len(a) != len(b) {
		t.Fatalf("trace lengths diverged: narrow %d lines, full %d", len(a), len(b))
	}
	for i := range a {
		if a[i] != b[i] {
			t.Fatalf("line %d diverged\nnarrow: %.900s\nfull:   %.900s", i, a[i], b[i])
		}
	}
}

/*
================
petCounterTrace

Ten grouped hits charge the bear counter and the tenth stuns, on a
scripted roll (draw 4999, fully deterministic). The owner record is
fattened after the fixture's setup: the bear lives in a bag row, so
the counter resolves it through the companion walk either way.
================
*/
func petCounterTrace(t *testing.T, full bool) string {
	rt, clock, c, original := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_BEAR_090", 90)
	rt.AttackPetExpansion = true
	ref := original.Ref
	ref.Level = 90
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{ref.RefObjID: ref}, nil))
	rt.Monsters.SetAbnormalContext(monsterAbnormalContext{rt})
	rt.Monsters.SetTimeSource(clock.Now)
	rt.Monsters.StartDivision(testDivision)
	first := roarField(t, rt, c, clock)
	learnPetBook(t, c, 30)
	at := rt.LiveSpawnFor(testDivision, c)
	lease, _ := rt.casterPopulation(testDivision, c)
	gids := []uint32{first.Gid}
	for _, distance := range []float64{40, 50, 60, 70, 81} {
		point := at
		point.X += distance
		rt.Monsters.SpawnGMMonsters(simulation.GMMonsterSpawn{Division: testDivision, Population: lease, RefObjID: ref.RefObjID, Count: 1, Position: point, NowMs: clock.NowMs()})
		rows := rt.Monsters.CombatCandidatesInPopulation(testDivision, lease, point, 1, clock.NowMs(), true)
		if len(rows) != 1 {
			t.Fatal("missing group fixture")
		}
		gids = append(gids, rows[0].Gid)
	}
	state := rt.petSessionFor(testDivision, c.Name, c.ActiveCOS.GID)
	bearAt := at
	bearAt.X += 300
	state.mover.FollowFrom(c.ActiveCOS.GID, bearAt)
	c.MissionInventory = []enterworld.InventoryRow{{Slot: 13, Summon: c.ActiveCOS}}
	c.ActiveCOS = nil
	petPeriodicFatten(c)
	rt.CombatRoll = func() (uint32, error) { return 4999, nil }
	if full {
		rt.companionCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
			return rt.characterSnapshot(divisionID, character)
		}
	}
	hit := petCounterHit{division: testDivision, owner: c, victim: enterworld.ObjectIDForCharacter(c), formulas: []combat.Result{{Damage: 1}}, now: clock.NowMs()}
	trace := ""
	for i := 0; i < 9; i++ {
		hit.attacker = gids[i%4]
		trace += fmt.Sprintf("%+v\n", rt.petCounterStun(hit))
	}
	hit.attacker = gids[4]
	trace += fmt.Sprintf("%+v\n", rt.petCounterStun(hit))
	stunned := 0
	for _, gid := range gids {
		mob, _ := rt.Monsters.Get(testDivision, gid)
		if mob.Abnormal != nil && mob.Abnormal.Slots[abnormal.Stun].Active {
			stunned++
		}
	}
	if stunned == 0 {
		t.Fatal("counter never stunned; the trace would agree vacuously")
	}
	return trace + fmt.Sprintf("stunned=%d hits=%v", stunned, state.trained.counterHits)
}

/*
================
TestPetCounterReadsNothingOutsideTheCompanionCopy
================
*/
func TestPetCounterReadsNothingOutsideTheCompanionCopy(t *testing.T) {
	narrow, full := petCounterTrace(t, false), petCounterTrace(t, true)
	if narrow != full {
		t.Fatalf("counter traces diverged\nnarrow: %.900s\nfull:   %.900s", narrow, full)
	}
}

/*
================
TestPetShieldTickTakesTheCompanionCopy

Routing guard for the shield tick's two copies: the seam must fire
for the owner (and the recipient) on an advance, so a site reverted
to the whole-record copy fails here even though its frames agree.
================
*/
func TestPetShieldTickTakesTheCompanionCopy(t *testing.T) {
	rt, clock, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_BEAR_090", 90)
	roarField(t, rt, c, clock)
	c.MissionInventory = nil
	rt.AttackPetExpansion = true
	near := nearbyCharacter(rt, c, 21, "shield-near", 50)
	rt.RewardParties = func(string) []RewardParty {
		return []RewardParty{{Members: []uint32{enterworld.ObjectIDForCharacter(c), enterworld.ObjectIDForCharacter(near)}}}
	}
	skill := learnPetBook(t, c, 20)
	if result := rt.castPetShield(testDivision, c, c, c.ActiveCOS, skill, clock.NowMs()); len(result.Broadcast) < 2 {
		t.Fatalf("no shields: %+v", result)
	}
	copied := map[string]int{}
	rt.companionCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
		copied[character.Name]++
		return rt.characterSnapshot(divisionID, character)
	}
	rt.advancePetShields(clock.NowMs() + 5000)
	// The owner site sits inside the per-row loop (once per shield row), and
	// each row then copies its own recipient at the recipient site, so the
	// owner's own row also copies him there. Both sites therefore leave a
	// distinct shape: recipient copies of the other member exist at all, and
	// owner copies outnumber them. A whole-record copy back at either site
	// breaks one of the two.
	if copied[near.Name] == 0 {
		t.Fatalf("the shield tick never companion-copied recipient %s (whole-record copy back at the recipient site?); copied %v", near.Name, copied)
	}
	if copied[c.Name] <= copied[near.Name] {
		t.Fatalf("owner companion copies = %d, recipient copies = %d; the owner site must copy the owner once per shield row (whole-record copy back there?); copied %v", copied[c.Name], copied[near.Name], copied)
	}
}

/*
================
TestCompanionCopyCostsLessThanHalfTheFullCopy

The allocation guard on the bench-shaped owner: a full bag, a
summoned pet. Restoring the whole-record copy in the pet pass (the
mutation this guards) at least doubles the detached bytes.
================
*/
func TestCompanionCopyCostsLessThanHalfTheFullCopy(t *testing.T) {
	c := petTickBenchOwner(1)
	bytesPerRun := func(copy func() *enterworld.Character) int64 {
		result := testing.Benchmark(func(b *testing.B) {
			b.ReportAllocs()
			for range b.N {
				if copy() == nil {
					b.Fatal("no copy")
				}
			}
		})
		return result.AllocedBytesPerOp()
	}
	full := bytesPerRun(c.Snapshot)
	narrow := bytesPerRun(c.SnapshotCompanion)
	t.Logf("owner copy %d B/run, companion copy %d B/run; rows full=%d narrow=%d", full, narrow,
		len(c.Snapshot().MissionInventory), len(c.SnapshotCompanion().MissionInventory))
	if narrow >= full/2 {
		t.Fatalf("companion copy allocates %d B/run, want under half the %d B full copy", narrow, full)
	}
}

/*
================
TestTailwindRecipientsReadNothingOutsideTheCompanionCopy

The Tailwind recipient pass copies every admitted party member to
gate it; production members carry stuffed bags. A fattened member
must charge exactly as on the whole-record copy, and the seam must
see the member's copy happen.
================
*/
func TestTailwindRecipientsReadNothingOutsideTheCompanionCopy(t *testing.T) {
	rt, clock, c, _, key := tailwindFixture(t, 3)
	member := nearbyCharacter(rt, c, 21, "tailwind-party", 50)
	memberGID := enterworld.ObjectIDForCharacter(member)
	rt.petSessions[petOwnerKey{division: testDivision, name: member.Name}] = &petSession{character: member, ready: true}
	rt.RewardParties = func(string) []RewardParty {
		return []RewardParty{{Members: []uint32{enterworld.ObjectIDForCharacter(c), memberGID}}}
	}
	stuffOwnerInventories(member)

	copied := []string{}
	rt.companionCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
		copied = append(copied, character.Name)
		return character.SnapshotCompanion()
	}
	rt.advanceTailwind(key, clock.NowMs())
	chargeTailwind(rt, clock, key, 10)
	if got := rt.tailwindView(testDivision, memberGID, clock.NowMs()).stacks; got != 10 {
		t.Fatalf("party member charged %d stacks on the companion copy, want 10", got)
	}
	found := false
	for _, name := range copied {
		if name == member.Name {
			found = true
		}
	}
	if !found {
		t.Fatalf("recipient pass never took the companion copy of %s; copied %v", member.Name, copied)
	}

	rt.tailwinds.sources = nil
	rt.companionCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
		return rt.characterSnapshot(divisionID, character)
	}
	rt.advanceTailwind(key, clock.NowMs())
	chargeTailwind(rt, clock, key, 10)
	if got := rt.tailwindView(testDivision, memberGID, clock.NowMs()).stacks; got != 10 {
		t.Fatalf("party member charged %d stacks on the full copy, want 10", got)
	}
}

/*
================
TestElementalWalkReadsNothingOutsideTheCompanionCopy

Production keeps the wolf's record in a bag row behind a stuffed bag.
The eligibility walk must resolve it on the companion copy - which
keeps companion rows and drops plain ones - and produce the same step
as on the whole-record copy; the seam must see the copy happen.
================
*/
func TestElementalWalkReadsNothingOutsideTheCompanionCopy(t *testing.T) {
	rt, clock, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_WOLF_040", 90)
	rt.AttackPetExpansion = true
	roarField(t, rt, c, clock)
	gid, now := c.ActiveCOS.GID, clock.NowMs()
	movePetToBagRow(c, 100)
	stuffOwnerInventories(c)

	copied := []string{}
	rt.companionCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
		copied = append(copied, character.Name)
		return character.SnapshotCompanion()
	}
	narrow, ok := rt.wolfCompanion(testDivision, c, gid, now)
	if !ok {
		t.Fatal("wolf in a bag row lost eligibility on the companion copy")
	}
	if len(copied) == 0 || copied[0] != c.Name {
		t.Fatalf("the walk never took the companion copy of its owner; copied %v", copied)
	}
	if narrow.snapshot.AvatarInventory != nil {
		t.Fatal("companion copy kept the avatar inventory")
	}
	for _, row := range narrow.snapshot.MissionInventory {
		if row.Summon == nil && (row.Slot < 0 || row.Slot >= int64(domain.EquipmentSlotEnd)) {
			t.Fatalf("companion copy kept plain bag row %+v", row)
		}
	}

	rt.companionCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
		return rt.characterSnapshot(divisionID, character)
	}
	full, ok := rt.wolfCompanion(testDivision, c, gid, now)
	if !ok {
		t.Fatal("wolf in a bag row lost eligibility on the full copy")
	}
	if narrow.pet.GID != full.pet.GID || narrow.pet.Codename != full.pet.Codename || narrow.pet.CurrentHP != full.pet.CurrentHP {
		t.Fatalf("pet diverged: narrow %+v, full %+v", narrow.pet, full.pet)
	}
	narrowPets, fullPets := narrow.snapshot.Companions(), full.snapshot.Companions()
	if len(narrowPets) != len(fullPets) {
		t.Fatalf("companion lists diverged: narrow %d pets, full %d", len(narrowPets), len(fullPets))
	}
	for i := range narrowPets {
		if narrowPets[i].GID != fullPets[i].GID {
			t.Fatalf("companion %d diverged: narrow gid %d, full gid %d", i, narrowPets[i].GID, fullPets[i].GID)
		}
	}
}

/*
================
TestBondRevivalTakesTheCombatCopy

The bond revival weighs a dead party member through a detached copy:
the recipient gate and the combat stats that set the revival HP. The
stats walk reads the avatar inventory's option rows (combat
avatarOptionWrites), so the target copy must be the combat copy -
equipment and avatar rows, no plain bag rows. The victim here wears
an avatar dress blessed with the fixed 150 HP option: on the
pet-owner view (AvatarInventory nil) the revival would weigh 150 HP
less, which the companion-copy assertion below pins outright; the
revival itself must land identically on the combat copy and on the
whole-record copy, and the combat seam must see the copy happen.
================
*/
func TestBondRevivalTakesTheCombatCopy(t *testing.T) {
	rt, clock, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_BEAR_090", 90)
	roarField(t, rt, c, clock)
	c.MissionInventory = nil
	rt.AttackPetExpansion = true
	learnPetBook(t, c, 27)

	// The victim's dress and its HP option must resolve through the
	// same catalogues the revival stats read.
	dress := &enterworld.ItemRef{RefObjID: 7, Codename: "TEST_AVATAR_DRESS", TypeIDs: [4]int64{3, 1, 13, 2}}
	rt.deps.ItemReferences().(cosTestItemSource).staticItemSource[dress.Codename] = dress
	hpaTag := uint32(0)
	for _, b := range []byte("hpa") {
		hpaTag = hpaTag<<8 | uint32(b)
	}
	rt.deps.(*enterworld.Deps).MagicOptions = gaugeOptions{
		202: {ParamID: 202, OptionName: "MATTR_AVATAR_HP", Tag: hpaTag},
	}

	near := nearbyCharacter(rt, c, 21, "bond-near", 50)
	near.ActiveCOS = nil
	rt.BindPetSession(testDivision, near, 2)
	rt.RewardParties = func(string) []RewardParty {
		return []RewardParty{{Members: []uint32{enterworld.ObjectIDForCharacter(c), enterworld.ObjectIDForCharacter(near)}}}
	}
	stuffOwnerInventories(near)
	near.AvatarInventory = &enterworld.AvatarInventory{Capacity: 4, Rows: []enterworld.InventoryRow{{
		Slot: 0, RefObjID: dress.RefObjID, Codename: dress.Codename,
		MagicOptions: []uint64{uint64(150)<<32 | 202},
	}}}

	// The fixture must bite: the dress's option moves the revival
	// vitals by exactly its 150 HP through the stats door, and the
	// pet-owner view drops the avatar inventory that carries it.
	fullSnap := near.Snapshot()
	fullStats, _, fullErr := rt.playerCombatStats(testDivision, fullSnap)
	if fullErr != nil {
		t.Fatalf("revival stats error on the whole record: %v", fullErr)
	}
	fullHP, _, _, _ := keeperVitalsFrom(fullSnap, fullStats, nil)
	bareSnap := near.Snapshot()
	bareSnap.AvatarInventory = nil
	bareStats, _, bareErr := rt.playerCombatStats(testDivision, bareSnap)
	if bareErr != nil {
		t.Fatalf("revival stats error without the dress: %v", bareErr)
	}
	bareHP, _, _, _ := keeperVitalsFrom(bareSnap, bareStats, nil)
	if fullHP-bareHP != 150 {
		t.Fatalf("avatar HP option moved the revival vitals by %d, want 150 (the fixture would agree vacuously)", fullHP-bareHP)
	}
	if near.SnapshotCompanion().AvatarInventory != nil {
		t.Fatal("the pet-owner view kept the avatar inventory; the defect this guards is gone")
	}

	// The copy the revival takes weighs the same as the whole record.
	combatSnap := near.SnapshotCombat()
	combatStats, _, combatErr := rt.playerCombatStats(testDivision, combatSnap)
	if combatErr != nil {
		t.Fatalf("revival stats error on the combat copy: %v", combatErr)
	}
	cHP, cMP, cCHP, cCMP := keeperVitalsFrom(combatSnap, combatStats, nil)
	fHP, fMP, fCHP, fCMP := keeperVitalsFrom(fullSnap, fullStats, nil)
	if cHP != fHP || cMP != fMP || cCHP != fCHP || cCMP != fCMP {
		t.Fatalf("revival vitals diverged on the combat copy: combat (%d,%d,%d,%d), full (%d,%d,%d,%d)",
			cHP, cMP, cCHP, cCMP, fHP, fMP, fCHP, fCMP)
	}

	key := petOwnerKey{testDivision, c.Name, c.ActiveCOS.GID}
	state := rt.petSessionFor(key.division, key.name, key.gid)

	revive := func() (int64, string) {
		near.DeathKind = uint8(pk.DeathMonster)
		near.CurrentHP = testInt64(0)
		c.ActiveCOS.Training.PassiveReadyAtMs[1] = 0
		frames := rt.advancePetBond(key, state, clock.NowMs())
		if *near.CurrentHP <= 0 || len(frames) == 0 {
			t.Fatal("dead party member was not revived; the comparison would agree vacuously")
		}
		return *near.CurrentHP, fmt.Sprintf("%+v", frames)
	}

	copied := []string{}
	rt.combatCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
		copied = append(copied, character.Name)
		return character.SnapshotCombat()
	}
	combatHP, combatFrames := revive()
	seen := false
	for _, name := range copied {
		seen = seen || name == near.Name
	}
	if !seen {
		t.Fatalf("revival never took the combat copy of %s; copied %v", near.Name, copied)
	}

	rt.combatCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
		return rt.characterSnapshot(divisionID, character)
	}
	wholeHP, wholeFrames := revive()
	if combatHP != wholeHP {
		t.Fatalf("revival HP diverged: combat copy %d, whole-record copy %d (revival stats read outside the combat copy?)", combatHP, wholeHP)
	}
	if combatFrames != wholeFrames {
		t.Fatalf("revival frames diverged\ncombat: %.600s\nwhole:   %.600s", combatFrames, wholeFrames)
	}
}

/*
================
TestBondSourceReadsNothingOutsideTheCompanionCopy

Production keeps the bear's record in a bag row behind a stuffed bag.
bondSource must resolve it on the companion copy - which keeps
companion rows and drops plain ones - and return the same owner, pet
and Guardian's Bond verdict as on the whole-record copy; the seam
must see the copy happen.
================
*/
func TestBondSourceReadsNothingOutsideTheCompanionCopy(t *testing.T) {
	rt, clock, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_BEAR_090", 90)
	rt.AttackPetExpansion = true
	roarField(t, rt, c, clock)
	skill := learnPetBook(t, c, 26)
	c.ActiveCOS.Training.Levels[skill.Index()] = 10
	bearGID, now := c.ActiveCOS.GID, clock.NowMs()
	movePetToBagRow(c, 100)
	stuffOwnerInventories(c)
	step, ok := rt.elementalCompanion(testDivision, c, bearGID, "Bear", now)
	if !ok {
		t.Fatal("bear in a bag row lost eligibility")
	}

	copied := []string{}
	rt.companionCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
		copied = append(copied, character.Name)
		return character.SnapshotCompanion()
	}
	owner, pet, narrowSkill, narrowLevel, ok := rt.bondSource(step.key, step.state, now)
	if !ok {
		t.Fatal("bear in a bag row stopped being a bond source on the companion copy")
	}
	if len(copied) == 0 || copied[0] != c.Name {
		t.Fatalf("bondSource never took the companion copy of its owner; copied %v", copied)
	}
	if owner.AvatarInventory != nil {
		t.Fatal("companion copy kept the avatar inventory")
	}
	for _, row := range owner.MissionInventory {
		if row.Summon == nil && (row.Slot < 0 || row.Slot >= int64(domain.EquipmentSlotEnd)) {
			t.Fatalf("companion copy kept plain bag row %+v", row)
		}
	}

	rt.companionCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
		return rt.characterSnapshot(divisionID, character)
	}
	fullOwner, fullPet, fullSkill, fullLevel, ok := rt.bondSource(step.key, step.state, now)
	if !ok {
		t.Fatal("bear in a bag row stopped being a bond source on the full copy")
	}
	if pet.GID != fullPet.GID || pet.Codename != fullPet.Codename || pet.CurrentHP != fullPet.CurrentHP {
		t.Fatalf("pet diverged: narrow %+v, full %+v", pet, fullPet)
	}
	if narrowSkill.ID != fullSkill.ID || narrowLevel != fullLevel {
		t.Fatalf("bond verdict diverged: narrow skill %d level %d, full skill %d level %d",
			narrowSkill.ID, narrowLevel, fullSkill.ID, fullLevel)
	}
	if owner.Name != fullOwner.Name {
		t.Fatalf("owner diverged: narrow %s, full %s", owner.Name, fullOwner.Name)
	}
}

/*
================
TestPetSpiritReadsNothingOutsideTheCompanionCopy

The Resolve expiry advance resolves its pet through the owner's rows;
production keeps that record in a bag row behind a stuffed bag. The
expiry must land identically on the companion copy and on the
whole-record copy, and the seam must see the copy happen.
================
*/
func TestPetSpiritReadsNothingOutsideTheCompanionCopy(t *testing.T) {
	rt, clock, c, _ := newPetCombatRuntime(t, 100000, attackPetBand)
	makeTrainedPet(rt, c, "COS_P_BEAR_090", 90)
	rt.AttackPetExpansion = true
	gid := c.ActiveCOS.GID
	key := petOwnerKey{division: testDivision, name: c.Name, gid: gid}
	movePetToBagRow(c, 100)
	stuffOwnerInventories(c)

	run := func() string {
		c.CompanionByGID(gid).ResolveStacks = 5
		frames := rt.advancePetSpirit(key, clock.NowMs())
		if len(frames) == 0 {
			t.Fatal("earned Resolve stacks never expired; the trace would agree vacuously")
		}
		if got := c.CompanionByGID(gid).ResolveStacks; got != 0 {
			t.Fatalf("Resolve stacks = %d after expiry, want 0", got)
		}
		return fmt.Sprintf("%+v", frames)
	}

	copied := []string{}
	rt.companionCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
		copied = append(copied, character.Name)
		return character.SnapshotCompanion()
	}
	narrow := run()
	if len(copied) == 0 || copied[0] != c.Name {
		t.Fatalf("the spirit advance never took the companion copy of its owner; copied %v", copied)
	}

	rt.companionCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
		return rt.characterSnapshot(divisionID, character)
	}
	if full := run(); full != narrow {
		t.Fatalf("spirit expiry diverged\nnarrow: %.600s\nfull:   %.600s", narrow, full)
	}
}

/*
================
TestPetAreaVictimsReadNothingOutsideTheCompanionCopy

The area selector copies every present player to run its refusal
chains. A fattened victim (stuffed bag, avatar rows, slot-8 cape)
must be selected under a different cape and refused under the same
cape identically on the companion copy and on the whole-record copy,
and the seam must see the victim's copy.
================
*/
func TestPetAreaVictimsReadNothingOutsideTheCompanionCopy(t *testing.T) {
	rt, clock, owner, victim := newPvpPair(t)
	ref := equipCombatTestPet(t, rt, owner, attackPetBand)
	rt.BindPetSession(testDivision, owner, 1)
	pet := *owner.ActiveCOS
	var valid bool
	pet.GID, valid = enterworld.CosObjectIDForCharacter(victim)
	if !valid {
		t.Fatal("victim has no companion identity")
	}
	victim.ActiveCOS = &pet
	rt.BindPetSession(testDivision, victim, 1)
	rt.RewardActorPresent = func(string, string) bool { return true }
	owner.Level, victim.Level = testInt64(playerCombatMinimumLevel), testInt64(playerCombatMinimumLevel)
	victim.Aggressions = map[uint32]uint32{enterworld.ObjectIDForCharacter(owner): playerAggressionTicks}
	items := rt.deps.ItemReferences().(cosTestItemSource).staticItemSource
	capes := map[int]*enterworld.ItemRef{}
	for color := 1; color <= 2; color++ {
		cape := &enterworld.ItemRef{
			RefObjID: uint32(63000 + color), Codename: fmt.Sprintf("AREA_CAPE_%d", color),
			TypeIDs:      [4]int64{3, 1, 7, 5},
			NativeFields: enterworld.NewNativeFields(map[string]float64{freeBattleGroupField: float64(color)}),
		}
		items[cape.Codename], capes[color] = cape, cape
	}
	setCape := func(actor *enterworld.Character, color int) {
		var inventory []enterworld.InventoryRow
		for _, row := range actor.MissionInventory {
			if row.Slot != int64(jobSuitSlot) {
				inventory = append(inventory, row)
			}
		}
		if cape := capes[color]; cape != nil {
			inventory = append(inventory, enterworld.InventoryRow{
				Slot: int64(jobSuitSlot), RefObjID: cape.RefObjID, Codename: cape.Codename, TypeFlags: cape.TypeFlags(), StackCount: 1,
			})
		}
		actor.MissionInventory = inventory
	}
	stuffOwnerInventories(victim)
	state := rt.petSessionFor(testDivision, owner.Name, owner.ActiveCOS.GID)
	at := rt.liveSpawn(simulation.WorldKey(testDivision, owner.Name), owner, clock.NowMs())
	state.mover.FollowFrom(owner.ActiveCOS.GID, at)
	step := petCombatStep{
		key:   petOwnerKey{division: testDivision, name: owner.Name, gid: owner.ActiveCOS.GID},
		state: state, snapshot: owner, pet: owner.ActiveCOS, ref: ref, nowMs: clock.NowMs(),
	}
	primary := petCombatTarget{combatTarget: combatTarget{gid: 999999, at: at}}
	skill := enterworld.SkillRow{ActionArea: enterworld.SkillOffensiveArea{Shape: 2, Radius: 20, MaxTargets: 3, Select: 24}}
	selectVictim := func() (bool, bool) {
		found, foundPet := false, false
		for _, target := range rt.petAreaTargets(step, primary, skill) {
			found = found || target.gid == enterworld.ObjectIDForCharacter(victim)
			foundPet = foundPet || target.gid == pet.GID
		}
		return found, foundPet
	}

	copied := []string{}
	rt.companionCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
		copied = append(copied, character.Name)
		return character.SnapshotCompanion()
	}
	setCape(owner, 1)
	setCape(victim, 2)
	copied = nil
	if found, foundPet := selectVictim(); !found || !foundPet {
		t.Fatalf("different-cape victim not selected on the companion copy: player=%t companion=%t", found, foundPet)
	}
	// The victim must be companion-copied twice by one selection: once
	// by the area site itself, and once by the companion resolution
	// that resolves his pet candidate through the same seam. A bare
	// "the victim was copied" check agrees even with the area site
	// back on the whole-record copy, because the resolution still
	// copies him; the count is what pins the site (#2058).
	victimCopies := 0
	for _, name := range copied {
		if name == victim.Name {
			victimCopies++
		}
	}
	if victimCopies != 2 {
		t.Fatalf("area selection companion-copied %s %d times, want 2 (the area site and the companion resolution; the area site back on the whole-record copy leaves 1); copied %v", victim.Name, victimCopies, copied)
	}
	setCape(victim, 1)
	if found, foundPet := selectVictim(); found || foundPet {
		t.Fatalf("same-cape victim selected on the companion copy: player=%t companion=%t", found, foundPet)
	}

	rt.companionCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
		return rt.characterSnapshot(divisionID, character)
	}
	setCape(victim, 2)
	if found, foundPet := selectVictim(); !found || !foundPet {
		t.Fatalf("different-cape victim not selected on the full copy: player=%t companion=%t", found, foundPet)
	}
	setCape(victim, 1)
	if found, foundPet := selectVictim(); found || foundPet {
		t.Fatalf("same-cape victim selected on the full copy: player=%t companion=%t", found, foundPet)
	}
}
