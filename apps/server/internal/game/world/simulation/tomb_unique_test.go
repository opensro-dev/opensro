/*
===========================================================================

tomb_unique_test.go - a grade-8 tomb boss is a unique nobody is told of

#4921: the Ch'in Tomb's Tomb General family is authored at rarity grade
8. The v1.188 server announces grade 3 alone, so the boss spawns and
dies unannounced, and the port neither records its kill nor lists it
on the unique tracker (#4235 was a false report). It
stays a unique for every boss rule: its nest keeps the unique respawn
window and never takes the cave's fast window. These tests run the
shipped tomb population.

===========================================================================
*/

package simulation

import (
	"encoding/binary"
	"testing"
	"time"

	"opensro.online/server/internal/game/world/monster"
)

// A grade-3 tomb unique the tracker keeps listing: the Floor 5 boss.
const tombAnnouncedUnique = "MOB_TQ_FLAMEMASTER"

/*
================
uniqueNoticeFor

The queued 0x3058 notice of the given kind naming ref, if any.
================
*/
func uniqueNoticeFor(frames []Frame, kind uint8, ref uint32) bool {
	for _, frame := range frames {
		if frame.Opcode == 0x3058 && len(frame.Payload) >= 5 && frame.Payload[0] == kind &&
			binary.LittleEndian.Uint32(frame.Payload[1:5]) == ref {
			return true
		}
	}
	return false
}

/*
================
tombFloor2Fixture

The shipped tomb population on a fixed clock, with the B2 unique's nest
brought due and ticked once: the state, the nest index, the spawned
unique and the clock's base.
================
*/
func tombFloor2Fixture(t *testing.T) (*MonsterState, int, monster.Instance, time.Time) {
	t.Helper()
	base := monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		1933: {RefObjID: 1933, Codename: "MOB_CH_MANGNYANG", Level: 1, MaxHP: 59},
	}, nil)
	withTomb, err := base.WithQinShiTomb("")
	if err != nil {
		t.Fatalf("WithQinShiTomb: %v", err)
	}
	s := NewMonsterState(withTomb)
	base0 := time.UnixMilli(tombRespawnBaseSec * 1000)
	s.SetTimeSource(func() time.Time { return base0 })
	s.SetRandomSource(constantWord(16384))
	s.StartDivision("division")
	state := s.divs["division"]
	if state == nil {
		t.Fatal("no division state")
	}
	index := -1
	for i, nest := range withTomb.Nests {
		if nest.RegionID == tombFloor2Region && withTomb.Refs[nest.RefObjID].Codename == tombFloor2Unique {
			index = i
		}
	}
	if index < 0 {
		t.Fatal("the B2 unique's nest is not in the shipped tomb template")
	}
	n := state.nests[index]
	n.lastMs = 0
	n.intervalMs = 1
	s.AdvancePopulation(base0.Add(2 * time.Second).UnixMilli())
	for _, in := range s.InstancesInRegions("division", []uint16{tombFloor2Region}) {
		if in.Ref.Codename == tombFloor2Unique {
			return s, index, in, base0
		}
	}
	t.Fatal("the B2 unique did not spawn")
	return nil, 0, monster.Instance{}, base0
}

/*
================
TestTombFloor2UniqueIsNotAnnounced

The B2 unique spawns at grade 8 as a unique, but the division hears of
neither its spawn nor its death, RecordUniqueKiller records no kill,
and the tracker lists it at no point; the grade-3 Flame Master stays
listed.
================
*/
func TestTombFloor2UniqueIsNotAnnounced(t *testing.T) {
	s, _, clone, base0 := tombFloor2Fixture(t)
	if grade := clone.Rarity() & 15; grade != 8 {
		t.Fatalf("the B2 unique's authored grade is %d, want 8", grade)
	}
	if !clone.IsUnique() || clone.Announces() {
		t.Fatalf("the B2 unique must be a unique (%v) and unannounced (%v)", clone.IsUnique(), clone.Announces())
	}
	flameListed := false
	for _, entry := range s.UniqueStates("division") {
		if entry.Codename == tombFloor2Unique {
			t.Fatal("the unique tracker lists the B2 unique")
		}
		if entry.Codename == tombAnnouncedUnique {
			flameListed = true
		}
	}
	if !flameListed {
		t.Fatalf("the unique tracker dropped the grade-3 %s", tombAnnouncedUnique)
	}
	if uniqueNoticeFor(s.DrainUniqueNotices("division"), uniqueNoticeAppear, clone.Ref.RefObjID) {
		t.Fatal("the B2 unique's spawn was announced")
	}
	if hit, ok := s.ApplyDamage("division", clone.Gid, clone.CurrentHP); !ok || !hit.Fatal {
		t.Fatal("the B2 unique could not be killed")
	}
	if _, recorded := s.RecordUniqueKiller("division", clone.Gid, "tester", "tester"); recorded {
		t.Fatal("the B2 unique's kill was recorded")
	}
	if !s.Defeat("division", clone.Gid, base0.Add(3*time.Second)) {
		t.Fatal("the B2 unique's defeat was refused")
	}
	if uniqueNoticeFor(s.DrainUniqueNotices("division"), uniqueNoticeDeath, clone.Ref.RefObjID) {
		t.Fatal("the B2 unique's death was announced")
	}
}

/*
================
TestTombFloor2UniqueKeepsTheUniqueRespawn

With the shard's cave window on (SRO_JANGAN_CAVE_RESPAWN, 1-3 s for
ordinary cave nests), the B2 unique's next spawn still waits out a
unique window: its authored row with the beta window off, the beta
window with it on. Between #2786 and #4252 the cave window read grade
8 as ordinary and brought the boss back within seconds.
================
*/
func TestTombFloor2UniqueKeepsTheUniqueRespawn(t *testing.T) {
	cases := []struct {
		beta             string
		minSec, maxSec   int64
		windowName       string
		useAuthoredRange bool
	}{
		{beta: "", windowName: "authored", useAuthoredRange: true},
		{beta: "on", minSec: betaUniqueRespawnMinSec, maxSec: betaUniqueRespawnMaxSec, windowName: "beta"},
	}
	for _, tc := range cases {
		t.Run(tc.windowName, func(t *testing.T) {
			t.Setenv(EnvJanganCaveRespawn, "on")
			t.Setenv(EnvBetaUniqueRespawn, tc.beta)
			s, index, clone, base0 := tombFloor2Fixture(t)
			if !s.Defeat("division", clone.Gid, base0.Add(3*time.Second)) {
				t.Fatal("the B2 unique's defeat was refused")
			}
			minSec, maxSec := tc.minSec, tc.maxSec
			if tc.useAuthoredRange {
				nest := s.template.Nests[index]
				minSec, maxSec = int64(nest.RespawnDelayMinSec), int64(nest.RespawnDelayMaxSec)
			}
			got := int64(s.divs["division"].nests[index].intervalMs)
			if got < minSec*1000 || got > maxSec*1000 {
				t.Fatalf("respawn delay %d ms outside the %s window %d..%d s", got, tc.windowName, minSec, maxSec)
			}
		})
	}
}
