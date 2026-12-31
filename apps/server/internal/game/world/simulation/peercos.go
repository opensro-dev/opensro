/*
===========================================================================

peercos.go - first sight and lifetime visibility for summoned characters

Publish detached pose, life and abnormal state together when an observer
first sees a summon. Existing observers receive the live action publications.

===========================================================================
*/

package simulation

import (
	"sort"

	"opensro.online/server/internal/game/item/wire"
	worldgeom "opensro.online/server/internal/game/world"
)

// PeerCOS is a detached publication from the pet simulation owner. It contains
// no container, inventory, experience or other owner-private record fields.
/*
================
PeerCOS
================
*/
type PeerCOS struct {
	Mounted bool
	// Fresh: the pet was summoned a moment ago; its first sight is the
	// summon itself (spawn sub-state 1).
	Fresh            bool
	NativeBodyStatus uint8
	LifeState        uint8
	AbnormalVitals   []byte
	Row              wire.CosSpawnBand2
	World            WorldState
	Revision         uint64
	Session          uint64
	Generation       uint64
}

/*
================
shownCOS
================
*/
type shownCOS struct {
	mounted    bool
	ref        uint32
	revision   uint64
	session    uint64
	generation uint64
	pvpState   uint8
}

type cosViewerKey struct {
	session  string
	division string
	world    uint32
	block    worldgeom.InterestBlock
}

type cosActor struct {
	ownerSession string
	division     string
	world        uint32
	appearance   bool
	// ownerHidden: the owner is GM-invisible (gmInvisibleBodyStatus).
	ownerHidden bool
	block       worldgeom.InterestBlock
	pet         *PeerCOS
}

type cosActorKey struct {
	ownerSession string
	division     string
	world        uint32
	appearance   bool
	gid          uint32
	ref          uint32
	session      uint64
	generation   uint64
	revision     uint64
	mounted      bool
	ownerGid     uint32
	ownerHidden  bool
	pvpState     uint8
	block        worldgeom.InterestBlock
}

type cosBlockIndex struct {
	heads map[peerInterestKey]int
	next  []int
}

/*
================
buildCOSBlockIndex
================
*/
func buildCOSBlockIndex(actors []cosActor, heads map[peerInterestKey]int, next []int) cosBlockIndex {
	if heads == nil {
		heads = make(map[peerInterestKey]int)
	} else {
		clear(heads)
	}
	if cap(next) < len(actors) {
		next = make([]int, len(actors))
	} else {
		next = next[:len(actors)]
		clear(next)
	}
	for i := len(actors) - 1; i >= 0; i-- {
		a := &actors[i]
		if !a.appearance || a.pet == nil || a.pet.Row.Gid == 0 {
			continue
		}
		key := peerInterestKey{a.division, a.world, a.block}
		next[i] = heads[key]
		heads[key] = i + 1
	}
	return cosBlockIndex{heads: heads, next: next}
}

/*
================
cosBlockIndex.candidates
================
*/
func (index cosBlockIndex) candidates(division string, world uint32, block worldgeom.InterestBlock, scratch []int) []int {
	scratch = scratch[:0]
	if len(index.heads) == 0 {
		return scratch
	}
	key := peerInterestKey{division, world, block}
	appendCell := func(k peerInterestKey) {
		for link := index.heads[k]; link != 0; link = index.next[link-1] {
			scratch = append(scratch, link-1)
		}
	}
	switch {
	case key.block.Whole:
		for other := range index.heads {
			if other.division == key.division && other.world == key.world &&
				other.block.Dungeon == key.block.Dungeon {
				appendCell(other)
			}
		}
	default:
		for z := -1; z <= 1; z++ {
			for x := -1; x <= 1; x++ {
				neighbor := key
				neighbor.block.X += x
				neighbor.block.Z += z
				appendCell(neighbor)
			}
		}
		if key.block.Dungeon != 0 {
			whole := key
			whole.block = worldgeom.InterestBlock{Dungeon: key.block.Dungeon, Whole: true}
			appendCell(whole)
		}
	}
	sort.Ints(scratch)
	return scratch
}

