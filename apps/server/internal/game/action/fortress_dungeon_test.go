/*
===========================================================================

fortress_dungeon_test.go - the Cave of Discipline at the fortress manager

The tax fixture's held fortress and manager NPC, with the holder's
member holding a cave-creating role: the query answers the window's
shape, a creation opens a layer and counts the day, and every refusal
lands in the native order (#5726 slice 2).

===========================================================================
*/
package action

import (
	"bytes"
	"fmt"
	"reflect"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/stall"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/social/guild"
	"opensro.online/server/internal/game/social/union"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/siegedungeon"
	"opensro.online/server/internal/game/world/simulation"
)

// dungeonTestNow is the fixture clock: a Saturday morning, far from
// any war (the lane's flag is a stub seam in these tests regardless).
var dungeonTestNow = time.Date(2026, 12, 5, 10, 0, 0, 0, time.Local)

/*
================
dungeonManagerFixture

The fortress-tax fixture rewired for the cave: the dungeon world
registered, a monster state to open layers in, the war flag standing,
and the viewer's guild membership carrying the given fortress role.
================
*/
func dungeonManagerFixture(t *testing.T, role uint8) *doorRuntime {
	t.Helper()
	d := fortressTaxFixture(t)
	if err := instance.RegisterPortOnly(instance.SiegeDungeonDefinitions()); err != nil {
		t.Fatal(err)
	}
	installDungeonMap(t, siegedungeon.Region)
	d.clock.now = dungeonTestNow
	d.rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(nil, nil))
	d.rt.FortressDungeonAllowed = func(int64) bool { return true }
	record, ok := d.rt.Fortresses.Get(testDivision, fortressTaxTestID)
	if !ok {
		t.Fatal("the tax fixture's fortress is not served")
	}
	holder := record.Holder()
	d.character.GuildID = &holder
	setDungeonGuild(t, d, func(g *domain.GuildRecord, m []domain.GuildMemberRecord) { m[0].FortressRole = role })
	return d
}

/*
================
installDungeonMap

Stands a data tree that carries exactly these dungeon regions.
================
*/
func installDungeonMap(t *testing.T, regions ...uint16) {
	t.Helper()
	grids := map[uint16]worldgeom.DungeonMessageGrid{}
	for _, region := range regions {
		grids[region] = worldgeom.DungeonMessageGrid{Min: [3]float64{-2000, -1000, -3000}, Max: [3]float64{2000, 1000, 3000}}
	}
	t.Cleanup(worldgeom.InstallDungeonMessageGrids(grids))
}

/*
================
TestDungeonWithoutItsMapStaysShut

The switch is on but the data tree has no map for the cave: every door
answers "no dungeon", nobody pays, nobody moves and the day keeps its
creations. With a cave already standing, the entry refuses the same way.
================
*/
func TestDungeonWithoutItsMapStaysShut(t *testing.T) {
	for _, standing := range []bool{false, true} {
		d := dungeonManagerFixture(t, 1)
		fundDungeonEntry(t, d, 1_200_000, 6_000)
		admitDungeonEntrant(t, d)
		creations := 0
		if standing {
			dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID)
			creations = 1
		}
		installDungeonMap(t, siegedungeon.Region+1)
		world := domain.CharacterWorldInstance(d.character)
		for _, action := range []uint8{siege.ActionDungeonQuery, siege.ActionDungeonCreate, siege.ActionDungeonEnter} {
			want := []byte{action, 2, dungeonErrNoDungeon}
			if got := dungeonAnswer(t, d, action, fortressTaxTestID); !bytes.Equal(got, want) {
				t.Fatalf("standing %v: action %#x without a map = %x, want %x", standing, action, got, want)
			}
		}
		if gold, points := dungeonBalances(t, d); gold != 1_200_000 || points != 6_000 {
			t.Fatalf("standing %v: gold and points = %d, %d; want both untouched", standing, gold, points)
		}
		if got := domain.CharacterWorldInstance(d.character); got != world {
			t.Fatalf("standing %v: the refused entrant moved to world %#x", standing, got)
		}
		if snapshot, _ := d.rt.Fortresses.Dungeon(testDivision, fortressTaxTestID); snapshot.Creations != creations || dungeonInside(d) != 0 {
			t.Fatalf("standing %v: snapshot = %+v, want %d creations and nobody inside", standing, snapshot, creations)
		}
	}
}

/*
================
dungeonGuildStore

One guild whose only member is not its master, which the store itself
refuses to hold (fortress_intro_test.go).
================
*/
type dungeonGuildStore struct {
	enterworld.GuildStore
	guild   domain.GuildRecord
	members []domain.GuildMemberRecord
}

