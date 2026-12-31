/*
===========================================================================

wiring_servermission.go - the Server Mission Engine on the GameWorld

Port-only, custom (SRO_SERVER_MISSIONS, off by default). On, the
division's engine (game/servermission) opens on the authority store,
reads its operator file (SRO_SERVER_MISSIONS_FILE) and steps on its own
simulation hook ("server-missions"); its notices go to the whole
division as information, not alerts (owner, Phase 3.3), on their own
blue channel (wire.MissionNotificationFrame: the centre notice banner
on a blue plate and the message log beside the [Guide] tips; owner,
after the in-game test), cut to the client's line budget. /mission
reaches it through the GM lane (wiring_servermission_gm.go).

The client's gauge and panel follow the engine through one sync frame
(wire.ServerMissionFrame, spec §9): the whole state at every login
(EntryEventFrames) and again when a teleport's scene goes live
(SceneReentryFrames: the client keeps its copy across the teleport, but
a sync sent while the scene loaded never reached it), at once after a
phase change, and the mission's count
at most once a second, the latest one (a newer state sync replaces a
waiting count). Its presence at login is the shard's word that the
engine runs (owner F46): with the switch off no frame is ever sent.

The engine knows only the kinds serverMissionHandlers registers, with
the test kinds:

  - alchemy-success (servermission/alchemychallenge; Legendary
    Blacksmith runs it): its observer is installed on the reinforcement
    door (action.Runtime.ReinforceObserver); inside that door it gives
    an eligible item its persistent identity and queues the mission
    contribution, both in the door's own commit;
  - pvp-match-completed (servermission/pvpchampionship; PvP
    Championship runs it), available only with the PvP Queue on
    (SRO_PVP_QUEUE): off, its missions are never drawn. Its producer is
    the duel verdict's observer (action.Runtime.PvpMatchObserver), which
    queues one contribution per completed ranked match in the store's
    outbox, in its own commit;
  - trade-delivery (servermission/tradefestival; the Trade Festival runs
    it): its observer is installed on the trade settlement door
    (action.Runtime.TradeDeliveryObserver); inside that door it follows
    the character's trade run and queues one contribution when a run's
    intercity sales reach the mission's stars, in the sale's own commit.

and the Enraged Unique Hunt and Treasure Rush events
(servermission/enragedhunt, servermission/treasurerush), each registered
with its world (wiring_enragedhunt.go, wiring_treasurerush.go), and the
Blacksmith's Blessing event (servermission/blacksmithblessing): its bonus
board is installed on the reinforcement (action.Runtime.ReinforceEvent),
which asks it for the division's bonus at each attempt's own instant.

Off, nothing is installed: no observer, no identity, no contribution. A division that ran the engine is marked
disabled once at boot, so the next enabled boot resets it (the owner's
F6); a division that never ran it is not written.

===========================================================================
*/
package main

import (
	"math/rand/v2"
	"os"
	"sync"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/servermission/alchemychallenge"
	"opensro.online/server/internal/game/servermission/blacksmithblessing"
	"opensro.online/server/internal/game/servermission/enragedhunt"
	"opensro.online/server/internal/game/servermission/pvpchampionship"
	"opensro.online/server/internal/game/servermission/tradefestival"
	"opensro.online/server/internal/game/servermission/treasurerush"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// serverMissionHookName names the tick hook in slow-hook reports.
	serverMissionHookName = "server-missions"
	// serverMissionDevFile is the development file (Legendary Blacksmith,
	// PvP Championship and Trade Festival with the test events and the
	// Enraged Unique Hunt). Never the default: a shard runs it only when
	// SRO_SERVER_MISSIONS_FILE names it.
	serverMissionDevFile = "config/servermissions/servermissions.dev.json"
	// serverMissionProgressGapMs is the least time between two progress
	// syncs (spec §9: at most one progress diffusion a second).
	serverMissionProgressGapMs = 1000
	// serverMissionLocalTestFile is the local in-game test file: a
	// one-item Legendary Blacksmith, a one-minute cooldown and preparation,
	// and a short Enraged hunt. Like the development file, a shard runs it only
	// when SRO_SERVER_MISSIONS_FILE names it.
	serverMissionLocalTestFile = "config/servermissions/servermissions.local-test.json"
)

