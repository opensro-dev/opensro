/*
===========================================================================

future-scene.ts - the one predicted neighbouring scene

While the displayed scene is ready and the player walks toward a sector
edge, the region beyond it is requested ahead: its objects and, while
slots stay free, its terrain. It never mutates the renderer until that region
becomes authoritative; then the transaction takes it (take) instead of
loading the region again. A neighbour that fails to load is not predicted
again until the walk leaves it or the pose goes.

===========================================================================
*/
import type { AssetOwner, AssetResult } from "@/engine/contracts/assets";
import type { Pose } from "@/engine/contracts/gameplay";
import { featuresAt } from "@/engine/foundation/world/plane";
import { sectorX, sectorY } from "@/engine/foundation/world/world-space";
import { isPublished, MAX_WORLD_BYTES, objectsPath, type RegionCatalog } from "./region-catalog";

// A pose this close to a sector's low edge, or past its high edge, while
// moving toward it predicts the neighbour on that side (sector units).
const SECTOR_LOW_EDGE = 480;
const SECTOR_HIGH_EDGE = 1440;
// The outdoor plane's sector grid, and a region id's row shift.
const SECTOR_COLUMNS = 256;
const SECTOR_ROWS = 128;
const SECTOR_ROW_SHIFT = 8;
// A prediction leaves the transaction at least one free asset slot.
const SLOTS_KEPT = 1;
// The predicted terrain asks for parts only while more than this many
// asset slots stay free: the displayed scene's loads come first.
const PREDICTED_TERRAIN_RESERVE = 1;

type WorldResult = Extract<AssetResult, { kind: "world"; }>;
// An outdoor scene: its centre and the regions whose terrain it composes.
export type Outdoor = { readonly region: number; readonly regions: readonly number[]; };

/*
================
FutureScene

The predicted region, its objects' path and request, the terrain anchor
it was predicted under, its outdoor scene, and its objects once decoded.
================
*/
export type FutureScene = {
	region: number;
	path: string;
	job: number;
	anchor: number;
	outdoor: Outdoor;
	result?: WorldResult;
};

/*
================
FutureTerrain

The terrain owner's calls a prediction makes (terrain-parts.ts).
================
*/
export type FutureTerrain = {
	anchorFor( region: number ): number;
	neighbourhood( region: number ): readonly number[];
	request( regions: readonly number[], reserve?: number ): void;
};

/*
================
FuturePorts
================
*/
export type FuturePorts = {
	assets: AssetOwner;
	terrain: FutureTerrain;
	catalog: RegionCatalog;
	origin: string;
};

/*
================
edgeStep

-1, 0 or 1: the side of the sector a coordinate moving by delta nears.
================
*/
function edgeStep( at: number, delta: number ): number {
	if ( at > SECTOR_HIGH_EDGE && delta > 0 ) return 1;
	if ( at < SECTOR_LOW_EDGE && delta < 0 ) return -1;
	return 0;
}

/*
================
onPlane

Whether sector (x, z) lies on the outdoor plane's grid.
================
*/
function onPlane( x: number, z: number ): boolean {
	return x >= 0 && x < SECTOR_COLUMNS && z >= 0 && z < SECTOR_ROWS;
}

/*
================
createFutureScene
================
*/
export function createFutureScene( ports: FuturePorts ) {
	const assets = ports.assets, terrain = ports.terrain, catalog = ports.catalog;
	let future: FutureScene | null = null, failedRegion: number | null = null;

	/*
	================
	clear

	The prediction dropped: its decoded images closed, or its request
	cancelled.
	================
	*/
	function clear() {
		if ( !future ) return;
		if ( future.result ) {
			for ( const row of future.result.images ?? [] ) row.image.close();
		} else assets.cancel( future.job );
		future = null;
	}

	/*
	================
	forget

	The prediction and its failure are dropped.
	================
	*/
	function forget() {
		clear();
		failedRegion = null;
	}

	/*
	================
	poll

	The prediction's objects, once decoded; any other result fails it.
	================
	*/
	function poll() {
		if ( !future || future.result ) return;
		const result = assets.take( future.job );
		if ( !result ) return;
		if ( result.kind === "world" ) {
			future.result = result;
			return;
		}
		if ( result.kind === "image" ) result.image.close();
		failedRegion = future.region;
		future = null;
	}

	/*
	================
	requestTerrain

	The predicted terrain, while the terrain anchor it was predicted under
	still stands.
	================
	*/
	function requestTerrain() {
		if ( !future || failedRegion || future.anchor !== terrain.anchorFor( future.region ) ) return;
		terrain.request( future.outdoor.regions, PREDICTED_TERRAIN_RESERVE );
	}

	/*
	================
	request

	candidate's objects requested ahead, when a slot is left for the
	transaction.
	================
	*/
	function request( candidate: number, bundle: string ) {
		if ( assets.available() <= SLOTS_KEPT ) return;
		if ( !isPublished( bundle ) ) throw Error( "Invalid future region path" );
		const anchor = terrain.anchorFor( candidate ), path = objectsPath( bundle, anchor );
		const regions = terrain.neighbourhood( candidate );
		const job = assets.request( new URL( path, ports.origin ).href, MAX_WORLD_BYTES, "world" );
		future = { region: candidate, path, anchor, outdoor: { region: candidate, regions }, job };
	}

	/*
	================
	predict

	pose, displayed and ready, walks from prior: the region beyond the
	sector edge it nears is predicted. A walk that nears no published
	neighbour drops the prediction.
	================
	*/
	function predict( pose: Pose, prior: Pose | null ) {
		if ( !featuresAt( pose.regionId ).sectorFrames ) return;
		const same = prior?.regionId === pose.regionId;
		const dx = same ? pose.x - prior!.x : 0, dz = same ? pose.z - prior!.z : 0;
		const sx = edgeStep( pose.x, dx ), sz = edgeStep( pose.z, dz );
		const x = sectorX( pose.regionId ) + sx, z = sectorY( pose.regionId ) + sz;
		const candidate = (z << SECTOR_ROW_SHIFT) | x;
		const entry = (sx || sz) && onPlane( x, z ) ? catalog.missionRegion( candidate ) : null;
		if ( !entry ) {
			if ( dx !== 0 || dz !== 0 ) forget();
			return;
		}
		if ( future?.region === candidate || failedRegion === candidate ) return;
		forget();
		request( candidate, entry.bundlePublicPath );
	}

	/*
	================
	take

	The prediction for region, when it stands under the terrain anchor
	region now has; it leaves the predictor.
	================
	*/
	function take( region: number ): FutureScene | null {
		if ( !future || future.region !== region ) return null;
		const anchor = terrain.anchorFor( region );
		if ( future.anchor !== anchor ) return null;
		const prepared = future;
		future = null;
		return prepared;
	}

	/*
	================
	dropOther

	A prediction for another region than the one the pose entered.
	================
	*/
	function dropOther( region: number ) {
		if ( future && future.region !== region ) clear();
	}

	return { clear, forget, poll, requestTerrain, predict, take, dropOther };
}

export type FuturePredictor = ReturnType<typeof createFutureScene>;
