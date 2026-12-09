/*
===========================================================================

replay_snapshot.go - the scene half of a replay snapshot

Port-only, custom (SRO_REPLAY_SNAPSHOT): the developer replay recorder
presses Record mid-session and the server answers with the frames a fresh
world entry would receive now, packed into one OpReplaySnapshot frame the
live client stores and never applies (transport/replay_snapshot.go).

The tick owns the half only it knows: which peers, companions, monsters
and NPCs the viewer holds. It runs last in the division pass, beside the
resumed viewer's re-push, so it reads the shown sets this tick refreshed
and lands on the wire behind everything this tick queued before it. It
writes nothing back: no shown set, watcher, once-ledger or publication
changes, because the wrapping frame carries no scope or once metadata.
The entry half (character, inventory, ground drops, skill objects and the
game-ready answers) comes from the ReplaySnapshot hook the server wires.

===========================================================================
*/

package simulation

import (
	"sort"

	log "github.com/sirupsen/logrus"
)

/*
================
ReplaySnapshotRequest

One Record press: the scene identity it was made from and the character
bound to it.
================
*/
type ReplaySnapshotRequest struct {
	SessionID     string
	CharacterName string
}

/*
================
ReplaySnapshotSource

The optional SessionSource face the ticker drains at the start of a tick:
the replay-snapshot requests made since the last tick. A request whose
scene the tick no longer snapshots (the viewer is loading or left) is
dropped; the client times out and may press again.
================
*/
type ReplaySnapshotSource interface {
	DrainReplaySnapshots() []ReplaySnapshotRequest
}

/*
================
ReplaySnapshotScene

What the tick hands the ReplaySnapshot hook: the request, the viewer's
snapshot and the scene frames in spawn order (peers, companions,
monsters, NPCs).
================
*/
type ReplaySnapshotScene struct {
	Request ReplaySnapshotRequest
	Session SessionSnapshot
	Scene   []Frame
	NowMs   int64
}

/*
================
drainReplaySnapshots

Drains the requests once per tick into the kept scratch, nil when none
are pending or the feature is off.
================
*/
func (t *Ticker) drainReplaySnapshots() map[string]ReplaySnapshotRequest {
	source, ok := t.Source.(ReplaySnapshotSource)
	if !ok || t.ReplaySnapshot == nil {
		return nil
	}
	requests := source.DrainReplaySnapshots()
	if len(requests) == 0 {
		return nil
	}
	if t.snapshotScratch == nil {
		t.snapshotScratch = make(map[string]ReplaySnapshotRequest)
	}
	clear(t.snapshotScratch)
	for _, request := range requests {
		t.snapshotScratch[request.SessionID] = request
	}
	return t.snapshotScratch
}

/*
================
pushReplaySnapshot
================
*/
func (t *Ticker) pushReplaySnapshot(work divisionTickWork, session SessionSnapshot, request ReplaySnapshotRequest, tick, nowMs int64) {
	var scene []Frame
	scene = append(scene, t.replayPeerFrames(work, session, nowMs)...)
	scene = append(scene, replayCompanionFrames(work, session, nowMs)...)
	scene = append(scene, replayMonsterFrames(work.state, session, nowMs)...)
	scene = append(scene, t.replayNpcFrames(work.state, session, tick, nowMs)...)
	frame, ok := t.ReplaySnapshot(ReplaySnapshotScene{Request: request, Session: session, Scene: scene, NowMs: nowMs})
	if !ok {
		log.WithField("character", request.CharacterName).Info("replay snapshot: the entry could not be built")
		return
	}
	t.Push.PushToSession(session.SessionID, []Frame{frame})
}

/*
================
sortedGids
================
*/
func sortedGids[V any](set map[uint32]V) []uint32 {
	gids := make([]uint32, 0, len(set))
	for gid := range set {
		gids = append(gids, gid)
	}
	sort.Slice(gids, func(i, j int) bool { return gids[i] < gids[j] })
	return gids
}