func (g *dungeonGuildStore) Guild(_ string, id int64) (domain.GuildRecord, []domain.GuildMemberRecord, bool) {
	if id != g.guild.ID {
		return domain.GuildRecord{}, nil, false
	}
	return g.guild, g.members, true
}

func (g *dungeonGuildStore) GuildRecord(_ string, id int64) (domain.GuildRecord, bool) {
	if id != g.guild.ID {
		return domain.GuildRecord{}, false
	}
	return g.guild, true
}

/*
================
dungeonAnswer

One dungeon request through the dispatcher, returning the answer's
payload bytes.
================
*/
func dungeonAnswer(t *testing.T, d *doorRuntime, action uint8, fortressID uint32) []byte {
	t.Helper()
	out := d.rt.HandleFortressInteraction(testDivision, d.character,
		wire.NewWriter(9).U32(fortressTaxTestNPC).U8(action).U32(fortressID).Payload())
	return forgeReply(t, out)
}

/*
================
seedDungeonCounter

Writes the stored day counter and stamp, then restores the authority
from the store, as a restart or an earlier creation left them.
================
*/
func seedDungeonCounter(t *testing.T, d *doorRuntime, count int, stamp time.Time) {
	t.Helper()
	store := d.authority.Fortresses()
	rows, _, err := store.FortressState(testDivision)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, row := range rows {
		if row.FortressID != fortressTaxTestID {
			continue
		}
		row.CreatedDungeonCount, row.CreatedDungeonStampMs = count, stamp.UnixMilli()
		if err := store.SaveFortress(testDivision, row); err != nil {
			t.Fatal(err)
		}
		found = true
	}
	if !found {
		t.Fatalf("no stored fortress %d", fortressTaxTestID)
	}
	if err := d.rt.Fortresses.Restore(testDivision, store); err != nil {
		t.Fatal(err)
	}
}

/*
================
TestDungeonManagerAnswersTheWindow
================
*/
func TestDungeonManagerAnswersTheWindow(t *testing.T) {
	d := dungeonManagerFixture(t, 1)
	closed := []byte{siege.ActionDungeonQuery, 1, 0, 0, 0}
	if got := dungeonAnswer(t, d, siege.ActionDungeonQuery, fortressTaxTestID); !bytes.Equal(got, closed) {
		t.Fatalf("closed cave query = %x, want %x", got, closed)
	}
	created := []byte{siege.ActionDungeonCreate, 1, 1}
	if got := dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID); !bytes.Equal(got, created) {
		t.Fatalf("create answer = %x, want %x", got, created)
	}
	open := []byte{siege.ActionDungeonQuery, 1, 1, 1, 0, 0}
	if got := dungeonAnswer(t, d, siege.ActionDungeonQuery, fortressTaxTestID); !bytes.Equal(got, open) {
		t.Fatalf("open cave query = %x, want %x", got, open)
	}
	again := []byte{siege.ActionDungeonCreate, 2, dungeonErrAlreadyOpen}
	if got := dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID); !bytes.Equal(got, again) {
		t.Fatalf("second create = %x, want refusal %x", got, again)
	}
	snapshot, ok := d.rt.Fortresses.Dungeon(testDivision, fortressTaxTestID)
	if !ok || !snapshot.Open || snapshot.Creations != 1 || snapshot.StampMs != dungeonTestNow.UnixMilli() {
		t.Fatalf("snapshot after create = %+v, %v", snapshot, ok)
	}
}

/*
================
TestDungeonCreationIsPersisted
================
*/
func TestDungeonCreationIsPersisted(t *testing.T) {
	d := dungeonManagerFixture(t, 2)
	dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID)
	rows, _, err := d.authority.Fortresses().FortressState(testDivision)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].CreatedDungeonCount != 1 || rows[0].CreatedDungeonStampMs != dungeonTestNow.UnixMilli() {
		t.Fatalf("stored row after create = %+v", rows)
	}
	freshAuthority := fortress.New([]fortress.Catalog{{ID: fortressTaxTestID}})
	if err := freshAuthority.Restore(testDivision, d.authority.Fortresses()); err != nil {
		t.Fatal(err)
	}
	snapshot, found := freshAuthority.Dungeon(testDivision, fortressTaxTestID)
	if !found || snapshot.Open || snapshot.Creations != 1 {
		t.Fatalf("snapshot after restore = %+v, %v; want the count kept and the cave shut", snapshot, found)
	}
	if got := siegedungeon.Config().DailyCreationLimit; got != 2 {
		t.Fatalf("daily creation limit = %d, want the authored 2", got)
	}
}

