/*
===========================================================================

minimap.ts - the minimap's catalogues: NPC positions and dungeon floors

Catalog jobs share the UI lifetime and the existing asset scheduler. The
later floor catalogue holds the dungeon art the v1.150 archives lack - the
Ch'in Tomb's floors and Flame Mountain's (import_vsro_tomb_minimap.py); a
build without it leaves those floors empty.

The retail catalogue also names every tile's art, so world entry waits on
it and on the tiles the minimap draws at the player's pose (entryTiles):
native draws the region's minimap on the frame the world appears.

===========================================================================
*/
import type { AssetOwner } from "@/engine/contracts/assets";
import type { Pose } from "@/engine/contracts/gameplay";
import { type CaveMapCatalog, caveMapCatalog } from "@/engine/foundation/ui/cave-map";
import { minimapNpcPositions } from "@/engine/foundation/ui/minimap-catalog";
import {
	minimapArt,
	minimapDungeonRooms,
	minimapDungeons,
	minimapTiles,
	minimapWithLaterFloors
} from "@/engine/foundation/ui/minimap-tiles";

const RETAIL_FLOOR_CATALOG = "/assets/data/mission-dungeon-minimap.json";
const LATER_FLOOR_CATALOG = "/assets/data/later-dungeon-minimap.json";
const CAVE_MAP_CATALOG = "/assets/data/later-dungeon-map.json";
const CATALOG_BYTE_LIMIT = 4 << 20;
// minimapTiles picks the 3 x 3 sectors around the pose at any zoom; the
// zoom only places them, so the entry list asks with a unit zoom.
const ENTRY_TILE_ZOOM = 1;

type MinimapAssets = Pick<AssetOwner, "available" | "request" | "take" | "cancel">;

/*
================
createMinimapResources
================
*/
export function createMinimapResources( assets: MinimapAssets, base: string ) {
	const dungeon = createDungeonResources( assets, base, RETAIL_FLOOR_CATALOG ),
		laterDungeon = createDungeonResources( assets, base, LATER_FLOOR_CATALOG );
	const caveMaps = createCaveMapResources( assets, base );
	let state:
		| { kind: "idle"; }
		| { kind: "loading"; id: number; }
		| {
			kind: "ready";
			positions: ReturnType<typeof minimapNpcPositions>;
		}
		| { kind: "failed"; error: string; }
		| { kind: "disposed"; } = { kind: "idle" };
	type Floors = ReturnType<typeof dungeon.data>;
	type Art = ReturnType<typeof dungeon.art>;
	let mergedFloors: { retail?: Floors; extra?: Floors; value?: Floors; } = {};
	let mergedArt: { retail?: Art; extra?: Art; value?: Art; } = {};
	return {
		step( needed: boolean, worldVisible = false ) {
			const retailChanged = dungeon.step( worldVisible ),
				laterChanged = laterDungeon.step( worldVisible ),
				caveChanged = caveMaps.step( worldVisible ),
				changed = retailChanged || laterChanged || caveChanged;
			if ( state.kind === "idle" && needed && assets.available() > 0 ) {
				state = {
					kind: "loading",
					id: assets.request( new URL( "/assets/data/npcpos.json", base ).href, CATALOG_BYTE_LIMIT )
				};
			}
			if ( state.kind === "loading" ) {
				const result = assets.take( state.id );
				if ( result ) {
					try {
						if ( result.kind !== "bytes" ) {
							throw Error( result.kind === "error" ? result.error : "Invalid minimap catalog response" );
						}
						state = {
							kind: "ready",
							positions: minimapNpcPositions(
								JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( result.buffer ) )
							)
						};
					} catch ( error ) {
						state = { kind: "failed", error: String( error ) };
					}
					return true;
				}
			}
			return changed;
		},
		positions: () => state.kind === "ready" ? state.positions : undefined,
		caveMaps: caveMaps.data,
		// The HUD asks for both every frame: the merges are cached on their
		// inputs, which change only when a catalogue loads, so a build with
		// the later floors does not rebuild every tile map per frame.
		dungeons() {
			const retail = dungeon.data(), extra = laterDungeon.data();
			if ( !retail || !extra ) return retail;
			if ( mergedFloors.retail !== retail || mergedFloors.extra !== extra ) {
				mergedFloors = { retail, extra, value: minimapWithLaterFloors( retail, extra ) };
			}
			return mergedFloors.value;
		},
		rooms: dungeon.rooms,
		art() {
			const retail = dungeon.art(), extra = laterDungeon.art();
			if ( !retail || !extra ) return retail;
			if ( mergedArt.retail !== retail || mergedArt.extra !== extra ) {
				mergedArt = { retail, extra, value: new Map( [ ...retail, ...extra ] ) };
			}
			return mergedArt.value;
		},
		/*
		================
		entryTiles

		The tile art the minimap draws at this pose, for the loading screen to
		demand and world entry to wait on; null while the retail catalogue
		that names the art is still loading. A failed catalogue draws no
		tiles, so it holds nothing back.
		================
		*/
		entryTiles( pose: Pose, floorIndex?: number ): readonly string[] | null {
			if ( dungeon.error() ) return [];
			const art = this.art();
			if ( !art ) return null;
			const floor = this.dungeons()?.get( pose.regionId )?.find( f => f.floorIndex === floorIndex );
			return minimapTiles( pose, ENTRY_TILE_ZOOM, floor, art ).map( tile => tile.path );
		},
		// A build without later tiles is not an error: those floors stay empty.
		error: () => state.kind === "failed" ? state.error : dungeon.error(),
		dispose() {
			dungeon.dispose();
			laterDungeon.dispose();
			caveMaps.dispose();
			if ( state.kind === "loading" ) assets.cancel( state.id );
			state = { kind: "disposed" };
		}
	};
}

