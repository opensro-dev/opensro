/*
===========================================================================

objectnav.go - decodes and caches immutable object navigation assets

===========================================================================
*/
package movement

import (
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math"
)

// Object-nav sealed-deck detection for the enter-world stranded-spawn rescue.
//
// The Jangan walkway incident (region 0x61A7, spawn y~3.04 on the
// cj_pub03_floor deck over walkable terrain at y=0): a character persisted
// onto an above-terrain OBJECT surface whose payload lane is data-sealed
// (no open outline edge reachable) is trapped forever - the terrain
// walkability plane under the deck is walkable, so the tile-based rescue
// never fires. This file gives RelocateStrandedSpawn the object-nav view:
//
//  1. decode the region bundle's nav object placements (assetId + position
//     + yaw) and the BMS offset-7 object-nav payloads the placements
//     resolve to through the object-resource index - the same shipped
//     assets the client decodes (nativeObjectNavPayload.ts, CRTNavMeshObj_Load);
//  2. mirror the native nearest-Y owner arbitration (client CRTNavMeshTerrain_ResolvePosition): the
//     spawn stands on the deck only when a containing object cell's plane
//     Y is closer to the persisted Y than the terrain height is;
//  3. run the sealed-lane BFS over the payload's own edge flags
//     (client CRTNavMeshObj_WalkOwnedCells side-block bits: crossing an internal edge from srcCell
//     is blocked by 0x2, from dstCell by 0x1): the lane is SEALED when no
//     open outline edge (flags 0x0) is reachable. Sealed => trapped =>
//     stranded; a lane with a reachable open exit (bridge decks) is a
//     LEGAL elevated stand and must never rescue - not even through the
//     TILE verdict, because the tile under a bridge span is routinely
//     blocked seabed the character is not standing on.
//
// Everything here fails open (absent/undecodable assets => not trapped),
// matching the validator's degrade-to-accept posture.
//
// Beyond the rescue, this file is the OBJECT-NAV VIEW of the movement
// planes (clipreplicate-wave Ruling 27's owed work item): the deck-stand
// arbitration answers pathguard/clip blocked-tile overrides through
// worldPointOnObjectDeck, and objectChordFirstContact gives the clip its
// object-class first contact (segment vs blocking object edges; native
// evidence in that section's banner).

// objectNavPlacement is one nav object instance from the region bundle's
// navmesh region entry: object-local payload space maps into the region
// frame by yaw rotation + translation (makeObjectTransformMatrices).
/*
================
objectNavPlacement
================
*/
type objectNavPlacement struct {
	terrainCells  *terrainCellSet
	assetID       int
	x, y, z       float64
	yaw           float64
	linkEdgeCount int
	ordinal       int
	// regionID and localUID are the bundle's placement identity: the
	// objectstring row's object id packs regionID over localUID, which is
	// how a structure zone finds its nav placement (event_zone_gate.go).
	regionID uint16
	localUID uint32
	links    []objectNavLink
}

// objectNavEdges is one decoded edge group (columnar, like the wire):
// group 1 = outline (perimeter), group 2 = internal (cell<->cell).
// dstCell 0xffff = no neighbor. vertA/vertB carry the edge segment's
// vertex indices - the chord clip (objectMeshChordContact) intersects the
// move segment against them.
/*
================
objectNavLink
================
*/
type objectNavLink struct{ target, targetEdge, edge int }

/*
================
objectNavEdges
================
*/
type objectNavEdges struct {
	vertA   []uint16
	vertB   []uint16
	srcCell []uint16
	dstCell []uint16
	flags   []byte
	// events is the per-edge extra byte (navFlags&1), nil without it.
	events []byte
}