/*
================
TestDungeonManagerRefusals

Each refusal in the native order: guild, side, role, dungeon, flag.
================
*/
func TestDungeonManagerRefusals(t *testing.T) {
	refusal := func(action, code uint8) []byte { return []byte{action, 2, code} }

	d := dungeonManagerFixture(t, 1)
	d.character.GuildID = nil
	if got := dungeonAnswer(t, d, siege.ActionDungeonQuery, fortressTaxTestID); !bytes.Equal(got, refusal(siege.ActionDungeonQuery, dungeonErrNoGuild)) {
		t.Fatalf("guildless query = %x, want the no-guild refusal", got)
	}
	if got := dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID); !bytes.Equal(got, refusal(siege.ActionDungeonCreate, dungeonErrNoGuild)) {
		t.Fatalf("guildless create = %x, want the no-guild refusal", got)
	}

	d = dungeonManagerFixture(t, 1)
	otherGuild := int64(777)
	d.character.GuildID = &otherGuild
	if got := dungeonAnswer(t, d, siege.ActionDungeonQuery, fortressTaxTestID); !bytes.Equal(got, refusal(siege.ActionDungeonQuery, dungeonErrNotAlly)) {
		t.Fatalf("stranger query = %x, want the not-ally refusal", got)
	}
	if got := dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID); !bytes.Equal(got, refusal(siege.ActionDungeonCreate, dungeonErrNotHolder)) {
		t.Fatalf("stranger create = %x, want the not-holder refusal", got)
	}

	d = dungeonManagerFixture(t, 3)
	if got := dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID); !bytes.Equal(got, refusal(siege.ActionDungeonCreate, dungeonErrRole)) {
		t.Fatalf("role-3 create = %x, want the role refusal", got)
	}

	d = dungeonManagerFixture(t, 1)
	if got := dungeonAnswer(t, d, siege.ActionDungeonQuery, 999); !bytes.Equal(got, refusal(siege.ActionDungeonQuery, fortressErrInvalid)) {
		t.Fatalf("unknown-fortress query = %x, want the invalid refusal", got)
	}
	if got := dungeonAnswer(t, d, siege.ActionDungeonCreate, 999); !bytes.Equal(got, refusal(siege.ActionDungeonCreate, fortressErrInvalid)) {
		t.Fatalf("unknown-fortress create = %x, want the invalid refusal", got)
	}

	d = dungeonManagerFixture(t, 1)
	d.rt.FortressDungeonAllowed = func(int64) bool { return false }
	if got := dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID); !bytes.Equal(got, refusal(siege.ActionDungeonCreate, dungeonErrWarWindow)) {
		t.Fatalf("war-window create = %x, want the flag refusal", got)
	}

	d = dungeonManagerFixture(t, 1)
	d.rt.Monsters = nil
	if got := dungeonAnswer(t, d, siege.ActionDungeonQuery, fortressTaxTestID); !bytes.Equal(got, refusal(siege.ActionDungeonQuery, dungeonErrNoDungeon)) {
		t.Fatalf("worldless query = %x, want the no-dungeon refusal", got)
	}
}

/*
================
TestDungeonDailyCountRestartsOnQuery

The create reads the stored count exactly (a stale limit still
refuses); the query restarts the day and writes it, and only then
does the next create succeed.
================
*/
func TestDungeonDailyCountRestartsOnQuery(t *testing.T) {
	d := dungeonManagerFixture(t, 4)
	seedDungeonCounter(t, d, 2, dungeonTestNow.AddDate(0, 0, -1))
	spent := []byte{siege.ActionDungeonCreate, 2, dungeonErrDailyLimit}
	if got := dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID); !bytes.Equal(got, spent) {
		t.Fatalf("create over yesterday's spent count = %x, want the raw-count refusal %x", got, spent)
	}
	fresh := []byte{siege.ActionDungeonQuery, 1, 0, 0, 0}
	if got := dungeonAnswer(t, d, siege.ActionDungeonQuery, fortressTaxTestID); !bytes.Equal(got, fresh) {
		t.Fatalf("new-day query = %x, want the restarted count %x", got, fresh)
	}
	created := []byte{siege.ActionDungeonCreate, 1, 1}
	if got := dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID); !bytes.Equal(got, created) {
		t.Fatalf("create after the refresh = %x, want %x", got, created)
	}

	d = dungeonManagerFixture(t, 4)
	seedDungeonCounter(t, d, 2, dungeonTestNow)
	if got := dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID); !bytes.Equal(got, spent) {
		t.Fatalf("create at today's limit = %x, want the refusal %x", got, spent)
	}
	spentQuery := []byte{siege.ActionDungeonQuery, 1, 2, 0, 0}
	if got := dungeonAnswer(t, d, siege.ActionDungeonQuery, fortressTaxTestID); !bytes.Equal(got, spentQuery) {
		t.Fatalf("query at today's limit = %x, want the standing count %x", got, spentQuery)
	}
}

