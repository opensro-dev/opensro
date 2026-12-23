/*
===========================================================================

temple_reputation_test.go - the AP window's server half: both job sides,
division visibility, gate periods and persistence through the save seam

===========================================================================
*/
package action

import (
	"bytes"
	"encoding/binary"
	"errors"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/pharaohtemple"
)

// Gate period window starts (Unix ms): each opening uses a later window.
const (
	templePeriodFirst  = int64(1_000_000)
	templePeriodSecond = int64(2_000_000)
)

/*
================
templeReputationEntry

One association's fields from a 0xB4DF mode-0 body.
================
*/
type templeReputationEntry struct {
	state          byte
	hunter, robber uint32
}

/*
================
readTempleReputationSnapshot

The two associations from a 0xB4DF mode-0 body (Anubis then Haroeris).
================
*/
func readTempleReputationSnapshot(t *testing.T, body []byte) (templeReputationEntry, templeReputationEntry) {
	t.Helper()
	if len(body) != 1+2*17 || body[0] != 0 {
		t.Fatalf("snapshot body %v is not a 35-byte mode-0 body", body)
	}
	read := func(base int) templeReputationEntry {
		return templeReputationEntry{
			state:  body[base],
			hunter: binary.LittleEndian.Uint32(body[base+9 : base+13]),
			robber: binary.LittleEndian.Uint32(body[base+13 : base+17]),
		}
	}
	return read(1), read(18)
}

/*
================
TestTempleReputationOffIsSilent

With SRO_PHARAOH_TEMPLE off the book is nil: the ask is ignored and an
award or a gate period refused.
================
*/
func TestTempleReputationOffIsSilent(t *testing.T) {
	t.Parallel()
	rt := &Runtime{}
	result := rt.HandleTempleReputationRequest(testDivision, &enterworld.Character{}, []byte{1})
	if len(result.Frames) != 0 || result.DiagnosticRefusal != "" {
		t.Fatalf("off ask = %+v, want silent", result)
	}
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaAnubis, pharaohtemple.SideTraderHunter, 100); !errors.Is(err, ErrTempleReputationOff) {
		t.Fatalf("off award error = %v, want ErrTempleReputationOff", err)
	}
	if opened, err := rt.OpenTempleReputationPeriod(testDivision, pharaohtemple.AreaAnubis, false, templePeriodFirst); opened || !errors.Is(err, ErrTempleReputationOff) {
		t.Fatalf("off period = opened %v, error %v, want ErrTempleReputationOff", opened, err)
	}
}

