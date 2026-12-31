/*
===========================================================================

wiring_caravanactors.go - port-only caravan actors on the existing player lane

Actors are transient authority characters: normal equipped appearance,
normal PvP validation and skill damage, and normal transport cargo drops.
They have no login account and never enter the persisted character roster.

===========================================================================
*/
package main

import (
	"fmt"
	"slices"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/simulation"
)

const caravanActorIDBase int64 = 90_000

// caravanMovementSpeedOpcode is the native 0x376f movement-speed update frame.
const caravanMovementSpeedOpcode uint16 = 0x376f

// caravanHunterRunSpeed is an AI Hunter's run speed (+40% over 75, port-only).
const caravanHunterRunSpeed float32 = 105

/*
================
caravanRunSpeed
================
*/
func (game *gameplayPlane) caravanRunSpeed(c *enterworld.Character) float32 {
	var cosCode string
	game.deps.Read(game.divisionID, func() {
		if c.ActiveCOS != nil {
			cosCode = c.ActiveCOS.Codename
		}
	})
	if cosCode != "" {
		if refs, ok := game.deps.Items.(enterworld.CharacterRefSource); ok {
			if ref, found := refs.CharacterRefByCodename(cosCode); found && ref.RunSpeed > 0 {
				return ref.RunSpeed
			}
		}
	}
	// Hunters run at 105 (+40% over 75, port-only, so they swiftly intercept
	// threats and keep up with fast players); everyone else runs at the native
	// speed, which the 50% speed potion raises to 75 while no transport is out.
	if c.Job.Type == domain.JobHunter {
		return caravanHunterRunSpeed
	}
	return simulation.RunSpeed
}

/*
================
caravanAttackSkill
================
*/
func (game *gameplayPlane) caravanAttackSkill(c *enterworld.Character) uint32 {
	code := "SKILL_CH_SWORD_BASE_01"
	weapon := c.MissionInventory[0].Codename
	if strings.Contains(weapon, "_SPEAR_") || strings.Contains(weapon, "_TBLADE_") {
		code = "SKILL_CH_SPEAR_BASE_01"
	}
	if strings.Contains(weapon, "_BOW_") {
		code = "SKILL_CH_BOW_BASE_01"
	}
	if source, ok := game.deps.Skills.(enterworld.SkillCodenameSource); ok {
		if skill, found := source.SkillByCodename(code); found {
			return skill.ID
		}
	}
	return 0
}