/*
================
TestDungeonCreateRefusesWhenNoLayerIsFree

All eight layers of the dungeon world taken (the world manager's own
opens): the creation reports the layer would not open.
================
*/
func TestDungeonCreateRefusesWhenNoLayerIsFree(t *testing.T) {
	d := dungeonManagerFixture(t, 1)
	for range siegedungeon.LayerLimit {
		if _, opened := d.rt.Monsters.OpenInstanceLayer(testDivision, instance.DefinitionID(siegedungeon.WorldID)); !opened {
			t.Fatal("fixture layer would not open")
		}
	}
	full := []byte{siege.ActionDungeonCreate, 2, dungeonErrOpenFailed}
	if got := dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID); !bytes.Equal(got, full) {
		t.Fatalf("create with no free layer = %x, want the refusal %x", got, full)
	}
}

/*
================
setDungeonGuild

Edits the entrant's guild through the store's own door.
================
*/
func setDungeonGuild(t *testing.T, d *doorRuntime, edit func(*domain.GuildRecord, []domain.GuildMemberRecord)) {
	t.Helper()
	_, refusal := d.rt.Guilds.UpdateGuildAs(testDivision, d.character.ID, "cave-fixture", domain.GuildAuthorization{},
		func(g domain.GuildRecord, m []domain.GuildMemberRecord) (domain.GuildRecord, []domain.GuildMemberRecord, bool) {
			edit(&g, m)
			return g, m, true
		})
	if refusal.Refused() {
		t.Fatalf("guild fixture refused: %v", refusal)
	}
}

/*
================
fundDungeonEntry

The two payers' balances: the entrant's own gold and their guild's
points. The guild keeps no warehouse, which the entry never asks for.
================
*/
func fundDungeonEntry(t *testing.T, d *doorRuntime, gold int64, points uint32) {
	t.Helper()
	setDungeonGuild(t, d, func(g *domain.GuildRecord, _ []domain.GuildMemberRecord) { g.GP = points })
	if !d.authority.UpdateCharacter(d.character, "cave-fixture", func() bool { d.character.Gold = &gold; return true }) {
		t.Fatal("entrant fixture refused")
	}
}

/*
================
dungeonBalances

The entrant's gold and their guild's points after the doors ran.
================
*/
func dungeonBalances(t *testing.T, d *doorRuntime) (int64, uint32) {
	t.Helper()
	guild, ok := d.rt.Guilds.GuildRecord(testDivision, *d.character.GuildID)
	if !ok || d.character.Gold == nil {
		t.Fatal("the entrant or their guild is gone")
	}
	return *d.character.Gold, guild.GP
}

/*
================
admitDungeonEntrant

Stands the fixture character in the entry population at the pose it
already holds (before the fortress manager, so the service admission
still sees the NPC), letting the entry door's transfer land.
================
*/
func admitDungeonEntrant(t *testing.T, d *doorRuntime) {
	t.Helper()
	c := d.character
	if err := d.rt.AdmitCharacterSession(testDivision, c.Name, 7); err != nil {
		t.Fatal(err)
	}
	d.rt.PushCharacterFrames = func(string, string, []wire.Frame) {}
	pose := simulation.SeedWorldState(c).Spawn
	d.rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name),
		func() simulation.WorldState { return simulation.SeedWorldState(c) },
		func(w *simulation.WorldState) {
			w.Spawn = pose
			w.SpawnSet = true
		})
}

/*
================
wearDungeonRelation

Puts a job suit (or, with suit false, a free-battle cape) in the
fixture character's relation slot, with the item reference the
equipment read resolves: type 3/1/7 with 1 (a job) or 5 (the cape,
carrying its opponent group).
================
*/
func wearDungeonRelation(t *testing.T, d *doorRuntime, suit bool) {
	t.Helper()
	items := testItems()
	if suit {
		items["ITEM_TEST_JOB_SUIT"] = &enterworld.ItemRef{
			RefObjID: 99001, Codename: "ITEM_TEST_JOB_SUIT", TypeIDs: [4]int64{3, 1, 7, 1},
		}
	} else {
		items["ITEM_TEST_FREE_CAPE"] = &enterworld.ItemRef{
			RefObjID: 99002, Codename: "ITEM_TEST_FREE_CAPE", TypeIDs: [4]int64{3, 1, 7, 5},
			NativeFields: enterworld.NewNativeFields(map[string]float64{"itemParam2_2a0": 1}),
		}
	}
	d.rt.deps.(*enterworld.Deps).Items = items
	codename := "ITEM_TEST_JOB_SUIT"
	if !suit {
		codename = "ITEM_TEST_FREE_CAPE"
	}
	d.character.MissionInventory = append(d.character.MissionInventory, enterworld.InventoryRow{
		Slot: int64(enterworld.JobSuitSlot), Codename: codename,
	})
}

