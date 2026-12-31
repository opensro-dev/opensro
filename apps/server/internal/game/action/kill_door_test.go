/*
===========================================================================

kill_door_test.go - a kill's door names whom the kill changes, and nobody else

Too wide and every kill costs the shard its whole population (#4587); too
narrow and a reward is saved late or never. Each test puts bystanders
online, counts the names the door was given, and runs under doorWatch,
which fails when a character the door does not name changes.

===========================================================================
*/

package action

import (
	"slices"
	"testing"

	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/sookarena"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	killDoorBystanders = 5
	killDoorFirstID    = 100
	killDoorSoftHit    = 1
	killDoorPartyKey   = 77
)

/*
================
killDoorFixture

A killer beside one monster, with bystanders online and a grant that
writes the recipient's record. names holds what each multi-character door
was given, in order.
================
*/
type killDoorFixture struct {
	rt     *Runtime
	clock  *fakeClock
	killer *enterworld.Character
	mob    monster.Instance
	online []*enterworld.Character
	names  [][]string
	watch  *doorWatch
}

/*
================
newKillDoorFixture
================
*/
func newKillDoorFixture(t *testing.T, monsterHP uint32) *killDoorFixture {
	t.Helper()
	rt, clock, killer, mob := newCombatTestRuntime(t, monsterHP)
	f := &killDoorFixture{rt: rt, clock: clock, killer: killer, mob: mob, online: []*enterworld.Character{killer}}
	installSmallGoldRef(rt)
	rt.DropRoll = constantDropRoll(0)
	rt.UpdateExperience = func(c *enterworld.Character, exp, _ int64, _ uint32) ([]wire.Frame, bool) {
		total := exp
		if c.Experience != nil {
			total += *c.Experience
		}
		c.Experience = &total
		return []wire.Frame{{Opcode: wire.OpExpUpdate}}, true
	}
	for range killDoorBystanders {
		f.join("bystander")
	}
	return f
}

/*
================
killDoorFixture.join

One more player online beside the killer.
================
*/
func (f *killDoorFixture) join(name string) *enterworld.Character {
	id := int64(killDoorFirstID + len(f.online))
	c := nearbyCharacter(f.rt, f.killer, id, name+string(rune('a'+len(f.online))), 1)
	f.online = append(f.online, c)
	return c
}

/*
================
killDoorFixture.party
================
*/
func (f *killDoorFixture) party(order uint64, members ...*enterworld.Character) RewardParty {
	party := RewardParty{Order: order, Options: 1, Key: killDoorPartyKey + order, LeaderID: enterworld.ObjectIDForCharacter(members[0])}
	for _, member := range members {
		party.Members = append(party.Members, enterworld.ObjectIDForCharacter(member))
		party.JoinedAtMs = append(party.JoinedAtMs, 0)
	}
	return party
}

/*
================
killDoorFixture.arm

Record the names and watch every online record from here on.
================
*/
func (f *killDoorFixture) arm(t *testing.T) {
	t.Helper()
	f.watch = watchDoors(t, f.rt, f.online...)
	deps := f.rt.deps.(*enterworld.Deps)
	record := func(inner func([]*enterworld.Character, string, func() bool) bool) func([]*enterworld.Character, string, func() bool) bool {
		return func(cs []*enterworld.Character, label string, update func() bool) bool {
			f.names = append(f.names, characterNames(cs))
			return inner(cs, label, update)
		}
	}
	deps.UpdateCharacters = record(deps.UpdateCharacters)
	deps.UpdateCharactersDeferred = record(deps.UpdateCharactersDeferred)
}

/*
================
killDoorFixture.strike

An earlier player's damage row on the monster.
================
*/
func (f *killDoorFixture) strike(t *testing.T, by *enterworld.Character) {
	t.Helper()
	live, _ := f.rt.Monsters.Get(testDivision, f.mob.Gid)
	plan := []simulation.MonsterDamagePlan{{GID: f.mob.Gid, ExpectedHP: live.CurrentHP, Damage: killDoorSoftHit, CreditGID: enterworld.ObjectIDForCharacter(by)}}
	if got := f.rt.Monsters.ApplyDamageSequence(testDivision, f.mob.Gid, live.CurrentHP, plan); len(got) != 1 {
		t.Fatal("the earlier hit was refused")
	}
	f.mob, _ = f.rt.Monsters.Get(testDivision, f.mob.Gid)
}

/*
================
killDoorFixture.kill
================
*/
func (f *killDoorFixture) kill(t *testing.T) {
	t.Helper()
	row := f.rt.deps.SkillData().(staticSkillSource)[2]
	snapshot := f.rt.characterSnapshot(testDivision, f.killer)
	hit, ok := f.rt.commitCreditedMonsterHit(testDivision, f.killer, snapshot, row, f.mob, combat.Result{Damage: f.mob.CurrentHP, ResultFlags: 1}, "test-kill", f.clock.NowMs())
	if !ok || !hit.impacts[0].Fatal {
		t.Fatalf("the killing hit did not commit: %+v", hit)
	}
}

