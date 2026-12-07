/*
===========================================================================

npcinterest.go - reconcile NPC publication with each session's world scope

===========================================================================
*/
package simulation

import (
	"slices"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
	worldgeom "opensro.online/server/internal/game/world"
)

const npcRosterIndexThreshold = 16

/*
================
NpcVisibleAt

NpcVisibleAt is shared by bootstrap, ongoing publication and interaction.
Static NPCs and city gates use the same native message blocks as other
world objects. RegionScopeRing is a data-loading boundary, not visibility.
The explicit non-authored development roster retains its anchored contract.
================
*/
func NpcVisibleAt(npc NpcDef, viewer Spawn) bool {
	if npc.Hidden {
		return false
	}
	return !npc.AuthoredSpawn || worldgeom.InterestVisible(
		worldgeom.RegionXZ{RegionID: viewer.RegionID, X: viewer.X, Z: viewer.Z},
		worldgeom.RegionXZ{RegionID: npc.Spawn.RegionID, X: npc.Spawn.X, Z: npc.Spawn.Z},
	)
}

/*
================
npcRosterIndex

Spatial block index over an immutable NpcDef slice (t.Roster or one of its
NpcLookRosters seasonal slices). Candidate indices keep ascending roster
order so single-spawn and despawn frames emit in the exact flat-walk order.
================
*/
type npcRosterIndex struct {
	byBlock    map[worldgeom.InterestBlock][]int
	byDungeon  map[uint16][]int
	unauthored []int
	byObjectID map[uint32]int
	duplicates map[uint32][]int
}

type cachedNpcRosterIndex struct {
	ptr    *NpcDef
	length int
	index  *npcRosterIndex
}

type npcScopeMark struct {
	rosterPtr    *NpcDef
	rosterLen    int
	publishedPtr *uint32
	publishedLen int
	characterID  int64
	block        worldgeom.InterestBlock
	npcsEnabled  bool
}

/*
================
buildNpcRosterIndex
================
*/
func buildNpcRosterIndex(roster []NpcDef) *npcRosterIndex {
	idx := &npcRosterIndex{
		byBlock:    make(map[worldgeom.InterestBlock][]int),
		byObjectID: make(map[uint32]int, len(roster)),
	}
	for i := range roster {
		npc := &roster[i]
		if first, exists := idx.byObjectID[npc.ObjectID]; exists {
			if idx.duplicates == nil {
				idx.duplicates = make(map[uint32][]int)
			}
			if len(idx.duplicates[npc.ObjectID]) == 0 {
				idx.duplicates[npc.ObjectID] = []int{first, i}
			} else {
				idx.duplicates[npc.ObjectID] = append(idx.duplicates[npc.ObjectID], i)
			}
		} else {
			idx.byObjectID[npc.ObjectID] = i
		}
		if npc.Hidden {
			continue
		}
		if !npc.AuthoredSpawn {
			idx.unauthored = append(idx.unauthored, i)
			continue
		}
		block := worldgeom.InterestBlockAt(worldgeom.RegionXZ{
			RegionID: npc.Spawn.RegionID, X: npc.Spawn.X, Z: npc.Spawn.Z,
		})
		idx.byBlock[block] = append(idx.byBlock[block], i)
		if block.Dungeon != 0 {
			if idx.byDungeon == nil {
				idx.byDungeon = make(map[uint16][]int)
			}
			idx.byDungeon[block.Dungeon] = append(idx.byDungeon[block.Dungeon], i)
		}
	}
	return idx
}

/*
================
NpcScopeBuffer

The scratch one scope pass works in: the admitted-NPC set it derives
from the viewer's published list, the candidate index scratch, cached
spatial indices for immutable rosters, and settled-input marks. The
shown set itself is always derived from the viewer's published list -
never a second "shown NPCs" cache.

The returned frames borrow the buffer: they are valid until the next
call with the same buffer. The tick consumes them synchronously
(PushToSession copies the batch before it returns), and spawn payloads
are built fresh per frame as before.
================
*/
type NpcScopeBuffer struct {
	shown      map[uint32]bool
	frames     []Frame
	candidates []int
	cached     [4]cachedNpcRosterIndex
	nextSlot   int
	marks      map[string]npcScopeMark
}

