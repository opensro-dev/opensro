/*
===========================================================================

temple_entry_test.go - the temple-association entry limit on the desert gate

===========================================================================
*/
package action

import (
	"bytes"
	"strconv"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/pharaohtemple"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
templeOccupant

Adds one admitted character with the given registered job standing in
region to the division's world, the way a temple occupant is counted: a
character record and a bound admission in one of the seven temple regions.
Returns the character so a test can dress it.
================
*/
func templeOccupant(t *testing.T, rt *Runtime, name string, job uint8, region uint16) *enterworld.Character {
	t.Helper()
	deps, ok := rt.deps.(*enterworld.Deps)
	if !ok {
		t.Fatal("fixture deps are not concrete")
	}
	c := &enterworld.Character{ID: int64(len(deps.Characters.CharactersForDivision(testDivision)) + 100), Name: name}
	c.Job.Type = job
	existing, ok := deps.Characters.(enterworld.StaticCharacterSource)
	if !ok {
		existing = enterworld.StaticCharacterSource{testDivision: deps.Characters.CharactersForDivision(testDivision)}
		deps.Characters = existing
	}
	existing[testDivision] = append(existing[testDivision], c)
	rt.characterAdmissions.Store(simulation.WorldKey(testDivision, name), populationAdmission{
		division: testDivision, name: name, region: region, regionBound: true,
	})
	return c
}

/*
================
templePopulate

Adds trader/hunter, thief and jobless occupants across all seven temple
regions, so the counts exercise the seven groups rather than the Temple
region alone.
================
*/
func templePopulate(t *testing.T, rt *Runtime, traderHunter, thief, jobless int) {
	t.Helper()
	regions := pharaohtemple.Dungeons()
	next := 0
	for index := 0; index < traderHunter; index++ {
		job := uint8(domain.JobTrader)
		if index%2 == 1 {
			job = domain.JobHunter
		}
		templeOccupant(t, rt, "temple-th-"+strconv.Itoa(index), job, regions[next%len(regions)].Region)
		next++
	}
	for index := 0; index < thief; index++ {
		templeOccupant(t, rt, "temple-thief-"+strconv.Itoa(index), domain.JobThief, regions[next%len(regions)].Region)
		next++
	}
	for index := 0; index < jobless; index++ {
		templeOccupant(t, rt, "temple-jobless-"+strconv.Itoa(index), 0, regions[next%len(regions)].Region)
		next++
	}
}

/*
================
TestPharaohTempleEntryLimitRefusesTheDominantUnion

Thirty occupied temple characters with a 21/9 trader/hunter split refuse
a trader at the desert gate with 0x1C2D and leave the player in the desert.
================
*/
func TestPharaohTempleEntryLimitRefusesTheDominantUnion(t *testing.T) {
	rt, c, _ := templeRoundTripFixture(t)
	templePopulate(t, rt, 21, 9, 0)
	before := *c.World.Spawn.RegionID
	out := templeEnter(rt, c)
	if len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, []byte{2, errCodeTempleAssociation}) ||
		*c.World.Spawn.RegionID != before {
		t.Fatalf("dominant trader union answered %+v and stands in region %v", out, *c.World.Spawn.RegionID)
	}
}

/*
================
TestPharaohTempleEntryLimitAdmitsBelowMinimumAndMinority

The minimum keeps the gate open for 29 occupants even when all are one
union; a 9/21 split lets the trader through; jobless occupants are not
counted; another division's occupants do not count.
================
*/
func TestPharaohTempleEntryLimitAdmitsBelowMinimumAndMinority(t *testing.T) {
	cases := []struct {
		name                string
		traderHunter, thief int
		jobless             int
		otherDivision       bool
	}{
		{"under minimum", 29, 0, 0, false},
		{"minority trader", 9, 21, 0, false},
		{"jobless not counted", 0, 0, 30, false},
		{"other division excluded", 21, 9, 0, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rt, c, _ := templeRoundTripFixture(t)
			if tc.otherDivision {
				templePopulateInDivision(t, rt, "other-division", 21, 9, 0)
			} else {
				templePopulate(t, rt, tc.traderHunter, tc.thief, tc.jobless)
			}
			out := templeEnter(rt, c)
			if len(out.Frames) == 0 || out.Frames[0].Opcode != enterworld.OpcodeResetClient ||
				uint16(*c.World.Spawn.RegionID) != pharaohtemple.TempleRegionID {
				t.Fatalf("admitted gate answered %+v, region %v", out, *c.World.Spawn.RegionID)
			}
		})
	}
}

