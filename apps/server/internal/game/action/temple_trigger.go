/*
===========================================================================

temple_trigger.go - the Forgotten World trigger engine's per-layer runtime

The definitions and their pure evaluation live in world/temple/trigger.go.
This file owns one layer's state - the fired set, the per-hive kill
counters and the pending delayed actions - and performs each action
(forgotten-world-triggers-v1188.md claims 3-6 and trigger-load-monster-v1188.md).
A layer's state is created on its first kill or entry and dropped
when the layer closes.

Port-only to v1.150, behind SRO_FORGOTTEN_WORLD_ENTRY.

===========================================================================
*/
package action

import (
	"fmt"
	"sort"
	"sync"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/temple"
)

const templeGateGuide = "Defeat the entire group to open the gate. Enemies left: %d."

/*
================
templeTriggerKey

One layer: a division and the packed instance lease that names it.
================
*/
type templeTriggerKey struct {
	division string
	lease    instance.Lease
}

/*
================
pendingTempleAction

One action waiting for its authored delay. eventUser is the kill's killer
or the entry's character, so a TARGET_PLAYER_EVENT_USER action still names
the same player when it runs.
================
*/
type pendingTempleAction struct {
	dueMs     int64
	action    temple.Action
	eventUser string
}

/*
================
templeTriggerState

One layer's trigger state. fired holds the non-repeat triggers that ran;
counts is the hive kill counter; pending is the delayed action list.
================
*/
type templeTriggerState struct {
	fired   map[uint32]bool
	counts  map[uint32]int
	pending []pendingTempleAction
}

/*
================
templeTriggerBook

The runtime's layer states. The mutex guards only these maps; every action
runs after it is released, so the population lock order never nests behind
it.
================
*/
type templeTriggerBook struct {
	mu     sync.Mutex
	states map[templeTriggerKey]*templeTriggerState
}

/*
================
templeActionRun

One action ready to perform: the layer, the action and the event's user.
================
*/
type templeActionRun struct {
	key       templeTriggerKey
	action    temple.Action
	eventUser string
}

/*
================
templeDelivery

One frame for one character, before it is grouped into a routed batch.
================
*/
type templeDelivery struct {
	characterID int64
	frame       wire.Frame
}

/*
================
triggerTempleKill

The kill hook, beside the Phase 1 pillar hook. Every kill in a Forgotten
World layer is offered to the world's triggers; each one fires when its
condition is true and it has not fired before (unless repeat).
================
*/
func (rt *Runtime) triggerTempleKill(division string, killer *enterworld.Character, target monster.Instance, nowMs int64) {
	if rt.Monsters == nil || killer == nil {
		return
	}
	defs := rt.Monsters.TempleTriggers()
	if defs == nil {
		return
	}
	lease, found := rt.Monsters.ObjectPopulation(division, target.Gid)
	if !found {
		return
	}
	world := int(lease.ID.Definition())
	if len(defs.World(world)) == 0 {
		return
	}
	runs, left := rt.fireTempleTriggers(defs, division, lease, world, temple.KillEvent{
		Codename: target.Ref.Codename, NestID: target.Nest.NestID,
	}, killer.Name, nowMs)
	if left > 0 {
		guide := wire.GuideNotificationFrame(fmt.Sprintf(templeGateGuide, left))
		rt.queueTempleDeliveries(division, rt.templeDeliveries(division, lease, temple.TargetAll, killer.Name, guide))
	}
	for _, run := range runs {
		rt.queueTempleDeliveries(run.key.division, rt.executeTempleAction(run, nowMs))
	}
}

/*
================
triggerTempleEntrance

Every entry of a layer fires its WORLD_ENTRANCE triggers: the 22 entrance
triggers are all repeat, one per world. The entering player's frames are
returned for the entry reply; any other target is queued. The notify
window's 20 s delay is the action's own, so the system line lands now and
its notify copy later from the tick.
================
*/
func (rt *Runtime) triggerTempleEntrance(division string, c *enterworld.Character, lease instance.Lease, nowMs int64) []wire.Frame {
	if rt.Monsters == nil || c == nil {
		return nil
	}
	defs := rt.Monsters.TempleTriggers()
	if defs == nil {
		return nil
	}
	world := int(lease.ID.Definition())
	if len(defs.World(world)) == 0 {
		return nil
	}
	runs, _ := rt.fireTempleTriggers(defs, division, lease, world, temple.KillEvent{}, c.Name, nowMs)
	var immediate []wire.Frame
	var queued []templeDelivery
	for _, run := range runs {
		for _, delivery := range rt.executeTempleAction(run, nowMs) {
			if delivery.characterID == c.ID {
				immediate = append(immediate, delivery.frame)
			} else {
				queued = append(queued, delivery)
			}
		}
	}
	rt.queueTempleDeliveries(division, queued)
	return immediate
}

