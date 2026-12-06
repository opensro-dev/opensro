/*
===========================================================================

dungeonSoundTiles.mjs - the footstep surface grid of a dungeon region

A dungeon bundle carries no terrain tile grid: its floors are the DOF
blocks' own nav meshes, so the outdoor sampler has nothing to read
indoors (#5802). What the shipped data carries is exactly which floor
mesh covers each point and which texture that mesh is drawn with. This
module rasterizes the placed block nav cells over the region frame at
the native 20-unit tile size, stamps each covered tile with one layer
per distinct floor height (the covering mesh's floor texture at that
height, #5822), and classifies those textures through the catalog
table below, so the client sampler can answer the surface of the
floor a pose stands on, not of the lowest floor under it. A tile's
water layer takes the water surface when a dungeon water sheet sits
on that layer. Ground no cell covers stays unclassified, which the
sampler already answers with the unclassified surface (#5538).

===========================================================================
*/

import { resolveBmtTexturePath } from "../objects/formats.mjs";
import { normalizeAssetPath } from "../paths.mjs";

// The native navmesh tile edge, in world units (parseNavmesh.mjs).
const SOUND_TILE_SIZE = 20;
// Surface indices of the native footstep table (terrain-sounds.ts):
// only the rows a dungeon floor texture can name are classified here.
const SURFACE_WATER = 7;
const SURFACE_STONE = 3;
const SURFACE_WOOD = 5;
// A water surface this far above the floor under it is still the
// surface a step lands in; a sheet floating higher is a ceiling or a
// tank seen from below, not the floor's answer.
const WATER_MAX_RISE = 6;
// A water surface this far below the floor is under the floorboards,
// not over them.
const WATER_MAX_SINK = 0.5;
// Two stamps this close in height are one authored floor read twice
// (coplanar meshes tiling one plane); a stacked floor stands at least
// a step above the one under it. Layers merge inside this band, and
// the first stamp in the band keeps its texture.
const LAYER_HEIGHT_BAND = 0.1;
// The classification catalog: texture file-name fragments, first match
// wins. The outdoor catalog (navmesh/tile2d.ifo) classifies each tile
// texture by the game's authors; dungeon floor textures have no rows
// there, so the build reads the same authored identity the names carry
// (a stone_room floor is stone). A texture no fragment names stays
// unclassified (surface 0), never guessed further.
const TEXTURE_SURFACE_RULES = [
	[ "water", SURFACE_WATER ],
	[ "wood", SURFACE_WOOD ],
	[ "deck", SURFACE_WOOD ],
	[ "plank", SURFACE_WOOD ],
	[ "stone", SURFACE_STONE ],
	[ "marble", SURFACE_STONE ],
	[ "rock", SURFACE_STONE ],
	[ "brick", SURFACE_STONE ],
	[ "tile", SURFACE_STONE ]
];
// BMS offset-7 payload kind (objects/formats.mjs).
const NAV_PAYLOAD_KIND = "bms-offset7-post-payload-tail";
// Header word 11 of a BMS is its nav flags, not an offset (formats.mjs).
const BMS_FLAGS_WORD = 11;
// The bits CRTNavMeshObj_Load tests in the nav flags word.
const NAV_KNOWN_FLAGS = 7;
// The optional per-cell event byte rides on nav flag bit 1.
const NAV_FLAG_CELL_EVENT = 2;
// The catalog key of the one textureless row: a water tile.
const WATER_TEXTURE_KEY = "<dungeon-water>";

/*
================
classifyDungeonFloorTexture

The surface index a floor texture's catalog row carries, or undefined
when the texture is unclassified ground.
================
*/
export function classifyDungeonFloorTexture( textureFileName ) {
	const name = textureFileName.toLowerCase();
	for ( const [fragment, surface] of TEXTURE_SURFACE_RULES ) {
		if ( name.includes( fragment ) ) return surface;
	}
	return undefined;
}