/*
================
dungeonInside

How many the standing cave reports inside.
================
*/
func dungeonInside(d *doorRuntime) int {
	snapshot, _ := d.rt.Fortresses.Dungeon(testDivision, fortressTaxTestID)
	return d.rt.dungeonResidents(testDivision, snapshot.Lease)
}

/*
================
TestDungeonEnterRefusals

The entry's refusal order ahead of any condition or price: fortress,
guild, side, standing cave, then the war flag.
================
*/
func TestDungeonEnterRefusals(t *testing.T) {
	refusal := func(code uint8) []byte { return []byte{siege.ActionDungeonEnter, 2, code} }

	d := dungeonManagerFixture(t, 1)
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, 999); !bytes.Equal(got, refusal(fortressErrInvalid)) {
		t.Fatalf("unknown-fortress enter = %x, want the invalid refusal", got)
	}
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, fortressTaxTestID); !bytes.Equal(got, refusal(dungeonErrNoDungeon)) {
		t.Fatalf("enter with no cave standing = %x, want the no-dungeon refusal", got)
	}

	d = dungeonManagerFixture(t, 1)
	d.character.GuildID = nil
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, fortressTaxTestID); !bytes.Equal(got, refusal(dungeonErrNoGuild)) {
		t.Fatalf("guildless enter = %x, want the no-guild refusal", got)
	}

	d = dungeonManagerFixture(t, 1)
	otherGuild := int64(777)
	d.character.GuildID = &otherGuild
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, fortressTaxTestID); !bytes.Equal(got, refusal(dungeonErrNotAlly)) {
		t.Fatalf("stranger enter = %x, want the not-ally refusal", got)
	}

	d = dungeonManagerFixture(t, 1)
	dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID)
	d.rt.FortressDungeonAllowed = func(int64) bool { return false }
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, fortressTaxTestID); !bytes.Equal(got, refusal(dungeonErrWarWindow)) {
		t.Fatalf("war-window enter = %x, want the flag refusal", got)
	}
}

/*
================
TestDungeonEnterChargesOnceAndCounts

A holder member pays their own gold and the guild's points once, stands
counted inside, and hears the query's free-admission byte; the return
takes the count off and the re-entry is free.
================
*/
func TestDungeonEnterChargesOnceAndCounts(t *testing.T) {
	d := dungeonManagerFixture(t, 1)
	fundDungeonEntry(t, d, 1_200_000, 6_000)
	dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID)
	admitDungeonEntrant(t, d)

	entered := []byte{siege.ActionDungeonEnter, 1}
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, fortressTaxTestID); !bytes.Equal(got, entered) {
		t.Fatalf("enter = %x, want %x", got, entered)
	}
	if gold, points := dungeonBalances(t, d); gold != 600_000 || points != 3_000 {
		t.Fatalf("entrant gold and guild points after entry = %d, %d; want 600000, 3000", gold, points)
	}
	if got := dungeonInside(d); got != 1 {
		t.Fatalf("inside after entry = %d, want 1", got)
	}
	if status := d.rt.ReturnCharacterFromInstance(testDivision, d.character); status != instance.Success {
		t.Fatalf("return from the cave: status %d", status)
	}
	if got := dungeonInside(d); got != 0 {
		t.Fatalf("inside after return = %d, want 0", got)
	}
	// Back before the manager (selected again, as a player clicks it),
	// the query shows the standing cave, the emptied count and this
	// caller's free re-entry.
	d.rt.Selected.Set(testDivision, d.character.Name, fortressTaxTestNPC)
	open := []byte{siege.ActionDungeonQuery, 1, 1, 1, 0, 1}
	if got := dungeonAnswer(t, d, siege.ActionDungeonQuery, fortressTaxTestID); !bytes.Equal(got, open) {
		t.Fatalf("query after return = %x, want %x", got, open)
	}
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, fortressTaxTestID); !bytes.Equal(got, entered) {
		t.Fatalf("re-entry = %x, want %x", got, entered)
	}
	if gold, points := dungeonBalances(t, d); gold != 600_000 || points != 3_000 {
		t.Fatalf("entrant gold and guild points after free re-entry = %d, %d; want the first charge only", gold, points)
	}
	if got := dungeonInside(d); got != 1 {
		t.Fatalf("inside after re-entry = %d, want 1", got)
	}
}

