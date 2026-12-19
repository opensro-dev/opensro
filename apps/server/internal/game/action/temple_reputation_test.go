/*
===========================================================================

temple_reputation_test.go - the AP window's server half: both job sides,
division visibility and persistence through the save seam

===========================================================================
*/
package action

import (
	"bytes"
	"encoding/binary"
	"errors"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/pharaohtemple"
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
		for i := 0; i < 8; i++ {
			if body[base+1+i] != 0 {
				t.Fatalf("schedule stamp at %d is not zero", base+1+i)
			}
		}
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
award refused.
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
}

/*
================
TestTempleReputationAnswersBothSidesAndDivisions

The snapshot shows each association's two totals and entrance state,
the same standing to every asker in a division, and another division's
zero standing. A fresh runtime over the same saved state (a restart)
answers the kept totals.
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
	if anubis != (templeReputationEntry{state: pharaohtemple.EntranceHunter, hunter: 400, robber: 0}) {
		t.Fatalf("Anubis entry = %+v", anubis)
	}
	if haroeris != (templeReputationEntry{state: pharaohtemple.EntranceThief, hunter: 0, robber: 500}) {
		t.Fatalf("Haroeris entry = %+v", haroeris)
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
	if otherAnubis != (templeReputationEntry{state: pharaohtemple.EntranceAll}) || otherHaroeris != (templeReputationEntry{state: pharaohtemple.EntranceAll}) {
		t.Fatalf("other division = %+v / %+v, want all-open zero standings", otherAnubis, otherHaroeris)
	}
	if err := rt.AwardTempleReputation(testDivision, pharaohtemple.AreaAnubis, pharaohtemple.SideRobber, 400); err != nil {
		t.Fatal(err)
	}
	tied := rt.HandleTempleReputationRequest(testDivision, &enterworld.Character{}, []byte{1})
	tiedAnubis, _ := readTempleReputationSnapshot(t, tied.Frames[0].Payload)
	if tiedAnubis != (templeReputationEntry{state: pharaohtemple.EntranceNone, hunter: 400, robber: 400}) {
		t.Fatalf("tied Anubis entry = %+v", tiedAnubis)
	}
	restarted := &Runtime{}
	restarted.ConfigureTempleReputation(true, load, save)
	kept := restarted.HandleTempleReputationRequest(testDivision, &enterworld.Character{}, []byte{1})
	if len(kept.Frames) != 1 || !bytes.Equal(kept.Frames[0].Payload, tied.Frames[0].Payload) {
		t.Fatalf("restarted runtime lost the saved standing: %+v", kept)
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
shows the old standing.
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
	result := rt.HandleTempleReputationRequest(testDivision, &enterworld.Character{}, []byte{1})
	if len(result.Frames) != 1 || result.Frames[0].Opcode != pharaohtemple.OpTempleReputationSnapshot {
		t.Fatalf("ask after failed save = %+v", result)
	}
}
