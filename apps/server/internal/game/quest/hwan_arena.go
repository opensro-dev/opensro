/*
===========================================================================

hwan_arena.go - the private arenas of the Blue Berserk chains

Port-only, not native. Four quests of each race send the player into an
instance of their own, on the instanced-world framework the Goria and Rahid
programmes use (instance_handlers.go): the Army / Military Test of level 95
and of level 100, and the two soul rituals. Nothing admits anyone else (the
original's enter request names one player), so the layer is opened solo.

The trial (QNO_*_HWAN_1_1 and 2_1). Time is the layer's age. After a 10 s
grace the commander appears on a ring 90 to 100 around the arena centre;
chain 1 sends an archer every 30 s from then on, chain 2 a healer at the start.
At 5 minutes "5 minutes remaining", at 10 minutes the test is passed, ten
seconds later the player goes home. The commander's death passes it at once.
The test fails only when the player is dead or gone (everyone, in the original's
list), then the layer ends after 15 s.

The ritual (QNO_*_HWAN_1_5 and 2_5). The dialog hands out the Shaman's Talisman
and teleports the player in. After 10 s the Old Ghost appears on the ring; at
5 minutes the warning, at 10 the ritual fails. The ghost's death counts only
if its killer was in Berserk at that moment: every resident holding a talisman
trades it for a Soul Fragment, anything else ends the ritual with "failed to
obtain", keeping the talisman for another try. Either way the player goes home
ten seconds after the kill.

Not implemented: the level 100 trial's Annihilation Trap (it holds the commander or the
healer in AI state 0x1f for 10 s). CaptureQuestTrap sees only a codename and a closure that
defeats the monster, and the monster owner has no quest-callable "not acting" hold; see
docs/features/CAP110.md.

The return point is where the quest was entered (the instance transfer's
anchor). The later client's cutscene scripts for the rituals are not ported
(docs/features/CAP110.md).

===========================================================================
*/
package quest