/*
================
TestDungeonEnterShortFunds

The price's two shortfalls, in the configuration's order: gold first,
then guild points. Neither counts nor debits anything, and a full guild
warehouse never covers a short entrant.
================
*/
func TestDungeonEnterShortFunds(t *testing.T) {
	d := dungeonManagerFixture(t, 1)
	fundDungeonEntry(t, d, 599_999, 6_000)
	setDungeonGuild(t, d, func(g *domain.GuildRecord, _ []domain.GuildMemberRecord) {
		g.Storage = &domain.AccountStorage{Gold: 5_000_000}
	})
	dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID)
	admitDungeonEntrant(t, d)
	goldShort := []byte{siege.ActionDungeonEnter, 2, dungeonErrGoldShort}
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, fortressTaxTestID); !bytes.Equal(got, goldShort) {
		t.Fatalf("gold-short enter = %x, want %x", got, goldShort)
	}
	if gold, points := dungeonBalances(t, d); gold != 599_999 || points != 6_000 {
		t.Fatalf("balances after the gold-short enter = %d, %d; want both untouched", gold, points)
	}

	d = dungeonManagerFixture(t, 1)
	fundDungeonEntry(t, d, 1_200_000, 2_999)
	dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID)
	admitDungeonEntrant(t, d)
	pointsShort := []byte{siege.ActionDungeonEnter, 2, dungeonErrPointsShort}
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, fortressTaxTestID); !bytes.Equal(got, pointsShort) {
		t.Fatalf("points-short enter = %x, want %x", got, pointsShort)
	}
	if gold, points := dungeonBalances(t, d); gold != 1_200_000 || points != 2_999 {
		t.Fatalf("entrant gold and guild points after short entry = %d, %d; want both untouched", gold, points)
	}
	if got := dungeonInside(d); got != 0 {
		t.Fatalf("inside after short entries = %d, want 0", got)
	}
}

/*
================
TestDungeonEnterConditionsRefuse

Each standing condition refuses with 0x2848 before any payment, and
the refusal tidies nothing: the suit stays worn, the ride stays
mounted, the stall stays open.
================
*/
func TestDungeonEnterConditionsRefuse(t *testing.T) {
	refused := []byte{siege.ActionDungeonEnter, 2, dungeonErrConditions}

	d := dungeonManagerFixture(t, 1)
	fundDungeonEntry(t, d, 1_200_000, 6_000)
	dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID)
	admitDungeonEntrant(t, d)
	wearDungeonRelation(t, d, true)
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, fortressTaxTestID); !bytes.Equal(got, refused) {
		t.Fatalf("suited enter = %x, want the conditions refusal", got)
	}
	if gold, points := dungeonBalances(t, d); gold != 1_200_000 || points != 6_000 {
		t.Fatalf("entrant gold and guild points after suited refusal = %d, %d; want both untouched", gold, points)
	}

	d = dungeonManagerFixture(t, 1)
	fundDungeonEntry(t, d, 1_200_000, 6_000)
	dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID)
	admitDungeonEntrant(t, d)
	wearDungeonRelation(t, d, false)
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, fortressTaxTestID); !bytes.Equal(got, refused) {
		t.Fatalf("caped enter = %x, want the conditions refusal", got)
	}

	d = dungeonManagerFixture(t, 1)
	fundDungeonEntry(t, d, 1_200_000, 6_000)
	dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID)
	admitDungeonEntrant(t, d)
	d.character.ActiveCOS = &enterworld.CharacterCOS{GID: 900001, Summoned: true, Mounted: true, CurrentHP: 100}
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, fortressTaxTestID); !bytes.Equal(got, refused) {
		t.Fatalf("mounted enter = %x, want the conditions refusal", got)
	}
	if d.character.ActiveCOS == nil || !d.character.ActiveCOS.Mounted {
		t.Fatal("the refusal dismounted the ride; it must tidy nothing")
	}

	d = dungeonManagerFixture(t, 1)
	fundDungeonEntry(t, d, 1_200_000, 6_000)
	dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID)
	admitDungeonEntrant(t, d)
	d.rt.Stalls = stall.New()
	if err := d.rt.Stalls.Open(testDivision, d.character.Name, "wares", 0); err != nil {
		t.Fatal(err)
	}
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, fortressTaxTestID); !bytes.Equal(got, refused) {
		t.Fatalf("stall-keeping enter = %x, want the conditions refusal", got)
	}
	if !d.rt.Stalls.Keeping(testDivision, d.character.Name) {
		t.Fatal("the refusal closed the stall; it must tidy nothing")
	}
	if got := dungeonInside(d); got != 0 {
		t.Fatalf("inside after condition refusals = %d, want 0", got)
	}
}