/*
================
initCaravanActors
================
*/
func (game *gameplayPlane) initCaravanActors() error {
	registry, ok := game.deps.Characters.(interface {
		RegisterRuntimeCharacters(string, []*domain.Character) error
	})
	if !ok {
		return fmt.Errorf("character authority cannot register caravan actors")
	}
	cap, err := progression.LevelCapFromEnv()
	if err != nil {
		return err
	}
	seed := enterworld.DefaultSkillSeeder(game.deps.Skills)
	for i, unit := range game.caravanAgents.EnsureDivisionRoster(game.divisionID) {
		gender := int64(0)
		modelCode := "CHAR_CH_MAN_MERCHANT"
		if strings.Contains(unit.JobSuitCode, "_F_") {
			gender, modelCode = 1, "CHAR_CH_WOMAN_ADVENTURER"
		}
		model := game.deps.Roster.ModelByCodename(modelCode)
		if model == nil {
			return fmt.Errorf("caravan model %s unavailable", modelCode)
		}
		modelRef, level, strength, intellect := int64(model.RefObjID), cap, int64(20+4*(cap-1)), int64(20+cap-1)
		c := &enterworld.Character{RuntimeOnly: true, ID: caravanActorIDBase + int64(i), Name: unit.Name,
			ModelCodename: modelCode, ModelRef: &modelRef, Gender: &gender, Level: &level, MaxLevel: &level, Strength: &strength, Intellect: &intellect,
			Job: domain.CharacterJob{Type: caravanJob(unit.Role), Grade: 3, Alias: unit.Name}}
		var err error
		c.Skills, err = seed(enterworld.RaceKeyChina, nil)
		if err != nil {
			return err
		}
		if err := game.equipCaravanActor(c, unit); err != nil {
			return err
		}
		if err := game.trainCaravanActor(c); err != nil {
			return err
		}

		if strings.Contains(unit.WeaponCode, "_BOW_") {
			if ref, found := game.deps.Items.ItemRefByCodename("ITEM_ETC_AMMO_ARROW_01"); found {
				c.MissionInventory = append(c.MissionInventory, domain.InventoryRow{Slot: 7, RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: 10000})
			}
		}
		region, x, y, z := int64(unit.RegionID), float64(unit.X), float64(unit.Y), float64(unit.Z)
		c.World = &domain.CharacterWorld{Spawn: &domain.WorldSpawn{RegionID: &region, X: &x, Y: &y, Z: &z}, SpawnSet: true}
		if unit.Role == caravanai.RoleTrader || unit.Role == caravanai.RoleThief {
			var valid bool
			c.RuntimeTransportGID, valid = enterworld.CosObjectIDForCharacter(c)
			if !valid {
				return fmt.Errorf("caravan owner cannot own a transport: %s", c.Name)
			}
			if unit.Role == caravanai.RoleTrader {
				c.ActiveCOS, err = game.items.NewServerActorTransportFor(c, c.RuntimeTransportGID)
				if err != nil {
					return err
				}
			}
		}
		game.caravanActors = append(game.caravanActors, c)
	}
	game.caravanObjects = make(map[uint32]bool, 2*len(game.caravanActors))
	for _, c := range game.caravanActors {
		game.caravanObjects[simulation.PlayerObjectID(c.ID)] = true
		if c.RuntimeTransportGID != 0 {
			game.caravanObjects[c.RuntimeTransportGID] = true
		}
	}
	if err := registry.RegisterRuntimeCharacters(game.divisionID, game.caravanActors); err != nil {
		return err
	}
	for _, c := range game.caravanActors {
		_, hp, _, mp := game.items.GameplayVitals(game.divisionID, c)
		game.caravanAgents.ConfigureVitals(game.divisionID, c.Name, hp, mp, game.caravanAttackSkill(c), game.caravanRunSpeed(c))
		game.caravanAgents.SetCanResurrect(game.divisionID, c.Name, game.caravanRessSkill[c.Name] != 0)
		game.deps.Mutate(c, "caravan actor init", func() { c.CurrentHP, c.CurrentMP = &hp, &mp })
		game.items.BindPetSession(game.divisionID, c, uint64(c.ID))
		if game.items.Monsters != nil {
			if err := game.items.AdmitServerActor(game.divisionID, c.Name); err != nil {
				return err
			}
		}
	}
	game.items.ServerActorHit = func(division, victim, attacker string, damage int, fatal bool, nowMs int64) {
		game.caravanAgents.RecordPlayerStrike(division, victim, attacker, damage, fatal, nowMs)
	}
	return nil
}

/*
================
caravanJob
================
*/
func caravanJob(role caravanai.AgentRole) uint8 {
	switch role {
	case caravanai.RoleTrader:
		return domain.JobTrader
	case caravanai.RoleHunter:
		return domain.JobHunter
	default:
		return domain.JobThief
	}
}

/*
================
caravanPlayer

Where a player stands and how it fares, for the agents that follow or hunt
it. Nothing here reads a plain bag row, so the copy leaves them out.
================
*/
func (game *gameplayPlane) caravanPlayer(division, name string) (caravanai.PlayerPosition, bool) {
	c := game.deps.CharacterByName(division, name)
	if c == nil || c.RuntimeOnly {
		return caravanai.PlayerPosition{}, false
	}
	s, online := game.presence.SessionByName(division, name)
	if !online || !s.WorldReady() {
		return caravanai.PlayerPosition{}, false
	}
	var snapshot *enterworld.Character
	game.deps.Read(division, func() { snapshot = c.SnapshotCast() })
	if domain.CharacterWorldInstance(snapshot) != domain.DefaultWorldInstance {
		return caravanai.PlayerPosition{}, false
	}
	at := game.items.LiveSpawnFor(division, snapshot)
	return caravanai.PlayerPosition{ObservedPlayer: caravanai.ObservedPlayer{Name: name, Shown: enterworld.PartyMemberName(snapshot), JobType: enterworld.DressedJob(snapshot), HPPercent: game.playerHPPercent(snapshot)}, At: caravanai.Waypoint{RegionID: at.RegionID, X: float32(at.X), Y: float32(at.Y), Z: float32(at.Z)}}, true
}

