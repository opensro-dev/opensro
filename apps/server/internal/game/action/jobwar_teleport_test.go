/*
===========================================================================

jobwar_teleport_test.go - the map teleport onto the Behemoth, and the sample

Port-only, not native (SRO_JOB_WAR). The POC's teleport tests, renamed,
plus the traders' refusal (D8); and the participation sample the event
reads each tick.

===========================================================================
*/
package action

import (
	"math"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/world/simulation"
)

// jobWarTestCooldownMs is the teleport fixtures' cooldown.
const jobWarTestCooldownMs = 60000

/*
================
behemothNear

A Behemoth position beside c, in c's region.
================
*/
func behemothNear(c *enterworld.Character) simulation.Spawn {
	at := spawnOf(c)
	return simulation.Spawn{RegionID: at.RegionID, X: at.X + 100, Y: at.Y, Z: at.Z + 50}
}

/*
================
TestJobWarTeleport

The map sign's teleport moves a suited player onto the Behemoth's
position; an undressed player stays where it stands, and the cooldown
refuses a second teleport until it ends.
================
*/
func TestJobWarTeleport(t *testing.T) {
	f := newGMTeleportFixture(t)
	gate := &jobWarTeleports{until: map[string]int64{}, cooldownMs: jobWarTestCooldownMs}
	before := spawnOf(f.target)
	behemoth := behemothNear(f.target)
	if refusal := f.rt.JobWarTeleport(testDivision, f.target, behemoth, gate); refusal == "" || spawnOf(f.target) != before {
		t.Fatalf("undressed: refusal %q, at %+v", refusal, spawnOf(f.target))
	}
	dressJobSuit(t, f.rt, f.target, domain.JobThief)
	if refusal := f.rt.JobWarTeleport(testDivision, f.target, behemoth, gate); refusal != "" {
		t.Fatalf("thief refused: %s", refusal)
	}
	if at := spawnOf(f.target); at.RegionID != behemoth.RegionID || at.X != behemoth.X || at.Z != behemoth.Z {
		t.Fatalf("thief at %+v, want the Behemoth's %+v", at, behemoth)
	}
	if refusal := f.rt.JobWarTeleport(testDivision, f.target, before, gate); refusal == "" {
		t.Fatal("a second teleport inside the cooldown was admitted")
	}
	f.clock.Advance(jobWarTestCooldownMs * time.Millisecond)
	if refusal := f.rt.JobWarTeleport(testDivision, f.target, before, gate); refusal != "" {
		t.Fatalf("after the cooldown: %s", refusal)
	}
}

/*
================
TestJobWarTeleportRefusesTrader

D8: a trader never joins the event, so the sign refuses it and it stays
where it stands; a hunter is moved.
================
*/
func TestJobWarTeleportRefusesTrader(t *testing.T) {
	f := newGMTeleportFixture(t)
	before := spawnOf(f.target)
	behemoth := behemothNear(f.target)
	dressJobSuit(t, f.rt, f.target, domain.JobTrader)
	if refusal := f.rt.JobWarTeleport(testDivision, f.target, behemoth, nil); refusal == "" || spawnOf(f.target) != before {
		t.Fatalf("trader: refusal %q, at %+v", refusal, spawnOf(f.target))
	}
	f.target.MissionInventory[len(f.target.MissionInventory)-1].TypeFlags = wire.PackTypeFlags(3, 1, 7, domain.JobHunter)
	if refusal := f.rt.JobWarTeleport(testDivision, f.target, behemoth, nil); refusal != "" {
		t.Fatalf("hunter refused: %s", refusal)
	}
}