/*
================
createDungeonTileCatalog

The region's texture classification catalog: textures register on
first use and keep their id for the whole region, so the tile grid
and the published rows agree by construction. Ids start at 1; tile
value 0 is the unclassified ground every sampler already knows.
================
*/
export function createDungeonTileCatalog() {
	const ids = new Map();
	const rows = [];
	return {
		register( texture ) {
			const key = texture.texturePath;
			let id = ids.get( key );
			if ( id !== undefined ) return id;
			id = rows.length + 1;
			ids.set( key, id );
			const flags = classifyDungeonFloorTexture( texture.textureName );
			rows.push( {
				textureId: id,
				...(flags !== undefined ? { flags } : {}),
				...(texture.imagePublicPath ? { imagePublicPath: texture.imagePublicPath } : {})
			} );
			return id;
		},
		waterTextureId() {
			let id = ids.get( WATER_TEXTURE_KEY );
			if ( id !== undefined ) return id;
			id = rows.length + 1;
			ids.set( WATER_TEXTURE_KEY, id );
			rows.push( { textureId: id, flags: SURFACE_WATER } );
			return id;
		},
		rows() {
			return rows;
		}
	};
}

/*
================
buildDungeonSoundTiles

Rasterize one dungeon region's floor coverage. blocks are the DOF
block rows (path, position, yaw), navResources the manifest's decoded
object-nav publication, objectResources the region bundle's own object
resources (bsr/materialSets/meshes/textures), waterSurfaces the
region's resolved dungeon water. Returns the navmesh region row and
the tile catalog rows for the bundle, or undefined when the region
has no walkable floor mesh at all.
================
*/
export function buildDungeonSoundTiles( input ) {
	const catalog = createDungeonTileCatalog();
	const placements = floorPlacements( input, catalog );
	if ( !placements.length ) return undefined;
	const frame = gridFrame( placements );
	const tileCount = frame.tilesX * frame.tilesZ;
	// One layer per distinct floor height over the tile, ascending:
	// stacked floors each keep their own surface (#5822), where a
	// single lowest-floor grid answered a walkway with the ground
	// under it. tileTextureIds keeps the lowest layer's texture, the
	// answer readers without the layers have always had.
	const tileLayers = Array.from( { length: tileCount }, () => [] );
	for ( const placement of placements ) stampPlacement( placement, frame, tileLayers );
	stampWater( input.waterSurfaces ?? [], frame, tileLayers, catalog );
	const textureIds = new Uint16Array( tileCount );
	const layerOffsets = new Uint32Array( tileCount + 1 );
	for ( let i = 0; i < tileCount; i++ ) {
		textureIds[i] = tileLayers[i][0]?.textureId ?? 0;
		layerOffsets[i + 1] = layerOffsets[i] + tileLayers[i].length;
	}
	const layerHeights = new Float32Array( layerOffsets[tileCount] );
	const layerTextureIds = new Uint16Array( layerOffsets[tileCount] );
	for ( let i = 0; i < tileCount; i++ ) {
		for ( let j = 0; j < tileLayers[i].length; j++ ) {
			layerHeights[layerOffsets[i] + j] = tileLayers[i][j].height;
			layerTextureIds[layerOffsets[i] + j] = tileLayers[i][j].textureId;
		}
	}
	return {
		region: {
			dx: 0,
			dz: 0,
			tileTextureIds: base64Uint16( textureIds ),
			tileLayerOffsets: base64Uint32( layerOffsets ),
			tileLayerHeights: base64Float32( layerHeights ),
			tileLayerTextureIds: base64Uint16( layerTextureIds ),
			tileOriginX: frame.originX,
			tileOriginZ: frame.originZ,
			tilesX: frame.tilesX,
			tilesZ: frame.tilesZ
		},
		referencedTiles: catalog.rows()
	};
}

/*
================
floorPlacements

One entry per placed block mesh that carries a nav payload: its cells
in region frame plus the catalog id of the floor texture the mesh is
drawn with. The transform mirrors the client clipper's own frame
(dungeon-navigation: a block's meshes sit at the block position under
its yaw).
================
*/
function floorPlacements( input, catalog ) {
	const navMeshes = new Map(
		(input.navResources.meshes ?? []).map( row => [ normalizeAssetPath( row.sourcePath ), row ] )
	);
	const navBsr = new Map(
		(input.navResources.bsr ?? []).map( row => [ normalizeAssetPath( row.sourcePath ), row ] )
	);
	const placements = [];
	for ( const block of input.blocks ) {
		const bsr = navBsr.get( normalizeAssetPath( block.path ) );
		if ( !bsr ) continue;
		const textureByMesh = meshTextures( input.objectResources, block.path, catalog );
		for ( const meshPath of bsr.renderMeshSection?.paths ?? bsr.meshPaths ?? [] ) {
			const key = normalizeAssetPath( meshPath );
			const wire = navMeshes.get( key );
			const textureId = textureByMesh.get( key );
			if ( !wire || textureId === undefined ) continue;
			const cells = decodeNavCells( wire );
			if ( !cells ) continue;
			placements.push( placeCells( cells, block, textureId ) );
		}
	}
	return placements;
}