/*
================
TestDungeonEnterFullLayer

The layer at its resident limit refuses 0x2849 before the conditions
and the price are even read.
================
*/
func TestDungeonEnterFullLayer(t *testing.T) {
	d := dungeonManagerFixture(t, 1)
	fundDungeonEntry(t, d, 1_200_000, 6_000)
	dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID)
	admitDungeonEntrant(t, d)
	cave, _ := d.rt.Fortresses.Dungeon(testDivision, fortressTaxTestID)
	for i := range siegedungeon.PlayerLimit {
		name := fmt.Sprint("filler", i)
		d.rt.characterAdmissions.Store(simulation.WorldKey(testDivision, name),
			populationAdmission{division: testDivision, name: name, lease: cave.Lease})
	}
	full := []byte{siege.ActionDungeonEnter, 2, dungeonErrFull}
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, fortressTaxTestID); !bytes.Equal(got, full) {
		t.Fatalf("enter into a full layer = %x, want %x", got, full)
	}
	if gold, points := dungeonBalances(t, d); gold != 1_200_000 || points != 6_000 {
		t.Fatalf("entrant gold and guild points after full refusal = %d, %d; want both untouched", gold, points)
	}
}

/*
================
TestDungeonEnterTransferFailureRefunds

An entrant the transfer cannot take (never admitted to the entry
population) hears the open-failed refusal, and the count and the
charge both come back off.
================
*/
func TestDungeonEnterTransferFailureRefunds(t *testing.T) {
	d := dungeonManagerFixture(t, 1)
	fundDungeonEntry(t, d, 1_200_000, 6_000)
	dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID)
	failed := []byte{siege.ActionDungeonEnter, 2, dungeonErrOpenFailed}
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, fortressTaxTestID); !bytes.Equal(got, failed) {
		t.Fatalf("unadmitted enter = %x, want %x", got, failed)
	}
	if gold, points := dungeonBalances(t, d); gold != 1_200_000 || points != 6_000 {
		t.Fatalf("entrant gold and guild points after failed entry = %d, %d; want the charge refunded", gold, points)
	}
	if got := dungeonInside(d); got != 0 {
		t.Fatalf("inside after failed entry = %d, want 0", got)
	}
	if history := d.rt.Guilds.GuildGPHistory(testDivision, *d.character.GuildID); len(history) != 0 {
		t.Fatalf("the refunded entry is on the guild's GP history: %+v", history)
	}
	if d.rt.Fortresses.DungeonEntrantPaid(testDivision, fortressTaxTestID, d.character.Name) {
		t.Fatal("the refunded entry still reads paid - the retry would enter free")
	}
	admitDungeonEntrant(t, d)
	entered := []byte{siege.ActionDungeonEnter, 1}
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, fortressTaxTestID); !bytes.Equal(got, entered) {
		t.Fatalf("retry after the refund = %x, want %x", got, entered)
	}
	if gold, points := dungeonBalances(t, d); gold != 600_000 || points != 3_000 {
		t.Fatalf("entrant gold and guild points after the retry = %d, %d; want the entry charged again", gold, points)
	}
}

/*
================
caveReentry

Deps that note the entrant's gold as each re-entry is built.
================
*/
type caveReentry struct {
	*enterworld.Deps
	entrant *enterworld.Character
	gold    []int64
}

func (d *caveReentry) ReentryPackets(divisionID, characterName string) ([]enterworld.Packet, bool) {
	d.gold = append(d.gold, *d.entrant.Gold)
	return d.Deps.ReentryPackets(divisionID, characterName)
}