// objectNavMesh is the slice of a decoded BMS offset-7 object-nav payload
// the movement planes need: cell triangles over object-local vertices plus
// both edge groups, and the event zones its cells carry (walkin_zone.go).
// The grid tail and region links are parsed (the payload must
// exact-consume) but not retained.
// min/max bound the vertex cloud (object-local) so per-move queries can
// reject a whole mesh in a few compares.
/*
================
objectNavMesh
================
*/
type objectNavMesh struct {
	standIndex       *deckIndex
	cellNeighbors    [][]int   // immutable internal-edge order, shared by every chord walk
	vertices         []float32 // xyz triplets, object-local native units
	vertexDirections []byte    // client 43EC80 boundary-normal table indices
	cellA            []uint16
	cellB            []uint16
	cellC            []uint16
	outline          objectNavEdges
	internal         objectNavEdges
	// eventNames is the payload's event-name list; cellEvents gives each
	// cell's index into it, or noCellEvent (nil when the mesh has none).
	// cellEventBytes keeps the raw extra byte, whose direction bits decide
	// which event the crossing may fire (event_zone_gate.go). eventZones is
	// the zone each name itself carries: a "_r<digits>" yaw suffix stripped
	// and upper cased, "" for a generic name or any other name;
	// genericEvents marks the generic "event"/"EVENT" entries, and
	// namedEventZones says any eventZones entry is set (resolveEventZones).
	eventNames      []string
	eventZones      []string
	genericEvents   []bool
	namedEventZones bool
	cellEvents      []int8
	cellEventBytes  []byte
	// regionFlag retains the header flags word's bit 3
	// (objectNavFlagRegion), which gates no payload byte: the native
	// move test reads the entered mesh's flag byte at a 0x80-flagged
	// entry and lets it clear the line of sight outright (#5345). No
	// shipped mesh sets it (census: 0 of 1191 payloads), so the sight
	// arm stays latent until such a mesh ships.
	regionFlag bool

	minX, minY, minZ float64
	maxX, maxY, maxZ float64
	// cellBoxes holds each cell's XZ box (minX, maxX, minZ, maxZ), padded by
	// cellBoxPad; nil until buildCellBoxes (dungeon surfaces build it).
	cellBoxes []float64
}

// cellBoxPad widens a cell box: objectCellPlaneYAt admits a point up to a
// barycentric 1e-4 outside its cell, so the pad grows with the cell, and a
// whole unit keeps it clear of float32 rounding.
const cellBoxPad = 1.0

/*
================
objectNavMesh.buildCellBoxes

Each cell's padded XZ box, once. A point or chord outside a cell's box can
neither stand in the cell nor cross one of its edges.
================
*/
func (m *objectNavMesh) buildCellBoxes() {
	if m.cellBoxes != nil {
		return
	}
	boxes := make([]float64, 0, m.cellCount()*4)
	for cell := 0; cell < m.cellCount(); cell++ {
		minX, maxX, minZ, maxZ := math.Inf(1), math.Inf(-1), math.Inf(1), math.Inf(-1)
		for _, v := range [3]uint16{m.cellA[cell], m.cellB[cell], m.cellC[cell]} {
			x, z := float64(m.vertices[v*3]), float64(m.vertices[v*3+2])
			minX, maxX, minZ, maxZ = math.Min(minX, x), math.Max(maxX, x), math.Min(minZ, z), math.Max(maxZ, z)
		}
		pad := cellBoxPad + 1e-3*math.Max(maxX-minX, maxZ-minZ)
		boxes = append(boxes, minX-pad, maxX+pad, minZ-pad, maxZ+pad)
	}
	m.cellBoxes = boxes
}

/*
================
objectNavMesh.cellMissedBy

Whether the box minX..maxX, minZ..maxZ (object frame) lies wholly outside
the cell's padded box. False while the boxes are not built.
================
*/
func (m *objectNavMesh) cellMissedBy(cell int, minX, maxX, minZ, maxZ float64) bool {
	if m.cellBoxes == nil {
		return false
	}
	b := m.cellBoxes[cell*4 : cell*4+4]
	return maxX < b[0] || minX > b[1] || maxZ < b[2] || minZ > b[3]
}

/*
================
cellCount
================
*/
func (m *objectNavMesh) cellCount() int {
	return len(m.cellA)
}

// objectResourceIndex maps a placement's assetId to the decodable mesh
// JSON public paths (bsr renderMeshSection paths resolved through the
// meshFiles source->public table, the client's exact preference order).
/*
================
objectResourceIndex
================
*/
type objectResourceIndex struct {
	guildPortals              map[string]bool
	meshPublicPathsByObjectID map[int][]string
}

// ---- payload decode (port of decodeNativeObjectNavPayloadBytes) ----

const (
	objectNavVertexWireStride = 13 // f32 x,y,z + u8 boundaryDirection
	objectNavCellWireStride   = 8  // u16 v0,v1,v2 + u16 eventZoneWord
	objectNavEdgeWireStride   = 9  // u16 vA,vB + u16 srcCell,dstCell + u8 flag

	// Vertex and cell references are u16 on the native wire. Counts beyond
	// this cannot be addressed by any valid record and are rejected before
	// allocation.
	objectNavMaxVertices = 1 << 16
	objectNavMaxCells    = 1 << 16

	objectNavFlagEdgeExtraByte = 1 // flags&1 -> +1 byte per edge
	objectNavFlagCellExtraByte = 2 // flags&2 -> +1 byte per cell
	objectNavFlagEventNames    = 4 // flags&4 -> event-name section
	objectNavFlagRegion        = 8 // flags&8 -> gates no bytes; the move test reads it on the entered mesh (sight rule)
	objectNavKnownFlags        = objectNavFlagEdgeExtraByte | objectNavFlagCellExtraByte | objectNavFlagEventNames
)