/*
================
TestTempleReputationAnswersBothSidesAndDivisions

The snapshot carries each association's kept totals and its stored gate
state byte, not a live comparison: a fresh runtime answers state 0 for
both areas while showing the totals. A gate period computes the state
from the totals and resets them; a fresh runtime over the same saved
state (a restart) keeps totals but answers state 0 again.
================
*/
func TestTempleReputationAnswersBothSidesAndDivisions(t *testing.T) {
	t.Parallel()
	saved := map[string]pharaohtemple.Standing{}
	load := func(division string) pharaohtemple.Standing { return saved[division] }
	save := func(division string, standing pharaohtemple.Standing) error {
		saved[division] = standing
		return nil
	}
	rt := &Runtime{}
	rt.ConfigureTempleReputation(true, load, save)
	rt.Now = func() time.Time { return time.Date(2026, 11, 24, 10, 0, 0, 0, time.Local) }
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaAnubis, pharaohtemple.SideTraderHunter, 400); err != nil {
		t.Fatal(err)
	}
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaHaroeris, pharaohtemple.SideRobber, 500); err != nil {
		t.Fatal(err)
	}
	first := rt.HandleTempleReputationRequest(testDivision, &enterworld.Character{}, []byte{1})
	if len(first.Frames) != 1 || first.Frames[0].Opcode != pharaohtemple.OpTempleReputationSnapshot {
		t.Fatalf("first ask = %+v, want one 0xB4DF frame", first)
	}
	anubis, haroeris := readTempleReputationSnapshot(t, first.Frames[0].Payload)
	if anubis != (templeReputationEntry{state: pharaohtemple.EntranceNone, hunter: 400, robber: 0}) {
		t.Fatalf("fresh Anubis entry = %+v, want state 0 with totals 400/0", anubis)
	}
	if haroeris != (templeReputationEntry{state: pharaohtemple.EntranceNone, hunter: 0, robber: 500}) {
		t.Fatalf("fresh Haroeris entry = %+v, want state 0 with totals 0/500", haroeris)
	}
	second := rt.HandleTempleReputationRequest(testDivision, &enterworld.Character{}, []byte{1})
	if len(second.Frames) != 1 || !bytes.Equal(second.Frames[0].Payload, first.Frames[0].Payload) {
		t.Fatalf("second asker of the division got a different snapshot: %+v", second)
	}
	other := rt.HandleTempleReputationRequest("other-division", &enterworld.Character{}, []byte{1})
	if len(other.Frames) != 1 {
		t.Fatalf("other division ask = %+v", other)
	}
	otherAnubis, otherHaroeris := readTempleReputationSnapshot(t, other.Frames[0].Payload)
	if otherAnubis != (templeReputationEntry{state: pharaohtemple.EntranceNone}) || otherHaroeris != (templeReputationEntry{state: pharaohtemple.EntranceNone}) {
		t.Fatalf("other division = %+v / %+v, want zero entries", otherAnubis, otherHaroeris)
	}
	if opened, err := rt.OpenTempleReputationPeriod(testDivision, pharaohtemple.AreaAnubis, false, templePeriodFirst); err != nil || !opened {
		t.Fatalf("Anubis period = opened %v, error %v", opened, err)
	}
	if opened, err := rt.OpenTempleReputationPeriod(testDivision, pharaohtemple.AreaHaroeris, false, templePeriodFirst); err != nil || !opened {
		t.Fatalf("Haroeris period = opened %v, error %v", opened, err)
	}
	opened := rt.HandleTempleReputationRequest(testDivision, &enterworld.Character{}, []byte{1})
	openedAnubis, openedHaroeris := readTempleReputationSnapshot(t, opened.Frames[0].Payload)
	if openedAnubis != (templeReputationEntry{state: pharaohtemple.EntranceHunter}) {
		t.Fatalf("Anubis after period = %+v, want state 1 and zero totals", openedAnubis)
	}
	if openedHaroeris != (templeReputationEntry{state: pharaohtemple.EntranceThief}) {
		t.Fatalf("Haroeris after period = %+v, want state 2 and zero totals", openedHaroeris)
	}
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaAnubis, pharaohtemple.SideTraderHunter, 400); err != nil {
		t.Fatal(err)
	}
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaAnubis, pharaohtemple.SideRobber, 400); err != nil {
		t.Fatal(err)
	}
	if opened, err := rt.OpenTempleReputationPeriod(testDivision, pharaohtemple.AreaAnubis, false, templePeriodSecond); err != nil || !opened {
		t.Fatalf("Anubis second period = opened %v, error %v", opened, err)
	}
	tied := rt.HandleTempleReputationRequest(testDivision, &enterworld.Character{}, []byte{1})
	tiedAnubis, _ := readTempleReputationSnapshot(t, tied.Frames[0].Payload)
	if tiedAnubis != (templeReputationEntry{state: pharaohtemple.EntranceAll}) {
		t.Fatalf("tied Anubis after period = %+v, want state 3 and zero totals", tiedAnubis)
	}
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaHaroeris, pharaohtemple.SideTraderHunter, 100); err != nil {
		t.Fatal(err)
	}
	restarted := &Runtime{}
	restarted.ConfigureTempleReputation(true, load, save)
	kept := restarted.HandleTempleReputationRequest(testDivision, &enterworld.Character{}, []byte{1})
	keptAnubis, keptHaroeris := readTempleReputationSnapshot(t, kept.Frames[0].Payload)
	if keptAnubis != (templeReputationEntry{state: pharaohtemple.EntranceNone}) {
		t.Fatalf("restarted Anubis = %+v, want state 0 and zero totals", keptAnubis)
	}
	if keptHaroeris != (templeReputationEntry{state: pharaohtemple.EntranceNone, hunter: 100}) {
		t.Fatalf("restarted Haroeris = %+v, want state 0 with kept hunter 100", keptHaroeris)
	}
}

/*
================
TestTempleReputationScheduleStamps

The 0xB4DF rows carry both associations' schedule stamps read from the
runtime clock on the shard's local calendar: the next window's opening
and the latest opening at or before now, both with the world open time.
================
*/
func TestTempleReputationScheduleStamps(t *testing.T) {
	t.Parallel()
	rt := &Runtime{}
	rt.ConfigureTempleReputation(true, nil, nil)
	rt.Now = func() time.Time { return time.Date(2026, 11, 24, 10, 0, 0, 0, time.Local) }
	result := rt.HandleTempleReputationRequest(testDivision, &enterworld.Character{}, []byte{1})
	if len(result.Frames) != 1 {
		t.Fatalf("ask = %+v, want one 0xB4DF frame", result)
	}
	body := result.Frames[0].Payload
	starts := []int{2, 6, 19, 23}
	want := [][4]byte{{11, 24, 11, 30}, {11, 24, 2, 0}, {11, 24, 13, 0}, {11, 24, 3, 30}}
	for index, offset := range starts {
		if !bytes.Equal(body[offset:offset+4], want[index][:]) {
			t.Fatalf("schedule stamp %d = %v, want %v", index, body[offset:offset+4], want[index])
		}
	}
	snapshot := rt.TempleReputationSnapshot(testDivision)
	if snapshot.Anubis.Start != want[0] || snapshot.Anubis.End != want[1] || snapshot.Haroeris.Start != want[2] || snapshot.Haroeris.End != want[3] {
		t.Fatalf("snapshot stamps = %+v / %+v, want %v", snapshot.Anubis, snapshot.Haroeris, want)
	}
}

