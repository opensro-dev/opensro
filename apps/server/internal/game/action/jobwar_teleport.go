/*
===========================================================================

jobwar_teleport.go - the world map sign's teleport onto the Behemoth

Port-only, not native (SRO_JOB_WAR, off by default; jobwar.go). The
client's world map shows the walking Behemoth (0x3FD6) and, once the
player confirms, sends OpJobWarTeleport: a hunter or a thief in the
open world is moved onto the Behemoth. Port of the POC's caravan
teleport (RegisterCaravanEventTeleport / CaravanEventJobTeleport),
with traders refused (D8: they take no part in the event).

===========================================================================
*/

package action

import (
	"fmt"
	"sync"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/jobwar"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

// OpJobWarTeleport is the port-only C->S request (empty body) the
// world map's Behemoth sign sends once the player confirms: teleport me
// onto the Behemoth.
const OpJobWarTeleport uint16 = 0x7FC8

// jobWarMsPerSecond turns the cooldown's milliseconds into the seconds
// a refusal names (rounded up).
const jobWarMsPerSecond = 1000

/*
================
jobWarTeleports

The players' teleport cooldowns, by character name: the end of each
player's cooldown in ms (the runtime clock). Owned by the handler
RegisterJobWarTeleport installs.
================
*/
type jobWarTeleports struct {
	mu         sync.Mutex
	until      map[string]int64
	cooldownMs int64
}

/*
================
RegisterJobWarTeleport

Wires OpJobWarTeleport through the runtime's request path (the
publication gate and the scene-loading refusal every player request
takes). where is the Behemoth's position, false while none walks;
cooldownMs spaces one player's teleports. A refusal is told in the
notice banner.
================
*/
func (rt *Runtime) RegisterJobWarTeleport(hub *transport.Hub, where func() (simulation.Spawn, bool), cooldownMs int64) {
	gate := &jobWarTeleports{until: map[string]int64{}, cooldownMs: cooldownMs}
	hub.Handle(OpJobWarTeleport, rt.hubHandler(hub, func(division string, c *enterworld.Character, _ []byte) OpResult {
		refusal := "The caravan is not on the road."
		if at, ok := where(); ok {
			refusal = rt.JobWarTeleport(division, c, at, gate)
		}
		simulation.JobWarLog.WithFields(log.Fields{"player": c.Name, "refusal": refusal}).Info("jobwar: map teleport")
		if refusal == "" {
			return OpResult{}
		}
		return OpResult{Frames: []wire.Frame{{Opcode: chat.OpChatBroadcast, Payload: chat.EncodeChatNotice(refusal)}}}
	}))
}

/*
================
JobWarTeleport

The world map's Behemoth sign: a hunter or a thief (traders and
undressed players are refused, D8) standing in the open world is
teleported onto the Behemoth. The mover must be alive with no summoned
COS (jobWarTeleportMovable); a dungeon, an arena or a fortress war is
never left this way, and gate's cooldown spaces one
player's teleports (nil: none). Returns the refusal shown to the
player, "" once moved.
================
*/
func (rt *Runtime) JobWarTeleport(division string, c *enterworld.Character, to simulation.Spawn, gate *jobWarTeleports) string {
	if rt == nil || rt.deps == nil || c == nil {
		return "The caravan teleport is not available."
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	if jobWarRole(c) == jobwar.RoleNone {
		return "Only a hunter or a thief can join the caravan."
	}
	if domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance {
		return "Leave this place before joining the caravan."
	}
	if !jobWarTeleportMovable(c) {
		return "Dismiss your transport or pet before joining the caravan."
	}
	now := rt.Now().UnixMilli()
	if gate != nil {
		gate.mu.Lock()
		until := gate.until[c.Name]
		gate.mu.Unlock()
		if now < until {
			return fmt.Sprintf("You can join the caravan again in %d s.", (until-now+jobWarMsPerSecond-1)/jobWarMsPerSecond)
		}
	}
	moved := rt.relocateCharacter(division, c, "jobwar-teleport", func() (travelPoint, bool) {
		return travelPoint{spawn: to, world: instance.ID(domain.DefaultWorldInstance)}, jobWarTeleportMovable(c)
	})
	if !moved {
		return "The caravan teleport was refused."
	}
	if gate != nil && gate.cooldownMs > 0 {
		gate.mu.Lock()
		gate.until[c.Name] = now + gate.cooldownMs
		gate.mu.Unlock()
	}
	return ""
}

/*
================
jobWarTeleportMovable

Whether c may take the caravan teleport: alive, with no summoned
transport or pet (ActiveCOS). A trader's goods ride a transport, and
the teleport must not carry one to the caravan. The GM teleports'
rule (gmTeleportMovable) dropped its COS test in #4428 (a GM moves with
its companion); this one keeps it.
================
*/
func jobWarTeleportMovable(c *enterworld.Character) bool {
	return gmTeleportMovable(c) && c.ActiveCOS == nil
}