// objectNavCursor is the running wire offset over the preserved slice.
/*
================
objectNavCursor
================
*/
type objectNavCursor struct {
	raw []byte
	off int
}

/*
================
ensure
================
*/
func (c *objectNavCursor) ensure(n int, label string) error {
	if n < 0 || c.off < 0 || c.off > len(c.raw) || n > len(c.raw)-c.off {
		return fmt.Errorf("object nav payload truncated in %s at %d/%d", label, c.off, len(c.raw))
	}
	return nil
}

/*
================
countBytes
================
*/
func (c *objectNavCursor) countBytes(count uint32, stride int, limit uint32, label string) (int, error) {
	if stride <= 0 || count > limit {
		return 0, fmt.Errorf("object nav %s count %d exceeds limit %d", label, count, limit)
	}
	remaining := len(c.raw) - c.off
	if uint64(count) > uint64(remaining/stride) {
		return 0, fmt.Errorf("object nav payload truncated in %s at %d/%d", label, c.off, len(c.raw))
	}
	return int(count) * stride, nil
}

/*
================
u32
================
*/
func (c *objectNavCursor) u32(label string) (uint32, error) {
	if err := c.ensure(4, label); err != nil {
		return 0, err
	}
	v := binary.LittleEndian.Uint32(c.raw[c.off:])
	c.off += 4
	return v, nil
}

// decodeObjectNavEdgeGroup reads one edge group; range checks and the
// stride mirror the client decoder (a mismatch is a hard error and the
// caller drops the mesh - never a silent partial).
/*
================
decodeObjectNavEdgeGroup
================
*/
func decodeObjectNavEdgeGroup(c *objectNavCursor, label string, stride, vertexCount, cellCount int) (objectNavEdges, error) {
	count, err := c.u32(label + " edge count")
	if err != nil {
		return objectNavEdges{}, err
	}
	// A triangle cell contributes at most three edges to either group.
	// Binding the count to the already-validated cell population prevents
	// allocation amplification before the per-edge range checks run.
	recordBytes, err := c.countBytes(count, stride, uint32(cellCount)*3, label+" edge records")
	if err != nil {
		return objectNavEdges{}, err
	}
	countInt := int(count)
	edges := objectNavEdges{
		vertA:   make([]uint16, countInt),
		vertB:   make([]uint16, countInt),
		srcCell: make([]uint16, countInt),
		dstCell: make([]uint16, countInt),
		flags:   make([]byte, countInt),
	}
	for i := 0; i < countInt; i++ {
		base := c.off + i*stride
		vA := binary.LittleEndian.Uint16(c.raw[base:])
		vB := binary.LittleEndian.Uint16(c.raw[base+2:])
		src := binary.LittleEndian.Uint16(c.raw[base+4:])
		dst := binary.LittleEndian.Uint16(c.raw[base+6:])
		if int(vA) >= vertexCount || int(vB) >= vertexCount {
			return objectNavEdges{}, fmt.Errorf("object nav %s edge %d vertex out of range", label, i)
		}
		if int(src) >= cellCount || (dst != 0xffff && int(dst) >= cellCount) {
			return objectNavEdges{}, fmt.Errorf("object nav %s edge %d cell out of range", label, i)
		}
		edges.vertA[i] = vA
		edges.vertB[i] = vB
		edges.srcCell[i] = src
		edges.dstCell[i] = dst
		edges.flags[i] = c.raw[base+8]
		if stride > objectNavEdgeWireStride {
			if edges.events == nil {
				edges.events = make([]byte, countInt)
			}
			edges.events[i] = c.raw[base+9]
		}
	}
	c.off += recordBytes
	return edges, nil
}

