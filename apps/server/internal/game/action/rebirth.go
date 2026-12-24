/*
===========================================================================

rebirth.go - revival and return-point resolution

===========================================================================
*/

package action

import (
	"math"
	"reflect"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
worldSpawnFromMission
================
*/
func worldSpawnFromMission(spawn simulation.Spawn) *enterworld.WorldSpawn {
	regionID := int64(spawn.RegionID)
	x, y, z := spawn.X, spawn.Y, spawn.Z
	angle := int64(spawn.Angle)
	return &enterworld.WorldSpawn{RegionID: &regionID, X: &x, Y: &y, Z: &z, Angle: &angle}
}

/*
================
recordedPoint

The point a recall or death records (the native recall and death position
saves): the position and the PC's world,
or nothing when that world is not a type-0 world (the RefGameWorld byte
+0x20 test), in which case the previous point stands.
================
*/
func recordedPoint(c *enterworld.Character, spawn simulation.Spawn) (*domain.WorldPoint, bool) {
	definition, ok := enterworld.PermanentWorld(c)
	if !ok {
		return nil, false
	}
	point := &domain.WorldPoint{WorldSpawn: *worldSpawnFromMission(spawn)}
	if uint32(instance.Pack(definition.ID, 1)) != domain.DefaultWorldInstance {
		point.World = uint16(definition.ID)
	}
	return point, true
}

/*
================
missionSpawnFromWorld
================
*/
func missionSpawnFromWorld(spawn *enterworld.WorldSpawn, fallback simulation.Spawn) simulation.Spawn {
	if spawn == nil || spawn.RegionID == nil || *spawn.RegionID <= 0 || *spawn.RegionID > 0xffff {
		return fallback
	}
	result := fallback
	result.RegionID = uint16(*spawn.RegionID)
	if spawn.X != nil {
		result.X = *spawn.X
	}
	if spawn.Y != nil {
		result.Y = *spawn.Y
	}
	if spawn.Z != nil {
		result.Z = *spawn.Z
	}
	if spawn.Angle != nil {
		result.Angle = uint16(*spawn.Angle & 0xffff)
	}
	return simulation.NormalizeSpawnFrame(result)
}

/*
================
europeanModel

Whether the character's model is a European race model. The client's
model codenames split the two races by the CHAR_EU prefix.
================
*/
func europeanModel(character *enterworld.Character) bool {
	return character != nil && strings.HasPrefix(character.ModelCodename, "CHAR_EU")
}

/*
================
defaultRebirthPoint

The starter position a character entered the world at. It is only the
fallback when the catalogue lacks the race town gate; it is never the
return point of a character that can reach that gate.
================
*/
func defaultRebirthPoint(character *enterworld.Character) simulation.Spawn {
	if europeanModel(character) {
		return simulation.EuropeStartProfile()
	}
	return simulation.ChinaStartProfile()
}

// The race main-town gates a character returns to before it appoints one.
// teleportbuilding rows STORE_CH_GATE (RefObj 2094) and STORE_EU_GATE
// (RefObj 19074) name the teleportdata rows GATE_CH (id 1, Jangan, region
// 25000) and GATE_EU (id 25, Constantinople, region 26959), both
// recall-eligible. The spawns themselves come from the loaded catalogue.
const (
	janganTownGateRef         uint32 = 2094
	constantinopleTownGateRef uint32 = 19074
)

/*
================
raceTownGateRef

The gate of the character's race main town: the European Constantinople
gate for a CHAR_EU model and the Chinese Jangan gate otherwise, the same
race split defaultRebirthPoint uses.
================
*/
func raceTownGateRef(character *enterworld.Character) uint32 {
	if europeanModel(character) {
		return constantinopleTownGateRef
	}
	return janganTownGateRef
}

/*
================
recallDestination

The town recall spawn of the teleport whose source object is ref, and the
world it lies in: the same eligibility appointedRebirth applies to an
appointed gate (the recall column set, a real field region).
================
*/
func (rt *Runtime) recallDestination(ref uint32) (travelPoint, bool) {
	if rt.portals == nil || ref == 0 {
		return travelPoint{}, false
	}
	id, ok := rt.portals.sources[ref]
	if !ok {
		return travelPoint{}, false
	}
	destination := rt.portals.destinations[id]
	if !destination.recall || destination.spawn.RegionID == 0 || destination.spawn.RegionID&0x8000 != 0 {
		return travelPoint{}, false
	}
	return travelPoint{spawn: destination.spawn, world: portalWorld(destination)}, true
}

/*
==================
appointedRebirthPoint

Both death and return scrolls resolve the appointed reference through the
current authored catalog (as the research server does). Stored coordinates
are the fallback, so old saves and subsequently removed gates remain usable.
==================
*/
func (rt *Runtime) appointedRebirthPoint(character *enterworld.Character) simulation.Spawn {
	return rt.appointedRebirth("", character).spawn
}

/*
================
appointedRebirth

The appointed town and the world it lies in. The native town-recall position
reads the appointed teleport's spawn coordinates,
which also yields the teleport's GenWorldID. Before the first appointment
that point is the race main-town gate (Jangan or Constantinople), never the
starter position; the stored fallback is a field position. During a
fortress war a PC inside a fortress world revives where that world says
instead (siege vtable +0x90, fortress_revival.go).
================
*/
func (rt *Runtime) appointedRebirth(division string, character *enterworld.Character) travelPoint {
	field := instance.ID(domain.DefaultWorldInstance)
	fallback := defaultRebirthPoint(character)
	if character == nil || character.World == nil {
		return travelPoint{spawn: fallback, world: field}
	}
	if point, ok := rt.fortressRevival(division, character); ok {
		return point
	}
	world := character.World
	if point, ok := rt.recallDestination(world.RebirthGateRefID); ok {
		return point
	}
	// A character that has never appointed a town is registered at its
	// race's main-town gate; only a catalogue without that gate falls back
	// to the starter position. Natively the v1.188 shard's character
	// creation stamps the appointment with the race's default teleport
	// (STORE_EU_GATE for a European, STORE_CH_GATE for a Chinese
	// character) and town recall reads only that id, so this fallback is
	// the stamp's whole effect: point 20 GATE_EU, Constantinople - never
	// Samarkand's GATE_CA (#4490 U8-04; the trail is in ../research).
	if world.RebirthGateRefID == 0 && world.RebirthPoint == nil {
		if point, ok := rt.recallDestination(raceTownGateRef(character)); ok {
			return point
		}
	}
	return travelPoint{spawn: missionSpawnFromWorld(world.RebirthPoint, fallback), world: field}
}

/*
================
SettleDeadExitPlace

The native exit settlement (#4490 U20-10): a character that leaves the
world dead (life state 2), in a type-0 world, has its saved place
rewritten to the appointed town recall position before the record is
released, so the next entry stands in town with the rebirth still to
choose. Only the place moves: the vitals stay dead, the recorded death
point stands, and a living player or a corpse inside an instance world
keeps the place it had. Called from the session-close door (wiring),
never from inside a character transaction of its own.
================
*/
func (rt *Runtime) SettleDeadExitPlace(division string, c *enterworld.Character) {
	if c == nil {
		return
	}
	rt.deps.Update(c, "dead-exit-place", func() bool {
		if c.DeletePending || c.World == nil || enterworld.CharacterAlive(c) {
			return false
		}
		if _, permanent := enterworld.PermanentWorld(c); !permanent {
			return false
		}
		point := rt.appointedRebirth(division, c)
		next := *c.World
		next.Spawn = worldSpawnFromMission(point.spawn)
		c.World = &next
		rt.setCombatPetWorld(c, point.world)
		return true
	})
}

/*
================
missionReentryFrames
================
*/
func missionReentryFrames(packets []enterworld.Packet) []wire.Frame {
	frames := make([]wire.Frame, 0, len(packets))
	for _, packet := range packets {
		payload := make([]byte, len(packet.Payload))
		copy(payload, packet.Payload)
		frames = append(frames, wire.Frame{
			Scope:   packet.Scope,
			Opcode:  packet.NativeOpcode,
			Payload: payload,
		})
	}
	return frames
}

/*
================
sceneEntryFrames

A re-entry's frames in order: the rebuilt scene, the corpses it retired,
the arriving pet and the fortress state. The reset clears the client's
fortress state, so every route that resets a client publishes through here:
the town revival once left it out, and every fortress then read as unheld.
================
*/
func (rt *Runtime) sceneEntryFrames(division string, c *enterworld.Character, packets []enterworld.Packet, corpses []wire.Frame) []wire.Frame {
	frames := append(missionReentryFrames(packets), corpses...)
	frames = append(frames, rt.petArrivalFrames(division, c)...)
	return append(frames, rt.fortressEntryFrames(division, c)...)
}

/*
==================
HandleRebirthPointAppointment

HandleRebirthPointAppointment consumes native 0x720D [selectedNpcGid].
Only a live character's selected, nearby 0x40 NPC/gate can persist its town
return point; success answers the native 0xB20D [1] acknowledgement.
==================
*/
func (rt *Runtime) HandleRebirthPointAppointment(
	divisionID string,
	character *enterworld.Character,
	payload []byte,
) OpResult {
	r := wire.NewReader(payload)
	gid, err := r.U32()
	if err != nil || r.Done() != nil || character == nil {
		return OpResult{}
	}

	unlock := rt.lockDivision(divisionID)
	defer unlock()
	selected, selectedOK := rt.Selected.Get(divisionID, character.Name)
	npc, npcOK := rt.npcForCurrentViewer(divisionID, character, gid)
	if !selectedOK || selected != gid || !npcOK ||
		npc.TalkFlags&simulation.NpcTalkFlagRecallPoint == 0 || npc.RebirthPoint.RegionID == 0 {
		return OpResult{}
	}
	if npc.AuthoredSpawn {
		live := rt.liveSpawn(simulation.WorldKey(divisionID, character.Name), character, rt.Now().UnixMilli())
		distance := math.Hypot(simulation.WorldDistance2D(live, npc.Spawn), live.Y-npc.Spawn.Y)
		limit := 300.0
		if npc.Teleport != nil {
			limit = 800
		}
		if math.IsNaN(distance) || math.IsInf(distance, 0) || distance > limit {
			return OpResult{}
		}
	}
	if !rt.deps.Update(character, "rebirth-point-appoint", func() bool {
		if character.DeletePending || !enterworld.CharacterAlive(character) || character.NativeTeleportMode != 0 {
			return false
		}
		next := enterworld.CharacterWorld{}
		if character.World != nil {
			next = *character.World
		}
		next.RebirthPoint = worldSpawnFromMission(npc.RebirthPoint)
		next.RebirthGateRefID = npc.RefObjID
		character.World = &next
		return true
	}) {
		return OpResult{}
	}
	return OpResult{Frames: []wire.Frame{{
		Opcode: wire.OpRebirthPointAppointResult, Payload: []byte{1},
	}}}
}

// siegeRebirthRefusalMs is the +0x1CD4 > 0xA5 window: the 180 ticks
// the native player death stamps, read down to 165 - the first 15
// ticks of the siege corpse clock, at one second a tick
// (domain.SiegeDeathAtMs).
const siegeRebirthRefusalMs = 15 * 1000

/*
================
inSiegeWorld

The native siege-world slot's answer for the character's world:
a fortress siege world.
================
*/
func inSiegeWorld(c *enterworld.Character) bool {
	world, found := enterworld.WorldDefinition(c)
	return found && world.Siege()
}

/*
================
siegeRebirthRefused

The native rebirth request before its death-kind check: while a siege war
is active, the corpse lies in a
siege world (the siege-world slot answers nonzero), and
its corpse clock (+0x1CD4, stamped 180 at the death) still
reads above 165, the handler returns without reviving - whatever the
death kind or the player's choice. The port's clock is the elapsed
time since SiegeDeathAtMs; Fortresses.WarActive is the war mirror and
Definition.Siege is slot 31's answer, the same pair worldPlayerEnemy
consults.
================
*/
func (rt *Runtime) siegeRebirthRefused(divisionID string, c *enterworld.Character) bool {
	if c == nil || c.SiegeDeathAtMs == 0 || rt.Fortresses == nil || !rt.Fortresses.WarActive(divisionID) {
		return false
	}
	if !inSiegeWorld(c) {
		return false
	}
	return rt.Now().UnixMilli()-c.SiegeDeathAtMs < siegeRebirthRefusalMs
}

/*
==================
HandleLocalRebirth

HandleLocalRebirth owns native 0x32DC self-rebirth. Choice 1 restores at
the persisted town point (or race start before one is appointed); choice 2
is the retail level<=10 present-position concession, adding one HP and forty
percent of the keeper maxima while retaining existing MP. World, HP and MP commit
before publication. A town rebirth changes residency and therefore owns a
reset/re-entry corpus; a present-position rebirth stays in the resident scene
and publishes only correction, vitals, and LIFE-alive. Peers receive the
correction and LIFE-alive pair in either case.
==================
*/
func (rt *Runtime) HandleLocalRebirth(
	divisionID string,
	character *enterworld.Character,
	payload []byte,
) OpResult {
	choice, err := wire.DecodeLocalRebirthRequest(payload)
	if err != nil || character == nil {
		return OpResult{}
	}

	unlock := rt.lockDivision(divisionID)
	defer unlock()
	// Port-only: an arena world consumes the request and queues the
	// fighter's revival (battlearena_revival.go).
	if result, consumed := rt.flagWarRebirthRequest(divisionID, character); consumed {
		return result
	}
	if result, consumed := rt.battleArenaRebirthRequest(divisionID, character); consumed {
		return result
	}
	if result, consumed := rt.pvpDuelRebirthRequest(character); consumed {
		return result
	}
	return rt.handleRebirthInDoor(divisionID, character, choice, false)
}

/*
================
prepareLocalRebirth

The detached half of HandleLocalRebirth for the hub's prepared path
(#2143): plan the revival and, for a same-world town revival, build
its re-entry corpus before the publication gate is taken. The corpus
build (PrepareReentry: the destination projection and its encode) is
the expensive half of the operation and reads only snapshots, so the
gate is left to the commit and the sends.

Only that one shape prepares. A camp revival and a cross-world town
revival decline: their membership must move before the corpus can be
built against the destination world's population lease, so the hub
runs the gated operation whole. A refusal the plan already settled
(a live or moving corpse, a fresh siege corpse) publishes as-is.

The publish half re-checks the two world-shape facts that can change
while the gate is taken - a siege that began, a camp that started -
and runs the gated operation whole if either moved; the commit's own
stale check refuses any quieter mutation, exactly as it does today.
================
*/
func (rt *Runtime) prepareLocalRebirth(divisionID string, character *enterworld.Character, payload []byte) (func() OpResult, bool) {
	choice, err := wire.DecodeLocalRebirthRequest(payload)
	if err != nil || character == nil {
		return nil, false
	}
	unlock := rt.lockDivision(divisionID)
	if wait, consumed := rt.flagWarRebirthRequest(divisionID, character); consumed {
		unlock()
		return func() OpResult { return wait }, true
	}
	if arena, consumed := rt.battleArenaRebirthRequest(divisionID, character); consumed {
		unlock()
		return func() OpResult { return arena }, true
	}
	if duel, consumed := rt.pvpDuelRebirthRequest(character); consumed {
		unlock()
		return func() OpResult { return duel }, true
	}
	plan, result, ready := rt.planRebirth(divisionID, character, choice, false)
	unlock()
	if !ready {
		return func() OpResult { return result }, true
	}
	if plan.choice != wire.RebirthAtSpecifiedPoint || plan.preparedDeferred {
		return nil, false
	}
	return func() OpResult {
		if rt.siegeRebirthRefused(divisionID, plan.before) {
			return OpResult{}
		}
		if rt.residentCampMatch(divisionID, plan.before) != nil {
			return rt.HandleLocalRebirth(divisionID, character, payload)
		}
		unlock := rt.lockDivision(divisionID)
		defer unlock()
		return rt.commitRebirth(divisionID, character, plan)
	}, true
}

/*
=================
handleRebirthInDoor

The settled corpse's revival, with the caller holding the division
door. forceTown is the corpse clock's expiry (advanceSiegeCorpses):
the native player tick sends the run-out corpse to town directly
(through the town teleport), so a death that would revive where
it fell still goes to town and the choice must already name the town
point. Every other caller takes the player's own choice.
=================
*/
func (rt *Runtime) handleRebirthInDoor(
	divisionID string,
	character *enterworld.Character,
	choice byte,
	forceTown bool,
) OpResult {
	plan, result, ready := rt.planRebirth(divisionID, character, choice, forceTown)
	if !ready {
		return result
	}
	return rt.commitRebirth(divisionID, character, plan)
}

/*
================
rebirthPlan

A revival whose detached half is done: the settled corpse and
character snapshots, the resolved destination and candidate, and -
for a same-world town revival - the built re-entry corpus.
commitRebirth owns everything that mutates. The corpus is built here
only when the destination world is the resident one; a cross-world
or camp revival defers it (preparedDeferred), because that build
reads the destination world's population lease and the membership
must move first.
================
*/
type rebirthPlan struct {
	before           *enterworld.Character
	corpse           simulation.WorldState
	worldKey         string
	camp             campMatch
	arrival          travelPoint
	choice           byte
	candidate        *enterworld.Character
	destination      simulation.Spawn
	restoredHP       int64
	restoredMP       int64
	prepared         enterworld.PreparedReentry
	preparedDeferred bool
	currentWorld     instance.ID
	arrivalWorld     instance.ID
}

// beginnerRebirthMaxLevel is the highest level reached up to which the
// death dialog's rise-where-you-fell choice still revives in place.
const beginnerRebirthMaxLevel = 10

/*
================
planRebirth

The detached half of handleRebirthInDoor: settle the corpse, resolve
the destination, and prepare the complete destination projection
while still dead. No durable revival may depend on a later fallible
packet build or correction fallback. Ready is false when the
returned result is already the operation's refusal.
================
*/
func (rt *Runtime) planRebirth(
	divisionID string,
	character *enterworld.Character,
	choice byte,
	forceTown bool,
) (*rebirthPlan, OpResult, bool) {
	var before *enterworld.Character
	var corpse simulation.WorldState
	worldKey := simulation.WorldKey(divisionID, character.Name)
	rt.deps.Read(divisionID, func() {
		before = character.Snapshot()
		corpse = rt.Worlds.Snapshot(worldKey, func() simulation.WorldState { return simulation.SeedWorldState(character) })
	})
	// Port-only: the arena owns its delayed return; native rebirth must not race it.
	if rt.sookRun(divisionID, before) != nil {
		return nil, OpResult{DiagnosticRefusal: "sook-arena-auto-return"}, false
	}
	if before.DeletePending || enterworld.CharacterAlive(before) || corpse.MoveSegment != nil {
		return nil, OpResult{DiagnosticRefusal: "rebirth-requires-settled-corpse"}, false
	}
	// The native rebirth request ahead of the kind check: a fresh siege
	// corpse in an active siege world is refused outright (below).
	if rt.siegeRebirthRefused(divisionID, before) {
		return nil, OpResult{}, false
	}
	// Natively a team death (free-battle capes, arena) revives where
	// it fell at any level, whatever the choice; otherwise the present point
	// is a beginner's (highest level reached 10 or below - the native
	// handler reads the record's level watermark, not the current level).
	// The shard may set the town rule for team deaths too (teamdeath.go).
	var camp campMatch
	var arrival travelPoint
	matchRebirth := false
	if !forceTown {
		if match := rt.residentCampMatch(divisionID, before); match != nil {
			matchRebirth = true
			choice = wire.RebirthAtSpecifiedPoint
			if !rt.instanceWorldRetiring(divisionID, match.campLease()) {
				if point, ok := match.campRebirthPoint(before.ID, rt.Now().UnixMilli()); ok {
					arrival, camp = point, match
				}
			}
		}
	}
	// The finished match returns to town; a team-death or beginner choice
	// must not revive inside a layer whose evacuation is already underway.
	// Port-only, custom: a ranked duel stands its own fallen up where they
	// fell at any level (pvpduel_match.go pvpDuelRestore).
	inPlace := !matchRebirth && (rt.revivesInPlace(before.DeathKind) || rt.pvpDuelHolds(before))
	if inPlace && !forceTown {
		choice = wire.RebirthAtPresentPoint
	}
	if choice == wire.RebirthAtPresentPoint && !inPlace && highestLevelReached(before) > beginnerRebirthMaxLevel {
		return nil, OpResult{}, false
	}
	destination := corpse.Spawn
	candidate := before.Snapshot()
	var restoredHP, restoredMP int64
	if choice == wire.RebirthAtPresentPoint {
		restoredHP, restoredMP = rt.presentRebirthVitals(divisionID, candidate)
	} else {
		restoredHP, restoredMP, _, _ = rt.playerKeeperVitals(divisionID, candidate)
	}
	candidate.CurrentHP, candidate.CurrentMP = &restoredHP, &restoredMP
	currentWorld := instance.ID(domain.CharacterWorldInstance(before))
	plan := &rebirthPlan{
		before: before, corpse: corpse, worldKey: worldKey, camp: camp,
		arrival: arrival, choice: choice, candidate: candidate,
		destination: destination, restoredHP: restoredHP, restoredMP: restoredMP,
		currentWorld: currentWorld, arrivalWorld: currentWorld,
	}
	if choice == wire.RebirthAtSpecifiedPoint {
		if camp == nil {
			arrival = rt.appointedRebirth(divisionID, before)
			plan.arrival = arrival
		}
		destination = arrival.spawn
		preview := corpse
		preview.Spawn = destination
		writeBackWorld(candidate, preview)
		rt.setCombatPetWorld(candidate, arrival.world)
		plan.destination = destination
		// Sessionless CTF bots return to their assigned camp like players,
		// but have no local client to rebuild or resolve a new spawn for.
		if _, ctf := camp.(*flagWarMatch); ctf && before.RuntimeOnly && arrival.world == currentWorld {
			return plan, OpResult{}, true
		}
		// Re-entry is built against the destination world's membership.
		// A same-world revival already holds it, so its corpus can be
		// built detached here; anything else defers the build to the
		// commit, after the membership move.
		if camp == nil && arrival.world == currentWorld {
			prepared, ok := rt.deps.PrepareReentry(divisionID, candidate)
			if !ok || len(prepared.Packets) == 0 || prepared.Packets[0].NativeOpcode != enterworld.OpcodeResetClient {
				return nil, OpResult{DiagnosticRefusal: "rebirth-entry-preparation-failed"}, false
			}
			plan.prepared = prepared
			plan.destination = prepared.Spawn
		} else {
			plan.preparedDeferred = true
		}
	}
	return plan, OpResult{}, true
}

/*
================
commitRebirth

The mutating half of handleRebirthInDoor, with the caller holding
the division door: membership and companion relocation, a deferred
corpus build when the plan could not build it detached, then the
store commit and the publication assembly. Anything that fails
before the commit restores the relocation and the membership,
exactly as the whole operation did when it ran in one piece.
================
*/
func (rt *Runtime) commitRebirth(divisionID string, character *enterworld.Character, plan *rebirthPlan) OpResult {
	before := plan.before
	corpse := plan.corpse
	camp := plan.camp
	arrival := plan.arrival
	choice := plan.choice
	currentWorld := plan.currentWorld
	arrivalWorld := plan.arrivalWorld
	destination := plan.destination
	restoredHP, restoredMP := plan.restoredHP, plan.restoredMP
	prepared := plan.prepared
	worldKey := plan.worldKey

	var previousPets map[petOwnerKey]petSession
	var membership populationAdmission
	committed := false
	defer func() {
		if !committed {
			rt.restoreCompanionRelocation(previousPets)
			if arrivalWorld != currentWorld {
				rt.restorePopulationSession(membership)
			}
		}
	}()
	if choice == wire.RebirthAtSpecifiedPoint {
		// Re-entry is built against the destination world's membership.
		var moved bool
		if membership, moved = rt.moveWorldMembership(divisionID, before, currentWorld, arrival.world); !moved {
			return OpResult{DiagnosticRefusal: "rebirth-world-unavailable"}
		}
		arrivalWorld = arrival.world
		// The pet travels to the appointed spawn, as it did before the
		// split: the prepared spawn below is the player's resolved stand
		// (terrain-lifted or rescued), not the pet's relocation centre.
		// A parked transport stays where it was parked
		// (relocateRevivingPets), unless the revive leaves its world.
		if arrival.world == currentWorld {
			previousPets = rt.relocateRevivingPets(divisionID, character, arrival.spawn)
		} else {
			previousPets = rt.relocateReturningPet(divisionID, character, arrival.spawn)
		}
		if plan.preparedDeferred {
			var ok bool
			prepared, ok = rt.deps.PrepareReentry(divisionID, plan.candidate)
			if !ok || len(prepared.Packets) == 0 || prepared.Packets[0].NativeOpcode != enterworld.OpcodeResetClient {
				return OpResult{DiagnosticRefusal: "rebirth-entry-preparation-failed"}
			}
			destination = prepared.Spawn
		}
	}
	var untouchable []wire.Frame
	accepted := rt.deps.Update(character, "local-rebirth", func() bool {
		current := rt.Worlds.Snapshot(worldKey, func() simulation.WorldState { return simulation.SeedWorldState(character) })
		// Packet preparation occurs outside the store door. Refuse stale input;
		// never roll back over a concurrent character mutation.
		if !reflect.DeepEqual(character.Snapshot(), before) || !reflect.DeepEqual(current, corpse) {
			return false
		}
		if camp != nil {
			point, ok := camp.campRebirthPoint(before.ID, rt.Now().UnixMilli())
			if !ok || point != arrival || rt.residentCampMatch(divisionID, before) != camp ||
				rt.instanceWorldRetiring(divisionID, camp.campLease()) {
				return false
			}
		}
		state := rt.Worlds.Update(worldKey, func() simulation.WorldState { return corpse }, func(world *simulation.WorldState) {
			world.Spawn = destination
			world.MoveSegment = nil
			world.LifeRevision++
			world.Sitting = false
			world.PostureTransitionUntilMs = 0
			world.SpawnSet = true
			world.MovementSourceSeeded = true
		})
		writeBackWorld(character, state)
		rt.notePlacement(character, "rebirth")
		character.World.MoveSegment = nil
		rt.setCombatPetWorld(character, arrivalWorld)
		character.CurrentHP, character.CurrentMP = &restoredHP, &restoredMP
		character.LastExpLoss = 0 // cleared by the native town teleport
		character.DeathKind = 0   // cleared by the native town teleport
		// The re-entry presents any waiting inventory expansion; the record
		// adopts the capacity those packets carry (zero for a present-point
		// rebirth, which builds no entry), and the inventory-pages floor
		// they present with it (zero native).
		character.AdoptInventorySize(prepared.InventorySize)
		character.RaiseInventoryFloor(prepared.InventoryBase)
		untouchable = rt.grantReviveUntouchable(divisionID, character, rt.Now().UnixMilli())
		return true
	})
	if !accepted {
		return OpResult{}
	}
	committed = true
	rt.bindResidentRegion(worldKey, rt.Now().UnixMilli())
	rt.ClearCombatIntent(divisionID, character.Name)

	gid := enterworld.ObjectIDForCharacter(character)
	correction, vitals, life := rebirthFrames(gid, destination, enterworld.BuildVitalsRefreshPayload(character))
	// The town teleport head runs before either arm of the routine: a
	// present-point rebirth settles hostility and clears abnormal
	// states exactly as an appointed-point arrival does.
	headActor, headPublic := rt.applyTownTeleportHead(divisionID, character)
	if _, ctf := camp.(*flagWarMatch); ctf && before.RuntimeOnly {
		return OpResult{Broadcast: append(append([]wire.Frame{correction, life}, untouchable...), headPublic...)}
	}
	if choice == wire.RebirthAtPresentPoint {
		return OpResult{
			Frames:    append(append([]wire.Frame{correction, vitals, life}, untouchable...), append(headActor, headPublic...)...),
			Broadcast: append([]wire.Frame{correction, life}, untouchable...),
		}
	}
	rt.retireReturnForReentry(divisionID, character)
	corpses, corpseDespawns := rt.retireCompanionCorpses(divisionID, character)
	frames := rt.sceneEntryFrames(divisionID, character, prepared.Packets, corpses)
	frames = append(frames, headActor...)
	frames = append(frames, headPublic...)
	// Re-entry reconstructs the client actor. A retained runtime body status
	// must be replayed after construction; rebirth does not blanket-clear it.
	if _, _, bodyStatus := rt.characterLifeState(divisionID, character); bodyStatus != 0 {
		frames = append(frames, bodyStatusFrame(gid, bodyStatus))
	}
	frames = append(frames, life)
	if rt.TransportReviveRecovery && arrivalWorld == currentWorld && rt.isParkedTransport(character.ActiveCOS) && character.ActiveCOS.CurrentHP > 0 {
		if at, ok := rt.companionOwnPose(divisionID, character, character.ActiveCOS, rt.Now().UnixMilli()); ok && !transportInTetherRange(at, destination) {
			frames = append(frames, talkNoticeFrame(separatedTransportNotice))
		}
	}
	if camp != nil {
		frames = append(frames, camp.campSceneFrames(rt, character.ID, rt.Now().UnixMilli())...)
	}
	return OpResult{
		Frames:    frames,
		Broadcast: append(append([]wire.Frame{correction, life}, untouchable...), corpseDespawns...),
	}
}

/*
==================
rebirthFrames

The publication of a revival: the correction that seats the actor at
destination, the vitals it came back with, then LIFE-alive. The vitals
precede LIFE (lifePublicationTransaction owns that order).
==================
*/
func rebirthFrames(gid uint32, destination simulation.Spawn, vitalsPayload []byte) (correction, vitals, life wire.Frame) {
	correction = wire.Frame{
		Opcode: wire.OpObjectSourceCorrection,
		Payload: wire.ObjectSourceCorrection{
			Gid: gid,
			Position: wire.Position{
				RegionID: destination.RegionID, X: float32(destination.X), Y: float32(destination.Y),
				Z: float32(destination.Z), Heading: destination.Angle,
			},
		}.Encode(),
	}
	vitals = wire.Frame{Opcode: enterworld.OpcodeVitalsUpdate, Payload: vitalsPayload}
	publication := beginRebirthLifePublication(gid)
	publication.publishRebirthVitals()
	restored := publication.publishLifeRestored()
	life = wire.Frame{Opcode: restored.opcode, Payload: restored.payload}
	return correction, vitals, life
}