/*
================
replayPeerFrames

Every peer the viewer has been shown, as showPeerTo would spawn it now.
Item references ride unconditionally ahead of the rows: the replayed
client has been sent none.
================
*/
func (t *Ticker) replayPeerFrames(work divisionTickWork, session SessionSnapshot, nowMs int64) []Frame {
	shown := work.state.shownPeers[session.SessionID]
	if len(shown) == 0 {
		return nil
	}
	peers := make(map[uint32]*SessionSnapshot, len(work.sessions))
	for i := range work.sessions {
		peer := &work.sessions[i]
		if peer.Appearance != nil {
			peers[PlayerObjectID(peer.CharacterID)] = peer
		}
	}
	var items []uint32
	var rows []Frame
	for _, gid := range sortedGids(shown) {
		peer := peers[gid]
		if peer == nil {
			continue
		}
		items = append(items, peerItemIDs(peer)...)
		rows = append(rows, peerSpawnFrames(peer, peer.World.LiveSpawnAt(nowMs), nowMs)...)
	}
	if t.ItemReferences == nil {
		return rows
	}
	return append(t.ItemReferences(uniqueItemIDs(items)), rows...)
}

/*
================
uniqueItemIDs
================
*/
func uniqueItemIDs(ids []uint32) []uint32 {
	seen := make(map[uint32]bool, len(ids))
	out := ids[:0]
	for _, id := range ids {
		if id == 0 || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	return out
}

/*
================
replayCompanionFrames

The companions the peer lane has shown the viewer, each as a spawn. The
viewer's own ride the entry half (the bootstrap's companion records).
================
*/
func replayCompanionFrames(work divisionTickWork, session SessionSnapshot, nowMs int64) []Frame {
	pets := make(map[uint32]*PeerCOS)
	for i := range work.sessions {
		for _, pet := range ownCompanions(&work.sessions[i]) {
			pets[pet.Row.Gid] = pet
		}
	}
	var frames []Frame
	for _, gid := range sortedGids(work.state.shownCOS[session.SessionID]) {
		if pet := pets[gid]; pet != nil {
			frames = append(frames, pet.SpawnFrames(nowMs)...)
		}
	}
	return frames
}

/*
================
ownCompanions

A session's summoned companions, the single COS field included.
================
*/
func ownCompanions(session *SessionSnapshot) []*PeerCOS {
	own := session.Companions
	if own == nil && session.COS != nil {
		own = []*PeerCOS{session.COS}
	}
	out := make([]*PeerCOS, 0, len(own))
	for _, pet := range own {
		if pet != nil {
			out = append(out, pet)
		}
	}
	return out
}

/*
================
replayMonsterFrames

Every monster in the viewer's scope set, as the scope leg would bring it
into the scene now.
================
*/
func replayMonsterFrames(state *divisionTickState, session SessionSnapshot, nowMs int64) []Frame {
	ops := state.monsters
	if ops == nil || ops.Monsters == nil {
		return nil
	}
	var frames []Frame
	for _, gid := range sortedGids(ops.scopeShown(session.SessionID)) {
		instance, ok := ops.Monsters.Get(session.DivisionID, gid)
		if !ok {
			continue
		}
		enter, ok := ops.monsterEnterFrames(session.DivisionID, instance, nowMs)
		if ok {
			frames = append(frames, enter...)
		}
	}
	return frames
}

/*
================
replayNpcFrames

The roster and world NPCs the viewer holds, as the scope pass would
spawn them into an empty scene: the same reconcile against an empty
publication set, on a private buffer and with no session id, so the
pass's marks are untouched.
================
*/
func (t *Ticker) replayNpcFrames(state *divisionTickState, session SessionSnapshot, tick, nowMs int64) []Frame {
	empty := session
	empty.SessionID = ""
	empty.PublishedObjects = []uint32{}
	rosterView := empty
	rosterView.NpcsEnabled = session.NpcsEnabled && RosterStandsIn(session.WorldInstance)
	frames := NpcScopeFrames(t.rosterAt(nowMs), rosterView, nowMs)
	npcs := t.worldNpcs(state, session.DivisionID, session.WorldInstance, tick)
	if len(npcs) == 0 {
		return frames
	}
	return append(frames, NpcScopeFrames(npcs, empty, nowMs)...)
}