/*
================
caravanViewer

One of the division's sessions for one publication pass: the view and
the pose its world stands at this tick's time (RegionXZ is the live
pose; instance is false for a viewer in another world instance, whose
pose is never read). The roster reads it once per pass instead of once
per actor, which took the viewer's interpolation 40 times a pass.
================
*/
type caravanViewer struct {
	view     *simulation.SessionView
	at       worldgeom.RegionXZ
	instance bool
}

/*
================
caravanViewerSet

The division's views with each viewer's live pose read once, into the
plane's scratch backing: the pass's viewers die with the pass.
================
*/
func (game *gameplayPlane) caravanViewerSet(views []simulation.SessionView, nowMs int64) []caravanViewer {
	viewers := game.caravanViewerScratch[:0]
	for i := range views {
		view := &views[i]
		if view.DivisionID != game.divisionID {
			continue
		}
		entry := caravanViewer{view: view, instance: view.WorldInstance == domain.DefaultWorldInstance}
		if entry.instance {
			pose := view.World.LiveSpawnAt(nowMs)
			entry.at = worldgeom.RegionXZ{RegionID: pose.RegionID, X: pose.X, Z: pose.Z}
		}
		viewers = append(viewers, entry)
	}
	game.caravanViewerScratch = viewers
	game.caravanViewerPosesStale = false
	return viewers
}

/*
================
caravanViewersFresh

The pass's viewers, their live poses read again when an agent acted
since the set was built (publishCaravanAction): a cast can move a
player within the pass, the rule the prey list follows
(caravanPreyCandidates).
================
*/
func (game *gameplayPlane) caravanViewersFresh(views []simulation.SessionView, viewers []caravanViewer, nowMs int64) []caravanViewer {
	if !game.caravanViewerPosesStale {
		return viewers
	}
	return game.caravanViewerSet(views, nowMs)
}

/*
================
publishedGID

Whether a session's published set holds gid. PublishedObjects is the
session's sorted set (transport/session_scene.go), the same order
monsterpublish.go and tick_route.go binary-search it in.
================
*/
func publishedGID(published []uint32, gid uint32) bool {
	_, found := slices.BinarySearch(published, gid)
	return found
}