/*
================
fireTempleTriggers

Evaluates one event and marks the triggers it fires. A delayed action is
kept on the layer's pending list; the rest are returned for immediate
execution. The book lock is released before any action runs.
================
*/
func (rt *Runtime) fireTempleTriggers(defs *temple.Definitions, division string, lease instance.Lease, world int, event temple.KillEvent, eventUser string, nowMs int64) ([]templeActionRun, int) {
	key := templeTriggerKey{division: division, lease: lease}
	rt.templeTriggers.mu.Lock()
	defer rt.templeTriggers.mu.Unlock()
	if rt.templeTriggers.states == nil {
		rt.templeTriggers.states = make(map[templeTriggerKey]*templeTriggerState)
	}
	state := rt.templeTriggers.states[key]
	if state == nil {
		state = &templeTriggerState{fired: make(map[uint32]bool), counts: make(map[uint32]int)}
		rt.templeTriggers.states[key] = state
	}
	var fired []*temple.Trigger
	var left int
	if event.Codename != "" || event.NestID != 0 {
		fired = defs.FireKill(world, event, state.counts)
		left = defs.GateReminder(world, event.NestID, state.counts)
	} else {
		fired = defs.FireEntrance(world)
	}
	var runs []templeActionRun
	for _, trigger := range fired {
		if state.fired[trigger.ID] && !trigger.Repeat {
			continue
		}
		state.fired[trigger.ID] = true
		for _, action := range trigger.Actions {
			if action.DelayMs == 0 {
				runs = append(runs, templeActionRun{key: key, action: action, eventUser: eventUser})
				continue
			}
			state.pending = append(state.pending, pendingTempleAction{
				dueMs: nowMs + action.DelayMs, action: action, eventUser: eventUser,
			})
		}
	}
	return runs, left
}

/*
================
advanceTempleTriggers

The layer's delayed-action tick. Due actions are collected under the book
lock, then run one division at a time under that division's operation lock,
after the expiry pass. The full lease (id and generation) is compared before
an action runs, so a reused layer slot never receives a stale action.
================
*/
func (rt *Runtime) advanceTempleTriggers(nowMs int64) {
	if rt.Monsters == nil || rt.Monsters.TempleTriggers() == nil {
		return
	}
	var runs []templeActionRun
	rt.templeTriggers.mu.Lock()
	for key, state := range rt.templeTriggers.states {
		kept := state.pending[:0]
		for _, pending := range state.pending {
			if pending.dueMs > nowMs {
				kept = append(kept, pending)
				continue
			}
			runs = append(runs, templeActionRun{key: key, action: pending.action, eventUser: pending.eventUser})
		}
		state.pending = kept
	}
	rt.templeTriggers.mu.Unlock()
	if len(runs) == 0 {
		return
	}
	sort.Slice(runs, func(i, j int) bool {
		if runs[i].key.division != runs[j].key.division {
			return runs[i].key.division < runs[j].key.division
		}
		if runs[i].key.lease.ID != runs[j].key.lease.ID {
			return runs[i].key.lease.ID < runs[j].key.lease.ID
		}
		return runs[i].key.lease.Generation < runs[j].key.lease.Generation
	})
	for at := 0; at < len(runs); {
		division := runs[at].key.division
		unlock := rt.lockDivision(division)
		for ; at < len(runs) && runs[at].key.division == division; at++ {
			run := runs[at]
			live, open := rt.Monsters.PopulationLease(division, run.key.lease.ID)
			if !open || live != run.key.lease {
				rt.releaseTempleTriggers(division, run.key.lease)
				continue
			}
			rt.queueTempleDeliveries(division, rt.executeTempleAction(run, nowMs))
		}
		unlock()
	}
}

/*
================
releaseTempleTriggers

Drops one layer's state and its pending actions when the layer closes.
================
*/
func (rt *Runtime) releaseTempleTriggers(division string, lease instance.Lease) {
	rt.templeTriggers.mu.Lock()
	delete(rt.templeTriggers.states, templeTriggerKey{division: division, lease: lease})
	rt.templeTriggers.mu.Unlock()
}

