/*
===========================================================================

world-decals.ts - ground decals conformed to the terrain: footprints, the
selection ring, the Seal of Sun drop rings and the coloured ground rings

Owns the terrain interaction cells of the drawn scene (rebuilt when the
scene changes), each decal's retained draw and the inputs it was built
for. Shadows and ground picks read the same cells (cells).

===========================================================================
*/
import type { Pose } from "@/engine/contracts/gameplay";
import type { Footprint } from "@/engine/contracts/footprint";
import type { WorldScene } from "@/engine/contracts/scene";
import type { SunDropMarker } from "@/engine/contracts/sun-drop-marker";
import type { GroundRing } from "@/engine/contracts/ground-ring";
import type { GeometryCommands, GeometryDraw, ImageCommands, ImageDraw } from "../internal/gpu-contract";
import { footprintGeometry, footprintTextures } from "@/engine/foundation/rendering/footprints";
import {
	selectionDecalGeometry,
	selectionTextures,
	terrainInteractionCells
} from "@/engine/foundation/rendering/terrain-interaction";
import { regionRelativeXZ, sameCoordinateSpace } from "@/engine/foundation/world/world-space";
import type { WorldImages } from "./world-images";

// A footprint lasts this long (8ABFD0) and fades over its last 1020 ms in
// whole alpha steps.
const FOOTPRINT_SECONDS = 20;
const FOOTPRINT_FADE_SECONDS = 1.02;
const ALPHA_STEPS = 255;
// The footprint texture of sand, and of every other surface.
const FOOTPRINT_SAND = 0;
const FOOTPRINT_OTHER = 1;
// The environment's ambient colour words a footprint takes.
const AMBIENT_FROM = 9;
const AMBIENT_TO = 12;
const BYTE_MASK = 255;
// updateMaterialColors flags: the diffuse colour.
const MATERIAL_DIFFUSE = 2;
// Port-only (#1640): the Seal of Sun ring, gold, breathing slowly.
const SUN_MARKER_ALPHA = .55;
const SUN_MARKER_PULSE = .2;
const SUN_MARKER_RATE = 2.2;
const HALF = .5;
const SUN_MARKER_COLOR = new Float32Array( [ 1, 215 / 255, 80 / 255 ] );
// Port-only, custom: a ground ring (an Enraged unique's) is steady and
// half transparent, so the ground shows through it (owner, in-game test).
const GROUND_RING_ALPHA = .5;
// The selection ring's four texture paths, resolved once: the decal and
// every ground ring index them each frame.
const SELECTION_TEXTURES = selectionTextures();
const IDENTITY = new Float32Array( [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] );
const NEUTRAL = [ 1, 1, 1 ];

/*
================
DecalState

The selection ring's pose and texture slot.
================
*/
export type DecalState = { readonly pose: Pose; readonly slot: 0 | 1 | 2 | 3; } | null;

/*
================
RingRow

One ground ring's retained draw: what it was built for (image, width and
scene-relative point) and its vertex count, which an in-place rewrite
must keep.
================
*/
type RingRow = {
	draw: GeometryDraw;
	scene: WorldScene;
	image: ImageDraw;
	vertices: number;
	size: number;
	x: number;
	y: number;
	z: number;
};

/*
================
DecalPorts

The drawn scene and the frame's environment block.
================
*/
export type DecalPorts = {
	images: WorldImages;
	scene: () => WorldScene | null;
	environment: () => Float32Array | null;
};

