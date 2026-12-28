/*
===========================================================================

quiet_door_test.go - which doors run no transaction, and what the disk holds

A quiet door is judged by the transactions the store ran and by the disk
witness (tickbatch_test.go): what it reads is what a server killed at that
moment would boot from.

===========================================================================
*/
package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/rand"
	"reflect"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/grounditem"
)

const (
	// quietSteps is how many random operations the image test plays.
	quietSteps = 1500
	// quietStartGold is each fixture character's gold, one coin of which
	// is one ground item in the image test.
	quietStartGold = 100
)

/*
================
quietFixture

batchFixture's two characters, a runtime-only actor beside them, and an
attached ground registry whose revision is on record.
================
*/
type quietFixture struct {
	s     *Store
	disk  *diskWitness
	a, b  *domain.Character
	actor *domain.Character
	items *grounditem.Registry
}

/*
================
newQuietFixture
================
*/
func newQuietFixture(t *testing.T) *quietFixture {
	t.Helper()
	s, a, b := batchFixture(t)
	actor := &domain.Character{RuntimeOnly: true, ID: 90_000, Name: "[AI]Trader"}
	if err := (storeCharacterSource{s: s}).RegisterRuntimeCharacters(testDivision, []*domain.Character{actor}); err != nil {
		t.Fatal(err)
	}
	items := grounditem.NewRegistry()
	s.AttachGround(items)
	s.Mutate("fixture", nil)
	return &quietFixture{s: s, disk: diskOpen(t, s), a: a, b: b, actor: actor, items: items}
}

/*
================
quietFixture.coin

One coin on the ground.
================
*/
func (f *quietFixture) coin() grounditem.Item {
	return f.items.Add(testDivision, grounditem.Item{RefObjID: 1, Codename: "ITEM_ETC_GOLD_01", TypeFlags: 0x00C0, Position: grounditem.Point{RegionID: 0x6b4f}})
}

/*
================
quietFixture.commits

The transactions one call ran.
================
*/
func (f *quietFixture) commits(call func()) uint64 {
	before := f.s.Health().Commits
	call()
	return f.s.Health().Commits - before
}

/*
================
unchanged
================
*/
func unchanged() bool { return true }

//============================================================================

/*
================
TestQuietDoorRunsNoTransaction

A door that changed nothing stored runs no transaction, and its records
still count the write: what the door did change may be cached.
================
*/
func TestQuietDoorRunsNoTransaction(t *testing.T) {
	t.Parallel()

	for _, c := range []struct {
		name string
		door func(f *quietFixture)
	}{
		{"nothing", func(f *quietFixture) { f.s.UpdateCharacter(f.a, "quiet", unchanged) }},
		{"a field no save holds", func(f *quietFixture) {
			f.s.MutateCharacter(f.a, "quiet", func() { f.a.BattleUntilMs = 5 })
		}},
		{"a change taken back", func(f *quietFixture) {
			f.s.MutateCharacter(f.a, "quiet", func() { f.a.Gold = int64Ptr(1); f.a.Gold = int64Ptr(quietStartGold) })
		}},
		{"two characters", func(f *quietFixture) {
			f.s.UpdateCharacters([]*domain.Character{f.b, f.a}, "quiet", unchanged)
		}},
		{"an actor's own change beside a character", func(f *quietFixture) {
			f.s.MutateCharacters([]*domain.Character{f.actor, f.a}, "quiet", func() { f.actor.CurrentHP = int64Ptr(12) })
		}},
		{"a deferred door with no batch open", func(f *quietFixture) {
			f.s.UpdateCharacterDeferred(f.a, "quiet", unchanged)
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newQuietFixture(t)
			epoch, revision, quiet := f.s.CharacterWriteEpoch(f.a), f.a.CommitRevision, f.s.LockTiming().QuietDoors
			if got := f.commits(func() { c.door(f) }); got != 0 {
				t.Fatalf("%d transactions ran, want none", got)
			}
			if f.s.CharacterWriteEpoch(f.a) == epoch || f.a.CommitRevision != revision+1 {
				t.Fatal("the door did not count its write")
			}
			if got := f.s.LockTiming().QuietDoors - quiet; got != 1 {
				t.Fatalf("%d quiet doors counted, want 1", got)
			}
			if len(f.s.door.open) != 0 {
				t.Fatal("the door stayed open: a later fact would join it")
			}
		})
	}
}