/*
================
publishCaravanActor
================
*/
func (game *gameplayPlane) publishCaravanActor(ticker *simulation.Ticker, viewers []caravanViewer, previous, unit *caravanai.AgentUnit, c *enterworld.Character, nowMs int64) {
	at := simulation.Spawn{RegionID: unit.RegionID, X: float64(unit.X), Y: float64(unit.Y), Z: float64(unit.Z)}
	if unit.RespawnPending && unit.Role == caravanai.RoleThief {
		if frames := game.items.ServerActorDismissTransport(game.divisionID, c.Name); len(frames) > 0 && game.items.PushDivisionPeerFrames != nil {
			game.items.PushDivisionPeerFrames(game.divisionID, c.Name, frames)
		}
		game.caravanAgents.NoteThiefCargo(game.divisionID, c.Name, false)
	}
	game.items.SyncServerActorTownTick(game.divisionID, c, at, unit.RespawnPending, unit.CargoStacks, unit.CargoStars, string(unit.OriginTown))
	if unit.RespawnPending {
		game.caravanAgents.ActorSynchronized(game.divisionID, c.Name)
	}
	// An agent waiting for hire wears no job suit and carries a guild-row
	// label ("[Hunter for hire]"), so players can tell who is free.
	forHire := unit.AvailableForHire && !unit.RespawnPending
	var look caravanActorLook
	haveLook := false
	if game.caravanLook == nil {
		game.caravanLook = make(map[string]bool)
	}
	lookChanged := game.caravanLook[c.Name] != forHire
	game.caravanLook[c.Name] = forHire
	moveMode := simulation.RunMode
	if unit.Walking {
		moveMode = simulation.WalkMode
	}
	gid := enterworld.ObjectIDForCharacter(c)
	for i := range viewers {
		viewer := viewers[i]
		view := viewer.view
		shown := publishedGID(view.PublishedObjects, gid)
		visible := caravanVisible(viewer, at)
		if !shown && !visible && (c.RuntimeTransportGID == 0 || !publishedGID(view.PublishedObjects, c.RuntimeTransportGID)) {
			continue
		}
		if !haveLook {
			look = game.readCaravanActorLook(c, unit, forHire)
			haveLook = true
		}
		appearance := look.appearance
		moveGID := gid
		if look.hasPet && look.pet.Mounted {
			moveGID = look.pet.GID
		}
		var frames []simulation.Frame
		if (unit.RespawnPending || lookChanged) && shown {
			frames = append(frames, simulation.Frame{Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: gid}).Encode(), ScopeGID: gid})
			shown = false
		}
		key := caravanView{view.SessionID, gid}
		speed := caravanSpeed{appearance.Walk, appearance.Run}
		if game.caravanMotion == nil {
			game.caravanMotion = make(map[caravanView]caravanPublication)
		}
		if visible && !shown {
			game.caravanMotion[key] = caravanPublication{speed: speed}
			frames = game.appendCaravanSpawn(frames, look, gid, at)
		} else if !visible && shown {
			delete(game.caravanMotion, key)
			frames = append(frames, simulation.Frame{Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: gid}).Encode(), ScopeGID: gid})
		}
		snapped := false
		if visible && shown && (moveGID == gid || publishedGID(view.PublishedObjects, moveGID)) {
			pub := game.caravanMotion[key]
			frames, snapped = pub.advance(frames, previous, at, game.caravanChords[c.Name], appearance, moveGID, gid, moveMode, nowMs)
			game.caravanMotion[key] = pub
		}
		if look.hasPet {
			pet := &look.pet
			petShown := publishedGID(view.PublishedObjects, pet.GID)
			if (unit.RespawnPending || snapped) && petShown {
				frames = append(frames, simulation.Frame{Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: pet.GID}).Encode(), ScopeGID: pet.GID})
				petShown = false
			}
			if visible && !petShown {
				frames = game.appendCaravanTransport(frames, look, gid, at, unit, c)
			} else if !visible && petShown {
				frames = append(frames, simulation.Frame{Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: pet.GID}).Encode(), ScopeGID: pet.GID})
			} else if visible && petShown && !pet.Mounted && (lookChanged || caravanPetMoved(previous, unit)) {
				frames = append(frames, simulation.Frame{Opcode: wire.OpObjectSourceCorrection, Payload: (wire.ObjectSourceCorrection{Gid: pet.GID, Position: wire.Position{RegionID: at.RegionID, X: unit.X, Y: unit.Y, Z: unit.Z}}).Encode()})
			}
			if visible && pet.Mounted && (!petShown || !shown || snapped) {
				frames = append(frames, simulation.Frame{Opcode: wire.OpCosRideState, Payload: wire.EncodeCosRideState(gid, true, pet.GID)})
			}
		} else if look.transportGID != 0 && publishedGID(view.PublishedObjects, look.transportGID) {
			frames = append(frames, simulation.Frame{Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: look.transportGID}).Encode(), ScopeGID: look.transportGID})
		}
		if len(frames) > 0 {
			ticker.Push.PushToSession(view.SessionID, frames)
		}
	}
}

/*
================
caravanActorLook

What an agent's publication shows of it, read in one locked pass
(readCaravanActorLook). pet holds the transport's scalar fields only:
its pointers are the live row's and are never followed.
================
*/
type caravanActorLook struct {
	appearance   simulation.PeerAppearance
	alive        bool
	holdType     uint8
	transportGID uint32
	hasPet       bool
	pet          enterworld.CharacterCOS
}

/*
================
caravanTransportSpeeds

Returns the transport's authored WalkSpeed, RunSpeed, and Scale from
CharacterRef so CosSpawnBand2 never publishes the owner's speed-potion run.
================
*/
func (game *gameplayPlane) caravanTransportSpeeds(codename string, fallbackRun float32) (walk, run, scale float32) {
	walk, run, scale = 20, fallbackRun, 100
	if refs, ok := game.deps.Items.(enterworld.CharacterRefSource); ok && codename != "" {
		if ref, found := refs.CharacterRefByCodename(codename); found {
			if ref.WalkSpeed > 0 {
				walk = ref.WalkSpeed
			}
			if ref.RunSpeed > 0 {
				run = ref.RunSpeed
			}
			if ref.Scale > 0 {
				scale = ref.Scale
			}
		}
	}
	return walk, run, scale
}