// decodeObjectNavPayload decodes a preserved BMS offset-7 object-nav slice
// (client CRTNavMeshObj_Load CRTNavMeshObj_ReadFromArchive grammar; byte-exact port of
// the client's decodeNativeObjectNavPayloadBytes). navFlags is the BMS
// headerOffsets[11] word gating the optional record bytes. The payload
// must consume exactly to EOF or the decode fails.
/*
================
decodeObjectNavPayload

Only the three known bits gate bytes. The v1.150 client's CRTNavMeshObj_Load
(client 4265B0) tests flags 2, 1 and 4 (client 0x426709, 0x4269CB, 0x426DFB)
and no other bit, so a mesh with more set loads natively: the later
client's Arabia meshes carry 8 (bagh_masin_center01.bms,
arabianf_tree03_01.bms). Refusing them left those buildings and trees
without collision here. Bit 3 also gates no byte; it is retained on
the mesh (regionFlag) for the line-of-sight rule (#5345).
================
*/
func decodeObjectNavPayload(raw []byte, navFlags int) (*objectNavMesh, error) {
	c := &objectNavCursor{raw: raw}
	if navFlags < 0 {
		return nil, fmt.Errorf("object nav flags 0x%x are negative", navFlags)
	}
	regionFlag := navFlags&objectNavFlagRegion != 0
	navFlags &= objectNavKnownFlags

	// 1. Vertices: { f32 x,y,z; u8 boundaryDirection }.
	vertexCount, err := c.u32("vertex count")
	if err != nil {
		return nil, err
	}
	vertexBytes, err := c.countBytes(vertexCount, objectNavVertexWireStride, objectNavMaxVertices, "vertex records")
	if err != nil {
		return nil, err
	}
	vertexCountInt := int(vertexCount)
	vertices := make([]float32, vertexCountInt*3)
	vertexDirections := make([]byte, vertexCountInt)
	for i := 0; i < vertexCountInt; i++ {
		base := c.off + i*objectNavVertexWireStride
		vertexDirections[i] = c.raw[base+12]
		for axis := 0; axis < 3; axis++ {
			value := math.Float32frombits(binary.LittleEndian.Uint32(c.raw[base+axis*4:]))
			if math.IsNaN(float64(value)) || math.IsInf(float64(value), 0) {
				return nil, fmt.Errorf("object nav vertex %d axis %d is not finite", i, axis)
			}
			vertices[i*3+axis] = value
		}
	}
	c.off += vertexBytes

	// 2. Cells: { u16 v0,v1,v2; u16 eventZoneWord } (+u8 iff navFlags&2).
	cellStride := objectNavCellWireStride
	if navFlags&objectNavFlagCellExtraByte != 0 {
		cellStride++
	}
	cellCount, err := c.u32("cell count")
	if err != nil {
		return nil, err
	}
	cellBytes, err := c.countBytes(cellCount, cellStride, objectNavMaxCells, "cell records")
	if err != nil {
		return nil, err
	}
	cellCountInt := int(cellCount)
	mesh := &objectNavMesh{
		vertices:         vertices,
		vertexDirections: vertexDirections,
		cellA:            make([]uint16, cellCountInt),
		cellB:            make([]uint16, cellCountInt),
		cellC:            make([]uint16, cellCountInt),
		regionFlag:       regionFlag,
	}
	for i := 0; i < cellCountInt; i++ {
		base := c.off + i*cellStride
		v0 := binary.LittleEndian.Uint16(c.raw[base:])
		v1 := binary.LittleEndian.Uint16(c.raw[base+2:])
		v2 := binary.LittleEndian.Uint16(c.raw[base+4:])
		if uint32(v0) >= vertexCount || uint32(v1) >= vertexCount || uint32(v2) >= vertexCount {
			return nil, fmt.Errorf("object nav cell %d vertex out of range", i)
		}
		mesh.cellA[i] = v0
		mesh.cellB[i] = v1
		mesh.cellC[i] = v2
		if cellStride > objectNavCellWireStride {
			if event, ok := cellEventIndex(c.raw[base+8]); ok {
				if mesh.cellEvents == nil {
					mesh.cellEvents = newCellEvents(cellCountInt)
					mesh.cellEventBytes = make([]byte, cellCountInt)
				}
				mesh.cellEvents[i] = event
				mesh.cellEventBytes[i] = c.raw[base+8]
			}
		}
	}
	c.off += cellBytes

	// 3. Two edge groups: OUTLINE then INTERNAL.
	edgeStride := objectNavEdgeWireStride
	if navFlags&objectNavFlagEdgeExtraByte != 0 {
		edgeStride++
	}
	if mesh.outline, err = decodeObjectNavEdgeGroup(c, "outline", edgeStride, vertexCountInt, cellCountInt); err != nil {
		return nil, err
	}
	if mesh.internal, err = decodeObjectNavEdgeGroup(c, "internal", edgeStride, vertexCountInt, cellCountInt); err != nil {
		return nil, err
	}

	// 4. Optional event-name strings (navFlags&4).
	if navFlags&objectNavFlagEventNames != 0 {
		nameCount, err := c.u32("event name count")
		if err != nil {
			return nil, err
		}
		if uint64(nameCount) > uint64((len(c.raw)-c.off)/4) {
			return nil, fmt.Errorf("object nav event name count %d exceeds remaining payload", nameCount)
		}
		for i := uint32(0); i < nameCount; i++ {
			length, err := c.u32("event name length")
			if err != nil {
				return nil, err
			}
			if uint64(length) > uint64(len(c.raw)-c.off) {
				return nil, fmt.Errorf("object nav payload truncated in event name text at %d/%d", c.off, len(c.raw))
			}
			if err := c.ensure(int(length), "event name text"); err != nil {
				return nil, err
			}
			mesh.eventNames = append(mesh.eventNames, string(c.raw[c.off:c.off+int(length)]))
			c.off += int(length)
		}
		// 4b. Event-name classes: the generic "event"/"EVENT" and a named
		// doorway's own codename (the v1.188 server's name loader; the Wreck and Flame room
		// meshes). Classify once here, never on the per-chord path.
		resolveEventZones(mesh)
	}

	// 5. Outline-edge grid tail (client CRTNavMeshObj_ReadEdges): 20-byte header then per tile
	//    { u32 refCount, refCount x u16 }. Parsed only to prove the exact
	//    consume; the rescue never queries the grid.
	if err := c.ensure(20, "grid header"); err != nil {
		return nil, err
	}
	countX := binary.LittleEndian.Uint32(c.raw[c.off+8:])
	countZ := binary.LittleEndian.Uint32(c.raw[c.off+12:])
	tileCount := binary.LittleEndian.Uint32(c.raw[c.off+16:])
	c.off += 20
	if countX > math.MaxInt32 || countZ > math.MaxInt32 ||
		uint64(tileCount) != uint64(countX)*uint64(countZ) {
		return nil, fmt.Errorf("object nav grid tileCount %d != %d*%d", tileCount, countX, countZ)
	}
	if uint64(tileCount) > uint64((len(c.raw)-c.off)/4) {
		return nil, fmt.Errorf("object nav grid tile count %d exceeds remaining payload", tileCount)
	}
	for t := uint32(0); t < tileCount; t++ {
		refCount, err := c.u32("grid tile ref count")
		if err != nil {
			return nil, err
		}
		refBytes, err := c.countBytes(refCount, 2, math.MaxUint32, "grid tile refs")
		if err != nil {
			return nil, err
		}
		c.off += refBytes
	}
	if c.off != len(c.raw) {
		return nil, fmt.Errorf("object nav payload not exactly consumed (%d/%d)", c.off, len(c.raw))
	}

	// Vertex-cloud bounds for the per-move mesh rejects. A zero-vertex
	// payload only reaches callers as cellCount 0 (dropped by the loader),
	// so degenerate bounds never answer a query.
	mesh.minX, mesh.minY, mesh.minZ = math.Inf(1), math.Inf(1), math.Inf(1)
	mesh.maxX, mesh.maxY, mesh.maxZ = math.Inf(-1), math.Inf(-1), math.Inf(-1)
	for i := 0; i < vertexCountInt; i++ {
		x := float64(vertices[i*3])
		y := float64(vertices[i*3+1])
		z := float64(vertices[i*3+2])
		mesh.minX = math.Min(mesh.minX, x)
		mesh.maxX = math.Max(mesh.maxX, x)
		mesh.minY = math.Min(mesh.minY, y)
		mesh.maxY = math.Max(mesh.maxY, y)
		mesh.minZ = math.Min(mesh.minZ, z)
		mesh.maxZ = math.Max(mesh.maxZ, z)
	}
	mesh.cellNeighbors = buildObjectCellNeighbors(mesh)
	resolveCellEvents(mesh)
	return mesh, nil
}