/*
================
NpcScopeBuffer.rosterIndex
================
*/
func (b *NpcScopeBuffer) rosterIndex(roster []NpcDef) *npcRosterIndex {
	if len(roster) < npcRosterIndexThreshold {
		return nil
	}
	ptr := &roster[0]
	n := len(roster)
	for i := range b.cached {
		if b.cached[i].ptr == ptr && b.cached[i].length == n && b.cached[i].index != nil {
			return b.cached[i].index
		}
	}
	built := buildNpcRosterIndex(roster)
	b.cached[b.nextSlot] = cachedNpcRosterIndex{ptr: ptr, length: n, index: built}
	b.nextSlot = (b.nextSlot + 1) % len(b.cached)
	return built
}

/*
================
NpcScopeBuffer.prune
================
*/
func (b *NpcScopeBuffer) prune(live map[string]bool) {
	if len(b.marks) <= len(live) {
		return
	}
	for id := range b.marks {
		if !live[id] {
			delete(b.marks, id)
		}
	}
}

/*
================
NpcScopeFrames

NpcScopeFrames reconciles against transport-ADMITTED objects, including the
bootstrap list. Do not add a second "shown NPCs" cache: enqueue rejection,
reconnect and scene replacement must never leave a fictitious publication.
The pusher admits ScopeGID and the complete packet atomically for this scene.
================
*/
func NpcScopeFrames(roster []NpcDef, session SessionSnapshot, nowMs int64) []Frame {
	return NpcScopeFramesInto(&NpcScopeBuffer{}, roster, session, nowMs)
}