/*
================
executeTempleAction

Performs one action (claims 4-6 and the LOAD_MONSTER parameters,
trigger-load-monster-v1188.md) and returns the frames its targets must
receive.
================
*/
func (rt *Runtime) executeTempleAction(run templeActionRun, nowMs int64) []templeDelivery {
	defs := rt.Monsters.TempleTriggers()
	if defs == nil {
		return nil
	}
	action := run.action
	switch action.Kind {
	case temple.ActionActiveNest:
		rt.Monsters.ActivateNest(run.key.division, run.key.lease, action.Nest)
	case temple.ActionSwitchEventZone:
		zone, known := defs.Zone(action.Zone)
		if !known {
			return nil
		}
		gate, changed := rt.Monsters.SwitchTempleZone(run.key.division, run.key.lease, zone.ID, action.Open)
		if gate.Gid == 0 || !changed {
			return nil
		}
		flag := uint8(0)
		if action.Open {
			flag = 1
		}
		frame := wire.Frame{Opcode: wire.OpEventZoneState,
			Payload: wire.EncodeEventZoneState(gate.Gid, wire.EventZoneKindObject, flag)}
		return rt.templeDeliveries(run.key.division, run.key.lease, temple.TargetAll, run.eventUser, frame)
	case temple.ActionMessageNotifyWindow, temple.ActionMessageSystemWindow:
		window := wire.TriggerNoticeNotifyWindow
		if action.Kind == temple.ActionMessageSystemWindow {
			window = wire.TriggerNoticeSystemWindow
		}
		frame := wire.Frame{Opcode: wire.OpEventNotice, Payload: wire.EncodeGodTriggerNotice(window, action.Text)}
		return rt.templeDeliveries(run.key.division, run.key.lease, action.Target, run.eventUser, frame)
	case temple.ActionLoadMonster:
		// Native rolls the action's chance once, before any target or
		// spawn, so one failed roll visits no player and one passing roll
		// spawns the full count around every anchor
		// (trigger-load-monster-v1188.md).
		if !rt.Monsters.TriggerChanceMillionths(action.ChanceMillionths) {
			return nil
		}
		// The native read: the count as a byte, then the 1..250 clamp.
		count := min(max(int(uint8(action.Count)), templeLoadMonsterMinCount), templeLoadMonsterMaxCount)
		for _, target := range rt.templeTargets(run.key.division, run.key.lease, action.Target, run.eventUser) {
			position := rt.liveSpawn(simulation.WorldKey(run.key.division, target.Name), target, nowMs)
			for spawn := 0; spawn < count; spawn++ {
				// Each monster lands on the trigger action's native ring
				// (SpawnLoadMonster), carrying NUM_INPUT_1 as its rarity:
				// the rarity picks its HP multiplier and tactics list, and
				// decides what a blocked landing does.
				rt.Monsters.SpawnLoadMonster(simulation.QuestMonsterSpawn{
					Division: run.key.division, Population: run.key.lease, Codename: action.Codename,
					Position: position, NowMs: nowMs,
					HasRarity: true, Rarity: action.Rarity, TacticsGrade: action.Rarity,
				})
			}
		}
	}
	return nil
}

/*
================
templeLoadMonsterMinCount, templeLoadMonsterMaxCount

The native LOAD_MONSTER count clamp: NUM_INPUT_2 is read back as a byte
first, so a staged count above 255 wraps to its low byte (256 is 0 and
spawns the floor of 1, 400 is 144), and the byte is then clamped to 1..250
(trigger-load-monster-v1188.md).
================
*/
const (
	templeLoadMonsterMinCount = 1
	templeLoadMonsterMaxCount = 250
)

/*
================
templeTargets

The characters one action names: every resident of the layer, the event's
player, or one random resident. The resident list is the instance lane's
admissions, sorted, so an ALL action delivers in a stable order.
================
*/
func (rt *Runtime) templeTargets(division string, lease instance.Lease, target temple.TargetKind, eventUser string) []*enterworld.Character {
	switch target {
	case temple.TargetEventUser:
		c := rt.findCharacter(division, eventUser)
		if c == nil {
			return nil
		}
		if live, ok := rt.EntryPopulationLease(division, c.Name); !ok || live != lease {
			return nil
		}
		return []*enterworld.Character{c}
	case temple.TargetAll, temple.TargetRandom:
		var characters []*enterworld.Character
		for _, name := range rt.instanceResidentNames(division, lease) {
			if c := rt.findCharacter(division, name); c != nil {
				characters = append(characters, c)
			}
		}
		if target == temple.TargetRandom && len(characters) > 0 {
			return []*enterworld.Character{characters[rt.Monsters.TriggerPick(len(characters))]}
		}
		return characters
	}
	return nil
}

/*
================
templeDeliveries
================
*/
func (rt *Runtime) templeDeliveries(division string, lease instance.Lease, target temple.TargetKind, eventUser string, frame wire.Frame) []templeDelivery {
	characters := rt.templeTargets(division, lease, target, eventUser)
	out := make([]templeDelivery, 0, len(characters))
	for _, c := range characters {
		out = append(out, templeDelivery{characterID: c.ID, frame: frame})
	}
	return out
}

/*
================
queueTempleDeliveries

Groups one action's frames by character and queues one routed batch each.
================
*/
func (rt *Runtime) queueTempleDeliveries(division string, deliveries []templeDelivery) {
	if len(deliveries) == 0 {
		return
	}
	grouped := make(map[int64][]wire.Frame)
	ids := make([]int64, 0, len(deliveries))
	for _, delivery := range deliveries {
		if _, seen := grouped[delivery.characterID]; !seen {
			ids = append(ids, delivery.characterID)
		}
		grouped[delivery.characterID] = append(grouped[delivery.characterID], delivery.frame)
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	batches := make([]simulation.DivisionFrames, 0, len(ids))
	for _, id := range ids {
		batches = append(batches, simulation.DivisionFrames{DivisionID: division, OnlyCharacterID: id, Frames: simFrames(grouped[id])})
	}
	rt.queueMonsterLegFrames(batches)
}