// ---- asset JSON shapes (trimmed to the rescue's needs) ----

// navObjectRecordJSON is one navmesh region object placement row. The
// records ride inside the same bundle the surface loader already reads;
// they are parsed defensively from raw JSON so a malformed object list
// degrades only the object-nav view, never the whole surface.
/*
================
navObjectRecordJSON
================
*/
type navObjectRecordJSON struct {
	AssetID       json.Number `json:"assetId"`
	X             json.Number `json:"x"`
	Y             json.Number `json:"y"`
	Z             json.Number `json:"z"`
	Yaw           json.Number `json:"yaw"`
	LinkEdgeCount json.Number `json:"linkEdgeCount"`
	LinkEdges     string      `json:"linkEdges"`
	RegionID      json.Number `json:"regionId"`
	LocalUID      json.Number `json:"localUid"`
}

/*
================
decodeObjectPlacements

Parses a navmesh region entry's raw objects array; nil or malformed
degrades to no placements. assetId indexes the object table, and 0 is a
valid object: CMapLoader_CreateNavMeshObjectInstance (client 4413B0) checks only
obj.dwID < m_sObjectInfo.size() (the Jangan ferry deck, cj_ferry_floor02,
is object 0). A row dropped here keeps the others' original ordinals;
entries is the length of the raw list, the bound of those ordinals.
================
*/
func decodeObjectPlacements(raw json.RawMessage) (placements []objectNavPlacement, entries int) {
	if len(raw) == 0 {
		return nil, 0
	}
	var rows []navObjectRecordJSON
	if err := json.Unmarshal(raw, &rows); err != nil {
		return nil, 0
	}
	placements = make([]objectNavPlacement, 0, len(rows))
	for ordinal, row := range rows {
		assetID, okID := jsonInt(row.AssetID)
		x, errX := row.X.Float64()
		y, errY := row.Y.Float64()
		z, errZ := row.Z.Float64()
		if !okID || assetID < 0 || errX != nil || errY != nil || errZ != nil {
			continue
		}
		yaw, err := row.Yaw.Float64()
		if err != nil {
			yaw = 0
		}
		linkEdgeCount, ok := jsonInt(row.LinkEdgeCount)
		if !ok {
			linkEdgeCount = 0
		}
		var links []objectNavLink
		if linkEdgeCount > 0 {
			raw, err := base64.StdEncoding.DecodeString(row.LinkEdges)
			if err == nil && len(raw) == linkEdgeCount*6 {
				for at := 0; at < len(raw); at += 6 {
					links = append(links, objectNavLink{int(binary.LittleEndian.Uint16(raw[at:])), int(binary.LittleEndian.Uint16(raw[at+2:])), int(binary.LittleEndian.Uint16(raw[at+4:]))})
				}
			}
		}
		placements = append(placements, objectNavPlacement{ordinal: ordinal, links: links,
			assetID:       assetID,
			x:             x,
			y:             y,
			z:             z,
			yaw:           yaw,
			linkEdgeCount: linkEdgeCount,
			regionID:      jsonU16(row.RegionID),
			localUID:      jsonU32(row.LocalUID),
		})
	}
	return placements, len(rows)
}