/*
================
TestJobWarTeleportRefusesSummonedCOS

A suited thief with a summoned transport (ActiveCOS) is refused and
stays where it stands, though the GM teleports now move a companion
along (#4428); dismissed, it is moved.
================
*/
func TestJobWarTeleportRefusesSummonedCOS(t *testing.T) {
	f := newGMTeleportFixture(t)
	before := spawnOf(f.target)
	behemoth := behemothNear(f.target)
	dressJobSuit(t, f.rt, f.target, domain.JobThief)
	f.target.ActiveCOS = &domain.CharacterCOS{}
	refusal := f.rt.JobWarTeleport(testDivision, f.target, behemoth, nil)
	if refusal != "Dismiss your transport or pet before joining the caravan." || spawnOf(f.target) != before {
		t.Fatalf("with a transport: refusal %q, at %+v", refusal, spawnOf(f.target))
	}
	f.target.ActiveCOS = nil
	if refusal := f.rt.JobWarTeleport(testDivision, f.target, behemoth, nil); refusal != "" {
		t.Fatalf("dismissed: %s", refusal)
	}
}

/*
================
TestJobWarSampleRolesAndDistance

The sample reads every online character: its suit's role (a trader is
RoleNone), life, world and flat distance to the Behemoth; an offline
character is not sampled.
================
*/
func TestJobWarSampleRolesAndDistance(t *testing.T) {
	f := newGMTeleportFixture(t)
	dressJobSuit(t, f.rt, f.gm, domain.JobHunter)
	dressJobSuit(t, f.rt, f.target, domain.JobThief)
	offline := testCharacter()
	offline.ID, offline.Name = 9, "Offline"
	characters := f.deps.Characters.(enterworld.StaticCharacterSource)
	characters[testDivision] = append(characters[testDivision], offline)
	at := behemothNear(f.target)
	f.gm.RuntimeOnly = true
	if rows := f.rt.JobWarSample(testDivision, at); len(rows) != 1 || jobWarRole(f.gm) != jobwar.RoleNone {
		t.Fatal("runtime Hunter counted as a player")
	}
	f.gm.RuntimeOnly = false
	samples := f.rt.JobWarSample(testDivision, at)
	if len(samples) != 2 {
		t.Fatalf("samples %+v, want the two online characters", samples)
	}
	roles := map[int64]jobwar.Role{}
	for _, s := range samples {
		roles[s.CharID] = s.Role
		if !s.Alive || !s.OpenWorld {
			t.Fatalf("sample %+v: alive and in the open world expected", s)
		}
		if s.CharID == f.target.ID {
			want := simulation.WorldDistance2D(f.rt.LiveSpawnFor(testDivision, f.target), at)
			if math.Abs(s.Dist-want) > 1e-9 || s.Dist < 100 {
				t.Fatalf("distance %v, want %v", s.Dist, want)
			}
		}
	}
	if roles[f.gm.ID] != jobwar.RoleHunter || roles[f.target.ID] != jobwar.RoleThief {
		t.Fatalf("roles %v", roles)
	}
	f.target.MissionInventory[len(f.target.MissionInventory)-1].TypeFlags = wire.PackTypeFlags(3, 1, 7, domain.JobTrader)
	for _, s := range f.rt.JobWarSample(testDivision, at) {
		if s.CharID == f.target.ID && s.Role != jobwar.RoleNone {
			t.Fatalf("a trader sampled as %v", s.Role)
		}
	}
}

/*
================
TestJobWarSampleCarriesTheParty

Each sample carries its character's party (RewardParties), as a key
that is never zero for a party member, so the ledger can time the
thieves' party shares; a character in no party carries none.
================
*/
func TestJobWarSampleCarriesTheParty(t *testing.T) {
	f := newGMTeleportFixture(t)
	gm, target := enterworld.ObjectIDForCharacter(f.gm), enterworld.ObjectIDForCharacter(f.target)
	f.rt.RewardParties = func(string) []RewardParty {
		return []RewardParty{{Order: 0, Members: []uint32{target}}}
	}
	parties := map[int64]uint64{}
	for _, s := range f.rt.JobWarSample(testDivision, behemothNear(f.target)) {
		parties[s.CharID] = s.Party
	}
	if parties[f.target.ID] == 0 || parties[f.gm.ID] != 0 || gm == target {
		t.Fatalf("parties %v, want the member's key and none for the other", parties)
	}
}