/*
================
TestDungeonEnterPublishesAndPersistsTheCharge

The paid entry's re-entry is built from the debited balance, and the
entrant is answered with the admission alone. The entrant and the other
member hear the guild's new points once each: a re-entry carries no guild
block, so the entrant's session kept showing the old points. The spend is
on the guild's GP history, and all of it survives a restart. The free
re-entry charges and announces nothing.
================
*/
func TestDungeonEnterPublishesAndPersistsTheCharge(t *testing.T) {
	d := dungeonManagerFixture(t, 1)
	fundDungeonEntry(t, d, 1_200_000, 6_000)
	mate := &enterworld.Character{Name: "CaveMate"}
	if err := d.authority.CreateCharacter(testDivision, "mate-account", mate); err != nil {
		t.Fatal(err)
	}
	if _, refusal := d.rt.Guilds.AddGuildMemberAs(testDivision, *d.character.GuildID, d.character.ID, 0,
		domain.GuildMemberRecord{CharID: mate.ID, JID: uint32(mate.ID), Name: mate.Name, Grade: 10, Level: 1, RefObjID: 1907}); refusal.Refused() {
		t.Fatalf("mate refused: %v", refusal)
	}
	dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID)
	admitDungeonEntrant(t, d)
	reentry := &caveReentry{Deps: d.rt.deps.(*enterworld.Deps), entrant: d.character}
	d.rt.deps = reentry
	heard := map[string][]wire.Frame{}
	d.rt.PushGuildFrames = func(_, name string, _ int64, frames []wire.Frame) { heard[name] = append(heard[name], frames...) }

	enter := wire.NewWriter(9).U32(fortressTaxTestNPC).U8(siege.ActionDungeonEnter).U32(fortressTaxTestID).Payload()
	admitted := []wire.Frame{{Opcode: opFortressInteractionResult, Payload: []byte{siege.ActionDungeonEnter, 1}}}
	points := []wire.Frame{{Opcode: guild.OpGuildUpdatePush, Payload: guild.EncodeGuildGp3B29(3_000)}}
	told := map[string][]wire.Frame{mate.Name: points, d.character.Name: points}
	if out := d.rt.HandleFortressInteraction(testDivision, d.character, enter); !reflect.DeepEqual(out.Frames, admitted) {
		t.Fatalf("paid entry frames = %+v, want the admission alone", out.Frames)
	}
	if !reflect.DeepEqual(reentry.gold, []int64{600_000}) {
		t.Fatalf("re-entry built with gold %v, want the debited 600000", reentry.gold)
	}
	if status := d.rt.ReturnCharacterFromInstance(testDivision, d.character); status != instance.Success {
		t.Fatalf("return from the cave: status %d", status)
	}
	d.rt.Selected.Set(testDivision, d.character.Name, fortressTaxTestNPC)
	if out := d.rt.HandleFortressInteraction(testDivision, d.character, enter); !reflect.DeepEqual(out.Frames, admitted) {
		t.Fatalf("free re-entry frames = %+v, want the admission alone", out.Frames)
	}
	if !reflect.DeepEqual(heard, told) {
		t.Fatalf("guild heard %+v, want one points update each to the entrant and the mate", heard)
	}

	d.authority.Close()
	reopened := openDoorRuntime(t, d.dir, nil)
	reopened.rt.Guilds = reopened.authority.Guilds()
	if gold, points := dungeonBalances(t, reopened); gold != 600_000 || points != 3_000 {
		t.Fatalf("balances after a restart = %d, %d; want 600000, 3000", gold, points)
	}
	history := reopened.rt.Guilds.GuildGPHistory(testDivision, *reopened.character.GuildID)
	if len(history) != 1 || history[0].Category != domain.GuildGPHistoryDungeon || history[0].Amount != 3_000 ||
		history[0].CharacterID != reopened.character.ID {
		t.Fatalf("GP history after a restart = %+v, want one dungeon spend of 3000", history)
	}
}

/*
================
TestDungeonAllyPaysFromTheirOwnGuild

An ally's entry takes the points from the ally's guild. The holder, whose
fortress it is, pays nothing.
================
*/
func TestDungeonAllyPaysFromTheirOwnGuild(t *testing.T) {
	const holderPoints = uint32(9_000)
	d := dungeonManagerFixture(t, 1)
	fundDungeonEntry(t, d, 600_000, 3_000)
	dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID)
	admitDungeonEntrant(t, d)

	master := &enterworld.Character{Name: "CaveHolder"}
	if err := d.authority.CreateCharacter(testDivision, "holder-account", master); err != nil {
		t.Fatal(err)
	}
	holder, err := d.rt.Guilds.CreateGuild(testDivision, domain.GuildRecord{Name: "CaveHolders", Level: 1, GP: holderPoints},
		domain.GuildMemberRecord{CharID: master.ID, JID: uint32(master.ID), Name: master.Name, Level: 1, RefObjID: 1907}, master)
	if err != nil {
		t.Fatal(err)
	}
	d.rt.Fortresses.Occupy(testDivision, fortressTaxTestID, holder)
	d.rt.Unions = union.New()
	if _, err := d.rt.Unions.Join(testDivision, holder, *d.character.GuildID); err != nil {
		t.Fatal(err)
	}

	entered := []byte{siege.ActionDungeonEnter, 1}
	if got := dungeonAnswer(t, d, siege.ActionDungeonEnter, fortressTaxTestID); !bytes.Equal(got, entered) {
		t.Fatalf("ally enter = %x, want %x", got, entered)
	}
	if gold, points := dungeonBalances(t, d); gold != 0 || points != 0 {
		t.Fatalf("ally balances after entry = %d, %d; want both spent", gold, points)
	}
	if guild, _ := d.rt.Guilds.GuildRecord(testDivision, holder); guild.GP != holderPoints {
		t.Fatalf("holder guild points = %d, want %d untouched", guild.GP, holderPoints)
	}
}