/*
================
objectResourceIndexJSON
================
*/
type objectResourceIndexJSON struct {
	Bsr []struct {
		ObjectID          json.Number `json:"objectId"`
		RenderMeshSection struct {
			Paths []string `json:"paths"`
		} `json:"renderMeshSection"`
		MeshPaths []string `json:"meshPaths"`
	} `json:"bsr"`
	MeshFiles []struct {
		SourcePath string `json:"sourcePath"`
		PublicPath string `json:"publicPath"`
		Path       string `json:"path"`
	} `json:"meshFiles"`
}

/*
================
objectNavMeshWireJSON
================
*/
type objectNavMeshWireJSON struct {
	ByteLength     json.Number `json:"byteLength"`
	HeaderOffsets  []int       `json:"headerOffsets"`
	NativePayloads []struct {
		Kind       string      `json:"kind"`
		ByteOffset json.Number `json:"byteOffset"`
		ByteLength json.Number `json:"byteLength"`
		RawBase64  string      `json:"rawBase64"`
	} `json:"nativePayloads"`
}

/*
================
objectMeshFileJSON
================
*/
type objectMeshFileJSON struct {
	Mesh objectNavMeshWireJSON `json:"mesh"`
}

// ---- loaders (same cache/lock discipline as the surface loaders) ----

// loadObjectResourceIndex loads (or answers from cache) the object
// resource index the region bundle names. A failed load caches nil (the
// standard negative). The read runs with v.mu released.
/*
================
loadObjectResourceIndex
================
*/
func (v *WaterValidator) loadObjectResourceIndex(publicPath string) *objectResourceIndex {
	if publicPath == "" {
		return nil
	}
	v.mu.Lock()
	index, cached := v.objectIndexes[publicPath]
	v.mu.Unlock()
	if cached {
		return index
	}

	loaded := v.buildObjectResourceIndex(publicPath)

	v.mu.Lock()
	defer v.mu.Unlock()
	if index, cached := v.objectIndexes[publicPath]; cached {
		return index
	}
	v.objectIndexes[publicPath] = loaded
	return loaded
}