/*
================
meshTextures

Map a block BSR's meshes to catalog texture ids: the mesh's authored
material, resolved inside the material sets the BSR itself carries
(the same by-name lookup the renderer performs), then to the texture
file and its published image. A mesh whose material chain is
incomplete is skipped, leaving its floor unclassified rather than
misclassified.
================
*/
function meshTextures( objectResources, blockPath, catalog ) {
	const bsr = (objectResources.bsr ?? []).find(
		row => normalizeAssetPath( row.sourcePath ) === normalizeAssetPath( blockPath )
	);
	const result = new Map();
	if ( !bsr ) return result;
	const sets = new Map(
		(objectResources.materialSets ?? []).map( row => [ normalizeAssetPath( row.sourcePath ), row ] )
	);
	const materials = new Map();
	for ( const setPath of bsr.materialPaths ?? [] ) {
		const set = sets.get( normalizeAssetPath( setPath ) );
		for ( const material of set?.materials ?? [] ) {
			if ( !materials.has( material.name.toLowerCase() ) ) {
				materials.set( material.name.toLowerCase(), { material, setPath } );
			}
		}
	}
	const meshes = new Map(
		(objectResources.meshes ?? []).map( row => [ normalizeAssetPath( row.sourcePath ), row ] )
	);
	const textures = objectResources.textures ?? [];
	for ( const meshPath of bsr.renderMeshSection?.paths ?? bsr.meshPaths ?? [] ) {
		const key = normalizeAssetPath( meshPath );
		const mesh = meshes.get( key );
		const found = materials.get( (mesh?.metadata?.materialName ?? "").toLowerCase() );
		if ( !mesh || !found ) continue;
		const texturePath = resolveBmtTexturePath( found.setPath, found.material.textureName );
		const image = textures.find(
			row => normalizeAssetPath( row.sourcePath ) === normalizeAssetPath( texturePath )
		);
		result.set(
			key,
			catalog.register( {
				texturePath: normalizeAssetPath( texturePath ),
				textureName: found.material.textureName,
				imagePublicPath: image?.imagePublicPath
			} )
		);
	}
	return result;
}

/*
================
decodeNavCells

The vertices and floor cells of one BMS offset-7 nav payload - the
build-side twin of the client's object-navigation decode, bounded the
same way. Returns null for a payload that does not parse.
================
*/
function decodeNavCells( wire ) {
	const offsets = wire.headerOffsets;
	if ( !Array.isArray( offsets ) || !offsets[7] ) return null;
	const payload = (wire.nativePayloads ?? []).find(
		row => row.kind === NAV_PAYLOAD_KIND && row.byteOffset === offsets[7]
	);
	if ( !payload ) return null;
	const raw = Buffer.from( payload.rawBase64, "base64" );
	const end = Math.min(
		wire.byteLength,
		...offsets.filter( ( n, i ) => i !== BMS_FLAGS_WORD && n > offsets[7] )
	);
	const size = end - offsets[7];
	if ( !(size > 0) || size > raw.length ) return null;
	const flags = (offsets[BMS_FLAGS_WORD] ?? 0) & NAV_KNOWN_FLAGS;
	let o = 0;
	const take = ( n ) => {
		if ( o + n > size ) throw new Error( "Truncated dungeon nav payload" );
		const at = o;
		o += n;
		return at;
	};
	const u8 = () => raw[take( 1 )];
	const u16 = () => raw.readUInt16LE( take( 2 ) );
	const u32 = () => raw.readUInt32LE( take( 4 ) );
	const f32 = () => raw.readFloatLE( take( 4 ) );
	try {
		const vertexCount = u32();
		if ( vertexCount > 65536 ) return null;
		const vertices = new Float32Array( vertexCount * 3 );
		for ( let i = 0; i < vertexCount; i++ ) {
			vertices[i * 3] = f32();
			vertices[i * 3 + 1] = f32();
			vertices[i * 3 + 2] = f32();
			u8();
		}
		const cellCount = u32();
		if ( cellCount > 65536 ) return null;
		const cells = new Uint16Array( cellCount * 3 );
		for ( let i = 0; i < cellCount; i++ ) {
			for ( let k = 0; k < 3; k++ ) {
				const vertex = u16();
				if ( vertex >= vertexCount ) return null;
				cells[i * 3 + k] = vertex;
			}
			u16();
			if ( flags & NAV_FLAG_CELL_EVENT ) u8();
		}
		return { vertices, cells };
	} catch {
		return null;
	}
}

