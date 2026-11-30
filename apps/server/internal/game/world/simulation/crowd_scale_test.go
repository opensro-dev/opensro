/*
===========================================================================

crowd_scale_test.go - 2,500-player tick benchmark & visibility/routing parity

Verifies that the indexed NPC scope, incremental COS visibility, and
watcher-indexed hook frame routing preserve exact spawn/despawn/ride/routing
semantics, and measures a full 2,500-player division tick (with 1,500
companions, 1,100 static NPCs, and 300 scoped hook broadcasts).

===========================================================================
*/
package simulation

import (
	"fmt"
	"slices"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
)

type countingCrowdPusher struct {
	sessionFrames map[string][]Frame
	totalBatches  int
	totalFrames   int
}

func (p *countingCrowdPusher) PushToSession(sessionID string, frames []Frame) {
	p.totalBatches++
	p.totalFrames += len(frames)
	if p.sessionFrames != nil {
		copied := make([]Frame, len(frames))
		copy(copied, frames)
		p.sessionFrames[sessionID] = append(p.sessionFrames[sessionID], copied...)
	}
}

func (p *countingCrowdPusher) PushToDivision(_ string, frames []Frame, _ string) {
	p.totalBatches++
	p.totalFrames += len(frames)
}

/*
================
TestCrowdVisibilityAndRouteHookParity
================
*/
func TestCrowdVisibilityAndRouteHookParity(t *testing.T) {
	const div = "global-official"
	baseSpawn := Spawn{RegionID: 25163, X: 960, Y: 10, Z: 960}
	farSpawn := Spawn{RegionID: 23687, X: 960, Y: 10, Z: 960}

	// Build >= npcRosterIndexThreshold NPCs so the spatial index + settle mark path runs.
	roster := make([]NpcDef, 24)
	for i := range roster {
		pos := farSpawn
		if i == 3 || i == 17 {
			pos = baseSpawn
		}
		roster[i] = NpcDef{
			ObjectID:      domain.NPCGIDBase + 100 + uint32(i),
			RefObjID:      7524,
			AuthoredSpawn: true,
			Spawn:         pos,
		}
	}

	riderID := int64(101)
	viewerID := int64(102)
	bystanderID := int64(103)
	riderGID := PlayerObjectID(riderID)
	horseGID := uint32(900001)

	riderHorse := &PeerCOS{
		Mounted:    true,
		Session:    1,
		Generation: 1,
		Revision:   1,
		Row:        wire.CosSpawnBand2{Band: 2, Gid: horseGID, RefObjID: 2100, OwnerGid: riderGID, Walk: 20, Run: 90, Scale: 100},
		World:      DefaultWorldState(baseSpawn),
	}

	sessions := []SessionSnapshot{
		{
			SessionID:        "s-rider",
			DivisionID:       div,
			CharacterID:      riderID,
			NpcsEnabled:      true,
			PublishedObjects: []uint32{},
			World:            DefaultWorldState(farSpawn), // rider starts far while horse is already at baseSpawn
			Appearance:       &PeerAppearance{RefObjID: 1907, Name: "Rider"},
			COS:              riderHorse,
		},
		{
			SessionID:        "s-viewer",
			DivisionID:       div,
			CharacterID:      viewerID,
			NpcsEnabled:      true,
			PublishedObjects: []uint32{},
			World:            DefaultWorldState(baseSpawn),
			Appearance:       &PeerAppearance{RefObjID: 1907, Name: "Viewer"},
		},
		{
			SessionID:        "s-bystander",
			DivisionID:       div,
			CharacterID:      bystanderID,
			NpcsEnabled:      true,
			PublishedObjects: []uint32{},
			World:            DefaultWorldState(farSpawn),
			Appearance:       &PeerAppearance{RefObjID: 1907, Name: "Bystander"},
		},
	}

	src := &fakeSource{sessions: sessions}
	push := &countingCrowdPusher{sessionFrames: make(map[string][]Frame)}
	ticker := NewTicker(src, push)
	ticker.Roster = roster

	var hookBatches []DivisionFrames
	ticker.Hooks = []NamedTickHook{{
		Name: "test-route",
		Hook: func(int64) []DivisionFrames { return hookBatches },
	}}

	// Tick 1: rider is far from viewer, so viewer must NOT receive mounted horse yet (mounted rider-visibility gate),
	// and viewer must receive exactly the 2 nearby NPCs in ascending roster order (indices 3 and 17).
	ticker.RunTick(100)
	viewerFrames := push.sessionFrames["s-viewer"]
	var spawnedGIDs []uint32
	for _, f := range viewerFrames {
		if f.Opcode == wire.OpSingleObjectSpawn {
			spawnedGIDs = append(spawnedGIDs, f.ScopeGID)
		}
	}
	wantInitial := []uint32{roster[3].ObjectID, roster[17].ObjectID}
	if !slices.Equal(spawnedGIDs, wantInitial) {
		t.Fatalf("tick 1 viewer spawns = %v, want %v", spawnedGIDs, wantInitial)
	}

	sessionByID := func(id string) *SessionSnapshot {
		for i := range src.sessions {
			if src.sessions[i].SessionID == id {
				return &src.sessions[i]
			}
		}
		t.Fatalf("missing session %s", id)
		return nil
	}

	// Admit those NPCs on s-viewer's immutable PublishedObjects slice; tick 2 must settle with 0 frames.
	sessionByID("s-viewer").PublishedObjects = []uint32{roster[3].ObjectID, roster[17].ObjectID}
	clear(push.sessionFrames)
	ticker.RunTick(200)
	if got := len(push.sessionFrames["s-viewer"]); got != 0 {
		t.Fatalf("settled tick 2 emitted %d frames to s-viewer, want 0: %+v", got, push.sessionFrames["s-viewer"])
	}

	// Tick 3: rider crosses into baseSpawn while viewer & horse blocks stay unchanged!
	// peerChangedViewers must wake runPeerCOSVisibility for s-viewer so both rider AND mounted horse spawn,
	// and SourceGID hook frames for both riderGID and horseGID reach s-viewer (and horse owner s-rider)
	// but NOT s-bystander.
	sessionByID("s-rider").World = DefaultWorldState(baseSpawn)
	hookBatches = []DivisionFrames{
		{DivisionID: div, SourceGID: horseGID, Frames: []Frame{{Opcode: 0xB070, Payload: []byte{1}}}},
		{DivisionID: div, OnlyCharacterID: viewerID, Frames: []Frame{{Opcode: 0x303D, Payload: []byte{2}}}},
	}
	clear(push.sessionFrames)
	ticker.RunTick(300)

	spawnedGIDs = spawnedGIDs[:0]
	gotHookHorse, gotOnlyViewer := false, false
	for _, f := range push.sessionFrames["s-viewer"] {
		switch f.Opcode {
		case wire.OpSingleObjectSpawn:
			spawnedGIDs = append(spawnedGIDs, f.ScopeGID)
		case 0xB070:
			gotHookHorse = true
		case 0x303D:
			gotOnlyViewer = true
		}
	}
	if !slices.Contains(spawnedGIDs, riderGID) || !slices.Contains(spawnedGIDs, horseGID) {
		t.Fatalf("tick 3 viewer spawns = %v, want both rider %d and horse %d", spawnedGIDs, riderGID, horseGID)
	}
	if !gotHookHorse || !gotOnlyViewer {
		t.Fatalf("tick 3 viewer hook delivery: horse=%v onlyChar=%v", gotHookHorse, gotOnlyViewer)
	}
	// Owner s-rider must also receive its own companion's SourceGID batch, while s-bystander receives neither.
	ownerGotHorse := slices.ContainsFunc(push.sessionFrames["s-rider"], func(f Frame) bool { return f.Opcode == 0xB070 })
	if !ownerGotHorse {
		t.Fatal("companion owner s-rider did not receive its own COS SourceGID batch")
	}
	for _, f := range push.sessionFrames["s-bystander"] {
		if f.Opcode == 0xB070 || f.Opcode == 0x303D {
			t.Fatalf("s-bystander leaked routed frame 0x%04X", f.Opcode)
		}
	}
}