/*
================
readCaravanActorLook

The fields of a live agent its publication reads, copied under the
division's read lock. It replaces a whole-character snapshot per
agent per pass: the deep clone of inventory, skills and storage
cost 0.4 ms of every tick a player stood in the division to read a
dozen fields (#4587).
================
*/
func (game *gameplayPlane) readCaravanActorLook(c *enterworld.Character, unit *caravanai.AgentUnit, forHire bool) caravanActorLook {
	var look caravanActorLook
	game.deps.Read(game.divisionID, func() {
		look.appearance = simulation.PeerAppearance{RefObjID: uint32(*c.ModelRef), Name: c.Name, JobType: c.Job.Type, JobGrade: c.Job.Grade, Walk: unit.WalkSpeed(), Run: unit.RunSpeed}
		if unit.EscortPace > 0 {
			look.appearance.Run = unit.EscortPace
		}
		if forHire {
			look.appearance.JobType, look.appearance.JobGrade = 0, 0
			look.appearance.GuildName = unit.Role.Title() + " for hire"
		}
		look.appearance.Equipment = caravanActorEquipment(c.MissionInventory, forHire)
		look.alive = enterworld.CharacterAlive(c)
		look.holdType = enterworld.DressedJob(c)
		look.transportGID = c.RuntimeTransportGID
		if c.ActiveCOS != nil {
			look.hasPet, look.pet = true, *c.ActiveCOS
		}
	})
	return look
}

/*
================
caravanActorEquipment

The worn rows an agent shows, in slot order up to the job suit; an
agent for hire shows no suit.
================
*/
func caravanActorEquipment(rows []enterworld.InventoryRow, forHire bool) []wire.PlayerEquipItem {
	var equipment []wire.PlayerEquipItem
	for slot := int64(0); slot <= int64(enterworld.JobSuitSlot); slot++ {
		if forHire && slot == int64(enterworld.JobSuitSlot) {
			continue
		}
		for _, row := range rows {
			if row.Slot == slot {
				equipment = append(equipment, wire.PlayerEquipItem{RefObjID: row.RefObjID, TypeFlags: row.TypeFlags, OptLevel: uint8(row.Plus)})
			}
		}
	}
	return equipment
}

/*
================
publishCaravanAction
================
*/
func (game *gameplayPlane) publishCaravanAction(c *enterworld.Character, result action.OpResult) {
	// The agent acted: a player may have moved or changed, so the
	// pass's prey list and its viewer poses are read again
	// (caravanPreyCandidates, caravanViewersFresh).
	game.caravanPreyStale = true
	game.caravanViewerPosesStale = true
	if len(result.Broadcast) == 0 && len(result.Around) == 0 && len(result.Recipients) == 0 {
		return
	}
	gid := enterworld.ObjectIDForCharacter(c)
	cast := slices.ContainsFunc(result.Broadcast, func(frame wire.Frame) bool {
		return frame.Opcode == wire.OpSkillCastResult && len(frame.Payload) > 2 && frame.Payload[0] == 1
	})
	if cast {
		stopped := false
		for key, pub := range game.caravanMotion {
			if key.gid == gid && pub.mover != 0 {
				game.caravanMotion[key] = caravanPublication{speed: pub.speed}
				stopped = true
			}
		}
		if stopped {
			// The caravan's projected peer path lives outside the native movement segment.
			at := game.items.LiveSpawnFor(game.divisionID, c)
			stop := wire.ObjectSourceCorrection{Gid: gid, Position: wire.Position{
				RegionID: at.RegionID, X: float32(at.X), Y: float32(at.Y), Z: float32(at.Z), Heading: at.Angle,
			}}
			action.BroadcastObservedFrames(game.hub, game.divisionID, 0, gid, []wire.Frame{{Opcode: wire.OpObjectSourceCorrection, Payload: stop.Encode()}})
		}
	}
	action.BroadcastObservedFrames(game.hub, game.divisionID, 0, gid, result.Broadcast)
	for _, around := range result.Around {
		action.BroadcastObservedFrames(game.hub, game.divisionID, 0, around.SourceGID, around.Frames)
	}
	for _, recipient := range result.Recipients {
		for _, session := range game.hub.SessionsInDivision(game.divisionID) {
			peer, _, ok := enterworld.SessionCharacter(game.deps, session)
			if ok && peer.ID == recipient.CharacterID && session.WorldReady() {
				for _, frame := range recipient.Frames {
					_ = session.Send(frame.Opcode, frame.Payload)
				}
			}
		}
	}
}

/*
================
caravanVisible
================
*/
func caravanVisible(viewer caravanViewer, at simulation.Spawn) bool {
	if !viewer.instance {
		return false
	}
	return worldgeom.InterestVisible(worldgeom.RegionXZ{RegionID: at.RegionID, X: at.X, Z: at.Z}, viewer.at)
}