/*
================
serverMissions

The engine, the notices and state syncs it emitted since the hook last
ran, and the latest progress sync waiting for its slot.
================
*/
type serverMissions struct {
	engine   *servermission.Engine
	division string
	mu       sync.Mutex
	outbox   []simulation.DivisionFrames
	progress *simulation.DivisionFrames
	// progressAtMs is when the last progress sync went out.
	progressAtMs int64
}

/*
================
openServerMissions

The engine when the switch is on (nil when off). A file that does not
load does not stop the boot: the engine runs what it kept and starts no
new cycle until /mission reload loads one. On, the reinforcement, duel
verdict and trade settlement observers and the Blessing's bonus board
are installed on items (nil in tests that need no producer),
and the event kinds run in worlds' (a nil world: its kind is not registered).
================
*/
func openServerMissions(division string, authority *store.Store, items *action.Runtime, worlds serverMissionWorlds) *serverMissions {
	if !servermission.Enabled(os.Getenv(servermission.EnvEnabled)) {
		if err := authority.MarkServerMissionsDisabled(division); err != nil {
			log.WithError(err).Error("server missions: the disabled mark was not written; the next enabled boot may resume instead of resetting")
		}
		return nil
	}
	file := servermission.File()
	blessing := blacksmithblessing.NewBoard()
	handlers := serverMissionHandlers(worlds, blessing)
	missions := &serverMissions{division: division}
	missions.engine = servermission.Open(servermission.Deps{
		Division: division,
		Store:    authority,
		Handlers: handlers,
		LoadConfig: func() (*servermission.Config, error) {
			data, err := servermission.ReadConfigFile()
			if err != nil {
				return nil, err
			}
			return servermission.ParseConfig(data, handlers)
		},
		Random:  rand.IntN,
		Notify:  missions.queueNotice,
		Publish: missions.queueSync,
	})
	if items != nil {
		items.ReinforceObserver = &alchemychallenge.Observer{Division: division, Door: authority, Objectives: missions.engine}
		items.PvpMatchObserver = &pvpchampionship.Observer{Division: division, Store: authority, Objectives: missions.engine}
		items.TradeDeliveryObserver = &tradefestival.Observer{Division: division, Door: authority, Objectives: missions.engine, Tiers: items}
		items.ReinforceEvent = blessing
		items.KillExpEvent = blessing
	}
	log.Infof("server missions: engine on for %s (%s, port-only, custom), file %s", division, servermission.EnvEnabled, file)
	return missions
}

/*
================
serverMissionHandlers

The kinds an operator file may name: alchemy-success,
pvp-match-completed (available only with SRO_PVP_QUEUE on),
trade-delivery, the Blacksmith's Blessing event on blessing's board
(drawn only with SRO_BLACKSMITH_BLESSING on),
the Enraged Unique Hunt and Treasure Rush events (each when the shard
has a world for it) and the test kinds (test-counter, test-timer; the
development file uses them).
================
*/
func serverMissionHandlers(worlds serverMissionWorlds, blessing *blacksmithblessing.Board) servermission.Handlers {
	handlers := servermission.TestKinds()
	handlers.Missions[alchemychallenge.Kind] = alchemychallenge.Mission{}
	handlers.Missions[pvpchampionship.Kind] = pvpchampionship.Mission{Queue: action.PvpDuelFromEnv()}
	handlers.Missions[tradefestival.Kind] = tradefestival.Mission{}
	handlers.Events[blacksmithblessing.Kind] = blacksmithblessing.Handler{Board: blessing,
		Off: !servermission.Enabled(os.Getenv(blacksmithblessing.EnvBlessing))}
	if worlds.enraged != nil {
		handlers.Events[enragedhunt.Kind] = enragedhunt.Handler{World: worlds.enraged, Random: rand.IntN,
			MapZones: servermission.Enabled(os.Getenv(enragedhunt.EnvMapZones))}
	}
	if worlds.treasure != nil {
		handlers.Events[treasurerush.Kind] = treasurerush.Handler{World: worlds.treasure, Random: rand.IntN}
	}
	return handlers
}

/*
================
serverMissionWorlds

The worlds the event kinds run in; a nil one leaves its kind out.
================
*/
type serverMissionWorlds struct {
	enraged  enragedhunt.World
	treasure treasurerush.World
}