/*
================
placeCells

A placement's cells under its block transform: the region-frame
vertices plus each cell's texture id. The yaw rotation is the inverse
of the clipper's navLocal, so build and runtime agree on the frame by
construction.
================
*/
function placeCells( cells, block, textureId ) {
	const [px, py, pz] = block.position;
	const cos = Math.cos( block.yaw ), sin = Math.sin( block.yaw );
	const count = cells.vertices.length / 3;
	const world = new Float32Array( cells.vertices.length );
	for ( let i = 0; i < count; i++ ) {
		const lx = cells.vertices[i * 3], ly = cells.vertices[i * 3 + 1], lz = cells.vertices[i * 3 + 2];
		world[i * 3] = px + cos * lx - sin * lz;
		world[i * 3 + 1] = py + ly;
		world[i * 3 + 2] = pz + sin * lx + cos * lz;
	}
	return { vertices: world, cells: cells.cells, textureId };
}

/*
================
gridFrame

The tile frame over every placed cell: origin snapped down to whole
tiles so negative region coordinates keep their alignment.
================
*/
function gridFrame( placements ) {
	let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
	for ( const placement of placements ) {
		const v = placement.vertices;
		for ( let i = 0; i < v.length; i += 3 ) {
			minX = Math.min( minX, v[i] );
			maxX = Math.max( maxX, v[i] );
			minZ = Math.min( minZ, v[i + 2] );
			maxZ = Math.max( maxZ, v[i + 2] );
		}
	}
	const originX = Math.floor( minX / SOUND_TILE_SIZE ) * SOUND_TILE_SIZE;
	const originZ = Math.floor( minZ / SOUND_TILE_SIZE ) * SOUND_TILE_SIZE;
	return {
		originX,
		originZ,
		tilesX: Math.floor( (maxX - originX) / SOUND_TILE_SIZE ) + 1,
		tilesZ: Math.floor( (maxZ - originZ) / SOUND_TILE_SIZE ) + 1
	};
}

/*
================
stampPlacement

Write one placement's cells into the grid: a tile collects one layer
per distinct floor height covering its centre, so stacked floors each
keep the surface a step on them lands on (#5822).
================
*/
function stampPlacement( placement, frame, tileLayers ) {
	const { vertices, cells } = placement;
	for ( let c = 0; c < cells.length; c += 3 ) {
		const a = cells[c] * 3, b = cells[c + 1] * 3, d = cells[c + 2] * 3;
		const ax = vertices[a], ay = vertices[a + 1], az = vertices[a + 2];
		const bx = vertices[b], by = vertices[b + 1], bz = vertices[b + 2];
		const dx = vertices[d], dy = vertices[d + 1], dz = vertices[d + 2];
		const area = (bx - ax) * (dz - az) - (dx - ax) * (bz - az);
		if ( Math.abs( area ) < 1e-9 ) continue;
		const tx0 = Math.max( 0, Math.floor( (Math.min( ax, bx, dx ) - frame.originX) / SOUND_TILE_SIZE ) );
		const tx1 = Math.min(
			frame.tilesX - 1,
			Math.floor( (Math.max( ax, bx, dx ) - frame.originX) / SOUND_TILE_SIZE )
		);
		const tz0 = Math.max( 0, Math.floor( (Math.min( az, bz, dz ) - frame.originZ) / SOUND_TILE_SIZE ) );
		const tz1 = Math.min(
			frame.tilesZ - 1,
			Math.floor( (Math.max( az, bz, dz ) - frame.originZ) / SOUND_TILE_SIZE )
		);
		for ( let tz = tz0; tz <= tz1; tz++ ) {
			for ( let tx = tx0; tx <= tx1; tx++ ) {
				stampTile(
					placement,
					frame,
					tileLayers,
					tx,
					tz,
					[ ax, ay, az ],
					[ bx, by, bz ],
					[ dx, dy, dz ],
					area
				);
			}
		}
	}
}

