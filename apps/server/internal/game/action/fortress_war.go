/*
===========================================================================

fortress_war.go - what a fortress world does when its war begins and ends

The reference server's siege tick runs the war's phases on the fortress
world: five seconds after the war begins (timer slot 1, 0x1388 ms) and at
once when it ends (slot 2), its war-phase broadcast
walks the PCs of the world's layer. At the beginning (mode 0) an occupied
fortress keeps its occupying guild, which is sent its fortress row
(the fortress row send); everyone else, and everyone when the
fortress is unoccupied, is teleported to the fortress's town gate
(the fortress teleport position). At the end (mode 2)
only the guilds the fortress keeps after the war stay: its occupying
guild and the unions retained by the fortress.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	fortressPhaseBegin uint8 = 0
	fortressPhaseEnd   uint8 = 2
	// Siege tick slot 1: the beginning's expulsion waits five seconds.
	fortressBeginDelayMs = 5000
)

/*
================
fortressPhase
================
*/
type fortressPhase struct {
	division string
	mode     uint8
	dueMs    int64
	endKeep  map[uint32]map[int64]bool
	// only restricts an end phase to the named fortresses (the boot
	// settle, FortressBootSettle); nil runs every fortress (a war end).
	only map[uint32]bool
}

/*
================
FortressWarChanged

The fortress-war lane's war edge for one division: the fortresses' capture
state begins or settles at once (fortress_capture.go), and the fortress
worlds' phase is scheduled.
================
*/
func (rt *Runtime) FortressWarChanged(division string, nowMs int64, active bool) []simulation.DivisionFrames {
	phase := fortressPhase{division: division, mode: fortressPhaseEnd, dueMs: nowMs}
	var out []simulation.DivisionFrames
	if active {
		phase.mode, phase.dueMs = fortressPhaseBegin, nowMs+fortressBeginDelayMs
		rt.beginFortressWar(division)
	} else {
		phase.endKeep = rt.fortressEndGuilds(division)
		out = rt.finishFortressWar(division, nowMs)
	}
	rt.fortressPhasesMu.Lock()
	rt.fortressPhases = append(rt.fortressPhases, phase)
	rt.fortressPhasesMu.Unlock()
	return out
}

/*
================
advanceFortressPhases
================
*/
func (rt *Runtime) advanceFortressPhases(nowMs int64) {
	rt.Fortresses.Advance(nowMs)
	rt.fortressPhasesMu.Lock()
	var due []fortressPhase
	kept := rt.fortressPhases[:0]
	for _, phase := range rt.fortressPhases {
		if phase.dueMs <= nowMs {
			due = append(due, phase)
		} else {
			kept = append(kept, phase)
		}
	}
	rt.fortressPhases = kept
	rt.fortressPhasesMu.Unlock()
	for _, phase := range due {
		rt.runFortressPhase(phase)
	}
}

/*
================
runFortressPhase

The war-phase broadcast for every fortress world of the division.
================
*/
func (rt *Runtime) runFortressPhase(phase fortressPhase) {
	if rt.Fortresses == nil {
		return
	}
	unlock := rt.lockDivision(phase.division)
	defer unlock()
	for _, definition := range instance.Shipped() {
		fortressID, ok := rt.Fortresses.ForWorld(definition)
		if !ok {
			continue
		}
		if phase.only != nil && !phase.only[fortressID] {
			continue
		}
		record, ok := rt.Fortresses.Get(phase.division, fortressID)
		if !ok {
			continue
		}
		gate, ok := rt.fortressTownGate(record.TownGate)
		if !ok {
			continue
		}
		world := instance.Pack(definition.ID, portalWorldLayer)
		for _, c := range rt.worldResidents(phase.division, world) {
			if phase.mode == fortressPhaseEnd {
				rt.retireFortressBattleRank(phase.division, c, fortressID, phase.dueMs)
			}
			keep := record.GuildID != 0 && c.GuildID != nil && *c.GuildID == record.GuildID
			if phase.mode == fortressPhaseEnd && phase.endKeep != nil {
				keep = c.GuildID != nil && phase.endKeep[fortressID][*c.GuildID]
			}
			if keep {
				if phase.mode == fortressPhaseBegin {
					rt.pushFortressState(phase.division, c.Name, record, record.GuildID)
				}
				continue
			}
			rt.relocateCharacter(phase.division, c, "fortress-war-expel", func() (travelPoint, bool) { return gate, true })
		}
		if phase.mode == fortressPhaseEnd {
			rt.Fortresses.ReleaseBattleRecords(phase.division, fortressID)
		}
	}
}

/*
================
pushFortressState

The fortress state a resident of the holder's side hears when the set
can have changed: the subtype-0 fortress list and the subtype-0x10
registry of the defending side. The registry rides with the list at a
war's beginning and at every capture (fortress_capture.go), because a
client still holding the set from its login would rate the war's
attackers as defenders. Either piece may be unwired in a fixture.
================
*/
func (rt *Runtime) pushFortressState(division string, name string, record fortress.Record, listGuild int64) {
	if rt.FortressList == nil || rt.PushCharacterFrames == nil {
		return
	}
	frames := []wire.Frame{{Opcode: opFortressWarState, Payload: rt.FortressList(listGuild)}}
	if rt.WarGuilds != nil {
		frames = append(frames, wire.Frame{Opcode: opFortressWarState, Payload: rt.WarGuilds(record)})
	}
	rt.PushCharacterFrames(division, name, frames)
}