/*
================
newServerMissionWorlds

The shard's worlds. A nil adapter must become a nil interface, or the
kind would be registered with a world that cannot answer.
================
*/
func newServerMissionWorlds(enraged *enragedWorld, treasure *treasureWorld) serverMissionWorlds {
	var worlds serverMissionWorlds
	if enraged != nil {
		worlds.enraged = enraged
	}
	if treasure != nil {
		worlds.treasure = treasure
	}
	return worlds
}

/*
================
serverMissions.queueNotice

One notice as mission notification frames for the whole division.
Every category is sent this way: the owner reads them as information,
on the blue centre banner and the message log, not the alert banner. A
notice presented in the log alone (an Enraged kill's ranking, owner
2026-12-22) rides the guide channel instead: the message log, no banner.
================
*/
func (m *serverMissions) queueNotice(notice servermission.Notice) {
	encode := wire.MissionNotificationFrame
	if notice.Presentation.Log {
		encode = wire.GuideNotificationFrame
	}
	lines := jobWarNoticeLines(notice.Text)
	frames := make([]simulation.Frame, 0, len(lines))
	for _, line := range lines {
		frame := encode(line)
		frames = append(frames, simulation.Frame{Opcode: frame.Opcode, Payload: frame.Payload})
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.outbox = append(m.outbox, simulation.DivisionFrames{DivisionID: notice.Division, Frames: frames})
}

/*
================
serverMissions.queueSync

One client sync for the whole division. A state sync goes with the next
flush and drops a waiting count (the state holds a newer one); a
progress sync waits for its slot (tick), replacing an older one.
================
*/
func (m *serverMissions) queueSync(sync servermission.Sync) {
	frame := wire.ServerMissionFrame(sync.Payload)
	out := simulation.DivisionFrames{DivisionID: sync.Division,
		Frames: []simulation.Frame{{Opcode: frame.Opcode, Payload: frame.Payload}}}
	m.mu.Lock()
	defer m.mu.Unlock()
	if sync.Progress {
		m.progress = &out
		return
	}
	m.progress = nil
	m.outbox = append(m.outbox, out)
}

/*
================
serverMissions.tick

The hook: one engine tick, then the notices and syncs it emitted, and
the waiting progress sync once its slot came.
================
*/
func (m *serverMissions) tick(nowMs int64) []simulation.DivisionFrames {
	m.engine.Tick(nowMs)
	return m.flush(nowMs)
}

/*
================
serverMissions.flush

What leaves at nowMs: the queued notices and state syncs, and the
waiting progress sync when serverMissionProgressGapMs passed since the
last one.
================
*/
func (m *serverMissions) flush(nowMs int64) []simulation.DivisionFrames {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := m.outbox
	m.outbox = nil
	if m.progress != nil && nowMs-m.progressAtMs >= serverMissionProgressGapMs {
		out = append(out, *m.progress)
		m.progress = nil
		m.progressAtMs = nowMs
	}
	return out
}

/*
================
gameplayPlane.wireServerMissionEntry

Adds the state sync to every login, after the other entry frames, and
to every re-entered scene; none while the engine is off.
================
*/
func (game *gameplayPlane) wireServerMissionEntry() {
	m := game.serverMissions
	if m == nil {
		return
	}
	previous := game.deps.EntryEventFrames
	game.deps.EntryEventFrames = func(division string, character *enterworld.Character) []enterworld.Packet {
		var packets []enterworld.Packet
		if previous != nil {
			packets = previous(division, character)
		}
		if division != m.division {
			return packets
		}
		frame := wire.ServerMissionFrame(m.engine.Snapshot(game.items.Now().UnixMilli()))
		return append(packets, enterworld.NewPacket(frame.Opcode, frame.Payload))
	}
	reentry := game.deps.SceneReentryFrames
	game.deps.SceneReentryFrames = func(division string, character *enterworld.Character) []wire.Frame {
		var frames []wire.Frame
		if reentry != nil {
			frames = reentry(division, character)
		}
		if division != m.division {
			return frames
		}
		return append(frames, wire.ServerMissionFrame(m.engine.Snapshot(game.items.Now().UnixMilli())))
	}
}

/*
================
serverMissionHooks

The hook to append to the ticker; none while the engine is off.
================
*/
func serverMissionHooks(m *serverMissions) []simulation.NamedTickHook {
	if m == nil {
		return nil
	}
	return []simulation.NamedTickHook{{Name: serverMissionHookName, Hook: m.tick}}
}
