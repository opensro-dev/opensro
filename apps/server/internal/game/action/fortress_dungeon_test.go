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
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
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
	d.clock.now = dungeonTestNow
	d.rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(nil, nil))
	d.rt.FortressDungeonAllowed = func(int64) bool { return true }
	record, ok := d.rt.Fortresses.Get(testDivision, fortressTaxTestID)
	if !ok {
		t.Fatal("the tax fixture's fortress is not served")
	}
	holder := record.Holder()
	d.character.GuildID = &holder
	d.rt.Guilds = fortressGuilds{
		guild:   domain.GuildRecord{ID: holder},
		members: []domain.GuildMemberRecord{{CharID: d.character.ID, Name: d.character.Name, FortressRole: role}},
	}
	return d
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
	closed := []byte{siege.ActionDungeonQuery, 1, 1, 0, 0, 0, 0, 0, 0}
	if got := dungeonAnswer(t, d, siege.ActionDungeonQuery, fortressTaxTestID); !bytes.Equal(got, closed) {
		t.Fatalf("closed cave query = %x, want %x", got, closed)
	}
	created := []byte{siege.ActionDungeonCreate, 1, 1, 0, 0, 0}
	if got := dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID); !bytes.Equal(got, created) {
		t.Fatalf("create answer = %x, want %x", got, created)
	}
	open := []byte{siege.ActionDungeonQuery, 1, 1, 0, 0, 0, 1, 1, 0, 0}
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
	fresh := []byte{siege.ActionDungeonQuery, 1, 1, 0, 0, 0, 0, 0, 0}
	if got := dungeonAnswer(t, d, siege.ActionDungeonQuery, fortressTaxTestID); !bytes.Equal(got, fresh) {
		t.Fatalf("new-day query = %x, want the restarted count %x", got, fresh)
	}
	created := []byte{siege.ActionDungeonCreate, 1, 1, 0, 0, 0}
	if got := dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID); !bytes.Equal(got, created) {
		t.Fatalf("create after the refresh = %x, want %x", got, created)
	}

	d = dungeonManagerFixture(t, 4)
	seedDungeonCounter(t, d, 2, dungeonTestNow)
	if got := dungeonAnswer(t, d, siege.ActionDungeonCreate, fortressTaxTestID); !bytes.Equal(got, spent) {
		t.Fatalf("create at today's limit = %x, want the refusal %x", got, spent)
	}
	spentQuery := []byte{siege.ActionDungeonQuery, 1, 1, 0, 0, 0, 2, 0, 0}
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