/*
================
templePopulateInDivision

Puts a full dominant split in a division other than testDivision, with
admissions keyed to that division.
================
*/
func templePopulateInDivision(t *testing.T, rt *Runtime, division string, traderHunter, thief, jobless int) {
	t.Helper()
	deps := rt.deps.(*enterworld.Deps)
	regions := pharaohtemple.Dungeons()
	for index := 0; index < traderHunter+thief+jobless; index++ {
		name := division + "-occupant-" + strconv.Itoa(index)
		job := uint8(domain.JobTrader)
		if index >= traderHunter {
			job = domain.JobThief
		}
		if index >= traderHunter+thief {
			job = 0
		}
		c := &enterworld.Character{ID: int64(1000 + index), Name: name}
		c.Job.Type = job
		existing := deps.Characters.(enterworld.StaticCharacterSource)
		existing[division] = append(existing[division], c)
		rt.characterAdmissions.Store(simulation.WorldKey(division, name), populationAdmission{
			division: division, name: name, region: regions[index%len(regions)].Region, regionBound: true,
		})
	}
}

/*
================
TestPharaohTempleEntryLimitCountsRegisteredJobNotSuit

Twenty-nine registered trader/hunter occupants and one jobless occupant,
all wearing trader suits, count as 29 registered jobs (below the minimum),
not 30 worn suits: the native counting reads the registered job type.
================
*/
func TestPharaohTempleEntryLimitCountsRegisteredJobNotSuit(t *testing.T) {
	rt, c, _ := templeRoundTripFixture(t)
	regions := pharaohtemple.Dungeons()
	for index := 0; index < 29; index++ {
		occupant := templeOccupant(t, rt, "temple-trader-"+strconv.Itoa(index), domain.JobTrader, regions[index%len(regions)].Region)
		templeDress(occupant, pharaohtemple.SuitTrader)
	}
	suited := templeOccupant(t, rt, "temple-suited-jobless", 0, regions[0].Region)
	templeDress(suited, pharaohtemple.SuitTrader)
	out := templeEnter(rt, c)
	if len(out.Frames) == 0 || out.Frames[0].Opcode != enterworld.OpcodeResetClient ||
		uint16(*c.World.Spawn.RegionID) != pharaohtemple.TempleRegionID {
		t.Fatalf("29 registered occupants plus a suited jobless occupant answered %+v, region %v",
			out, *c.World.Spawn.RegionID)
	}
}

/*
================
TestPharaohTempleEntryLimitChecksTheThiefSuit

The thief union at its rate refuses a thief suit directly, admits the
opposing trader suit, and a jobless traveller passes regardless.
================
*/
func TestPharaohTempleEntryLimitChecksTheThiefSuit(t *testing.T) {
	rt, c, _ := templeRoundTripFixture(t)
	templePopulate(t, rt, 9, 21, 0)
	destination := simulation.Spawn{RegionID: pharaohtemple.TempleRegionID}
	templeDress(c, pharaohtemple.SuitThief)
	if got := rt.templeEntryRefusal(testDivision, c, destination); got != errCodeTempleAssociation {
		t.Fatalf("dominant thief suit answered %#x, want %#x", got, errCodeTempleAssociation)
	}
	templeDress(c, pharaohtemple.SuitTrader)
	if got := rt.templeEntryRefusal(testDivision, c, destination); got != 0 {
		t.Fatalf("minority trader suit answered %#x, want 0", got)
	}
	templeDress(c, 0)
	if got := rt.templeEntryRefusal(testDivision, c, destination); got != 0 {
		t.Fatalf("jobless traveller answered %#x, want 0", got)
	}
	desert := simulation.Spawn{RegionID: templeDesertRegion}
	templeDress(c, pharaohtemple.SuitThief)
	if got := rt.templeEntryRefusal(testDivision, c, desert); got != 0 {
		t.Fatalf("desert destination answered %#x, want 0", got)
	}
}