/*
================
TestQuietDoorLeavesTheBatchToItsFlush

A quiet door in the middle of a tick writes none of the rows the tick has
deferred; the flush still lands them, in its one transaction.
================
*/
func TestQuietDoorLeavesTheBatchToItsFlush(t *testing.T) {
	t.Parallel()

	f := newQuietFixture(t)
	f.s.BeginTickBatch()
	f.s.UpdateCharacterDeferred(f.b, "tick", func() bool {
		f.coin()
		f.b.Gold = int64Ptr(quietStartGold - 1)
		return true
	})
	if got := f.commits(func() { f.s.UpdateCharacter(f.a, "quiet", unchanged) }); got != 0 {
		t.Fatalf("%d transactions ran for a door with nothing to store", got)
	}
	if diskGold(t, f.disk, "BatchB") != quietStartGold || diskGround(t, f.disk) != 0 {
		t.Fatal("the quiet door wrote what the tick had deferred")
	}
	if got := f.commits(func() { f.s.FlushTickBatch() }); got != 1 {
		t.Fatalf("the flush ran %d transactions, want 1", got)
	}
	if diskGold(t, f.disk, "BatchB") != quietStartGold-1 || diskGround(t, f.disk) != 1 {
		t.Fatal("the flush lost what the quiet door left")
	}
}

/*
================
TestDoorWithSomethingToStoreCommits

Each thing a door can leave for the disk, alone, still runs the door's
transaction although the character it declares reads as stored.
================
*/
func TestDoorWithSomethingToStoreCommits(t *testing.T) {
	t.Parallel()

	touch := func(f *quietFixture) { f.s.UpdateCharacter(f.a, "touch", unchanged) }
	for _, c := range []struct {
		name string
		door func(f *quietFixture)
	}{
		{"the second character's change", func(f *quietFixture) {
			f.s.UpdateCharacters([]*domain.Character{f.a, f.b}, "pair", setGold(f.b, 1))
		}},
		{"a tick's change it takes back", func(f *quietFixture) {
			f.s.BeginTickBatch()
			f.s.UpdateCharacterDeferred(f.a, "tick", setGold(f.a, 1))
			f.s.UpdateCharacter(f.a, "back", setGold(f.a, quietStartGold))
		}},
		{"a ground item it dropped", func(f *quietFixture) {
			f.s.MutateCharacter(f.a, "drop", func() { f.coin() })
		}},
		{"a ground item that moved in no door", func(f *quietFixture) {
			f.coin()
			touch(f)
		}},
		{"a ground item that moved after the tick's last door", func(f *quietFixture) {
			f.s.BeginTickBatch()
			f.s.UpdateCharacterDeferred(f.b, "tick", setGold(f.b, 1))
			f.coin()
			touch(f)
		}},
		{"a ground item an actor moved in a tick", func(f *quietFixture) {
			f.s.BeginTickBatch()
			f.s.MutateCharacterDeferred(f.actor, "tick", func() { f.coin() })
			touch(f)
		}},
		{"a card", func(f *quietFixture) {
			f.s.MutateCharacter(f.a, "card", func() {
				f.s.NoteGachaInDoor(f.a, domain.GachaEvent{CardID: domain.ItemRecordBase, Stage: domain.GachaIssue})
			})
		}},
		{"an alchemy attempt", func(f *quietFixture) { attempt(f.s, f.a, true) }},
		{"a trade", func(f *quietFixture) {
			_, _ = noteTradeInDoor(f.s, f.a, f.b, tradeRecordsBetween(f.a, f.b, 1), "trade")
		}},
		{"an honor change", func(f *quietFixture) {
			f.s.MutateCharacter(f.a, "honor", func() {
				f.s.UpdateHonorInDoor(testDivision, f.a.ID, func(now domain.CharacterHonor, _ string) (domain.CharacterHonor, domain.HonorLedgerRow, bool) {
					now.Balance++
					return now, domain.HonorLedgerRow{Source: "test"}, true
				})
			})
		}},
		{"another plane", func(f *quietFixture) {
			f.s.UpdateTrade([]*domain.Character{f.a}, "pool", func(pool *domain.TradeRewardPool) bool { return pool.Credit(domain.JobThief, 5) })
		}},
		{"a sale noted between ticks", func(f *quietFixture) {
			_ = f.s.NoteItemSale(f.a.ID, "ITEM_ETC_HP_POTION_01", 1, 5)
			touch(f)
		}},
		{"a character left dirty between ticks", func(f *quietFixture) {
			f.s.changes.characters[f.b] = true
			touch(f)
		}},
		{"the ledger row of a change made in no door", func(f *quietFixture) {
			f.a.Gold = int64Ptr(1)
			f.s.UpdateCharacter(f.a, "back", setGold(f.a, quietStartGold))
			touch(f)
		}},
		{"a ground no commit has recorded", func(f *quietFixture) {
			f.s.ground.revisionRecorded = false
			touch(f)
		}},
		{"a character with no committed copy", func(f *quietFixture) {
			f.s.ReleaseCommittedCopy(testDivision, f.a.ID)
			touch(f)
		}},
		{"no character", func(f *quietFixture) { f.s.MutateCharacter(nil, "sweep", nil) }},
		{"a character the store does not know", func(f *quietFixture) {
			f.s.MutateCharacter(&domain.Character{Name: "Stranger"}, "stranger", nil)
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newQuietFixture(t)
			if got := f.commits(func() { c.door(f) }); got != 1 {
				t.Fatalf("%d transactions ran, want the door's own", got)
			}
		})
	}
}