// buildObjectResourceIndex is the uncached index read: resolve each bsr
// row's mesh SOURCE paths (renderMeshSection preferred, the client order)
// to PUBLIC mesh JSON paths through the meshFiles table.
/*
================
buildObjectResourceIndex
================
*/
func (v *WaterValidator) buildObjectResourceIndex(publicPath string) *objectResourceIndex {
	parsed := &objectResourceIndexJSON{}
	if !v.readJSON(publicPath, parsed) {
		return nil
	}
	guildPortals := make(map[string]bool)
	publicBySource := make(map[string]string, len(parsed.MeshFiles))
	for _, mesh := range parsed.MeshFiles {
		meshPath := mesh.Path
		if meshPath == "" {
			meshPath = mesh.PublicPath
		}
		if mesh.SourcePath != "" && meshPath != "" {
			publicBySource[mesh.SourcePath] = meshPath
			if guildPortalPath(mesh.SourcePath) {
				guildPortals[meshPath] = true
			}
		}
	}
	index := &objectResourceIndex{guildPortals: guildPortals, meshPublicPathsByObjectID: make(map[int][]string, len(parsed.Bsr))}
	for _, bsr := range parsed.Bsr {
		objectID, ok := jsonInt(bsr.ObjectID)
		if !ok || objectID <= 0 {
			continue
		}
		sourcePaths := bsr.RenderMeshSection.Paths
		if len(sourcePaths) == 0 {
			sourcePaths = bsr.MeshPaths
		}
		var meshPublicPaths []string
		for _, sourcePath := range sourcePaths {
			if resolved := publicBySource[sourcePath]; resolved != "" {
				meshPublicPaths = append(meshPublicPaths, resolved)
			}
		}
		if len(meshPublicPaths) > 0 {
			index.meshPublicPathsByObjectID[objectID] = meshPublicPaths
		}
	}
	return index
}

// loadObjectNavMeshes loads (or answers from cache) the decoded object-nav
// meshes of one mesh JSON public path. Most meshes carry no nav payload;
// the empty slice is the cached negative. The read runs with v.mu
// released.
/*
================
loadObjectNavMeshes
================
*/
func (v *WaterValidator) loadObjectNavMeshes(publicPath string) []*objectNavMesh {
	v.mu.Lock()
	meshes, cached := v.objectNavMeshes[publicPath]
	v.mu.Unlock()
	if cached {
		return meshes
	}

	loaded := v.buildObjectNavMeshes(publicPath)

	v.mu.Lock()
	defer v.mu.Unlock()
	if meshes, cached := v.objectNavMeshes[publicPath]; cached {
		return meshes
	}
	v.objectNavMeshes[publicPath] = loaded
	return loaded
}

// buildObjectNavMeshes is the uncached mesh JSON read + payload decode,
// mirroring the client gate (decodeNativeObjectNavPayload): kind must be
// the preserved offset-7 tail, headerOffsets[7] must name the payload's
// byte offset, headerOffsets[11] is the flags word, and the section ends
// at the nearest higher header offset (offset 11 excluded, it is not an
// offset) or the mesh end. Undecodable payloads are dropped (fail open).
/*
================
buildObjectNavMeshes
================
*/
func (v *WaterValidator) buildObjectNavMeshes(publicPath string) []*objectNavMesh {
	parsed := &objectMeshFileJSON{}
	if !v.readJSON(publicPath, parsed) {
		return []*objectNavMesh{}
	}
	meshes := decodeObjectNavMeshes(parsed.Mesh)
	for _, m := range meshes {
		m.buildDeckIndex()
	}
	return meshes
}

/*
================
decodeObjectNavMeshes
================
*/
func decodeObjectNavMeshes(wire objectNavMeshWireJSON) []*objectNavMesh {
	headers := wire.HeaderOffsets
	navOffset := 0
	if len(headers) > 7 {
		navOffset = headers[7]
	}
	navFlags := 0
	if len(headers) > 11 {
		navFlags = headers[11]
	}
	meshByteLength, _ := jsonInt(wire.ByteLength)
	meshes := []*objectNavMesh{}
	if navOffset == 0 {
		return meshes
	}
	for _, payload := range wire.NativePayloads {
		if payload.Kind != "bms-offset7-post-payload-tail" {
			continue
		}
		byteOffset, okOffset := jsonInt(payload.ByteOffset)
		payloadByteLength, okLength := jsonInt(payload.ByteLength)
		if !okOffset || !okLength || byteOffset != navOffset {
			continue
		}
		sectionEnd := meshByteLength
		for i, header := range headers {
			if i == 11 {
				continue
			}
			if header > byteOffset && header < sectionEnd {
				sectionEnd = header
			}
		}
		sectionByteLength := sectionEnd - byteOffset
		if sectionByteLength > payloadByteLength {
			sectionByteLength = payloadByteLength
		}
		if sectionByteLength <= 0 {
			continue
		}
		raw, err := base64.StdEncoding.DecodeString(payload.RawBase64)
		if err != nil || len(raw) < sectionByteLength {
			continue
		}
		mesh, err := decodeObjectNavPayload(raw[:sectionByteLength], navFlags)
		if err != nil || mesh.cellCount() == 0 {
			continue
		}
		meshes = append(meshes, mesh)
	}
	return meshes
}

// ---- resolved placement sets (per surface + sector offset) ----

