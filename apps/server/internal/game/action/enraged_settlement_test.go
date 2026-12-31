/*
===========================================================================

enraged_settlement_test.go - an Enraged unique's death pays its ranks

The best ranked entry takes the classic loot once, whoever dealt the
native top damage; each ranked entry gets its bonus picks; every drop
is reserved to its rank's beneficiaries for the event's reservation; a
beneficiary other than the drop's shown owner is told it may take it
after the kill publishes. An unknown answer, or nobody eligible, leaves
the native single winner.

===========================================================================
*/
package action

import (
	"encoding/binary"
	"slices"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/party"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// enragedTestPotion is the bonus pick every test draws.
	enragedTestPotion = "ITEM_ETC_HP_POTION_01"
	// enragedTestReservation is the event's reservation.
	enragedTestReservation = 120 * time.Second
)

/*
================
enragedFixture

The combat fixture, a rival player beside the killer, one gold heap
of classic loot, and the potion the bonus draws.
================
*/
type enragedFixture struct {
	rt     *Runtime
	clock  *fakeClock
	killer *enterworld.Character
	rival  *enterworld.Character
	mob    monster.Instance
	asked  int
}

/*
================
newEnragedFixture
================
*/
func newEnragedFixture(t *testing.T) *enragedFixture {
	t.Helper()
	rt, clock, killer, mob := newCombatTestRuntime(t, 100)
	rival := killer.Snapshot()
	rival.ID, rival.Name = 4, "Rival"
	source := fixtureCharacters(rt.deps.(*enterworld.Deps).Characters)
	source[testDivision] = append(source[testDivision], rival)
	installSmallGoldRef(rt)
	rt.DropRoll = rollThenZero(goldOnlyMonsterDropRoll(0, 0))
	rt.deps.ItemReferences().(staticItemSource)[enragedTestPotion] = testItems()[enragedTestPotion]
	f := &enragedFixture{rt: rt, clock: clock, killer: killer, rival: rival, mob: mob}
	rt.EnragedUniqueKilled = func(EnragedKill) EnragedRewards {
		f.asked++
		return EnragedRewards{Known: true, Reservation: enragedTestReservation,
			Eligibility: EnragedEligibility{TenureMs: 60_000, RangeUnits: 1000, DeadGraceMs: 120_000},
			Bonus: [][]loot.DropItem{{{Codename: enragedTestPotion, Count: 3}}, {{Codename: enragedTestPotion, Count: 1}},
				{{Codename: enragedTestPotion, Count: 2}}}}
	}
	return f
}

/*
================
rollThenZero

The native gold-only sequence for the classic loot, then zeros for the
bonus drops' scatter (a spent sequence panics on its next index).
================
*/
func rollThenZero(native func() (uint32, error)) func() (uint32, error) {
	spent := false
	return func() (value uint32, err error) {
		if spent {
			return 0, nil
		}
		defer func() {
			if recover() != nil {
				spent, value, err = true, 0, nil
			}
		}()
		return native()
	}
}

/*
================
enragedFixture.settle

The killer lands the fatal blow in the main world; the native table
makes the killer its top damage; the ledger is the test's.
================
*/
func (f *enragedFixture) settle(ledger []simulation.EnragedTally) monsterSettlement {
	impact := simulation.MonsterDamageResult{Fatal: true, Instance: f.mob, EnragedLedger: ledger,
		Population:    instance.Lease{ID: instance.ID(domain.DefaultWorldInstance)},
		Contributions: []simulation.MonsterContribution{{CreditGID: f.gid(f.killer), Damage: 1000}, {CreditGID: f.gid(f.rival), Damage: 10}}}
	roster := f.rt.monsterRewardRoster(testDivision, f.killer, f.clock.NowMs())
	at := simulation.SeedWorldState(f.killer).Spawn
	pose := monster.Pose{RegionID: at.RegionID, X: at.X, Y: at.Y, Z: at.Z}
	return f.rt.settleMonsterInsideDoor(testDivision, f.killer, roster, impact, pose, f.clock.NowMs())
}

/*
================
enragedFixture.gid
================
*/
func (f *enragedFixture) gid(c *enterworld.Character) uint32 {
	return enterworld.ObjectIDForCharacter(c)
}

