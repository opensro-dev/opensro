/*
===========================================================================

replay_snapshot.go - Record presses from the developer replay recorder

Port-only, custom, off unless SRO_REPLAY_SNAPSHOT is on. The client's
Record button sends OpReplaySnapshotRequest; this file admits the press
(an in-world, loaded session, at most one per ReplaySnapshotMinInterval)
and queues it for the ticker, which builds the scene on its next tick
(simulation/replay_snapshot.go) and hands it back here to be wrapped
behind the entry frames the game plane builds. Nothing is retained
between presses beyond the rate-limit stamp.

===========================================================================
*/

package worldsession

import (
	"os"
	"strings"
	"time"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

const (
	// EnvReplaySnapshot turns the replay snapshot on ("on", "1", "true").
	EnvReplaySnapshot = "SRO_REPLAY_SNAPSHOT"
	// ReplaySnapshotMinInterval is the least time between two presses of one
	// session: a snapshot is a whole entry build, never a polling target.
	ReplaySnapshotMinInterval = 5 * time.Second
)

/*
================
ReplaySnapshotFromEnv
================
*/
func ReplaySnapshotFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvReplaySnapshot))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
ReplayFrames

The game plane's frames for a snapshot: Entry answers the client's
ENTER_WORLD, Ready its GAME_READY (the tick's scene follows them).
================
*/
type ReplayFrames struct {
	Entry []simulation.Frame
	Ready []simulation.Frame
}

/*
================
ReplayEntry

The game plane's half of a snapshot: the entry and game-ready frames for
the request's character, whose object list holds what the tick does not
own (ground drops, skill objects). False refuses the snapshot.
================
*/
type ReplayEntry func(scene simulation.ReplaySnapshotScene) (ReplayFrames, bool)

/*
================
EnableReplaySnapshots

Registers the request handler and arms the ticker's snapshot step. The
ticker must be the one NewTicker built: its source is the bridge that
queues the presses.
================
*/
func EnableReplaySnapshots(hub *transport.Hub, ticker *simulation.Ticker, entry ReplayEntry) {
	bridge, ok := ticker.Source.(*Bridge)
	if !ok || hub == nil || entry == nil {
		return
	}
	hub.Handle(transport.OpReplaySnapshotRequest, func(s *transport.Session, _ uint16, _ []byte) {
		bridge.requestReplaySnapshot(s, time.Now())
	})
	ticker.ReplaySnapshot = func(scene simulation.ReplaySnapshotScene) (simulation.Frame, bool) {
		return wrapReplaySnapshot(scene, entry)
	}
	log.Infof("replay snapshot: ON (%s, port-only, custom)", EnvReplaySnapshot)
}

/*
================
Bridge.requestReplaySnapshot

Admits one press: the session is bound and its scene loaded, and its last
press is at least ReplaySnapshotMinInterval old. A refused press is
logged and dropped; the client's Record times out.
================
*/
func (b *Bridge) requestReplaySnapshot(s *transport.Session, now time.Time) bool {
	_, name, bound := s.CharacterBinding()
	if !bound || !s.WorldReady() {
		log.WithField("session", s.ID).Info("replay snapshot: refused, the session is not in a loaded world")
		return false
	}
	b.pressMu.Lock()
	defer b.pressMu.Unlock()
	for id, at := range b.pressedAt {
		if now.Sub(at) >= ReplaySnapshotMinInterval {
			delete(b.pressedAt, id)
		}
	}
	if _, recent := b.pressedAt[s.ID]; recent {
		log.WithField("session", s.ID).Info("replay snapshot: refused, pressed again too soon")
		return false
	}
	if b.pressedAt == nil {
		b.pressedAt = make(map[uint64]time.Time)
	}
	b.pressedAt[s.ID] = now
	b.presses = append(b.presses, simulation.ReplaySnapshotRequest{SessionID: SessionSceneID(s), CharacterName: name})
	return true
}

/*
================
Bridge.DrainReplaySnapshots

simulation.ReplaySnapshotSource: the presses queued since the last tick.
================
*/
func (b *Bridge) DrainReplaySnapshots() []simulation.ReplaySnapshotRequest {
	b.pressMu.Lock()
	defer b.pressMu.Unlock()
	out := b.presses
	b.presses = nil
	return out
}

/*
================
wrapReplaySnapshot

The entry frames first, then the game-ready answers and the tick's
scene, as a fresh entry receives them, packed into one OpReplaySnapshot
frame with no scope metadata; the layout marks where the entry ends.
================
*/
func wrapReplaySnapshot(scene simulation.ReplaySnapshotScene, entry ReplayEntry) (simulation.Frame, bool) {
	halves, ok := entry(scene)
	if !ok {
		return simulation.Frame{}, false
	}
	frames := append(append(append([]simulation.Frame(nil), halves.Entry...), halves.Ready...), scene.Scene...)
	packed := make([]transport.Frame, len(frames))
	for i, frame := range frames {
		packed[i] = transport.Frame{Opcode: frame.Opcode, Payload: frame.Payload}
	}
	wrapped := transport.Frame{Opcode: transport.OpReplaySnapshot, Payload: transport.EncodeReplaySnapshot(packed, len(halves.Entry))}
	if wrapped.EncodedLen() > transport.MaxFrameBytes {
		log.WithFields(log.Fields{"character": scene.Request.CharacterName, "bytes": wrapped.EncodedLen()}).Warn("replay snapshot: refused, the scene exceeds the frame ceiling")
		return simulation.Frame{}, false
	}
	return simulation.Frame{Opcode: wrapped.Opcode, Payload: wrapped.Payload}, true
}