/*
================
createWorldDecals
================
*/
export function createWorldDecals( ports: DecalPorts ) {
	const images = ports.images;
	let interactionScene: WorldScene | null = null, interactionCells = terrainInteractionCells( null );
	let decalState: DecalState = null;
	let decalDraw: GeometryDraw | null = null, decalVertexCount = 0, decalSlot = -1;
	// The point the retained decal geometry was built for; decalValid false
	// forces a rebuild (new interaction cells, GPU loss).
	let decalValid = false, decalBuiltSlot = -1, decalImage: ImageDraw | null = null;
	const decalPoint: [number, number, number] = [ 0, 0, 0 ];
	let footprints: readonly Footprint[] = [];
	const footprintDraws = new Map<number, { draw: GeometryDraw; scene: WorldScene; image: ImageDraw; }>();
	let markers: readonly SunDropMarker[] = [];
	const markerDraws = new Map<number, { draw: GeometryDraw; scene: WorldScene; }>();
	// Per-frame scratch: the live ids, the footprint colour, the outputs.
	const liveIds = new Set<number>(), footprintColor = new Float32Array( 3 );
	let footprintList: GeometryDraw[] = [], markerList: GeometryDraw[] = [];
	let groundRings: readonly GroundRing[] = [];
	const ringDraws = new Map<number, RingRow>();
	const ringList: GeometryDraw[] = [], ringColor = new Float32Array( 3 );
	const ringAlpha = new Float32Array( [ GROUND_RING_ALPHA ] );

	/*
	================
	cells

	The drawn scene's interaction cells, rebuilt when the scene changed.
	================
	*/
	function cells() {
		const scene = ports.scene();
		if ( interactionScene === scene ) return interactionCells;
		interactionScene = scene;
		interactionCells = terrainInteractionCells( scene );
		decalValid = false;
		return interactionCells;
	}

	/*
	================
	retireFootprints

	Releases footprints that expired or belong to another scene.
	================
	*/
	function retireFootprints( geometry: GeometryCommands, seconds: number, scene: WorldScene | null ) {
		liveIds.clear();
		for ( const footprint of footprints ) {
			if ( seconds < footprint.started + FOOTPRINT_SECONDS ) liveIds.add( footprint.id );
		}
		for ( const [id, row] of footprintDraws ) {
			if ( liveIds.has( id ) && row.scene === scene ) continue;
			geometry.release( row.draw );
			footprintDraws.delete( id );
		}
	}

	/*
	================
	footprintRow

	footprint's draw for image: kept, or built again for a new image.
	================
	*/
	function footprintRow( geometry: GeometryCommands, scene: WorldScene, footprint: Footprint, image: ImageDraw ) {
		let row = footprintDraws.get( footprint.id );
		if ( row?.image === image ) return row;
		if ( row ) geometry.release( row.draw );
		const pose = footprint.pose, [px, pz] = regionRelativeXZ( scene.originRegion, pose );
		const data = footprintGeometry( cells(), [ px, pose.y, pz ], footprint.yaw, footprint.right );
		if ( !data ) return undefined;
		row = { draw: geometry.upload( data, image ), scene, image };
		footprintDraws.set( footprint.id, row );
		return row;
	}

	/*
	================
	writeFootprintColor

	The environment's ambient colour in whole bytes, as 8ABFD0 takes it.
	================
	*/
	function writeFootprintColor() {
		const environment = ports.environment();
		for ( let n = 0; n < footprintColor.length; n++ ) {
			const value = environment ? environment[AMBIENT_FROM + n]! : NEUTRAL[n]!;
			footprintColor[n] = (Math.trunc( value * ALPHA_STEPS ) & BYTE_MASK) / ALPHA_STEPS;
		}
	}

	/*
	================
	footprintDraw

	One live footprint's faded draw, or undefined.
	================
	*/
	function footprintDraw(
		geometry: GeometryCommands,
		textures: ImageCommands,
		scene: WorldScene,
		footprint: Footprint,
		seconds: number
	) {
		if ( !liveIds.has( footprint.id ) || !sameCoordinateSpace( footprint.pose.regionId, scene.originRegion ) ) {
			return;
		}
		const path = footprintTextures()[footprint.surface === "SAND" ? FOOTPRINT_SAND : FOOTPRINT_OTHER]!;
		const image = images.flatDraw( textures, path );
		if ( !image ) return undefined;
		const row = footprintRow( geometry, scene, footprint, image );
		if ( !row ) return undefined;
		const left = Math.max( 0, footprint.started + FOOTPRINT_SECONDS - seconds ) / FOOTPRINT_FADE_SECONDS;
		const alpha = Math.floor( ALPHA_STEPS * Math.min( 1, left ) ) / ALPHA_STEPS;
		geometry.updateMaterialColors( row.draw, footprintColor, MATERIAL_DIFFUSE );
		row.draw = geometry.updateInstances( row.draw, IDENTITY, new Float32Array( [ alpha ] ) );
		return row.draw;
	}

	/*
	================
	prepareFootprints
	================
	*/
	function prepareFootprints( geometry: GeometryCommands, textures: ImageCommands, seconds: number ) {
		const scene = ports.scene();
		retireFootprints( geometry, seconds, scene );
		footprintList = [];
		if ( !scene || scene.residency === "frontend" ) return footprintList;
		writeFootprintColor();
		for ( const footprint of footprints ) {
			const draw = footprintDraw( geometry, textures, scene, footprint, seconds );
			if ( draw ) footprintList.push( draw );
		}
		return footprintList;
	}

	/*
	================
	retireMarkers
	================
	*/
	function retireMarkers( geometry: GeometryCommands, scene: WorldScene | null ) {
		liveIds.clear();
		for ( const marker of markers ) liveIds.add( marker.gid );
		for ( const [gid, row] of markerDraws ) {
			if ( liveIds.has( gid ) && row.scene === scene ) continue;
			geometry.release( row.draw );
			markerDraws.delete( gid );
		}
	}

	/*
	================
	markerDraw

	One ring's draw, built once and conformed to the terrain.
	================
	*/
	function markerDraw( geometry: GeometryCommands, scene: WorldScene, marker: SunDropMarker, image: ImageDraw ) {
		if ( !sameCoordinateSpace( marker.pose.regionId, scene.originRegion ) ) return undefined;
		let row = markerDraws.get( marker.gid );
		if ( row ) return row;
		const [px, pz] = regionRelativeXZ( scene.originRegion, marker.pose );
		const data = selectionDecalGeometry( cells(), [ px, marker.pose.y, pz ] );
		if ( !data ) return undefined;
		row = { draw: geometry.upload( data, image ), scene };
		markerDraws.set( marker.gid, row );
		return row;
	}

	/*
	================
	prepareSunMarkers

	One soft gold ring under each admitted Seal of Sun drop, conformed
	to the terrain like the selection decal and breathing slowly. A
	marker that leaves the published list releases its draw.
	================
	*/
	function prepareSunMarkers( geometry: GeometryCommands, textures: ImageCommands, seconds: number ) {
		const scene = ports.scene();
		retireMarkers( geometry, scene );
		markerList = [];
		if ( !scene || scene.residency === "frontend" || !markers.length ) return markerList;
		cells();
		const image = images.flatDraw( textures, SELECTION_TEXTURES[0]! );
		if ( !image ) return markerList;
		const pulse = HALF + HALF * Math.sin( seconds * SUN_MARKER_RATE );
		const alpha = new Float32Array( [ SUN_MARKER_ALPHA + SUN_MARKER_PULSE * pulse ] );
		for ( const marker of markers ) {
			const row = markerDraw( geometry, scene, marker, image );
			if ( !row ) continue;
			geometry.updateMaterialColors( row.draw, SUN_MARKER_COLOR, MATERIAL_DIFFUSE );
			row.draw = geometry.updateInstances( row.draw, IDENTITY, alpha );
			markerList.push( row.draw );
		}
		return markerList;
	}

	/*
	================
	retireRings

	Releases the rings no longer published or built for another scene.
	================
	*/
	function retireRings( geometry: GeometryCommands, scene: WorldScene | null ) {
		liveIds.clear();
		for ( const ring of groundRings ) liveIds.add( ring.gid );
		for ( const [gid, row] of ringDraws ) {
			if ( liveIds.has( gid ) && row.scene === scene ) continue;
			geometry.release( row.draw );
			ringDraws.delete( gid );
		}
	}

	/*
	================
	ringRow

	ring's draw at its pose this frame: kept while it stands still,
	rewritten in place when it moved (the vertex count held), else
	uploaded again.
	================
	*/
	function ringRow( geometry: GeometryCommands, scene: WorldScene, ring: GroundRing, image: ImageDraw ) {
		const [x, z] = regionRelativeXZ( scene.originRegion, ring.pose ), y = ring.pose.y;
		let row = ringDraws.get( ring.gid );
		if ( row && row.image === image && row.size === ring.size && row.x === x && row.y === y && row.z === z ) {
			return row;
		}
		const data = selectionDecalGeometry( cells(), [ x, y, z ], ring.size );
		if ( !data ) return undefined;
		if ( row && row.image === image && row.vertices === data.positions.length ) {
			geometry.updatePositions( row.draw, data.positions, undefined, data.uvs );
		} else {
			if ( row ) geometry.release( row.draw );
			const draw = geometry.upload( { ...data, dynamicVertices: true }, image );
			row = { draw, scene, image, vertices: data.positions.length, size: 0, x: 0, y: 0, z: 0 };
			ringDraws.set( ring.gid, row );
		}
		row.size = ring.size;
		row.x = x;
		row.y = y;
		row.z = z;
		return row;
	}

	/*
	================
	prepareGroundRings

	Port-only, custom: each published ring under its wearer, the native
	selection ring of its slot in its colour and width, conformed to the
	terrain like the selection decal and redrawn wherever the wearer
	stands this frame.
	================
	*/
	function prepareGroundRings( geometry: GeometryCommands, textures: ImageCommands ): readonly GeometryDraw[] {
		const scene = ports.scene();
		retireRings( geometry, scene );
		ringList.length = 0;
		if ( !scene || scene.residency === "frontend" || !groundRings.length ) return ringList;
		cells();
		for ( const ring of groundRings ) {
			const image = sameCoordinateSpace( ring.pose.regionId, scene.originRegion ) ?
				images.flatDraw( textures, SELECTION_TEXTURES[ring.slot]! ) :
				undefined;
			const row = image && ringRow( geometry, scene, ring, image );
			if ( !row ) continue;
			ringColor.set( ring.tint );
			geometry.updateMaterialColors( row.draw, ringColor, MATERIAL_DIFFUSE );
			row.draw = geometry.updateInstances( row.draw, IDENTITY, ringAlpha );
			ringList.push( row.draw );
		}
		return ringList;
	}

	/*
	================
	decalCurrent

	Whether the retained decal still shows slot at point with image.
	================
	*/
	function decalCurrent( slot: number, x: number, y: number, z: number, image: ImageDraw | undefined ): boolean {
		return decalValid && decalBuiltSlot === slot && decalPoint[0] === x && decalPoint[1] === y &&
			decalPoint[2] === z && !!decalDraw && decalImage === image;
	}

	/*
	================
	buildDecal

	The decal's geometry at point: rewritten in place when its shape and
	image hold, else uploaded again.
	================
	*/
	function buildDecal( geometry: GeometryCommands, image: ImageDraw, slot: number, point: [number, number, number] ) {
		const data = selectionDecalGeometry( cells(), point );
		if ( !data ) return false;
		if ( decalDraw && decalVertexCount === data.positions.length && decalSlot === slot && decalImage === image ) {
			geometry.updatePositions( decalDraw, data.positions, undefined, data.uvs );
		} else {
			if ( decalDraw ) geometry.release( decalDraw );
			decalDraw = geometry.upload( { ...data, dynamicVertices: true }, image );
			decalVertexCount = data.positions.length;
			decalSlot = slot;
		}
		decalImage = image;
		decalValid = true;
		decalBuiltSlot = slot;
		decalPoint[0] = point[0];
		decalPoint[1] = point[1];
		decalPoint[2] = point[2];
		return true;
	}

	/*
	================
	prepareDecal
	================
	*/
	function prepareDecal( geometry: GeometryCommands, textures: ImageCommands ): readonly GeometryDraw[] {
		cells();
		const scene = ports.scene();
		if ( !scene || scene.residency === "frontend" || !decalState ) return [];
		const pose = decalState.pose, slot = decalState.slot;
		if ( !sameCoordinateSpace( pose.regionId, scene.originRegion ) ) return [];
		const path = SELECTION_TEXTURES[slot]!;
		if ( !images.has( path ) ) return [];
		const [x, z] = regionRelativeXZ( scene.originRegion, pose );
		if ( decalCurrent( slot, x, pose.y, z, images.drawOf( path ) ) ) return [ decalDraw! ];
		const image = images.flatDraw( textures, path )!;
		return buildDecal( geometry, image, slot, [ x, pose.y, z ] ) ? [ decalDraw! ] : [];
	}

	return {
		cells,
		prepareDecal,
		prepareFootprints,
		prepareSunMarkers,
		prepareGroundRings,
		footprints( value: readonly Footprint[] ) {
			footprints = value;
		},
		sunDropMarkers( value: readonly SunDropMarker[] ) {
			markers = value;
		},
		groundRings( value: readonly GroundRing[] ) {
			groundRings = value;
		},
		selectionDecal( value: DecalState ) {
			decalState = value ? { pose: { ...value.pose }, slot: value.slot } : null;
		},
		/*
		================
		invalidate

		The device is gone: every retained decal draw with it.
		================
		*/
		invalidate() {
			footprintDraws.clear();
			ringDraws.clear();
			decalImage = null;
			decalDraw = null;
			decalValid = false;
			interactionScene = null;
			interactionCells.clear();
		},
		/*
		================
		dispose
		================
		*/
		dispose( geometry: GeometryCommands | null ) {
			for ( const row of footprintDraws.values() ) geometry?.release( row.draw );
			footprintDraws.clear();
			for ( const row of ringDraws.values() ) geometry?.release( row.draw );
			ringDraws.clear();
			groundRings = [];
			footprints = [];
			if ( decalDraw ) geometry?.release( decalDraw );
			decalDraw = null;
			interactionCells.clear();
			interactionScene = null;
			decalState = null;
		}
	};
}

export type WorldDecals = ReturnType<typeof createWorldDecals>;