/*
================
TestTempleReputationRefusesMalformedAsk

A payload other than the one-byte tag 1 is refused without a frame.
================
*/
func TestTempleReputationRefusesMalformedAsk(t *testing.T) {
	t.Parallel()
	rt := &Runtime{}
	rt.ConfigureTempleReputation(true, nil, nil)
	for _, body := range [][]byte{nil, {0}, {1, 0}, {0, 0, 0, 0}} {
		result := rt.HandleTempleReputationRequest(testDivision, &enterworld.Character{}, body)
		if len(result.Frames) != 0 || result.DiagnosticRefusal == "" {
			t.Fatalf("body %v = %+v, want a refusal without frames", body, result)
		}
	}
}

/*
================
TestTempleReputationFailedSaveKeepsTheOldStanding

When the store refuses the save, the award errors and the next ask still
shows the old standing; a refused gate period leaves the totals and the
old state alone as well.
================
*/
func TestTempleReputationFailedSaveKeepsTheOldStanding(t *testing.T) {
	t.Parallel()
	failure := errors.New("store closed")
	rt := &Runtime{}
	rt.ConfigureTempleReputation(true, nil, func(string, pharaohtemple.Standing) error { return failure })
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaHaroeris, pharaohtemple.SideTraderHunter, 100); !errors.Is(err, failure) {
		t.Fatalf("award error = %v, want store error", err)
	}
	if got := rt.TempleReputationStanding(testDivision); got != (pharaohtemple.Standing{}) {
		t.Fatalf("standing after failed save = %+v", got)
	}
	if opened, err := rt.OpenTempleReputationPeriod(testDivision, pharaohtemple.AreaAnubis, false, templePeriodFirst); opened || !errors.Is(err, failure) {
		t.Fatalf("period = opened %v, error %v, want store error and not opened", opened, err)
	}
	result := rt.HandleTempleReputationRequest(testDivision, &enterworld.Character{}, []byte{1})
	if len(result.Frames) != 1 || result.Frames[0].Opcode != pharaohtemple.OpTempleReputationSnapshot {
		t.Fatalf("ask after failed save = %+v", result)
	}
	anubis, _ := readTempleReputationSnapshot(t, result.Frames[0].Payload)
	if anubis != (templeReputationEntry{state: pharaohtemple.EntranceNone}) {
		t.Fatalf("Anubis after refused period = %+v, want zero entry", anubis)
	}
}

/*
================
TestTempleReputationForJobMapsAssociationAndUnion

A quest reward row's APType names the association and its job byte the
union: Trader (1) and Hunter (3) share Trader/Hunter, Thief (2) is
Robber, and any other job pays no union. An unknown association is
refused before the book.
================
*/
func TestTempleReputationForJobMapsAssociationAndUnion(t *testing.T) {
	t.Parallel()
	rt := &Runtime{}
	rt.ConfigureTempleReputation(true, nil, nil)
	cases := []struct {
		apType string
		job    uint8
		points int32
	}{
		{pharaohtemple.AssociationAnubis, 1, 100},
		{pharaohtemple.AssociationAnubis, 3, 200},
		{pharaohtemple.AssociationHaroeris, 2, 250},
		{pharaohtemple.AssociationHaroeris, 0, 500},
		{pharaohtemple.AssociationAnubis, 4, 700},
	}
	for _, c := range cases {
		if err := rt.AwardTempleReputationForJob(testDivision, c.apType, c.job, c.points); err != nil {
			t.Fatalf("award %s job %d = %v", c.apType, c.job, err)
		}
	}
	want := pharaohtemple.Standing{AnubisTraderHunter: 300, HaroerisRobber: 250}
	if got := rt.TempleReputationStanding(testDivision); got != want {
		t.Fatalf("standing = %+v, want %+v", got, want)
	}
	if err := rt.AwardTempleReputationForJob(testDivision, "TEMPLE_UNKNOWN", 1, 100); !errors.Is(err, pharaohtemple.ErrInvalidAward) {
		t.Fatalf("unknown association error = %v, want ErrInvalidAward", err)
	}
	if got := rt.TempleReputationStanding(testDivision); got != want {
		t.Fatalf("unknown association changed standing to %+v", got)
	}
	off := &Runtime{}
	if err := off.AwardTempleReputationForJob(testDivision, pharaohtemple.AssociationAnubis, 1, 100); !errors.Is(err, ErrTempleReputationOff) {
		t.Fatalf("off award error = %v, want ErrTempleReputationOff", err)
	}
}