/*
================
dropsOwnedBy
================
*/
func dropsOwnedBy(drops []grounditem.Item, owner uint32) []grounditem.Item {
	var out []grounditem.Item
	for _, d := range drops {
		if d.OwnerJID == owner {
			out = append(out, d)
		}
	}
	return out
}

/*
================
TestEnragedKillPaysEachRankItsLoot

The rival dealt the most effective damage though the native table
crowns the killer: the rival's rank takes the classic gold and three
potions, the killer's rank one, each reserved to its own beneficiary
for the event's window. The event is asked once.
================
*/
func TestEnragedKillPaysEachRankItsLoot(t *testing.T) {
	f := newEnragedFixture(t)
	rival, killer := f.gid(f.rival), f.gid(f.killer)
	out := f.settle([]simulation.EnragedTally{
		{Entry: simulation.EnragedEntry{Solo: killer}, Damage: 100, FirstHitMs: 1, ByCredit: map[uint32]uint64{killer: 100}},
		{Entry: simulation.EnragedEntry{Solo: rival}, Damage: 900, FirstHitMs: 2, ByCredit: map[uint32]uint64{rival: 900}},
	})
	if f.asked != 1 {
		t.Fatalf("the event was asked %d times", f.asked)
	}
	first, second := dropsOwnedBy(out.drops, rival), dropsOwnedBy(out.drops, killer)
	if len(first) != 2 || len(second) != 1 || len(out.drops) != 3 {
		t.Fatalf("drops = %+v, want gold + 3 potions to the rival, 1 potion to the killer", out.drops)
	}
	gold := slices.IndexFunc(first, func(d grounditem.Item) bool { return d.IsGold() })
	potion := slices.IndexFunc(first, func(d grounditem.Item) bool { return d.Codename == enragedTestPotion })
	if gold < 0 || potion < 0 || first[potion].StackCount != 3 || second[0].Codename != enragedTestPotion || second[0].StackCount != 1 {
		t.Fatalf("rank 1 = %+v, rank 2 = %+v", first, second)
	}
	until := f.clock.Now().Add(enragedTestReservation)
	for _, d := range out.drops {
		if d.Reserved == nil || !slices.Equal(d.Reserved.Members(), []uint32{d.OwnerJID}) || !d.OwnerUntil.Equal(until) || d.OwnerExclusive {
			t.Fatalf("drop %+v is not reserved to its rank until %v", d, until)
		}
	}
}

/*
================
TestEnragedKillWithoutRanksIsNative

An unknown answer, or a ledger nobody present stands in, pays the
native single winner its classic loot under the native reservation.
================
*/
func TestEnragedKillWithoutRanksIsNative(t *testing.T) {
	f := newEnragedFixture(t)
	stranger := []simulation.EnragedTally{{Entry: simulation.EnragedEntry{Solo: 777}, Damage: 900, FirstHitMs: 1}}
	out := f.settle(stranger)
	if len(out.drops) != 1 || out.drops[0].OwnerJID != f.gid(f.killer) || out.drops[0].Reserved != nil || !out.drops[0].OwnerUntil.IsZero() {
		t.Fatalf("nobody eligible: drops = %+v, want the native winner's gold", out.drops)
	}
	f = newEnragedFixture(t)
	f.rt.EnragedUniqueKilled = func(EnragedKill) EnragedRewards { return EnragedRewards{} }
	rival := f.gid(f.rival)
	out = f.settle([]simulation.EnragedTally{{Entry: simulation.EnragedEntry{Solo: rival}, Damage: 900, FirstHitMs: 1}})
	if len(out.drops) != 1 || out.drops[0].OwnerJID != f.gid(f.killer) || out.drops[0].Reserved != nil {
		t.Fatalf("unknown answer: drops = %+v, want the native winner's gold", out.drops)
	}
}