// resolvedObjectNav is one placement whose asset resolved to at least one
// decoded object-nav mesh - the unit the per-move queries iterate.
/*
================
resolvedObjectNav
================
*/
type resolvedObjectNav struct {
	placement      objectNavPlacement
	meshes         []*objectNavMesh
	cosYaw, sinYaw float64 // immutable outdoor placement rotation, computed at cache construction
	// gateZone is the structure-zone codename this placement's objectstring
	// row names, or "" when it is no gate (event_zone_gate.go). A mesh cell
	// named "event"/"EVENT" then carries this zone; a cell named
	// "<codename>_r<yaw>" carries its own.
	gateZone string
	// fortress says the placement's region holds a fortress building
	// (fortress_ground.go).
	fortress bool
	// reach bounds everything the chord scans consult for this placement
	// (objectnav_reach.go): a chord that misses it can find nothing here.
	reach objectReach
}

// objectNavSetKey addresses one region entry's resolved placement set.
// Surfaces are load-once and cached for the validator's lifetime, so the
// pointer is a stable identity.
/*
================
objectNavSetKey
================
*/
type objectNavSetKey struct {
	surface *groundSurface
	offset  int64
}

// objectNavSetForOffset loads (or answers from cache) the resolved
// object-nav placements of one region entry: placements whose assetId
// resolves through the resource index to at least one decodable nav mesh.
// This collapses the per-query index/mesh cache traffic (one lock acquire
// per warm query instead of one per placement) - the movement planes call
// it per accepted move. The build runs with v.mu released.
/*
================
objectNavSetForOffset
================
*/
func (v *WaterValidator) objectNavSetForOffset(surface *groundSurface, dxRegion, dzRegion int) []resolvedObjectNav {
	set, _ := v.objectNavSetReach(surface, dxRegion, dzRegion)
	return set
}

/*
================
objectNavSetEntry

One cached resolved placement set with its union reach
(objectnav_reach.go): a chord that misses the reach can skip the whole
set. Both are cached and read together, in one map lookup - the warm
path runs up to eighteen times per deck-stand probe (#4587).
================
*/
type objectNavSetEntry struct {
	set   []resolvedObjectNav
	reach objectReach
}

/*
================
objectNavSetReach

The cached set and its union reach (objectnav_reach.go), resolved together.
================
*/
func (v *WaterValidator) objectNavSetReach(surface *groundSurface, dxRegion, dzRegion int) ([]resolvedObjectNav, objectReach) {
	key := objectNavSetKey{surface: surface, offset: offsetKey(dxRegion, dzRegion)}
	v.mu.Lock()
	entry, cached := v.objectNavSets[key]
	v.mu.Unlock()
	if cached {
		return entry.set, entry.reach
	}

	v.cacheMisses.Add(1)
	built := v.buildObjectNavSet(surface, key.offset)
	builtReach := unionReach(built)

	v.mu.Lock()
	defer v.mu.Unlock()
	if entry, cached := v.objectNavSets[key]; cached {
		return entry.set, entry.reach
	}
	v.objectNavSets[key] = objectNavSetEntry{set: built, reach: builtReach}
	return built, builtReach
}

// buildObjectNavSet is the uncached resolution (empty slice = the cached
// negative; absent index or undecodable meshes degrade to fewer entries,
// never an error - the package's fail-open standard).
/*
================
buildObjectNavSet
================
*/
func (v *WaterValidator) buildObjectNavSet(surface *groundSurface, offset int64) []resolvedObjectNav {
	placements := surface.objectPlacementsByOffset[offset]
	if len(placements) == 0 {
		return nil
	}
	index := v.loadObjectResourceIndex(surface.objectResourceIndexPublicPath)
	if index == nil {
		return nil
	}
	zones := v.loadStructureZones()
	set := make([]resolvedObjectNav, 0, len(placements))
	for _, placement := range placements {
		var meshes []*objectNavMesh
		for _, meshPath := range index.meshPublicPathsByObjectID[placement.assetID] {
			rows := v.loadObjectNavMeshes(meshPath)
			if index.guildPortals[meshPath] {
				rows = portalExitMeshes(rows)
			}
			meshes = append(meshes, rows...)
		}
		if len(meshes) > 0 {
			entry := resolvedObjectNav{placement: placement, meshes: meshes, cosYaw: math.Cos(placement.yaw), sinYaw: math.Sin(placement.yaw)}
			entry.gateZone = zones.zoneForPlacement(placement, surface.seedRegionID)
			if !v.scanEveryPlacement {
				entry.reach = newObjectReach(&entry)
			}
			set = append(set, entry)
		}
	}
	markFortressGround(set)
	return set
}
