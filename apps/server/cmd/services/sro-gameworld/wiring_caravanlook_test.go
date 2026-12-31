/*
===========================================================================

wiring_caravanlook_test.go - an agent's publication reads what its
snapshot held

readCaravanActorLook replaced a whole-character snapshot per agent
per pass with the dozen fields the publication reads. Every shipped
actor, for hire or not, must show exactly what the snapshot showed.

===========================================================================
*/

package main

import (
	"reflect"
	"strings"
	"testing"

	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

func TestCaravanMapLabelKeepsPlayerNamesPrivate(t *testing.T) {
	for _, agent := range []caravanai.AgentUnit{
		{Name: "Escort", HiredBy: "PrivateName"},
		{Name: "Escort", Role: caravanai.RoleHunter, State: caravanai.StateReinforcing, ReinforcingTrader: "PrivateName"},
		{Name: "Escort", Role: caravanai.RoleHunter, EscortingTrader: "PrivateName"},
	} {
		if label := formatCaravanMapLabel(&agent); strings.Contains(label, "PrivateName") || !strings.Contains(label, "Escort") {
			t.Fatal(label)
		}
	}
}

/*
================
snapshotCaravanLook

The look as the publication built it before: off a full snapshot.
================
*/
func snapshotCaravanLook(c *enterworld.Character, unit *caravanai.AgentUnit, forHire bool) caravanActorLook {
	var look caravanActorLook
	look.appearance = simulation.PeerAppearance{RefObjID: uint32(*c.ModelRef), Name: c.Name, JobType: c.Job.Type, JobGrade: c.Job.Grade, Walk: unit.WalkSpeed(), Run: unit.RunSpeed}
	if unit.EscortPace > 0 {
		look.appearance.Run = unit.EscortPace
	}
	if forHire {
		look.appearance.JobType, look.appearance.JobGrade = 0, 0
		look.appearance.GuildName = unit.Role.Title() + " for hire"
	}
	for slot := int64(0); slot <= int64(enterworld.JobSuitSlot); slot++ {
		if forHire && slot == int64(enterworld.JobSuitSlot) {
			continue
		}
		for _, row := range c.MissionInventory {
			if row.Slot == slot {
				look.appearance.Equipment = append(look.appearance.Equipment, wire.PlayerEquipItem{RefObjID: row.RefObjID, TypeFlags: row.TypeFlags, OptLevel: uint8(row.Plus)})
			}
		}
	}
	look.alive = enterworld.CharacterAlive(c)
	look.holdType = enterworld.DressedJob(c)
	look.transportGID = c.RuntimeTransportGID
	if c.ActiveCOS != nil {
		look.hasPet, look.pet = true, *c.ActiveCOS
	}
	return look
}

/*
================
TestCaravanActorLookMatchesItsSnapshot
================
*/
func TestCaravanActorLookMatchesItsSnapshot(t *testing.T) {
	game, ticker := newCaravanBenchPlane(t)
	nowMs := int64(10_000)
	for range caravanWiringWarmupTicks {
		nowMs += 100
		game.caravanAgentsTick(ticker, nowMs)
	}
	roster := game.caravanAgents.SnapshotDivisionRosterInto(game.divisionID, nil)
	if len(roster) == 0 || len(game.caravanActors) < len(roster) {
		t.Fatalf("%d roster rows for %d actors", len(roster), len(game.caravanActors))
	}
	pets := 0
	for i := range roster {
		c := game.caravanActors[i]
		var snapshot *enterworld.Character
		game.deps.Read(game.divisionID, func() { snapshot = c.Snapshot() })
		for _, forHire := range []bool{false, true} {
			got := game.readCaravanActorLook(c, &roster[i], forHire)
			want := snapshotCaravanLook(snapshot, &roster[i], forHire)
			if got.hasPet {
				pets++
				// The pet's pointers are the live row's in one and the
				// clone's in the other; the publication reads its scalars.
				if got.pet.GID != want.pet.GID || got.pet.RefObjID != want.pet.RefObjID || got.pet.Name != want.pet.Name || got.pet.Mounted != want.pet.Mounted {
					t.Fatalf("%s pet: got %+v, want %+v", c.Name, got.pet, want.pet)
				}
				got.pet, want.pet = enterworld.CharacterCOS{}, enterworld.CharacterCOS{}
			}
			if !reflect.DeepEqual(got, want) {
				t.Fatalf("%s for hire %v: look %+v, snapshot %+v", c.Name, forHire, got, want)
			}
		}
	}
	if pets == 0 {
		t.Fatal("no shipped actor had a transport: the pet half went unchecked")
	}
}

/*
================
TestCaravanWalkBuffWithUnchangedHunterRun

A Hunter already outruns the potion. Its walk changes on both edges of
the buff and a newly arriving viewer must see the current speed.
================
*/
func TestCaravanWalkBuffWithUnchangedHunterRun(t *testing.T) {
	game, _ := newCaravanBenchPlane(t)
	roster := game.caravanAgents.SnapshotDivisionRosterInto(game.divisionID, nil)
	for i, unit := range roster {
		if unit.Role != caravanai.RoleHunter {
			continue
		}
		c := game.caravanActors[i]
		for _, buffed := range []bool{false, true, false} {
			game.syncCaravanRunSpeed(c, &unit, buffed)
			unit = game.caravanAgents.SnapshotDivisionRosterInto(game.divisionID, nil)[i]
			look := game.readCaravanActorLook(c, &unit, true)
			want := float32(simulation.WalkSpeed)
			if buffed {
				want *= caravanai.SpeedPotionFactor
			}
			if look.appearance.Walk != want || look.appearance.Run != caravanHunterRunSpeed {
				t.Fatalf("buff=%v: walk/run %g/%g, want %g/%g", buffed, look.appearance.Walk, look.appearance.Run, want, caravanHunterRunSpeed)
			}
		}
		return
	}
	t.Fatal("no Hunter in active roster")
}

/*
================
TestPlayerMapReachesPlayersWithTheCaravansOn

From #4524 the AI caravans turned the roster leg off and sent the roster
to GM sessions alone, so no player saw anyone on the world map. Now the
leg stays on, and the caravan tick only records its agents' rows for a
GM's roster.
================
*/
func TestPlayerMapReachesPlayersWithTheCaravansOn(t *testing.T) {
	game, ticker := newCaravanBenchPlane(t)
	game.wirePlayerMap(ticker, true)
	if !ticker.PlayerMap || ticker.PlayerMapAgents == nil || ticker.PlayerMapGM == nil {
		t.Fatalf("with the caravans on the leg is %v, agents wired %v", ticker.PlayerMap, ticker.PlayerMapAgents != nil)
	}
	nowMs := int64(10_000)
	for range caravanWiringWarmupTicks {
		nowMs += 100
		game.caravanAgentsTick(ticker, nowMs)
	}
	if len(game.caravanMapAgents(game.divisionID)) == 0 {
		t.Fatal("the caravan tick recorded no agent rows for a GM's map")
	}
	if rows := game.caravanMapAgents("another-division"); rows != nil {
		t.Fatalf("another division's map got %d agent rows", len(rows))
	}
	off, _ := newCaravanBenchPlane(t)
	offTicker := &simulation.Ticker{}
	off.wirePlayerMap(offTicker, false)
	if offTicker.PlayerMap || offTicker.PlayerMapAgents != nil {
		t.Fatal("the switch off still wired the roster")
	}
}

// --- A hired trader stays hidden while the GM can still locate its escort. ---
func TestCaravanMapExcludesTraders(t *testing.T) {
	rows := appendCaravanMarker(nil, 0, &caravanai.AgentUnit{Role: caravanai.RoleTrader, HiredBy: "owner"})
	rows = appendCaravanMarker(rows, 1, &caravanai.AgentUnit{Role: caravanai.RoleHunter, Name: "Escort"})
	if len(rows) != 1 || !strings.Contains(rows[0].Name, "Escort") {
		t.Fatal(rows)
	}
}