import (
	"fmt"
	"math"
	"strings"
	"sync"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

// hwanEntryPrefix marks the dialogue token of an arena's entry row.
const hwanEntryPrefix = "hwan-arena:"

// Timing, from the quest timer functions (milliseconds of layer age).
const (
	hwanGraceMs       = 10_000
	hwanHalfMs        = 300_000
	hwanArcherEveryMs = 30_000
	hwanHealerEveryMs = 600_000
	hwanPassReturnMs  = 10_000 // inference: the pass leaves the player ten seconds, like the ritual's kill
	hwanFailReturnMs  = 15_000
	hwanKillReturnMs  = 10_000
	hwanLayerLifeMs   = 720_000
	hwanLayerSlackMs  = 60_000
	hwanRingMin       = 90
	hwanRingSpan      = 10
	hwanMonsterLifeMs = hwanLayerLifeMs
	// A return home that was refused is tried again after this long, up to hwanReturnTries times.
	hwanReturnRetryMs = 3_000
	hwanReturnTries   = 5
)

type hwanArenaKind uint8

const (
	hwanTrial hwanArenaKind = iota
	hwanRitual
)

// hwanArena is one of the eight instance definitions.
type hwanArena struct {
	definition instance.DefinitionID
	race       hwanRace
	chain      int
	kind       hwanArenaKind
	// entry is where the player lands, centre where the commander or ghost appears,
	// support where the archers and the healer appear (the same point for the ritual).
	entry, centre, support simulation.Spawn
}

func (a *hwanArena) quest() string {
	if a.kind == hwanTrial {
		return hwanQuest(a.race, a.chain, "1")
	}
	return hwanQuest(a.race, a.chain, "5")
}

// commander is the trial's commander or the ritual's ghost.
func (a *hwanArena) commander() string {
	if a.kind == hwanRitual {
		return fmt.Sprintf("MOB_QT_CH_CHARGHOST_%02d", a.chain)
	}
	return hwanCommander(a.race, a.chain)
}

// helper is the archer (chain 1) or the healer (chain 2) of the trial.
func (a *hwanArena) helper() string {
	if a.chain == 2 {
		return "MOB_QT_" + a.race.tag + "_SOLDIER_02_2"
	}
	return "MOB_QT_" + a.race.tag + "_SOLDIER_01_2"
}

// hwanArenas lists the eight definitions (gameworlddata rows 32 to 39) with the
// start points of the shard's world table and the spawn centres of the quest timers.
var hwanArenas = []hwanArena{
	{36, hwanRaces[0], 1, hwanTrial, sp(22966, 1043, 52, 1087), sp(22966, 893, 52, 1087), sp(22966, 893, 52, 1087)},
	{37, hwanRaces[0], 2, hwanTrial, sp(22966, 1043, 52, 1087), sp(22966, 893, 52, 1087), sp(22966, 893, 52, 1087)},
	{38, hwanRaces[1], 1, hwanTrial, sp(22454, 1195, 91, 653), sp(22454, 1102, 91, 704), sp(22454, 1149, 91, 653)},
	{39, hwanRaces[1], 2, hwanTrial, sp(22454, 1195, 91, 653), sp(22454, 1102, 91, 704), sp(22454, 1149, 91, 653)},
	{32, hwanRaces[0], 1, hwanRitual, sp(25253, 152, 241, 811), sp(25253, 177, 233, 684), sp(25253, 177, 233, 684)},
	{34, hwanRaces[0], 2, hwanRitual, sp(25253, 152, 241, 811), sp(25253, 177, 233, 684), sp(25253, 177, 233, 684)},
	{33, hwanRaces[1], 1, hwanRitual, sp(27728, 1779, 724, 1596), sp(27728, 1752, 693, 1673), sp(27728, 1752, 693, 1673)},
	{35, hwanRaces[1], 2, hwanRitual, sp(27728, 1779, 724, 1596), sp(27728, 1752, 693, 1673), sp(27728, 1752, 693, 1673)},
}

/*
================
HwanTrialRegions

The regions of the two trial arenas (the quests 1_1 and 2_1 of each race): isolated
regions only the later client has, whose floor is a sealed object-nav deck. The rituals
use native regions and are not listed.
================
*/
func HwanTrialRegions() []uint16 {
	seen := map[uint16]bool{}
	var regions []uint16
	for _, arena := range hwanArenas {
		if arena.kind != hwanTrial || seen[arena.entry.RegionID] {
			continue
		}
		seen[arena.entry.RegionID] = true
		regions = append(regions, arena.entry.RegionID)
	}
	return regions
}

/*
================
HwanTrialStands

Where a player lands in each trial arena: a point on every arena's floor.
================
*/
func HwanTrialStands() []simulation.Spawn {
	var stands []simulation.Spawn
	for _, arena := range hwanArenas {
		if arena.kind == hwanTrial {
			stands = append(stands, arena.entry)
		}
	}
	return stands
}

func sp(region uint16, x, y, z float64) simulation.Spawn {
	return simulation.Spawn{RegionID: region, X: x, Y: y, Z: z}
}

/*
================
hwanLayer

One open arena. The single resident is the player who entered.
================
*/
type hwanLayer struct {
	arena    *hwanArena
	division string
	name     string
	lease    instance.Lease
	openedMs int64
	step     int
	eventMs  int64 // layer age at which the current step's timer fires
	nextMs   int64 // layer age of the next archer or healer
	killed   bool
	// killedBerserk is the killer's body state at the kill (the ritual's rule).
	killedBerserk bool
	failed        bool
	ended         bool
	returnTries   int
}

type hwanProgramme struct {
	mu     sync.Mutex
	layers map[instance.ID]*hwanLayer
	leases map[instance.ID]instance.Lease
	opened map[string]instance.ID // by character name
}

func (rt *Runtime) hwanNow() int64 {
	if rt.NowMs == nil {
		return 0
	}
	return rt.NowMs()
}

func hwanArenaFor(definition instance.DefinitionID) *hwanArena {
	for i := range hwanArenas {
		if hwanArenas[i].definition == definition {
			return &hwanArenas[i]
		}
	}
	return nil
}

/*
================
RegisterHwanArenaProgrammes

Subscribes every arena definition to the shared handlers.
================
*/
func (rt *Runtime) RegisterHwanArenaProgrammes() {
	for i := range hwanArenas {
		rt.RegisterInstanceHandler(hwanArenas[i].definition, InstanceHandler{
			Setup: rt.hwanSetup, Enter: rt.hwanEnter, Leave: rt.hwanLeave, Update: rt.hwanUpdate,
		})
	}
}

func (rt *Runtime) hwanLayerFor(event InstanceEvent) *hwanLayer {
	p := &rt.hwan
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.layers == nil {
		p.layers = make(map[instance.ID]*hwanLayer)
	}
	layer := p.layers[event.World]
	if layer == nil {
		arena := hwanArenaFor(event.Definition)
		if arena == nil {
			return nil
		}
		layer = &hwanLayer{arena: arena, division: event.Division, openedMs: rt.hwanNow(), lease: p.leases[event.World]}
		p.layers[event.World] = layer
	}
	return layer
}

func (rt *Runtime) hwanForget(world instance.ID) {
	p := &rt.hwan
	p.mu.Lock()
	defer p.mu.Unlock()
	for name, id := range p.opened {
		if id == world {
			delete(p.opened, name)
		}
	}
	delete(p.layers, world)
	delete(p.leases, world)
}

func (rt *Runtime) hwanSetup(event InstanceEvent) { rt.hwanLayerFor(event) }

func (rt *Runtime) hwanEnter(event InstanceEvent) {
	if layer := rt.hwanLayerFor(event); layer != nil {
		rt.hwan.mu.Lock()
		layer.name = event.Name
		rt.hwan.mu.Unlock()
	}
}

// hwanLeave ends the layer when its resident goes home (or away).
func (rt *Runtime) hwanLeave(event InstanceEvent) {
	rt.hwan.mu.Lock()
	layer := rt.hwan.layers[event.World]
	if layer == nil {
		rt.hwan.mu.Unlock()
		return
	}
	lease := layer.lease
	if lease.ID == 0 {
		lease = rt.hwan.leases[event.World]
	}
	layer.ended = true
	// Port-only, not native: a resident who leaves before the arena ends (a return scroll, a teleport) has failed
	// it, as one who dies does; the quest stays active for another try.
	left := !layer.failed && !layer.killed && layer.step < hwanEndingStep(layer.arena)
	rt.hwan.mu.Unlock()
	if left {
		rt.hwanNotice(layer, hwanFailSymbol(layer.arena))
	}
	rt.hwanForget(event.World)
	if rt.InstanceClose != nil && lease.ID != 0 {
		rt.InstanceClose(lease)
	}
}

// hwanEndingStep is the layer step from which the arena is over (the pass or the fail is decided): 3 for a
// trial, 4 for a ritual.
func hwanEndingStep(arena *hwanArena) int {
	if arena.kind == hwanTrial {
		return 3
	}
	return 4
}

// hwanFailSymbol is the quest's "failed" line: the trial's, or the ritual's failed-to-obtain notice.
func hwanFailSymbol(arena *hwanArena) string {
	switch {
	case arena.kind == hwanRitual:
		return "09"
	case arena.chain == 2:
		return "11"
	}
	return "08"
}

func (rt *Runtime) hwanCharacter(division, name string) *enterworld.Character {
	for _, candidate := range rt.deps.CharactersForDivision(division) {
		if candidate != nil && strings.EqualFold(candidate.Name, name) {
			return candidate
		}
	}
	return nil
}

func (rt *Runtime) hwanPush(name string, frames ...wire.Frame) {
	if rt.PushCharacterFrames != nil && name != "" && len(frames) > 0 {
		rt.PushCharacterFrames(name, frames)
	}
}

func (rt *Runtime) hwanNotice(layer *hwanLayer, step string) {
	rt.hwanPush(layer.name, questNotification(hwanTalk(layer.arena.quest())+step))
}

/*
================
noteHwanKill

A kill reached the quest updater: when it is the commander or the ghost of the
killer's own arena, mark the layer (the credit runs at its next update).
================
*/
func (rt *Runtime) noteHwanKill(c *enterworld.Character, codename string) {
	if c == nil || c.World == nil || c.World.InstanceReturn == nil {
		return
	}
	world := instance.ID(domain.CharacterWorldInstance(c))
	arena := hwanArenaFor(world.Definition())
	if arena == nil || codename != arena.commander() {
		return
	}
	rt.hwan.mu.Lock()
	if layer := rt.hwan.layers[world]; layer != nil && !layer.killed {
		layer.killed = true
		layer.killedBerserk = c.NativeBodyStatus == 1
	}
	rt.hwan.mu.Unlock()
}

/*
================
hwanUpdate

The arena clock, one pass per layer tick, from the layer's age.
================
*/
func (rt *Runtime) hwanUpdate(event InstanceEvent) {
	layer := rt.hwanLayerFor(event)
	if layer == nil {
		return
	}
	rt.hwan.mu.Lock()
	if layer.lease.ID == 0 {
		layer.lease = rt.hwan.leases[event.World]
	}
	ended := layer.ended
	rt.hwan.mu.Unlock()
	if ended || layer.name == "" {
		return
	}
	// Port-only, not native: a resident who left the arena by a return scroll or a teleport sends no leave event
	// (the ordinary relocation reports none), so the layer notices on its tick, fails the fight if it was undecided
	// and closes, which also lets the player enter again.
	if character := rt.hwanCharacter(event.Division, layer.name); character != nil && layer.lease.ID != 0 &&
		instance.ID(domain.CharacterWorldInstance(character)) != layer.lease.ID {
		rt.hwanLeave(event)
		return
	}
	age := rt.hwanNow() - layer.openedMs
	if layer.arena.kind == hwanTrial {
		rt.hwanTrialUpdate(event, layer, age)
	} else {
		rt.hwanRitualUpdate(event, layer, age)
	}
}

// hwanEnd sends the resident home; the leave event closes the layer. It reports false
// while a refused return is still being retried: the layer then stays open, so the
// player is never left standing in a closed arena.
func (rt *Runtime) hwanEnd(event InstanceEvent, layer *hwanLayer) bool {
	rt.hwan.mu.Lock()
	if layer.ended {
		rt.hwan.mu.Unlock()
		return true
	}
	lease := layer.lease
	rt.hwan.mu.Unlock()
	if character := rt.hwanCharacter(event.Division, layer.name); character == nil {
		log.WithFields(log.Fields{"character": layer.name, "quest": layer.arena.quest()}).Warn("hwan arena: the resident is not in the world; closing the arena")
	} else if rt.InstanceReturn != nil {
		if rt.InstanceReturn(character) {
			log.WithFields(log.Fields{"character": layer.name, "quest": layer.arena.quest()}).Info("hwan arena: the resident is back home")
		} else {
			layer.returnTries++
			log.WithFields(log.Fields{"character": layer.name, "quest": layer.arena.quest(), "try": layer.returnTries}).Warn("hwan arena: the return home was refused")
			if layer.returnTries < hwanReturnTries {
				return false
			}
		}
	}
	// A resident who could not be returned (gone, or out of tries) still closes the layer.
	rt.hwan.mu.Lock()
	done := layer.ended
	layer.ended = true
	rt.hwan.mu.Unlock()
	if !done {
		rt.hwanForget(event.World)
		if rt.InstanceClose != nil && lease.ID != 0 {
			rt.InstanceClose(lease)
		}
	}
	return true
}

// hwanRitualPoints are the exact spots a ritual's ghost appears at, by region, in place of the ring around the
// arena's centre. The Exorcist's ritual stands among her house and its trees, where a ghost on the ring could land
// inside an object and not be hit; this spot is the owner's choice (map X 5781, Y 1217: region 25253, x 210, z 650).
var hwanRitualPoints = map[uint16]simulation.Spawn{
	25253: sp(25253, 210, 225.27, 650),
}

// hwanLeashRadius is how far a ritual's player may walk from the spot the ghost appears at (60 map units), the
// arena having no walls in its open region (port-only, not native in this form: the original keeps the player at the
// fight, and this is the port's reading of that).
const hwanLeashRadius = 600

// HwanWalkAllowed is the movement leash of the rituals: false for a pose farther than hwanLeashRadius from the
// ghost's spot, for a character inside a ritual arena. Trials (walled rooms) and everyone else are never held.
func (rt *Runtime) HwanWalkAllowed(c *enterworld.Character, at simulation.Spawn) bool {
	if c == nil || c.World == nil || c.World.InstanceReturn == nil {
		return true
	}
	arena := hwanArenaFor(instance.ID(domain.CharacterWorldInstance(c)).Definition())
	if arena == nil || arena.kind != hwanRitual {
		return true
	}
	centre := arena.centre
	if point, exact := hwanRitualPoints[centre.RegionID]; exact {
		centre = point
	}
	distance := simulation.WorldDistance2D(at, centre)
	return math.IsNaN(distance) || distance <= hwanLeashRadius
}

// hwanSpawn places one arena monster on the ring around a centre of the layer.
func (rt *Runtime) hwanSpawn(event InstanceEvent, layer *hwanLayer, code string, centre simulation.Spawn) {
	rt.hwanSpawnOn(event, layer, code, centre, hwanRingMin, hwanRingSpan)
}

// hwanSpawnOn places one arena monster radiusMin plus up to radiusSpan from a point of the layer (both 0: on it).
func (rt *Runtime) hwanSpawnOn(event InstanceEvent, layer *hwanLayer, code string, centre simulation.Spawn, radiusMin, radiusSpan float64) {
	character := rt.hwanCharacter(event.Division, layer.name)
	if character == nil || rt.SpawnQuestMonster == nil {
		return
	}
	request := simulation.QuestMonsterSpawn{
		Division: event.Division, Population: layer.lease, Codename: code, Position: centre, FixedPosition: true,
		RadiusMin: radiusMin, RadiusSpan: radiusSpan, LifetimeMs: hwanMonsterLifeMs, NowMs: rt.hwanNow(),
		// A monster inside a tree or rock cannot be hit, and the rituals stand among the Exorcist's trees. A trial's
		// whole floor is one closed object, so the test would refuse every point there: its monsters keep the floor.
		AvoidClosedObjects: layer.arena.kind == hwanRitual,
		KeepFloor:          layer.arena.kind == hwanTrial,
	}
	rt.deps.Update(character, "hwan-arena-spawn", func() bool { return rt.SpawnQuestMonster(character, request) })
}

// hwanResidentGone is the fail test: the resident is dead or no longer in the world.
func (rt *Runtime) hwanResidentGone(event InstanceEvent, layer *hwanLayer) bool {
	character := rt.hwanCharacter(event.Division, layer.name)
	return character == nil || !enterworld.CharacterAlive(character)
}

func (rt *Runtime) hwanTrialUpdate(event InstanceEvent, layer *hwanLayer, age int64) {
	arena := layer.arena
	passSymbol, failSymbol, halfSymbol := "09", hwanFailSymbol(arena), "11"
	if arena.chain == 2 {
		passSymbol, halfSymbol = "12", "14"
	}
	rt.hwan.mu.Lock()
	killed := layer.killed
	rt.hwan.mu.Unlock()
	if killed && layer.step < 3 {
		layer.step, layer.eventMs = 3, age
	}
	if layer.step < 3 && !layer.failed && rt.hwanResidentGone(event, layer) {
		layer.failed, layer.step, layer.eventMs = true, 4, age+hwanFailReturnMs
		rt.hwanNotice(layer, failSymbol)
		return
	}
	switch layer.step {
	case 0:
		if age >= hwanGraceMs {
			layer.step = 1
		}
	case 1:
		rt.hwanSpawn(event, layer, arena.commander(), arena.centre)
		layer.eventMs = age + hwanHalfMs
		if arena.chain == 2 {
			rt.hwanSpawn(event, layer, arena.helper(), arena.support)
			layer.nextMs = age + hwanHealerEveryMs
		}
		layer.step = 2
	case 2:
		if arena.chain == 1 && age >= layer.nextMs {
			rt.hwanSpawn(event, layer, arena.helper(), arena.support)
			layer.nextMs = age + hwanArcherEveryMs
		}
		if age >= layer.eventMs {
			rt.hwanNotice(layer, halfSymbol)
			layer.eventMs, layer.step = age+hwanHalfMs, 3
		}
	case 3:
		if age >= layer.eventMs {
			rt.hwanPassTrial(event, layer)
			rt.hwanNotice(layer, passSymbol)
			layer.eventMs, layer.step = age+hwanPassReturnMs, 4
		}
	case 4:
		if age >= layer.eventMs && !rt.hwanEnd(event, layer) {
			layer.eventMs = age + hwanReturnRetryMs
		}
	}
}

// hwanPassTrial credits the commander's kill to a player who survived the clock
// (a kill already counted through the ordinary kill updater is not counted twice).
func (rt *Runtime) hwanPassTrial(event InstanceEvent, layer *hwanLayer) {
	rt.hwan.mu.Lock()
	killed := layer.killed
	rt.hwan.mu.Unlock()
	if killed {
		return
	}
	def, ok := rt.Defs.ByCodename(layer.arena.quest())
	character := rt.hwanCharacter(event.Division, layer.name)
	if !ok || character == nil {
		return
	}
	var frames []wire.Frame
	rt.deps.Update(character, "hwan-trial-pass", func() bool {
		at := activeQuestIndex(character, def.RefID)
		if at < 0 || character.DeletePending {
			return false
		}
		updated, changed := refreshMissions(character, def, character.ActiveQuests[at], layer.arena.commander(), 0)
		if changed {
			frames = missionProgressFrames(def, character.ActiveQuests[at], updated)
			character.ActiveQuests[at] = updated
		}
		return changed
	})
	rt.hwanPush(layer.name, frames...)
}

func (rt *Runtime) hwanRitualUpdate(event InstanceEvent, layer *hwanLayer, age int64) {
	arena := layer.arena
	rt.hwan.mu.Lock()
	killed, berserk := layer.killed, layer.killedBerserk
	rt.hwan.mu.Unlock()
	if killed && layer.step < 4 {
		layer.step, layer.eventMs = 4, age+hwanKillReturnMs
		if berserk {
			rt.hwanGrantFragment(event, layer)
		} else {
			rt.hwanNotice(layer, "09")
		}
		return
	}
	switch layer.step {
	case 0:
		if age >= hwanGraceMs {
			if at, exact := hwanRitualPoints[arena.centre.RegionID]; exact {
				rt.hwanSpawnOn(event, layer, arena.commander(), at, 0, 0)
			} else {
				rt.hwanSpawn(event, layer, arena.commander(), arena.centre)
			}
			layer.eventMs, layer.step = age+hwanHalfMs, 1
		}
	case 1:
		if age >= layer.eventMs {
			rt.hwanNotice(layer, "10")
			layer.eventMs, layer.step = age+hwanHalfMs, 2
		}
	case 2:
		if age >= layer.eventMs {
			rt.hwanNotice(layer, "09")
			layer.eventMs, layer.step = age, 4
		}
	case 4:
		if age >= layer.eventMs && !rt.hwanEnd(event, layer) {
			layer.eventMs = age + hwanReturnRetryMs
		}
	}
}

// hwanGrantFragment trades the resident's talisman for a Soul Fragment.
func (rt *Runtime) hwanGrantFragment(event InstanceEvent, layer *hwanLayer) {
	arena := layer.arena
	character := rt.hwanCharacter(event.Division, layer.name)
	if character == nil || rt.PlanInventory == nil {
		return
	}
	orb, fragment := arena.race.ritualOrb1, hwanSoulFragment
	if arena.chain == 2 {
		orb, fragment = arena.race.orb2, hwanUnderworldFragment
	}
	var frames []wire.Frame
	rt.deps.Update(character, "hwan-ritual-fragment", func() bool {
		if character.DeletePending || captureItemCount(character, orb) == 0 {
			return false
		}
		rows, updates, err := rt.PlanInventory(character,
			[]inventory.ItemAmount{{Codename: orb, Count: 1}}, []inventory.ItemAmount{{Codename: fragment, Count: 1}})
		if err != nil {
			return false
		}
		character.MissionInventory = rows
		objectives, _ := rt.applyInventoryChange(character)
		frames = append(updates, objectives...)
		return true
	})
	rt.hwanPush(layer.name, frames...)
}

/*
================
hwanEntryOption

The guide's (or the General's) entry row, offered while the arena quest runs
and its objective stands unmet.
================
*/
func (rt *Runtime) hwanEntryOption(c *enterworld.Character, def *Definition, npc string) (NpcOption, bool) {
	arena := hwanArenaForQuest(def.Codename)
	if arena == nil || npc != def.StartNpcCodename {
		return NpcOption{}, false
	}
	at := activeQuestIndex(c, def.RefID)
	if at < 0 || objectiveMet(c, def, c.ActiveQuests[at]) {
		return NpcOption{}, false
	}
	talk := hwanTalk(def.Codename)
	row, prompt := talk+"05", talk+"04"
	if arena.kind == hwanRitual {
		row, prompt = talk+"04", talk+"03"
	}
	return NpcOption{Codename: hwanEntryPrefix + def.Codename, TitleSymbol: row, PromptSymbol: prompt, Complete: true}, true
}

// hwanArenaForQuest finds the arena of an arena quest by its codename.
func hwanArenaForQuest(codename string) *hwanArena {
	for i := range hwanArenas {
		if hwanArenas[i].quest() == codename {
			return &hwanArenas[i]
		}
	}
	return nil
}

/*
================
recoverRitualItem

Older saves accepted the ritual without receiving the sight item.
Repair those at the door, using the same grant and refusal as acceptance.
================
*/
func (rt *Runtime) recoverRitualItem(c *enterworld.Character, def *Definition) ([]wire.Frame, error) {
	grants := specAcceptanceGrants(def)
	if len(grants) != 1 || rt.PlanInventory == nil {
		return nil, fmt.Errorf("quest %s: ritual item unavailable", def.Codename)
	}
	var frames []wire.Frame
	var refusal error
	rt.deps.Update(c, "hwan-ritual-orb", func() bool {
		if captureItemCount(c, grants[0].Codename) > 0 {
			return false
		}
		rows, updates, err := rt.PlanInventory(c, nil, grants)
		if err != nil {
			refusal = inventoryRefusal(def, err)
			return false
		}
		c.MissionInventory = rows
		objectives, _ := rt.applyInventoryChange(c)
		frames = append(updates, objectives...)
		return true
	})
	return frames, refusal
}

/*
================
advanceHwanEntry

The confirmed entry row. Refusals carry the quest's own line: a job outfit
(trial and first ritual) or a summoned trade transport (second ritual) stays
outside. Only enter an unfinished ritual with its sight item.
================
*/
func (rt *Runtime) advanceHwanEntry(c *enterworld.Character, token, npc string) (OpResult, error) {
	code := strings.TrimPrefix(token, hwanEntryPrefix)
	def, ok := rt.Defs.ByCodename(code)
	arena := hwanArenaForQuest(code)
	if !ok || arena == nil {
		return OpResult{}, fmt.Errorf("quest %s: unknown arena", code)
	}
	if _, offered := rt.hwanEntryOption(c, def, npc); !offered {
		return OpResult{}, fmt.Errorf("quest %s: no arena entry here", code)
	}
	if rt.InstanceInvite == nil || rt.InstancePartyFacts == nil {
		return OpResult{}, fmt.Errorf("quest %s: instance doors unavailable", code)
	}
	if c.World != nil && c.World.InstanceReturn != nil {
		if instance.ID(domain.CharacterWorldInstance(c)) != instance.ID(domain.DefaultWorldInstance) {
			return OpResult{}, fmt.Errorf("quest %s: already inside an instance", code)
		}
		// Port-only, not native: a return scroll used inside an arena moves the player out through the ordinary
		// relocation, which leaves the instance's return anchor behind. A character standing in the default world with
		// an anchor is not inside anything, and the anchor would refuse every later entry (here and in the invite).
		rt.deps.Update(c, "hwan-arena-stale-anchor", func() bool {
			c.World.InstanceReturn = nil
			return true
		})
	}
	talk := hwanTalk(def.Codename)
	facts := rt.InstancePartyFacts(c)
	switch {
	case arena.kind == hwanTrial && facts.JobSuit:
		return OpResult{}, &dialogueRefusal{fmt.Errorf("quest %s: job outfit", code), hwanTalk(hwanQuest(arena.race, 1, "1")) + "10"}
	case arena.kind == hwanRitual && arena.chain == 1 && facts.JobSuit:
		return OpResult{}, &dialogueRefusal{fmt.Errorf("quest %s: job outfit", code), talk + "11"}
	case arena.kind == hwanRitual && arena.chain == 2 && facts.Transported:
		return OpResult{}, &dialogueRefusal{fmt.Errorf("quest %s: trade transport", code), talk + "11"}
	}
	rt.hwan.mu.Lock()
	_, open := rt.hwan.opened[c.Name]
	rt.hwan.mu.Unlock()
	if open {
		return OpResult{}, fmt.Errorf("quest %s: an arena is already open", code)
	}
	var frames []wire.Frame
	if arena.kind == hwanRitual {
		var err error
		frames, err = rt.recoverRitualItem(c, def)
		if err != nil {
			return OpResult{}, err
		}
	}
	outcome := rt.InstanceInvite(c, InstanceInviteCall{
		Definition: arena.definition, Entry: arena.entry, Solo: true,
		DeadlineMs: rt.hwanNow() + hwanLayerLifeMs + hwanLayerSlackMs,
	})
	if !outcome.Opened || !outcome.LeaderIn {
		return OpResult{Frames: frames}, fmt.Errorf("quest %s: the arena would not open", code)
	}
	rt.hwan.mu.Lock()
	if rt.hwan.leases == nil {
		rt.hwan.leases = make(map[instance.ID]instance.Lease)
	}
	if rt.hwan.opened == nil {
		rt.hwan.opened = make(map[string]instance.ID)
	}
	rt.hwan.leases[outcome.Lease.ID] = outcome.Lease
	rt.hwan.opened[c.Name] = outcome.Lease.ID
	rt.hwan.mu.Unlock()
	return OpResult{Frames: frames}, nil
}