/*
================
stampTile

One tile against one cell: barycentric coverage of the tile centre,
with the floor height interpolated on the cell's plane. The stamp
joins the tile's layer at its height: a layer already standing in
the band keeps the texture it holds (one floor read twice), a new
height takes its own layer in ascending order.
================
*/
function stampTile( placement, frame, tileLayers, tx, tz, a, b, d, area ) {
	const cx = frame.originX + (tx + 0.5) * SOUND_TILE_SIZE;
	const cz = frame.originZ + (tz + 0.5) * SOUND_TILE_SIZE;
	const w0 = ((b[0] - cx) * (d[2] - cz) - (d[0] - cx) * (b[2] - cz)) / area;
	const w1 = ((d[0] - cx) * (a[2] - cz) - (a[0] - cx) * (d[2] - cz)) / area;
	const w2 = 1 - w0 - w1;
	if ( w0 < 0 || w1 < 0 || w2 < 0 ) return;
	const y = w0 * a[1] + w1 * b[1] + w2 * d[1];
	const layers = tileLayers[tz * frame.tilesX + tx];
	let at = 0;
	while ( at < layers.length && layers[at].height < y - LAYER_HEIGHT_BAND ) at++;
	if ( at < layers.length && layers[at].height <= y + LAYER_HEIGHT_BAND ) return;
	layers.splice( at, 0, { height: y, textureId: placement.textureId } );
}

/*
================
stampWater

Tiles a dungeon water surface covers take the water surface on the
floor layer the sheet sits on: above it by no more than a wading
rise, and not sunk under it. A sheet over a lower floor leaves a
dry deck above it dry; only the layer it wets answers water. The
water catalog row is the one textureless row of the catalog - a
water tile's surface is the water itself.
================
*/
function stampWater( waterSurfaces, frame, tileLayers, catalog ) {
	for ( const surface of waterSurfaces ) {
		const v = surface.vertices;
		if ( !Array.isArray( v ) || v.length < 12 ) continue;
		const waterY = v[1];
		const minX = Math.min( v[0], v[3], v[6], v[9] ), maxX = Math.max( v[0], v[3], v[6], v[9] );
		const minZ = Math.min( v[2], v[5], v[8], v[11] ), maxZ = Math.max( v[2], v[5], v[8], v[11] );
		const tx0 = Math.max( 0, Math.floor( (minX - frame.originX) / SOUND_TILE_SIZE ) );
		const tx1 = Math.min( frame.tilesX - 1, Math.floor( (maxX - frame.originX) / SOUND_TILE_SIZE ) );
		const tz0 = Math.max( 0, Math.floor( (minZ - frame.originZ) / SOUND_TILE_SIZE ) );
		const tz1 = Math.min( frame.tilesZ - 1, Math.floor( (maxZ - frame.originZ) / SOUND_TILE_SIZE ) );
		for ( let tz = tz0; tz <= tz1; tz++ ) {
			for ( let tx = tx0; tx <= tx1; tx++ ) {
				stampWaterTile( tileLayers[tz * frame.tilesX + tx], waterY, catalog );
			}
		}
	}
}

/*
================
stampWaterTile

One tile's layers against one sheet: every layer the sheet sits on
takes the water surface.
================
*/
function stampWaterTile( layers, waterY, catalog ) {
	for ( const layer of layers ) {
		if ( waterY < layer.height - WATER_MAX_SINK || waterY - layer.height > WATER_MAX_RISE ) continue;
		layer.textureId = catalog.waterTextureId();
	}
}

/*
================
base64Uint16
================
*/
function base64Uint16( values ) {
	return Buffer.from( values.buffer, values.byteOffset, values.byteLength ).toString( "base64" );
}

/*
================
base64Uint32
================
*/
function base64Uint32( values ) {
	return Buffer.from( values.buffer, values.byteOffset, values.byteLength ).toString( "base64" );
}

/*
================
base64Float32
================
*/
function base64Float32( values ) {
	return Buffer.from( values.buffer, values.byteOffset, values.byteLength ).toString( "base64" );
}