/*
================
TestQuietDoorRetriesAFailedWrite

After a failed write no door is quiet, so the next one of any character
retries it, even in the middle of a tick.
================
*/
func TestQuietDoorRetriesAFailedWrite(t *testing.T) {
	t.Parallel()

	f := newQuietFixture(t)
	f.s.BeginTickBatch()
	f.s.UpdateCharacterDeferred(f.b, "tick", setGold(f.b, 1))
	f.s.FailCommits(errors.New("disk full"))
	f.s.UpdateCharacter(f.b, "handler", setGold(f.b, 2))
	f.s.FailCommits(nil)
	if f.s.Health().FailedWrites == 0 {
		t.Fatal("fixture: the write did not fail")
	}
	f.s.UpdateCharacter(f.a, "touch", unchanged)
	if f.s.Health().FailedWrites != 0 || diskGold(t, f.disk, "BatchB") != 2 {
		t.Fatal("the next door did not retry the failed write")
	}
}

/*
================
TestOnlyCharactersReadsEveryPlane

A set that names anything beside character rows says so, whichever field
of it is set: a plane added to changeSet and forgotten in empty() would
let a door that touched it leave without its commit.
================
*/
func TestOnlyCharactersReadsEveryPlane(t *testing.T) {
	t.Parallel()

	fresh := newChangeSet()
	if !fresh.onlyCharacters() {
		t.Fatal("an empty set names something")
	}
	shape := reflect.TypeOf(fresh)
	for i := range shape.NumField() {
		name := shape.Field(i).Name
		changes := newChangeSet()
		setPlane(t, reflect.ValueOf(&changes).Elem().Field(i))
		if got := changes.onlyCharacters(); got != (name == "characters") {
			t.Errorf("a set with %s alone: onlyCharacters = %v", name, got)
		}
	}
}

/*
================
setPlane

Marks one field of a change set: a flag up, or one zero key in a map.
================
*/
func setPlane(t *testing.T, field reflect.Value) {
	t.Helper()
	field = reflect.NewAt(field.Type(), field.Addr().UnsafePointer()).Elem()
	switch field.Kind() {
	case reflect.Bool:
		field.SetBool(true)
	case reflect.Map:
		field.SetMapIndex(reflect.Zero(field.Type().Key()), reflect.ValueOf(true))
	default:
		t.Fatalf("a change set field of kind %v: teach this test to mark it", field.Kind())
	}
}

//============================================================================

/*
================
quietImage

The random image test's state: which characters the open tick's deferred
doors declared since the last transaction, and what the doors did.
================
*/
type quietImage struct {
	*quietFixture
	rng      *rand.Rand
	ticking  bool
	deferred map[*domain.Character]bool
	lying    []uint32
	quiet    int
	stored   int
}

/*
================
quietImage.act

One random deed for a door over cs to run, and whether it changes what is
stored. A coin only ever moves between the two purses and the ground.
================
*/
func (q *quietImage) act(cs []*domain.Character) (deed func() bool, changes bool) {
	actor, other := cs[0], cs[len(cs)-1]
	switch q.rng.Intn(6) {
	case 0:
		return func() bool {
			q.lying = append(q.lying, q.coin().Gid)
			return setGold(actor, *actor.Gold-1)()
		}, true
	case 1:
		if len(q.lying) == 0 {
			return unchanged, false
		}
		return func() bool {
			gid := q.lying[0]
			q.lying = q.lying[1:]
			q.items.Remove(testDivision, gid)
			return setGold(actor, *actor.Gold+1)()
		}, true
	case 2:
		return func() bool {
			setGold(actor, *actor.Gold-1)()
			return setGold(other, *other.Gold+1)()
		}, actor != other
	case 3:
		return func() bool { actor.BattleUntilMs++; return true }, false
	default:
		return unchanged, false
	}
}