/*
================
killDoorFixture.wantDoor

Exactly one multi-character door, naming exactly want.
================
*/
func (f *killDoorFixture) wantDoor(t *testing.T, want ...*enterworld.Character) {
	t.Helper()
	if len(f.names) != 1 {
		t.Fatalf("doors opened = %v, want one", f.names)
	}
	got, names := slices.Sorted(slices.Values(f.names[0])), slices.Sorted(slices.Values(characterNames(want)))
	if !slices.Equal(got, names) {
		t.Fatalf("the kill's door named %v, want %v", got, names)
	}
}

/*
================
TestKillDoorNamesTheKillerAlone

A solo kill among bystanders names, and pays, only the killer.
================
*/
func TestKillDoorNamesTheKillerAlone(t *testing.T) {
	f := newKillDoorFixture(t, 50)
	f.arm(t)
	f.kill(t)
	f.wantDoor(t, f.killer)
	if covered := f.watch.finish(); covered[f.killer] == 0 {
		t.Fatal("the kill changed nothing, so this test proves nothing")
	}
}

/*
================
TestKillDoorNamesContributorsAndTheirParties

The killer's party mate and an earlier contributor's party mate never
struck, and both are paid: the door names all four and no bystander.
================
*/
func TestKillDoorNamesContributorsAndTheirParties(t *testing.T) {
	f := newKillDoorFixture(t, 50)
	mate, rival, rivalMate := f.join("mate"), f.join("rival"), f.join("rivalmate")
	parties := []RewardParty{f.party(1, f.killer, mate), f.party(2, rival, rivalMate)}
	f.rt.RewardParties = func(string) []RewardParty { return parties }
	f.strike(t, rival)
	f.arm(t)
	f.kill(t)
	f.wantDoor(t, f.killer, mate, rival, rivalMate)
	covered := f.watch.finish()
	for _, paid := range []*enterworld.Character{f.killer, mate, rivalMate} {
		if covered[paid] == 0 {
			t.Errorf("%s was not paid, so the door's name for it proves nothing", paid.Name)
		}
	}
}

/*
================
TestKillDoorNamesALedgerPartyWithoutItsStriker

An Enraged unique's ledger keys a party. Its striker has left, so no
damage row leads to the members who are paid: the key must.
================
*/
func TestKillDoorNamesALedgerPartyWithoutItsStriker(t *testing.T) {
	f := newKillDoorFixture(t, 50)
	first, second := f.join("first"), f.join("second")
	party := f.party(3, first, second)
	f.rt.RewardParties = func(string) []RewardParty { return []RewardParty{party} }
	names := killDoorNames{roster: f.rt.monsterRewardRoster(testDivision, f.killer, f.clock.NowMs()),
		seen: map[*enterworld.Character]bool{}, parties: map[*RewardParty]bool{}}
	names.addLedgerParties([]uint64{party.Key, party.Key + 1})
	if got := names.out; len(got) != 2 || got[0] != first || got[1] != second {
		t.Fatalf("the ledger party named %v, want its two members", characterNames(got))
	}
}

/*
================
TestBurnDoorOpensOnlyForADeath

A burn tick that cannot kill opens no character door; the one that kills
names its caster, who holds no damage row before that tick.
================
*/
func TestBurnDoorOpensOnlyForADeath(t *testing.T) {
	for _, test := range []struct {
		name  string
		hp    uint32
		doors int
	}{{"survives", 100000, 0}, {"dies", 1, 1}} {
		t.Run(test.name, func(t *testing.T) {
			f := newKillDoorFixture(t, test.hp)
			record := playerBurnRecord(f.killer)
			seedMonsterAbnormal(t, f.rt, f.mob.Gid, record, record.SourceGID)
			f.arm(t)
			f.rt.advanceMonsterAbnormals(f.clock.NowMs())
			after, _ := f.rt.Monsters.Get(testDivision, f.mob.Gid)
			if after.CurrentHP >= f.mob.CurrentHP {
				t.Fatal("the monster never burned")
			}
			if len(f.names) != test.doors {
				t.Fatalf("doors opened = %v, want %d", f.names, test.doors)
			}
			if test.doors == 1 {
				f.wantDoor(t, f.killer)
			}
			f.watch.finish()
		})
	}
}

/*
================
TestKillDoorNamesTheArenaOwner

A Sook-ok arena counts every kill on its owner's chest record, whoever
strikes: the owner is named though it dealt no damage.
================
*/
func TestKillDoorNamesTheArenaOwner(t *testing.T) {
	f := newKillDoorFixture(t, 50)
	owner := f.join("owner")
	lease, ok := f.rt.Monsters.ObjectPopulation(testDivision, f.mob.Gid)
	if !ok {
		t.Fatal("the monster stands in no population")
	}
	run := &sookArenaRun{division: testDivision, name: owner.Name, lease: lease,
		program: sookarena.New(f.clock.NowMs()), bossPowerups: map[uint32]bool{}}
	f.rt.sookArena = &sookArenaRuntime{}
	f.rt.sookArena.byWorld.Store(instanceWorldKey{testDivision, lease.ID}, run)
	f.arm(t)
	f.kill(t)
	f.wantDoor(t, f.killer, owner)
	f.watch.finish()
}