/*
================
frames
================
*/
func (p PeerCOS) frames(nowMs int64, spawn bool) []Frame {
	pose := p.World.LiveSpawnAt(nowMs)
	position := wire.Position{RegionID: pose.RegionID, X: float32(pose.X), Y: float32(pose.Y), Z: float32(pose.Z), Heading: pose.Angle}
	var frames []Frame
	if spawn {
		row := p.Row
		row.BodyStatus = p.NativeBodyStatus
		row.Position = position
		if p.Fresh {
			row.State = 1
		}
		frames = append(frames, Frame{ScopeGID: row.Gid, ScopeVisible: true, Opcode: wire.OpSingleObjectSpawn, Payload: wire.EncodeCosSpawnBand2(row)})
		if len(p.AbnormalVitals) != 0 {
			frames = append(frames, Frame{Opcode: OpVitalsUpdate, Payload: append([]byte(nil), p.AbnormalVitals...)})
		}
		if p.LifeState == wire.LifeStateDead {
			frames = append(frames, Frame{Opcode: OpVitalsUpdate, Payload: HPRefreshPayload(row.Gid, VitalsSourceCombatDamage, 0)},
				Frame{Opcode: wire.OpObjectStateRefresh, Payload: (wire.ObjectStateRefresh{Gid: row.Gid, StateType: wire.StateChannelLife, Value: wire.LifeStateDead}).Encode()})
		}
		if p.NativeBodyStatus != 0 {
			frames = append(frames, Frame{Opcode: wire.OpObjectStateRefresh, Payload: (wire.ObjectStateRefresh{Gid: row.Gid, StateType: wire.StateChannelBody, Value: p.NativeBodyStatus}).Encode()})
		}
	}
	if p.Mounted {
		frames = append(frames, Frame{Opcode: wire.OpCosRideState, Payload: wire.EncodeCosRideState(p.Row.OwnerGid, true, p.Row.Gid)})
	}
	if p.World.MoveSegment.Valid() && nowMs < p.World.MoveSegment.ArrivesAtMs {
		source := MovementSourceFromSpawn(pose)
		goal := p.World.Spawn
		state := wire.ObjectStateRefresh{Gid: p.Row.Gid, StateType: wire.StateChannelMove, Value: RunMode}
		frames = append(frames, Frame{Opcode: wire.OpObjectStateRefresh, Payload: state.Encode()},
			Frame{Opcode: OpMovementAck, Payload: BuildMovementAckPayload(p.Row.Gid, MovementRequest{Mode: MovementAckDestinationMode, RegionID: goal.RegionID, X: goal.X, Y: goal.Y, Z: goal.Z}, &source)})
	} else if !spawn {
		correction := wire.ObjectSourceCorrection{Gid: p.Row.Gid, Position: position}
		frames = append(frames, Frame{Opcode: wire.OpObjectSourceCorrection, Payload: correction.Encode()})
	}
	return frames
}

/*
================
pvpStateFrame

The owner's PvP state for a viewer that already holds the pet. The original
server repeats it on the pet as it changes, since the client judges a
transport by the transport's own state (client 858FC0).
================
*/
func (p PeerCOS) pvpStateFrame() Frame {
	state := wire.ObjectStateRefresh{Gid: p.Row.Gid, StateType: wire.StateChannelPvp, Value: p.Row.PvpState}
	return Frame{Opcode: wire.OpObjectStateRefresh, Payload: state.Encode()}
}

/*
================
divisionTickState.addCOSWatcher
================
*/
func (state *divisionTickState) addCOSWatcher(gid uint32, viewerID string) {
	if state.cosWatchers == nil {
		state.cosWatchers = make(map[uint32]map[string]struct{})
	}
	viewers := state.cosWatchers[gid]
	if viewers == nil {
		viewers = make(map[string]struct{})
		state.cosWatchers[gid] = viewers
	}
	viewers[viewerID] = struct{}{}
}

/*
================
divisionTickState.removeCOSWatcher
================
*/
func (state *divisionTickState) removeCOSWatcher(gid uint32, viewerID string) {
	viewers := state.cosWatchers[gid]
	delete(viewers, viewerID)
	if len(viewers) == 0 {
		delete(state.cosWatchers, gid)
	}
}