/*
================
BenchmarkTicker2500Players
================
*/
func BenchmarkTicker2500Players(b *testing.B) {
	const (
		div          = "global-official"
		playerCount  = 2500
		petCount     = 1500
		npcCount     = 1100
		hookEventCnt = 300
	)
	roster := make([]NpcDef, npcCount)
	for i := range roster {
		region := uint16(23000 + (i % 200))
		roster[i] = NpcDef{
			ObjectID:      domain.NPCGIDBase + 1 + uint32(i),
			RefObjID:      7524,
			AuthoredSpawn: true,
			Spawn:         Spawn{RegionID: region, X: float64((i*173)%1800) + 60, Z: float64((i*293)%1800) + 60},
		}
	}

	sessions := make([]SessionSnapshot, playerCount)
	for i := 0; i < playerCount; i++ {
		// Spread 2,500 players across 125 outdoor regions (~20 players per region).
		region := uint16(23000 + (i / 20))
		pos := Spawn{RegionID: region, X: float64((i%5)*350 + 100), Y: 10, Z: float64(((i/5)%4)*350 + 100)}
		charID := int64(1000 + i)

		// Pre-populate realistic sorted PublishedObjects (~60 nearby entities + visible NPCs).
		pub := make([]uint32, 0, 64)
		for _, npc := range roster {
			if NpcVisibleAt(npc, pos) {
				pub = append(pub, npc.ObjectID)
			}
		}
		for k := 0; k < 40; k++ {
			pub = append(pub, domain.MonsterGIDBase+uint32(i*40+k+1))
		}
		slices.Sort(pub)

		snap := SessionSnapshot{
			SessionID:        fmt.Sprintf("sess-%04d", i),
			DivisionID:       div,
			CharacterID:      charID,
			NpcsEnabled:      false, // avoid per-tick patrol NpcMoveFrames unrelated to scope
			PublishedObjects: pub,
			World:            DefaultWorldState(pos),
			Appearance:       &PeerAppearance{RefObjID: 1907, Name: fmt.Sprintf("P%04d", i)},
		}
		// Enable static NPC scope on all 2,500 sessions while keeping ticker.Roster non-patrolling.
		snap.NpcsEnabled = true
		if i < petCount {
			snap.COS = &PeerCOS{
				Mounted:    i%3 == 0,
				Session:    1,
				Generation: 1,
				Revision:   1,
				Row: wire.CosSpawnBand2{
					Band: 2, Gid: uint32(800000 + i), RefObjID: 2100,
					OwnerGid: PlayerObjectID(charID), Walk: 20, Run: 75, Scale: 100,
				},
				World: DefaultWorldState(pos),
			}
		}
		sessions[i] = snap
	}

	hookBatches := make([]DivisionFrames, hookEventCnt)
	for i := 0; i < hookEventCnt; i++ {
		if i%4 == 0 {
			hookBatches[i] = DivisionFrames{
				DivisionID:      div,
				OnlyCharacterID: int64(1000 + (i*7)%playerCount),
				Frames:          []Frame{{Opcode: 0x303D, Payload: []byte{1, 2, 3, 4}}},
			}
		} else {
			hookBatches[i] = DivisionFrames{
				DivisionID: div,
				SourceGID:  PlayerObjectID(int64(1000 + (i*7)%playerCount)),
				Frames:     []Frame{{Opcode: 0xB070, Payload: []byte{1, 2, 3, 4, 5, 6}}},
			}
		}
	}

	src := &fakeSource{sessions: sessions}
	push := &countingCrowdPusher{}
	ticker := NewTicker(src, push)
	ticker.Roster = roster
	ticker.Hooks = []NamedTickHook{{
		Name: "combat-burst",
		Hook: func(int64) []DivisionFrames { return hookBatches },
	}}

	// Warm tick 0 so initial spawns settle, then admit any spawned NPCs.
	ticker.RunTick(1000)

	b.Run("Steady2500", func(b *testing.B) {
		b.ReportAllocs()
		now := int64(2000)
		for i := 0; i < b.N; i++ {
			now += 100
			ticker.RunTick(now)
		}
	})

	b.Run("BlockCrossers25Of2500", func(b *testing.B) {
		b.ReportAllocs()
		now := int64(100_000)
		for i := 0; i < b.N; i++ {
			now += 100
			// 25 players + pets cross a 320-unit block boundary every tick (~250 crossings/sec).
			base := (i * 25) % playerCount
			for k := 0; k < 25; k++ {
				idx := (base + k) % playerCount
				w := src.sessions[idx].World
				if w.Spawn.X < 900 {
					w.Spawn.X += 340
				} else {
					w.Spawn.X -= 340
				}
				src.sessions[idx].World = w
				if src.sessions[idx].COS != nil {
					cw := *src.sessions[idx].COS
					cw.World = w
					src.sessions[idx].COS = &cw
				}
			}
			ticker.RunTick(now)
		}
	})
}