/*
================
NpcScopeFramesInto

NpcScopeFrames with the pass's scratch supplied by the caller, for the
per-tick caller that runs it back to back (the session legs).
================
*/
func NpcScopeFramesInto(buffer *NpcScopeBuffer, roster []NpcDef, session SessionSnapshot, nowMs int64) []Frame {
	if session.PublishedObjects == nil {
		return nil // No publication snapshot: caller has no scene authority.
	}
	if len(roster) == 0 {
		buffer.frames = buffer.frames[:0]
		return buffer.frames
	}
	viewer := session.World.LiveSpawnAt(nowMs)
	index := buffer.rosterIndex(roster)
	if index == nil {
		return npcScopeFramesFlat(buffer, roster, session, viewer)
	}

	var pubPtr *uint32
	pubLen := len(session.PublishedObjects)
	if pubLen > 0 {
		pubPtr = &session.PublishedObjects[0]
	}
	viewerBlock := worldgeom.InterestBlockAt(worldgeom.RegionXZ{
		RegionID: viewer.RegionID, X: viewer.X, Z: viewer.Z,
	})
	wantMark := npcScopeMark{
		rosterPtr:    &roster[0],
		rosterLen:    len(roster),
		publishedPtr: pubPtr,
		publishedLen: pubLen,
		characterID:  session.CharacterID,
		block:        viewerBlock,
		npcsEnabled:  session.NpcsEnabled,
	}
	if session.SessionID != "" {
		if mark, ok := buffer.marks[session.SessionID]; ok && mark == wantMark {
			buffer.frames = buffer.frames[:0]
			return buffer.frames
		}
	}

	if buffer.shown == nil {
		buffer.shown = make(map[uint32]bool, 32)
	} else {
		clear(buffer.shown)
	}
	candidates := buffer.candidates[:0]
	for _, gid := range session.PublishedObjects {
		if gid > domain.NPCGIDBase && gid < domain.GroundItemGIDBase {
			buffer.shown[gid] = true
			if dups := index.duplicates[gid]; len(dups) > 0 {
				candidates = append(candidates, dups...)
			} else if idx, ok := index.byObjectID[gid]; ok {
				candidates = append(candidates, idx)
			}
		}
	}
	if session.NpcsEnabled {
		candidates = append(candidates, index.unauthored...)
		if viewerBlock.Whole {
			candidates = append(candidates, index.byDungeon[viewerBlock.Dungeon]...)
		} else {
			for dx := -1; dx <= 1; dx++ {
				for dz := -1; dz <= 1; dz++ {
					candidates = append(candidates, index.byBlock[worldgeom.InterestBlock{
						Dungeon: viewerBlock.Dungeon, X: viewerBlock.X + dx, Z: viewerBlock.Z + dz,
					}]...)
				}
			}
			if viewerBlock.Dungeon != 0 {
				candidates = append(candidates, index.byBlock[worldgeom.InterestBlock{
					Dungeon: viewerBlock.Dungeon, Whole: true,
				}]...)
			}
		}
	}
	slices.Sort(candidates)
	candidates = slices.Compact(candidates)
	buffer.candidates = candidates

	frames := buffer.frames[:0]
	for _, idx := range candidates {
		npc := roster[idx]
		visible := session.NpcsEnabled && NpcVisibleAt(npc, viewer) &&
			(npc.OnlyCharacterID == 0 || npc.OnlyCharacterID == session.CharacterID)
		if visible && !buffer.shown[npc.ObjectID] {
			payload := BuildNpcCreateRow(npc, session.NpcAnchor)
			if npc.Teleport == nil {
				payload = append(payload, 0)
			}
			frames = append(frames, Frame{Opcode: wire.OpSingleObjectSpawn, Payload: payload, ScopeGID: npc.ObjectID, ScopeVisible: true})
		} else if !visible && buffer.shown[npc.ObjectID] {
			frames = append(frames, Frame{Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: npc.ObjectID}).Encode(), ScopeGID: npc.ObjectID})
		}
	}
	buffer.frames = frames
	if session.SessionID != "" {
		if len(frames) == 0 {
			if buffer.marks == nil {
				buffer.marks = make(map[string]npcScopeMark)
			}
			buffer.marks[session.SessionID] = wantMark
		} else {
			delete(buffer.marks, session.SessionID)
		}
	}
	return frames
}

/*
================
npcScopeFramesFlat
================
*/
func npcScopeFramesFlat(buffer *NpcScopeBuffer, roster []NpcDef, session SessionSnapshot, viewer Spawn) []Frame {
	if buffer.shown == nil {
		buffer.shown = make(map[uint32]bool, len(session.PublishedObjects))
	} else {
		clear(buffer.shown)
	}
	for _, gid := range session.PublishedObjects {
		if gid > domain.NPCGIDBase && gid < domain.GroundItemGIDBase {
			buffer.shown[gid] = true
		}
	}
	frames := buffer.frames[:0]
	for _, npc := range roster {
		visible := session.NpcsEnabled && NpcVisibleAt(npc, viewer) &&
			(npc.OnlyCharacterID == 0 || npc.OnlyCharacterID == session.CharacterID)
		if visible && !buffer.shown[npc.ObjectID] {
			payload := BuildNpcCreateRow(npc, session.NpcAnchor)
			// CICNPC single-create has the appear byte after the list body;
			// CITeleportGate has no character appearance tail.
			if npc.Teleport == nil {
				payload = append(payload, 0)
			}
			frames = append(frames, Frame{Opcode: wire.OpSingleObjectSpawn, Payload: payload, ScopeGID: npc.ObjectID, ScopeVisible: true})
		} else if !visible && buffer.shown[npc.ObjectID] {
			frames = append(frames, Frame{Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: npc.ObjectID}).Encode(), ScopeGID: npc.ObjectID})
		}
	}
	buffer.frames = frames
	return frames
}
