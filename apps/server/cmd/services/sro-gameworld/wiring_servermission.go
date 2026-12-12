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

The engine knows only the kinds serverMissionHandlers registers: the
test kinds here; each gameplay mission or event kind adds itself there.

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

const (
	// serverMissionHookName names the tick hook in slow-hook reports.
	serverMissionHookName = "server-missions"
	// serverMissionDevFile is the development file (the test mission with
	// the test events). Never the default: a shard runs it only when
	// SRO_SERVER_MISSIONS_FILE names it.
	serverMissionDevFile = "config/servermissions/servermissions.dev.json"
)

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
	file := servermission.File()
	handlers := serverMissionHandlers()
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
serverMissionHandlers

The kinds an operator file may name: the test kinds (test-counter,
test-timer; the development file uses them).
================
*/
func serverMissionHandlers() servermission.Handlers {
	return servermission.TestKinds()
}

/*
================
serverMissions.queueNotice

One notice as mission notification frames for the whole division.
Every category is sent this way: the owner reads them as information,
on the blue centre banner and the message log, not the alert banner.
================
*/
func (m *serverMissions) queueNotice(notice servermission.Notice) {
	lines := jobWarNoticeLines(notice.Text)
	frames := make([]simulation.Frame, 0, len(lines))
	for _, line := range lines {
		frame := wire.MissionNotificationFrame(line)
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