/*
================
quietImage.checkDisk

The disk holds one image: every coin exactly once, whatever the tick has
deferred, and each character in settled as memory holds it.
================
*/
func (q *quietImage) checkDisk(t *testing.T, step string, settled ...*domain.Character) {
	t.Helper()
	coins := diskGold(t, q.disk, "BatchA") + diskGold(t, q.disk, "BatchB") + int64(diskGround(t, q.disk))
	if coins != 2*quietStartGold {
		t.Fatalf("%s: the disk holds %d coins, want %d", step, coins, 2*quietStartGold)
	}
	for _, c := range settled {
		want, err := json.Marshal(c)
		if err != nil {
			t.Fatal(err)
		}
		if got := diskRecord(t, q.disk, c.Name); got != string(want) {
			t.Fatalf("%s: %s was answered but the disk holds\n%s\nwant\n%s", step, c.Name, got, want)
		}
	}
}

/*
================
quietImage.request

One immediate door: it runs a transaction exactly when it changed what is
stored or declares a character the tick has deferred, and either way the
disk holds its characters before it returns.
================
*/
func (q *quietImage) request(t *testing.T, step string, cs []*domain.Character) {
	t.Helper()
	deed, changes := q.act(cs)
	for _, c := range cs {
		changes = changes || q.deferred[c]
	}
	want := uint64(0)
	if changes {
		want = 1
		clear(q.deferred)
		q.stored++
	} else {
		q.quiet++
	}
	if got := q.commits(func() { q.s.UpdateCharacters(cs, "request", deed) }); got != want {
		t.Fatalf("%s: %d transactions, want %d", step, got, want)
	}
	q.checkDisk(t, step, cs...)
}

/*
================
quietImage.tick

One step of the tick: it opens, defers a door, or ends in its flush.
================
*/
func (q *quietImage) tick(t *testing.T, step string, cs []*domain.Character) {
	t.Helper()
	switch {
	case !q.ticking:
		q.s.BeginTickBatch()
		q.ticking = true
	case q.rng.Intn(4) == 0:
		q.s.FlushTickBatch()
		q.ticking = false
		clear(q.deferred)
		q.checkDisk(t, step, q.a, q.b)
	default:
		deed, _ := q.act(cs)
		q.s.UpdateCharactersDeferred(cs, "tick", deed)
		for _, c := range cs {
			q.deferred[c] = true
		}
		q.checkDisk(t, step)
	}
}

/*
================
TestQuietDoorsKeepTheDiskOneImage

Requests and ticks in random order over two purses and the ground. After
every single one the disk holds each coin exactly once, and after a
request it holds the request's characters as they were answered.
================
*/
func TestQuietDoorsKeepTheDiskOneImage(t *testing.T) {
	t.Parallel()

	q := &quietImage{quietFixture: newQuietFixture(t), rng: rand.New(rand.NewSource(4587)), deferred: map[*domain.Character]bool{}}
	doors := [][]*domain.Character{{q.a}, {q.b}, {q.a, q.b}, {q.b, q.a}}
	for i := range quietSteps {
		step := fmt.Sprintf("step %d", i)
		cs := doors[q.rng.Intn(len(doors))]
		if q.rng.Intn(2) == 0 {
			q.request(t, step, cs)
		} else {
			q.tick(t, step, cs)
		}
	}
	if q.quiet < quietSteps/10 || q.stored < quietSteps/10 {
		t.Fatalf("%d quiet and %d stored requests: the test did not play both", q.quiet, q.stored)
	}
}

//============================================================================

/*
================
BenchmarkQuietDoor

A request that changed nothing stored, while the tick has deferred nothing
and while it has deferred benchBurstCalls characters. The tick's own doors
and flush are not measured.
================
*/
func BenchmarkQuietDoor(b *testing.B) {
	s := openTest(b, b.TempDir(), newTestClock())
	cs := make([]*domain.Character, benchBurstCalls+1)
	for i := range cs {
		cs[i] = fatCharacter()
		cs[i].Name = fmt.Sprintf("Quiet%d", i)
		if err := s.CreateCharacter(testDivision, fmt.Sprintf("quiet-account-%d", i), cs[i]); err != nil {
			b.Fatal(err)
		}
	}
	for _, bench := range []struct {
		name     string
		deferred []*domain.Character
	}{{"NothingDeferred", nil}, {"BurstDeferred", cs[1:]}} {
		b.Run(bench.name, func(b *testing.B) {
			b.ReportAllocs()
			for i := range b.N {
				b.StopTimer()
				s.BeginTickBatch()
				for _, c := range bench.deferred {
					s.UpdateCharacterDeferred(c, "tick", setGold(c, int64(i+1)))
				}
				b.StartTimer()
				s.UpdateCharacter(cs[0], "request", unchanged)
				b.StopTimer()
				s.FlushTickBatch()
				b.StartTimer()
			}
		})
	}
}