/*
================
TestEnragedKillRevealsTheDropsToTheOtherBeneficiaries

A party rank is shown as its top contributor's; the other beneficiary
is sent one 0x31E2 per drop, queued for the action tick so it follows
the drops' spawn.
================
*/
func TestEnragedKillRevealsTheDropsToTheOtherBeneficiaries(t *testing.T) {
	f := newEnragedFixture(t)
	killer, rival := f.gid(f.killer), f.gid(f.rival)
	registry := party.NewRegistry()
	registry.Now = func() int64 { return f.clock.NowMs() - 120_000 }
	if _, refusal := registry.Form(testDivision, party.Member{MemberID: killer, Name: f.killer.Name},
		party.Member{MemberID: rival, Name: f.rival.Name}, 0); refusal != "" {
		t.Fatal(refusal)
	}
	snapshot := registry.RewardSnapshots(testDivision)[0]
	f.rt.RewardParties = func(string) []RewardParty {
		p := RewardParty{Order: snapshot.ObjectOrder, Options: snapshot.OptionBits, Key: snapshot.Key, JoinedAtMs: snapshot.JoinedAtMs}
		for _, m := range snapshot.Members {
			p.Members = append(p.Members, m.MemberID)
		}
		return []RewardParty{p}
	}
	out := f.settle([]simulation.EnragedTally{{Entry: simulation.EnragedEntry{Party: snapshot.Key}, Damage: 900, FirstHitMs: 1,
		ByCredit: map[uint32]uint64{rival: 900}}})
	if len(out.drops) != 2 || len(dropsOwnedBy(out.drops, rival)) != 2 {
		t.Fatalf("drops = %+v, want gold + potions shown as the top contributor's", out.drops)
	}
	revealed := map[uint32]bool{}
	for _, batch := range f.rt.monsterLegRecipients {
		for _, frame := range batch.Frames {
			if batch.OnlyCharacterID == f.killer.ID && frame.Opcode == wire.OpGroundOwnershipExpired {
				revealed[binary.LittleEndian.Uint32(frame.Payload)] = true
			}
		}
		if batch.OnlyCharacterID == f.rival.ID {
			t.Fatal("the shown owner was sent a reveal")
		}
	}
	for _, d := range out.drops {
		if !revealed[d.Gid] || !d.Reserved.Allows(killer) {
			t.Fatalf("drop %d not revealed to the other beneficiary (%v)", d.Gid, revealed)
		}
	}
}

/*
================
TestEnragedDamageRankFollowsTheRewardedRanking

SRO_UNIQUE_DAMAGE_RANK on an Enraged unique reads the ledger the
rewards read: each player's effective damage, the total of the entries,
and as its party place the rank its rewards came from (0 when none).
The native table, which credited player 3 the most, is not read.
================
*/
func TestEnragedDamageRankFollowsTheRewardedRanking(t *testing.T) {
	rt := &Runtime{UniqueDamageRank: true}
	impact, roster, characters := uniqueKillImpact(3, 3)
	gid := func(i int) uint32 { return enterworld.ObjectIDForCharacter(characters[i]) }
	impact.EnragedLedger = []simulation.EnragedTally{
		{Entry: simulation.EnragedEntry{Party: 1}, Damage: 500, ByCredit: map[uint32]uint64{gid(0): 200, gid(1): 300}},
		{Entry: simulation.EnragedEntry{Solo: gid(2)}, Damage: 450, ByCredit: map[uint32]uint64{gid(2): 450}},
	}
	outcome := &enragedOutcome{places: []enragedPlace{
		{rank: 1, beneficiaries: []rewardActor{roster.actors[gid(0)], roster.actors[gid(1)]}},
	}}
	frames, others := rt.uniqueDamageRankFrames(characters[0], roster, impact, outcome)
	rows := []wire.UniqueDamageRow{{Name: characters[2].Name, Damage: 450}, {Name: characters[1].Name, Damage: 300, PartyRank: 1},
		{Name: characters[0].Name, Damage: 200, PartyRank: 1}}
	want := wire.EncodeUniqueDamageRank(wire.UniqueDamageRank{RefObjID: 1954, Total: 950, Rows: rows, SelfRank: 3, SelfDamage: 200, SelfPartyRank: 1})
	if len(frames) != 1 || string(frames[0].Payload) != string(want) || len(others) != 2 {
		t.Fatalf("actor frame %+v (others %d), want % x", frames, len(others), want)
	}
}