/*
================
createCaveMapResources

The M window's dungeon pages. A build without them keeps the world map.
================
*/
function createCaveMapResources( assets: MinimapAssets, base: string ) {
	let state: "idle" | "loading" | "done" | "disposed" = "idle", id = 0, data: CaveMapCatalog | undefined;
	return {
		step( needed: boolean ) {
			if ( state === "idle" && needed && assets.available() > 0 ) {
				id = assets.request( new URL( CAVE_MAP_CATALOG, base ).href, CATALOG_BYTE_LIMIT );
				state = "loading";
			}
			if ( state !== "loading" ) return false;
			const result = assets.take( id );
			if ( !result ) return false;
			state = "done";
			try {
				if ( result.kind === "bytes" ) {
					data = caveMapCatalog(
						JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( result.buffer ) )
					);
				}
			} catch ( error ) {
				// The dungeon pages stay off; the refusal says why, so a
				// stale tree names its rebuild instead of a silent gap.
				console.warn( "[SRO cave map] " + (error instanceof Error ? error.message : String( error )) );
				data = undefined;
			}
			return true;
		},
		data: () => data,
		dispose() {
			if ( state === "loading" ) assets.cancel( id );
			state = "disposed";
			data = undefined;
		}
	};
}

/*
================
createDungeonResources

One floor catalogue: its floors and the art paths they resolve to.
================
*/
function createDungeonResources( assets: MinimapAssets, base: string, catalog: string ) {
	let state: "idle" | "loading" | "ready" | "failed" | "disposed" = "idle",
		id = 0,
		data: ReturnType<typeof minimapDungeons> | undefined,
		error: string | null = null;
	let art: ReturnType<typeof minimapArt> | undefined;
	let rooms: ReturnType<typeof minimapDungeonRooms> | undefined;
	return {
		step( needed: boolean ) {
			if ( state === "idle" && needed && assets.available() > 0 ) {
				id = assets.request( new URL( catalog, base ).href, CATALOG_BYTE_LIMIT );
				state = "loading";
			}
			if ( state === "loading" ) {
				const result = assets.take( id );
				if ( result ) {
					try {
						if ( result.kind !== "bytes" ) {
							throw Error( result.kind === "error" ? result.error : "Invalid minimap response" );
						}
						const value = JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( result.buffer ) ),
							nextArt = minimapArt( value ),
							nextData = minimapDungeons( value ),
							nextRooms = minimapDungeonRooms( value );
						art = nextArt;
						data = nextData;
						rooms = nextRooms;
						state = "ready";
					} catch ( e ) {
						error = String( e );
						state = "failed";
					}
					return true;
				}
			}
			return false;
		},
		data: () => data,
		rooms: () => rooms,
		art: () => art,
		error: () => error,
		dispose() {
			if ( state === "loading" ) assets.cancel( id );
			state = "disposed";
			data = undefined;
			art = undefined;
			rooms = undefined;
		}
	};
}
