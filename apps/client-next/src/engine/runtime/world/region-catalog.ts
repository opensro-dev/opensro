/*
===========================================================================

region-catalog.ts - the published region catalog: which bundle draws a region

The world region catalog (/assets/world/world-region-catalog.json) lists
each region's published scene bundles. A region can carry several rows:
title and character-creation routes overlap mission sectors, so the
gameplay scene is chosen by purpose, never by catalog order. It also
names a bundle's parts: an outdoor scene's objects arrive in its anchor's
coordinates and its terrain as region parts (terrain-parts.ts).

===========================================================================
*/

// The catalog's path, and the hex digits of a region key.
export const REGION_CATALOG_PATH = "/assets/world/world-region-catalog.json";
const REGION_KEY_DIGITS = 4;
const HEX = 16;
// The largest decoded world scene an asset request may return.
export const MAX_WORLD_BYTES = 128 << 20;
// Every published asset's path prefix, and the dungeon regions' scenes.
const PUBLISHED_PREFIX = "/assets/";
const DUNGEON_REGIONS_PATH = "/assets/world/dungeon/regions/";
// The row source of the gameplay outdoor scene.
const MISSION_OUTDOOR_SOURCE = "mission-outdoor-global";
const OUTDOOR_AREA = "outdoor";

/*
================
CatalogRow
================
*/
type CatalogRow = { area?: string; source?: string; bundlePublicPath: string; };

/*
================
regionKey
================
*/
function regionKey( region: number ): string {
	return `0x${region.toString( HEX ).padStart( REGION_KEY_DIGITS, "0" )}`;
}

/*
================
isPublished

Whether path names a published asset: under PUBLISHED_PREFIX, with no
parent step or backslash.
================
*/
export function isPublished( path: string ): boolean {
	return path.startsWith( PUBLISHED_PREFIX ) && !path.includes( ".." ) && !path.includes( "\\" );
}

/*
================
objectsPath

An outdoor scene's objects in the anchor's coordinates; its terrain
arrives as region parts.
================
*/
export function objectsPath( bundle: string, anchor: number ): string {
	return `${bundle}#anchor=${anchor.toString( HEX ).padStart( REGION_KEY_DIGITS, "0" )}&part=objects`;
}

/*
================
dungeonPath

A dungeon region's scene: a dungeon has its own coordinates.
================
*/
export function dungeonPath( region: number ): string {
	return `${DUNGEON_REGIONS_PATH}${regionKey( region )}.json`;
}

/*
================
decodeCatalog

The catalog's rows by region key; throws on a catalog without them.
================
*/
function decodeCatalog( buffer: ArrayBuffer ): Record<string, CatalogRow[]> {
	const value = JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( buffer ) );
	const rows = value?.regionsById;
	if ( !rows || typeof rows !== "object" || Array.isArray( rows ) ) throw new Error( "Invalid region catalog" );
	return rows;
}

/*
================
createRegionCatalog
================
*/
export function createRegionCatalog() {
	let catalog: Record<string, CatalogRow[]> | null = null;

	/*
	================
	missionRegion

	The region's gameplay scene: the mission outdoor row, else an outdoor
	row, else a row of no area and no source. Never a frontend route.
	================
	*/
	function missionRegion( region: number ): CatalogRow | undefined {
		const rows = catalog?.[regionKey( region )];
		return rows?.find( row => row.source === MISSION_OUTDOOR_SOURCE ) ??
			rows?.find( row => row.area === OUTDOOR_AREA ) ?? rows?.find( row => !row.area && !row.source );
	}

	return {
		missionRegion,
		loaded: () => catalog !== null,
		/*
		================
		adopt

		The catalog file's bytes arrive.
		================
		*/
		adopt( buffer: ArrayBuffer ) {
			catalog = decodeCatalog( buffer );
		},
		/*
		================
		hasOutdoor

		Whether region has an outdoor bundle.
		================
		*/
		hasOutdoor( region: number ): boolean {
			return !!catalog?.[regionKey( region )]?.some( row => row.area === OUTDOOR_AREA );
		},
		clear() {
			catalog = null;
		}
	};
}

export type RegionCatalog = ReturnType<typeof createRegionCatalog>;
