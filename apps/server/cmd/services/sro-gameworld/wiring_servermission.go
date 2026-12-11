/*
===========================================================================

wiring_servermission.go - the Server Mission Engine on the GameWorld

Port-only, custom (SRO_SERVER_MISSIONS, off by default). On, the
division's engine (game/servermission) opens on the authority store,
reads its operator file (SRO_SERVER_MISSIONS_FILE) and steps on its own
simulation hook ("server-missions"); its notices go to the whole
division as the native server notification (wire.NotificationFrame:
the banner and the chat log, cut to the client's line budget). /mission
reaches it through the GM lane (wiring_servermission_gm.go).

Off, nothing is installed. A division that ran the engine is marked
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
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/world/simulation"
)

// serverMissionHookName names the tick hook in slow-hook reports.
const serverMissionHookName = "server-missions"

/*
================
serverMissions

The engine and the notices it emitted since the hook last ran.
================
*/
type serverMissions struct {
	engine   *servermission.Engine
	division string
	mu       sync.Mutex
	outbox   []simulation.DivisionFrames
}

/*
================
openServerMissions

The engine when the switch is on (nil when off). A file that does not
load does not stop the boot: the engine runs what it kept and starts no
new cycle until /mission reload loads one.
================
*/
func openServerMissions(division string, authority *store.Store) *serverMissions {
	if !servermission.Enabled(os.Getenv(servermission.EnvEnabled)) {
		if err := authority.MarkServerMissionsDisabled(division); err != nil {
			log.WithError(err).Error("server missions: the disabled mark was not written; the next enabled boot may resume instead of resetting")
		}
		return nil
	}
	file := jobWarEnvPath(servermission.EnvFile, servermission.DefaultFile)
	handlers := servermission.TestKinds()
	missions := &serverMissions{division: division}
	missions.engine = servermission.Open(servermission.Deps{
		Division: division,
		Store:    authority,
		Handlers: handlers,
		LoadConfig: func() (*servermission.Config, error) {
			data, err := os.ReadFile(file)
			if err != nil {
				return nil, err
			}
			return servermission.ParseConfig(data, handlers)
		},
		Random: rand.IntN,
		Notify: missions.queueNotice,
	})
	log.Infof("server missions: engine on for %s (%s, port-only, custom), file %s", division, servermission.EnvEnabled, file)
	return missions
}

/*
================
serverMissions.queueNotice

One notice as native notification frames for the whole division. Every
category is sent this way for now: the native client has no global
chat-only notice, and the chat-only presentation (spec §8) waits for
the owner's decision (Phase 0 report, F31).
================
*/
func (m *serverMissions) queueNotice(notice servermission.Notice) {
	lines := jobWarNoticeLines(notice.Text)
	frames := make([]simulation.Frame, 0, len(lines))
	for _, line := range lines {
		frame := wire.NotificationFrame(line)
		frames = append(frames, simulation.Frame{Opcode: frame.Opcode, Payload: frame.Payload})
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.outbox = append(m.outbox, simulation.DivisionFrames{DivisionID: notice.Division, Frames: frames})
}

/*
================
serverMissions.tick

The hook: one engine tick, then the notices it emitted.
================
*/
func (m *serverMissions) tick(nowMs int64) []simulation.DivisionFrames {
	m.engine.Tick(nowMs)
	m.mu.Lock()
	defer m.mu.Unlock()
	out := m.outbox
	m.outbox = nil
	return out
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