/*
================
FortressEntryFrames

The login's fortress state: the same per-entry frames a teleport's
re-entry carries, so the two can never drift apart. The retail server
runs one per-entry handler for both, and it sends no fortress's
war-guild registry but the entered one's, in the war only; a login that
sent every fortress's set left the client holding the last one (#5405).
================
*/
func (rt *Runtime) FortressEntryFrames(division string, c *enterworld.Character) []wire.Frame {
	unlock := rt.lockDivision(division)
	defer unlock()
	return rt.fortressEntryFrames(division, c)
}

/*
================
fortressEntryFrames

The fortress state a player starts from on every world entry, with the
division lock held, in the retail server's per-entry order: the
subtype-0 list, the entered fortress world's structure roster, its
holder flags, then, while the war runs, that fortress's holder-side
war-guild registry and the battle score. The client rebuilds its
fortress state from each entry, so a teleport's re-entry carries them
as the login does; without the list the client knows no holder, and the
staff of a fortress world show no rows to the holder's master (#5399).
The retail server's per-entry send writes the one entered fortress's
row in the war only, never the applicant list; outside a fortress
world or a war no registry rides with an entry.
================
*/
func (rt *Runtime) fortressEntryFrames(division string, c *enterworld.Character) []wire.Frame {
	// The few fields read under the door, not a detached record: the
	// re-entry has just built one (#1943).
	var entrant fortressEntrant
	rt.deps.Read(division, func() { entrant = entrantOf(c) })
	var frames []wire.Frame
	if rt.FortressList != nil {
		frames = append(frames, wire.Frame{Opcode: opFortressWarState, Payload: rt.FortressList(entrant.guild)})
	}
	// The holder About rows (#3917) ride with the list at every entry,
	// the moment holder names reach a viewer; a tooltip is read on
	// demand, so the pair rebuilds whole.
	if rt.FortressIntroduces != nil {
		if payload := rt.FortressIntroduces(); payload != nil {
			frames = append(frames, wire.Frame{Opcode: opFortressWarState, Payload: payload})
		}
	}
	frames = append(frames, rt.fortressRosterFramesFor(division, entrant)...)
	frames = append(frames, rt.fortressHolderFramesFor(division, entrant)...)
	frames = append(frames, rt.fortressRegistryFramesFor(division, entrant)...)
	return append(frames, rt.fortressBattleFramesFor(division, entrant)...)
}

/*
================
fortressRegistryFramesFor

The entered fortress's holder-side war-guild registry, in the war only,
with the division lock held.
================
*/
func (rt *Runtime) fortressRegistryFramesFor(division string, entrant fortressEntrant) []wire.Frame {
	if rt.Fortresses == nil || rt.WarGuilds == nil || !rt.Fortresses.WarActive(division) {
		return nil
	}
	id, ok := rt.Fortresses.ForWorld(entrant.world)
	if !ok {
		return nil
	}
	record, ok := rt.Fortresses.Get(division, id)
	if !ok {
		return nil
	}
	return []wire.Frame{{Opcode: opFortressWarState, Payload: rt.WarGuilds(record)}}
}

/*
================
fortressEntrant

What the world-entry fortress frames read of a character: its guild, the
world definition it stands in (zero outside the catalogue) and its id.
================
*/
type fortressEntrant struct {
	guild int64
	world instance.Definition
	id    int64
}

/*
================
entrantOf
================
*/
func entrantOf(c *enterworld.Character) fortressEntrant {
	entrant := fortressEntrant{id: c.ID}
	if c.GuildID != nil {
		entrant.guild = *c.GuildID
	}
	entrant.world, _ = instance.Lookup(instance.ID(domain.CharacterWorldInstance(c)).Definition())
	return entrant
}

/*
================
worldResidents

The characters admitted to a world's layer, in name order.
================
*/
func (rt *Runtime) worldResidents(division string, world instance.ID) []*enterworld.Character {
	var out []*enterworld.Character
	rt.characterAdmissions.Range(func(_, value any) bool {
		admission := value.(populationAdmission)
		if admission.division == division && admission.lease.ID == world {
			if c := rt.findCharacter(division, admission.name); c != nil {
				out = append(out, c)
			}
		}
		return true
	})
	for i := 1; i < len(out); i++ {
		for j := i; j > 0 && out[j].Name < out[j-1].Name; j-- {
			out[j], out[j-1] = out[j-1], out[j]
		}
	}
	return out
}

/*
================
fortressTownGate

The spawn and world of the teleport a fortress's row names as its town
gate (siegefortress.txt column 6, e.g. GATE_CH).
================
*/
func (rt *Runtime) fortressTownGate(code string) (travelPoint, bool) {
	if rt.portals == nil {
		return travelPoint{}, false
	}
	for _, destination := range rt.portals.destinations {
		if destination.code == code {
			return travelPoint{spawn: destination.spawn, world: portalWorld(destination)}, true
		}
	}
	return travelPoint{}, false
}

/*
================
fortressEndGuilds

The reference server builds the holder's side from the registered guilds and their
alliance, plus the holder itself. The war-phase broadcast, mode two, keeps this set before
clearing registrations. An unregistered alliance member is expelled.
================
*/
func (rt *Runtime) fortressEndGuilds(division string) map[uint32]map[int64]bool {
	out := map[uint32]map[int64]bool{}
	if rt.Fortresses == nil {
		return out
	}
	for _, record := range rt.Fortresses.Records(division) {
		holder := record.Holder()
		kept := map[int64]bool{}
		if holder != 0 {
			kept[holder] = true
			for guild := range record.Applicants {
				if rt.fortressDefender(division, record, guild) {
					kept[guild] = true
				}
			}
		}
		out[record.ID] = kept
	}
	return out
}