/*
================
runPeerCOSVisibility
================
*/
func (t *Ticker) runPeerCOSVisibility(state *divisionTickState, nowMs int64, sessions []SessionSnapshot, live map[string]bool) {
	actors := state.cosActors[:0]
	nextActorKeys := state.cosNextActorKeys[:0]
	for i := range sessions {
		session := &sessions[i]
		pets := session.Companions
		var single [1]*PeerCOS
		if pets == nil && session.COS != nil {
			single[0] = session.COS
			pets = single[:]
		}
		hasAppearance := session.Appearance != nil
		ownerHidden := session.NativeBodyStatus == gmInvisibleBodyStatus
		for _, pet := range pets {
			if pet == nil {
				continue
			}
			block := peerInterestBlock(pet.World.LiveSpawnAt(nowMs))
			actors = append(actors, cosActor{
				ownerSession: session.SessionID,
				division:     session.DivisionID,
				world:        session.WorldInstance,
				appearance:   hasAppearance,
				ownerHidden:  ownerHidden,
				block:        block,
				pet:          pet,
			})
			nextActorKeys = append(nextActorKeys, cosActorKey{
				ownerSession: session.SessionID,
				division:     session.DivisionID,
				world:        session.WorldInstance,
				appearance:   hasAppearance,
				gid:          pet.Row.Gid,
				ref:          pet.Row.RefObjID,
				session:      pet.Session,
				generation:   pet.Generation,
				revision:     pet.Revision,
				mounted:      pet.Mounted,
				ownerGid:     pet.Row.OwnerGid,
				pvpState:     pet.Row.PvpState,
				ownerHidden:  ownerHidden,
				block:        block,
			})
		}
	}
	state.cosActors = actors
	state.cosNextActorKeys = nextActorKeys

	prevViewers := len(state.cosViewerKeys)
	full := !state.cosValid || prevViewers != len(sessions) || len(state.shownCOS) > len(sessions)
	if cap(state.cosDirtyViewers) < len(sessions) {
		state.cosDirtyViewers = make([]bool, len(sessions))
	} else {
		state.cosDirtyViewers = state.cosDirtyViewers[:len(sessions)]
		clear(state.cosDirtyViewers)
	}
	dirty := state.cosDirtyViewers
	anyViewerDirty := false

	for i := range sessions {
		s := &sessions[i]
		vKey := cosViewerKey{
			session:  s.SessionID,
			division: s.DivisionID,
			world:    s.WorldInstance,
			block:    peerInterestBlock(s.World.LiveSpawnAt(nowMs)),
		}
		if i >= prevViewers {
			state.cosViewerKeys = append(state.cosViewerKeys, vKey)
			full = true
			continue
		}
		old := state.cosViewerKeys[i]
		if old != vKey {
			if old.session != vKey.session || old.division != vKey.division || old.world != vKey.world {
				full = true
			} else {
				dirty[i] = true
				anyViewerDirty = true
			}
			state.cosViewerKeys[i] = vKey
		}
		if _, peerChanged := state.peerChangedViewers[s.SessionID]; peerChanged {
			dirty[i] = true
			anyViewerDirty = true
		}
	}
	if len(sessions) < prevViewers {
		clear(state.cosViewerKeys[len(sessions):])
		state.cosViewerKeys = state.cosViewerKeys[:len(sessions)]
	}

	actorsUnchanged := len(nextActorKeys) == len(state.cosActorKeys)
	if actorsUnchanged {
		for i := range nextActorKeys {
			if nextActorKeys[i] != state.cosActorKeys[i] {
				actorsUnchanged = false
				break
			}
		}
	}

	if !full && !anyViewerDirty && actorsUnchanged {
		return
	}

	state.cosValid = false
	index := buildCOSBlockIndex(actors, state.cosHeads, state.cosNext)
	state.cosHeads, state.cosNext = index.heads, index.next

	if state.cosPresent == nil {
		state.cosPresent = make(map[uint32]bool)
	}
	if state.shownCOS == nil {
		state.shownCOS = make(map[string]map[uint32]shownCOS)
	}

	refreshViewer := func(viewerIdx int) {
		viewer := &sessions[viewerIdx]
		vKey := state.cosViewerKeys[viewerIdx]
		shown := state.shownCOS[viewer.SessionID]
		if shown == nil {
			shown = make(map[uint32]shownCOS)
			state.shownCOS[viewer.SessionID] = shown
		}
		clear(state.cosPresent)
		state.cosCandidates = index.candidates(vKey.division, vKey.world, vKey.block, state.cosCandidates)
		for _, ownerIndex := range state.cosCandidates {
			owner := &actors[ownerIndex]
			p := owner.pet
			if owner.ownerSession == viewer.SessionID {
				continue
			}
			gid := p.Row.Gid
			// A ride names its rider (client 777F60 has no absent-actor arm), so a
			// mounted vehicle is shown only to viewers the player lane has
			// shown the rider to this tick.
			if p.Mounted && !state.shownPeers[viewer.SessionID][p.Row.OwnerGid] {
				continue
			}
			// A GM-invisible owner's companions share its audience: shown
			// only to the viewers the player lane shows the owner to (its
			// party). Neither binary shows a pet rule for body state 4; the
			// inference is that the original's invisible GM spawns nothing
			// that names it, since a pet row carries its owner and would
			// give the GM away.
			if owner.ownerHidden && !state.shownPeers[viewer.SessionID][p.Row.OwnerGid] {
				continue
			}
			state.cosPresent[gid] = true
			old, exists := shown[gid]
			if exists {
				state.addCOSWatcher(gid, viewer.SessionID)
			}
			sameLife := exists && old.ref == p.Row.RefObjID && old.session == p.Session && old.generation == p.Generation
			if sameLife && old.pvpState != p.Row.PvpState {
				t.Push.PushToSession(viewer.SessionID, []Frame{p.pvpStateFrame()})
				old.pvpState = p.Row.PvpState
				shown[gid] = old
			}
			if sameLife && old.revision == p.Revision && old.mounted == p.Mounted {
				continue
			}
			if exists && !sameLife {
				t.Push.PushToSession(viewer.SessionID, []Frame{{ScopeGID: gid, Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: gid}).Encode()}})
			}
			t.Push.PushToSession(viewer.SessionID, p.frames(nowMs, !sameLife))
			shown[gid] = shownCOS{mounted: p.Mounted, ref: p.Row.RefObjID, revision: p.Revision, session: p.Session, generation: p.Generation, pvpState: p.Row.PvpState}
			state.addCOSWatcher(gid, viewer.SessionID)
		}
		for gid := range shown {
			if !state.cosPresent[gid] {
				t.Push.PushToSession(viewer.SessionID, []Frame{{ScopeGID: gid, Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: gid}).Encode()}})
				delete(shown, gid)
				state.removeCOSWatcher(gid, viewer.SessionID)
			}
		}
	}

	if !full && !actorsUnchanged {
		// Mark viewers affected by changed/added/removed pets: previous watchers
		// of any changed pet and viewers inside a changed pet's new 3x3 block.
		viewerIndex := buildViewerBlockIndex(state.cosViewerKeys, state.cosViewerHeads, state.cosViewerNext)
		state.cosViewerHeads, state.cosViewerNext = viewerIndex.heads, viewerIndex.next

		prevByGID := state.cosPrevByGID
		if prevByGID == nil {
			prevByGID = make(map[uint32]cosActorKey)
			state.cosPrevByGID = prevByGID
		} else {
			clear(prevByGID)
		}
		for _, oldKey := range state.cosActorKeys {
			prevByGID[oldKey.gid] = oldKey
		}
		markWatchers := func(gid uint32) {
			for viewerID := range state.cosWatchers[gid] {
				if vIdx, ok := state.sessionIndex(sessions, viewerID); ok {
					dirty[vIdx] = true
					anyViewerDirty = true
				}
			}
		}
		for _, newKey := range nextActorKeys {
			oldKey, existed := prevByGID[newKey.gid]
			delete(prevByGID, newKey.gid)
			if existed && oldKey == newKey {
				continue
			}
			if existed {
				markWatchers(newKey.gid)
			}
			if newKey.appearance && newKey.gid != 0 {
				state.cosCandidates = viewerIndex.candidates(newKey.division, newKey.world, newKey.block, state.cosCandidates)
				for _, vIdx := range state.cosCandidates {
					dirty[vIdx] = true
					anyViewerDirty = true
				}
			}
		}
		for removedGID := range prevByGID {
			markWatchers(removedGID)
		}
	}

	if full {
		for i := range sessions {
			refreshViewer(i)
		}
		for id, shown := range state.shownCOS {
			if !live[id] {
				for gid := range shown {
					state.removeCOSWatcher(gid, id)
				}
				delete(state.shownCOS, id)
			}
		}
	} else if anyViewerDirty {
		for i := range sessions {
			if dirty[i] {
				refreshViewer(i)
			}
		}
	}

	state.cosActorKeys = append(state.cosActorKeys[:0], nextActorKeys...)
	state.cosValid = true
}

/*
================
buildViewerBlockIndex
================
*/
func buildViewerBlockIndex(viewers []cosViewerKey, heads map[peerInterestKey]int, next []int) cosBlockIndex {
	if heads == nil {
		heads = make(map[peerInterestKey]int)
	} else {
		clear(heads)
	}
	if cap(next) < len(viewers) {
		next = make([]int, len(viewers))
	} else {
		next = next[:len(viewers)]
		clear(next)
	}
	for i := len(viewers) - 1; i >= 0; i-- {
		v := &viewers[i]
		key := peerInterestKey{v.division, v.world, v.block}
		next[i] = heads[key]
		heads[key] = i + 1
	}
	return cosBlockIndex{heads: heads, next: next}
}

/*
================
SpawnFrames

Owner-side relocation uses the same complete spawn as first peer visibility.
================
*/
func (p PeerCOS) SpawnFrames(nowMs int64) []Frame { return p.frames(nowMs, true) }
