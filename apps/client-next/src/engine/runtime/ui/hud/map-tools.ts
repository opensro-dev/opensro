/*
===========================================================================

map-tools.ts - the world map's tools and the state its chrome shows

The M window is the v1.188 client's (res_ui/worldmapguide.2dt, drawn by
map-chrome.ts): the follow pin and the globe at the map's top right,
the floor spinner on a dungeon page, the foot with the monster level
note and its checkbox, and the side tab that opens the guide panel at
the window's left. Its Monster and Field tabs are the later client's
own trees (worldmap-guide.ts, issues #3388 and #3389) when the build
publishes the guide catalogue; without it the Monster tab lists the
shard's hunting catalogue by region (issue #3167). A dungeon page
lists the shown floor's species (issue #3239). Port-only, on by default: the named, clickable dungeon
entrances on the world page. One owner for that state; the map HUD
keeps the window, the pages and the cave view itself. Monster levels
and anchors come from the hunting catalogue the session publishes;
dungeon pages from the cave catalogue; region names from the published
regioncode table read through the zone text.

===========================================================================
*/
import type { AssetOwner } from "@/engine/contracts/assets";
import type { Pose } from "@/engine/contracts/gameplay";
import type { UiControl, UiQuad, UiRect } from "@/engine/contracts/ui";
import type { GlyphStyle } from "@/engine/foundation/rendering/ui-glyphs";
import {
	caveDungeonFloors,
	cavePageCenter,
	type CaveMapCatalog,
	type CaveMapPage
} from "@/engine/foundation/ui/cave-map";
import {
	directoryByName,
	dungeonDirectory,
	levelBand,
	monsterDirectory,
	sameLevelBand,
	type HuntingCatalogue,
	type LevelBand,
	type MonsterDirectoryRegion
} from "@/engine/foundation/ui/hunting-guide";
import {
	DONWHANG_CAVE_DUNGEON,
	TOMB_FIRST_DUNGEON,
	worldMapDungeonOf,
	worldMapDungeonPose,
	worldMapFrame,
	worldMapPointMarkers,
	type WorldMapLayout
} from "@/engine/foundation/ui/world-map";
import {
	guideAreaRows,
	guideAreaTarget,
	guideMonsterRows,
	guideMonsterIndex,
	guideMonsterTarget,
	levelFilterOverlay,
	type GuideTarget,
	type GuideView,
	type WorldMapGuideCatalog
} from "@/engine/foundation/ui/worldmap-guide";
import { featuresAt } from "@/engine/foundation/world/plane";
import { dungeonRegionId } from "@/engine/foundation/world/world-space";
import { createMapCatalogues, type RegionNamesLoad } from "./map-catalogues";
import { createMissionZonesSwitch } from "./map-mission-zones";
import { createLevelFilter } from "./map-level-filter";
import { GUIDE_MAIN, createGuideScroll, paintGuideTree, treeRow, type GuideTreeRow } from "./map-guide-tree";
import {
	GUIDE_HEIGHT,
	GUIDE_WIDTH,
	V1188_CHROME,
	V1696_CHROME,
	MISSION_ZONES_CONTROL,
	floorSpinner,
	guideLeft,
	followPin,
	globeButton,
	guidePanel,
	mapFoot,
	sideTab,
	windowCorners,
	type MapChromePaint
} from "./map-chrome";
// The window's size, panel and own art, for the map HUD that draws and
// demands it.
export {
	MAP_CHROME_ART,
	MAP_CHROME_V1696_ART,
	MAP_WINDOW_EXTENT,
	MAP_WINDOW_HEIGHT,
	MAP_WINDOW_WIDTH,
	MISSION_ZONES_CONTROL,
	mapFootDepth,
	mapLeftReach,
	mapPanel
} from "./map-chrome";
export { GUIDE_TREE_ART } from "./map-guide-tree";

// The level filter note's UI text key: the later client's words for
// the foot checkbox (the dungeon catalogue already carries them as
// its monsterLevelNote, issue #3238).
const LEVEL_FILTER_NOTE_KEY = "UIIT_STT_WORLDMAP_LEVEL_MONSTER_LIST";
// The guide trees' row ids: a main row, a monster, a place.
export const GUIDE_MONSTER = "map-guide-monster:";
const GUIDE_AREA = "map-guide-area:";
// Any pose: a page's bounds and size do not depend on the view.
const ORIGIN_POSE: Pose = { regionId: 0, x: 0, y: 0, z: 0, angle: 0 };
const WHITE = [ 1, 1, 1, 1 ] as const;
// The world map's dungeon doors: the dungeon each opens and the v1.150
// object text that names its popup. The doors themselves are the client's
// own xy_dungeon icons (worldmap_localinfo rows 92033 and 92032), and the
// client's own labels (rows 23002 and 23001) already name them on the
// page, so the doors add no text of their own (#3516).
const DOOR_CONTROL = "map-dungeon-icon:";
const DUNGEON_DOORS = [
	{ dungeon: DONWHANG_CAVE_DUNGEON, name: "SN_ZONE_23002" },
	{ dungeon: TOMB_FIRST_DUNGEON, name: "SN_ZONE_23001" }
] as const;

/*
================
MapToolsText

Only the font operations used here; the UI retains font ownership.
================
*/
interface MapToolsText {
	run( value: string, style: number, font: number ): { width: number; };
	extentHeight( font: number ): number;
	quads( value: string, rect: UiRect, clip: UiRect, color: UiQuad["color"], style?: GlyphStyle ): UiQuad[];
}

/*
================
MapToolsPaint

The frame inputs the tools draw with, borrowed for this call.
================
*/
interface MapToolsPaint {
	open: boolean;
	cave: boolean;
	followed: boolean;
	floors: readonly CaveMapPage[];
	floor: CaveMapPage | undefined;
	window: UiRect;
	clip: UiRect;
	full: UiRect;
	catalogue: HuntingCatalogue | undefined;
	// Whether the shard publishes the hunting catalogue at all (every
	// current shard does, #3489): without it the guide waits on nothing.
	guidePublished: boolean;
	characterLevel: number | undefined;
	// The guide trees' order column (worldmap-guide.ts guideRace).
	race: number;
	hover: string | null;
	zones: Readonly<Record<string, string>> | undefined;
	// The client's object and UI text (textdataname, textuisystem).
	strings: Readonly<Record<string, string>> | undefined;
	// The cave catalogue's foot note, undefined without the catalogue.
	levelNote: string | undefined;
	// Port-only: whether the foot offers the unique spawns switch (the
	// Experimental row uniqueSpawnPoints is on).
	offerUniqueSpawns?: boolean;
	// Port-only, custom: the first Server Mission zone's centre; undefined
	// hides the foot's zones switch (map-mission-zones.ts).
	missionZoneCentre?: Pose;
	// Port-only, not native (v1.696 interface, #5118): the renewal chrome
	// (worldmapguide_renewal.2dt) with its quest row's note; null or
	// undefined keeps the v1.188 chrome.
	later?: { readonly questNote: string; } | null;
	// The screen rects of the icons the world page drew (its click hits).
	icons: readonly UiRect[];
	// Whether the dungeon entrances take clicks: not while a reverse
	// return scroll holds the map (v1.188 0x6971c8 tests only the return
	// icons in that mode, the dungeon icons only outside it).
	doors: boolean;
	text: MapToolsText;
	page: number;
	pan: readonly [number, number];
	center: Pose | null;
	layout?: WorldMapLayout;
	// A published image's size, for the guide panel's frames and tiles.
	size( path: string ): readonly [number, number] | undefined;
}

/*
================
dungeonKey

The dungeon a region belongs to, as the floor selector counts them:
the world map's dungeon (every Ch'in Tomb floor is one), else the
region itself.
================
*/
function dungeonKey( regionId: number ): number {
	return worldMapDungeonOf( regionId ) ?? regionId;
}

/*
================
createMapToolsHud
================
*/
export function createMapToolsHud( options: {
	assets: Pick<AssetOwner, "available" | "request" | "take" | "cancel">;
	base: string;
} ) {
	const catalogues = createMapCatalogues( options );
	// The foot's level filter (map-level-filter.ts), unchecked at first.
	const levelFilter = createLevelFilter();
	// Port-only, not native: the foot's unique spawns switch, off until
	// the player ticks it, kept for the session as the level filter is.
	let uniqueSpawns = false;
	// Port-only, custom: the foot's zones switch (map-mission-zones.ts).
	const missionZones = createMissionZonesSwitch( () => catalogues.guide() );
	// The side tab's guide panel, and the tab it shows.
	let drawerOpen = false;
	let guideTab: "area" | "monster" = "monster";
	// The guide tree's open group (one at a time) and its first shown row.
	let drawerRegion: number | null = null;
	const guideScroll = createGuideScroll();
	let mark: { regionId: number; x: number; z: number; refObjId: number; } | null = null;
	let dungeonView: number | null = null;
	let floorChoice: { regionId: number; floorIndex: number; } | null = null;
	// Whether the floor pick was made while viewing a dungeon from
	// outside it. A pick belongs to the side it was made on: walking
	// into the dungeon starts on the character's own floor, not on a
	// floor picked at the entrance (issue #3167).
	let choiceFromView = false;
	let choiceDungeon = 0;
	// The floors of the dungeon page last presented, and the page it
	// showed: the floor selector's arrows step from what is on screen.
	let shownFloors: readonly CaveMapPage[] = [];
	let shownFloor: CaveMapPage | undefined;
	// The drawer's groups by shown name (#3554), rebuilt when the
	// directory, the zone text or the regioncode names change.
	let groupsFor: {
		regions: readonly MonsterDirectoryRegion[];
		zones: MapToolsPaint["zones"];
		names: RegionNamesLoad;
		groups: readonly MonsterDirectoryRegion[];
	} | null = null;
	// The guide trees' open main row (one per tab, as the tab switch
	// shuts it), the picked monster (its overlay), and the floor a
	// picked dungeon row asks for until the cave catalogue resolves it.
	let guideOpen: number | null = null;
	let guidePicked: number | null = null;
	// The picked monster's point for the minimap (port-only, #3394):
	// the pose its guide pick centres on, or null once another row is
	// picked or the pick has no world point (a dungeon floor, a page
	// point). The minimap reads it only while its Experimental row is on.
	let waypoint: Pose | null = null;
	// The Field tab's picked place: its lamp lights as a monster's does
	// (the tree slot's selected face, CNIFTreeViewSlot).
	let guideAreaPicked: number | null = null;
	let pendingFloor: number | null = null;
	// A quest's hunted monster (port-only, custom, #6167) waiting for the
	// guide catalogue: its pick and the map's one snap onto it.
	let huntPending: string | null = null;
	// The last painted frame's layout: a town page point becomes a pose
	// through that page's bounds.
	let lastLayout: WorldMapLayout | undefined;
	let directoryFor: {
		catalogue: HuntingCatalogue;
		band: LevelBand | undefined;
		regions: readonly MonsterDirectoryRegion[];
	} | null = null;

	/*
	================
	directory

	The drawer rows for this catalogue and filter band, rebuilt only
	when either changes.
	================
	*/
	function directory(
		catalogue: HuntingCatalogue | undefined,
		band: LevelBand | undefined
	): readonly MonsterDirectoryRegion[] {
		if ( !catalogue ) return [];
		if ( directoryFor?.catalogue !== catalogue || !sameLevelBand( directoryFor.band, band ) ) {
			directoryFor = { catalogue, band, regions: monsterDirectory( catalogue, band ) };
		}
		return directoryFor.regions;
	}

	/*
	================
	stepFloor

	Shows the floor one step from the one on screen (issue #3210):
	the selector's up arrow is the next floor down, its down arrow the
	one before, and the ends hold. The pick belongs to the side it was
	made on, as a named floor pick does.
	================
	*/
	function stepFloor( step: number, indoors: boolean ) {
		const current = shownFloors.findIndex(
			floor => floor.regionId === shownFloor?.regionId && floor.floorIndex === shownFloor?.floorIndex
		);
		const next = current < 0 ? undefined : shownFloors[current + step];
		if ( !next ) return;
		floorChoice = { regionId: next.regionId, floorIndex: next.floorIndex };
		choiceFromView = !indoors;
	}

	/*
	================
	caveDrawer

	The guide's monster list on a dungeon page (issue #3239): the
	shown floor's species from the catalogue's dungeon anchors. The
	level filter bands it as it bands the world list.
	================
	*/
	function caveDrawer( input: MapToolsPaint, paint: MapChromePaint ) {
		const floor = input.floor;
		if ( !floor ) return;
		const region = input.catalogue ?
			dungeonDirectory( input.catalogue, floor.regionId, levelFilter.band( input.characterLevel ) ) :
			undefined;
		guideTree(
			input,
			paint,
			(region?.monsters ?? []).map( entry =>
				speciesRow( "map-cave-monster:" + entry.region + ":", entry, input.characterLevel )
			)
		);
	}

	/*
	================
	speciesRow

	A species row under its group: "Lv21 Megalopa", its lamp lit while
	the map marks it, red when it stands above the character's level
	(map1 shows Lv25 in red under a Lv24 character's Lv21-25 list; the
	exact rule is not read from the binary, so above-own-level is an
	inference).
	================
	*/
	function speciesRow(
		prefix: string,
		entry: { region: number; monster: { refObjId: number; name: string; level: number; }; },
		characterLevel: number | undefined
	): GuideTreeRow {
		return {
			id: prefix + entry.monster.refObjId,
			label: "Lv" + entry.monster.level + " " + entry.monster.name,
			group: false,
			lamp: mark?.refObjId === entry.monster.refObjId && mark?.regionId === entry.region,
			color: characterLevel !== undefined && entry.monster.level > characterLevel ? "high" : "leaf"
		};
	}

	/*
	================
	drawerGroups

	The drawer's groups: the directory merged by shown name (#3554).
	================
	*/
	function drawerGroups( input: MapToolsPaint ): readonly MonsterDirectoryRegion[] {
		const regions = directory( input.catalogue, levelFilter.band( input.characterLevel ) );
		if (
			groupsFor?.regions !== regions || groupsFor.zones !== input.zones ||
			groupsFor.names !== catalogues.regions()
		) {
			const names = new Map( regions.map( row => [ row.region, regionName( row.region, input.zones ) ] ) );
			const groups = directoryByName( regions, names );
			groupsFor = { regions, zones: input.zones, names: catalogues.regions(), groups };
		}
		return groupsFor.groups;
	}

	/*
	================
	guideTree

	Paints the rows on the open guide panel and keeps the clamped scroll.
	================
	*/
	function guideTree( input: MapToolsPaint, paint: MapChromePaint, rows: GuideTreeRow[], empty?: string ) {
		guideScroll.rows( rows.length );
		paintGuideTree(
			{
				panel: [ guideLeft( input ), input.window[1], GUIDE_WIDTH, 0 ],
				full: input.full,
				rows,
				scroll: guideScroll.first(),
				hover: input.hover,
				pressed: null,
				empty: empty ?? (
					input.catalogue ?
						"No monsters" :
						input.guidePublished ?
						"Loading..." :
						"No monster guide on this server"
				),
				text: input.text,
				size: input.size
			},
			paint
		);
	}

	/*
	================
	regionName

	A region's shown name: the zone text by sector key, else the
	regioncode's zone text (or the key itself when no zone text
	names it), else a plain "Region <id>".
	================
	*/
	function regionName( region: number, zones: MapToolsPaint["zones"] ): string {
		const byKey = zones?.[String( region )];
		if ( byKey ) return byKey;
		const names = catalogues.regions();
		const code = names.kind === "ready" ? names.names.get( region ) : undefined;
		if ( code ) return zones?.[code + "_01"] ?? zones?.[code] ?? code;
		return "Region " + region;
	}

	/*
	================
	guideView

	The trees' inputs for this frame.
	================
	*/
	function guideView( input: MapToolsPaint ): GuideView {
		return {
			race: input.race,
			playerLevel: input.characterLevel,
			open: guideOpen
		};
	}

	/*
	================
	guideTarget

	A picked row's target as the view takes it: a pose to centre on
	(a town page's point read through that page's bounds), or null
	after a dungeon floor was put up or when the port has no page.
	================
	*/
	function guideTarget( target: GuideTarget ): Pose | null {
		if ( !target ) return null;
		if ( target.kind === "world" ) return target.pose;
		if ( target.kind === "dungeon" ) {
			dungeonView = target.dungeon;
			floorChoice = null;
			choiceDungeon = target.dungeon;
			pendingFloor = target.floor;
			return null;
		}
		const frame = worldMapFrame( target.page, [ 0, 0, 0, 0 ], [ 0, 0 ], ORIGIN_POSE, lastLayout );
		if ( !frame.page ) return null;
		const x = frame.left + (target.point[0] / frame.width) * (frame.right - frame.left),
			z = frame.top - (target.point[1] / frame.height) * (frame.top - frame.bottom);
		const rx = Math.floor( x / 192 ), rz = Math.floor( z / 192 );
		return { regionId: (rz << 8) | rx, x: (x - rx * 192) * 10, y: 0, z: (z - rz * 192) * 10, angle: 0 };
	}

	/*
	================
	guideActivate

	The guide trees' ids. A main row opens in place and shuts the one
	before; a monster row marks its hunting ground; a place row moves
	the view. Undefined when the id is not the trees'.
	================
	*/
	function guideActivate( id: string ): Pose | null | undefined {
		const guide = catalogues.guide();
		const catalog = guide.kind === "ready" ? guide.catalog : undefined;
		const prefix = [ GUIDE_MAIN, GUIDE_MONSTER, GUIDE_AREA ].find( value => id.startsWith( value ) );
		if ( !prefix ) return undefined;
		const index = Number( id.slice( prefix.length ) );
		if ( !catalog || !Number.isInteger( index ) ) return null;
		if ( prefix === GUIDE_MAIN ) {
			guideOpen = guideOpen === index ? null : index;
			waypoint = null;
			return null;
		}
		if ( prefix === GUIDE_MONSTER ) {
			guidePicked = index;
			mark = null;
			// The pose the pick centres on is the waypoint's point; a
			// pick with none (a dungeon floor, a page point) leaves
			// the minimap without one.
			waypoint = guideTarget( guideMonsterTarget( catalog, index ) );
			return waypoint;
		}
		guideAreaPicked = index;
		waypoint = null;
		return guideTarget( guideAreaTarget( catalog, index ) );
	}

	/*
	================
	guideRows

	The open tab's rows from the guide catalogue.
	================
	*/
	function guideRows( catalog: WorldMapGuideCatalog, input: MapToolsPaint ): GuideTreeRow[] {
		const view = guideView( input );
		return guideTab === "area" ?
			guideAreaRows( catalog, view ).map( row => treeRow( row, GUIDE_AREA, guideOpen, guideAreaPicked ) ) :
			guideMonsterRows( catalog, view ).map( row => treeRow( row, GUIDE_MONSTER, guideOpen, guidePicked ) );
	}

	return {
		/*
		================
		step

		Drives the regioncode and guide loads while the map is open;
		true when a load landed and the frame should redraw.
		================
		*/
		step( panel: string ): boolean {
			const guideWanted = drawerOpen || levelFilter.checked() || missionZones.checked() || huntPending !== null;
			return catalogues.step( panel === "Map", guideWanted );
		},
		/*
		================
		huntMonster / takeHuntSnap

		The quest list's world button on a hunt (port-only, custom,
		#6167): the monster's guide row is picked as a click on it
		would, so its hunting ground is tinted, and the map snaps once
		onto its point. A monster the guide does not list moves nothing.
		================
		*/
		huntMonster( codename: string ) {
			huntPending = codename;
		},
		takeHuntSnap(): Pose | null {
			const guide = catalogues.guide();
			if ( huntPending === null || guide.kind === "idle" || guide.kind === "loading" ) return null;
			const codename = huntPending;
			huntPending = null;
			if ( guide.kind !== "ready" ) return null;
			const index = guideMonsterIndex( guide.catalog, codename );
			return index < 0 ? null : guideActivate( GUIDE_MONSTER + index ) ?? null;
		},
		/*
		================
		filterBand
		================
		*/
		filterBand: levelFilter.band,
		/*
		================
		uniqueSpawns

		Whether the foot's unique spawns switch is ticked. The map draws
		the nest signs only while it and the Experimental row are both on.
		================
		*/
		uniqueSpawns(): boolean {
			return uniqueSpawns;
		},
		// The foot's "Mission zones" box (map-mission-zones.ts).
		missionZones,
		/*
		================
		drawerOpen

		Whether the region and monster list is open: the catalogue
		bytes are only worth fetching once it (or the guide opt-in)
		asks for them.
		================
		*/
		drawerOpen(): boolean {
			return drawerOpen;
		},
		/*
		================
		mark

		The picked species' anchor, drawn as a map marker by the map
		HUD; null until a species is picked from the drawer.
		================
		*/
		mark(): { regionId: number; x: number; z: number; refObjId: number; } | null {
			return mark;
		},
		/*
		================
		guidePick

		The guide catalogue and the monster picked from it, whose hunting
		ground the map HUD tints (worldmap-guide.ts guideOverlay); null
		until a monster row is picked.
		================
		*/
		guidePick(): { catalog: WorldMapGuideCatalog; index: number; } | null {
			const guide = catalogues.guide();
			if ( guide.kind !== "ready" || guidePicked === null ) return null;
			return { catalog: guide.catalog, index: guidePicked };
		},
		/*
		================
		guideWaypoint

		The guide pick's point for the minimap (port-only, #3394):
		the pose the last monster pick centred on, or null when a
		later row replaced it or the pick had no world point. The
		minimap draws it only while its Experimental row is on.
		================
		*/
		guideWaypoint(): Pose | null {
			return waypoint;
		},
		/*
		================
		levelGround / takeLevelSnap

		The level filter's tinted grounds and its one snap
		(map-level-filter.ts), read against the guide catalogue's load.
		================
		*/
		levelGround(
			characterLevel: number | undefined,
			frame: Parameters<typeof levelFilterOverlay>[2],
			clip: Parameters<typeof levelFilterOverlay>[3]
		) {
			return levelFilter.ground( catalogues.guide(), characterLevel, frame, clip );
		},
		takeLevelSnap( characterLevel: number | undefined ): Pose | null {
			return levelFilter.takeSnap( catalogues.guide(), characterLevel );
		},

		/*
		================
		drag

		The guide's thumb (map-guide-tree.ts createGuideScroll). False
		for other ids.
		================
		*/
		drag( id: string, dy: number ): boolean {
			return guideScroll.drag( id, dy );
		},
		/*
		================
		scroll

		The wheel over the open guide panel (createGuideScroll, issue
		#3515). False when the wheel is elsewhere, so the map keeps it.
		================
		*/
		scroll( x: number, y: number, delta: number ): boolean {
			return guideScroll.wheel( x, y, delta );
		},
		/*
		================
		viewingDungeon

		Whether a dungeon page is being viewed from outside it.
		================
		*/
		viewingDungeon(): boolean {
			return dungeonView !== null;
		},
		/*
		================
		clearView

		Back to the world: the viewed dungeon and the chosen floor
		are done (the map HUD's own navigation calls this).
		================
		*/
		clearView() {
			dungeonView = null;
			floorChoice = null;
		},
		/*
		================
		cavePage

		The cave page the tools put on screen, when they overrule the
		map's indoor default: a chosen floor of the dungeon the player
		stands in, or the viewed dungeon's chosen (else first) floor
		with the page's centre to look at. Undefined keeps the default.
		================
		*/
		cavePage(
			catalog: CaveMapCatalog | undefined,
			pose: Pose | null | undefined
		): { page: CaveMapPage; center?: Pose; } | undefined {
			if ( !catalog ) return undefined;
			if ( pose && !featuresAt( pose.regionId ).worldMap ) {
				const key = dungeonKey( pose.regionId );
				if ( choiceDungeon !== key ) {
					choiceDungeon = key;
					floorChoice = null;
				}
				// A floor picked at the entrance is done once inside:
				// the character's own floor stands until they pick here.
				if ( floorChoice && choiceFromView ) floorChoice = null;
				if ( floorChoice ) {
					const chosen = caveDungeonFloors( catalog, pose.regionId )
						.find( f => f.regionId === floorChoice!.regionId && f.floorIndex === floorChoice!.floorIndex );
					if ( chosen ) return { page: chosen };
				}
				return undefined;
			}
			if ( dungeonView === null ) return undefined;
			const anchor = dungeonRegionId( dungeonView );
			const floors = caveDungeonFloors( catalog, anchor );
			if ( floors.length === 0 ) return undefined;
			if ( choiceDungeon !== dungeonView ) {
				choiceDungeon = dungeonView;
				floorChoice = null;
			}
			if ( pendingFloor !== null ) {
				// A guide row named its floor by number (jinsi3 is the
				// third); the catalogue lists the floors in that order.
				const asked = floors[pendingFloor];
				pendingFloor = null;
				if ( asked ) {
					floorChoice = { regionId: asked.regionId, floorIndex: asked.floorIndex };
					choiceFromView = true;
				}
			}
			if ( floorChoice && !choiceFromView ) floorChoice = null;
			const chosen = floorChoice ?
				floors.find( f => f.regionId === floorChoice!.regionId && f.floorIndex === floorChoice!.floorIndex ) :
				undefined;
			const page = chosen ?? floors[0]!;
			return { page, center: cavePageCenter( page ) };
		},
		/*
		================
		activate

		Handles the tools' control ids. Returns a pose when a picked
		species wants the map centred on it, null when the id was
		handled without one, and undefined when the id is not ours.
		================
		*/
		activate(
			id: string,
			catalogue: HuntingCatalogue | undefined,
			characterLevel: number | undefined,
			indoors: boolean = false
		): Pose | null | undefined {
			if ( id === "map-level-filter" ) {
				levelFilter.toggle();
				guideScroll.reset();
				return null;
			}
			if ( id === "map-unique-spawns" ) {
				uniqueSpawns = !uniqueSpawns;
				return null;
			}
			if ( id === MISSION_ZONES_CONTROL ) return missionZones.toggle();
			if ( id === "map-side-tab" ) {
				drawerOpen = !drawerOpen;
				drawerRegion = null;
				guideOpen = null;
				guideScroll.reset();
				return null;
			}
			if ( id === "map-guide-tab:area" || id === "map-guide-tab:monster" ) {
				guideTab = id === "map-guide-tab:area" ? "area" : "monster";
				drawerRegion = null;
				guideOpen = null;
				guideScroll.reset();
				return null;
			}
			const guided = guideActivate( id );
			if ( guided !== undefined ) return guided;
			// The guide panel's and the foot's surfaces only keep clicks
			// off the world.
			if ( id === "map-guide" || id === "map-foot" ) return null;
			if ( guideScroll.activate( id ) ) return null;
			if ( id.startsWith( "map-region:" ) ) {
				// A group's toggle opens it in place and shuts the one
				// open before (map1 shows a single open group).
				const region = Number( id.slice( "map-region:".length ) );
				if ( Number.isInteger( region ) ) drawerRegion = drawerRegion === region ? null : region;
				return null;
			}
			if ( id.startsWith( "map-monster:" ) ) {
				// The id names the region whose list the row stood in: a
				// species can live in several, and the pick centres on
				// the anchor of the one the player was reading.
				const [regionId, refObjId] = id.slice( "map-monster:".length ).split( ":" ).map( Number );
				if (
					regionId === undefined || refObjId === undefined ||
					!Number.isInteger( regionId ) || !Number.isInteger( refObjId )
				) return null;
				// The sector rows, not the drawer's merged groups: the id
				// names the species' own sector (#3554).
				const regions = directory( catalogue, levelFilter.band( characterLevel ) );
				for ( const region of regions ) {
					if ( region.region !== regionId ) continue;
					const entry = region.monsters.find( row => row.monster.refObjId === refObjId );
					if ( entry ) {
						// The catalogue's anchors are world units; a pose
						// is its sector plus the local position x10.
						const pose: Pose = {
							regionId: entry.region,
							x: (entry.x - (entry.region & 255) * 192) * 10,
							y: 0,
							z: (entry.z - (entry.region >>> 8) * 192) * 10,
							angle: 0
						};
						mark = { regionId: pose.regionId, x: pose.x, z: pose.z, refObjId };
						guidePicked = null;
						waypoint = null;
						return pose;
					}
				}
				return null;
			}
			if ( id.startsWith( "map-cave-monster:" ) ) {
				// A species picked on a dungeon page marks where it
				// lives on that page; the view stays on the floor.
				const [regionId, refObjId] = id.slice( "map-cave-monster:".length ).split( ":" ).map( Number );
				if (
					regionId === undefined || refObjId === undefined ||
					!Number.isInteger( regionId ) || !Number.isInteger( refObjId ) || !catalogue
				) return null;
				const entry = dungeonDirectory( catalogue, regionId, levelFilter.band( characterLevel ) )
					?.monsters.find( row => row.monster.refObjId === refObjId );
				if ( entry ) mark = { regionId, x: entry.x, z: entry.z, refObjId };
				return null;
			}
			if ( id.startsWith( DOOR_CONTROL ) ) {
				const dungeon = Number( id.slice( DOOR_CONTROL.length ) );
				if ( dungeon === 1 || dungeon === 2 ) {
					dungeonView = dungeon;
					floorChoice = null;
					choiceDungeon = dungeon;
				}
				return null;
			}
			if ( id === "map-floor-up" || id === "map-floor-down" ) {
				stepFloor( id === "map-floor-up" ? 1 : -1, indoors );
				return null;
			}
			if ( id.startsWith( "map-floor:" ) ) {
				const [regionId, floorIndex] = id.slice( "map-floor:".length ).split( ":" ).map( Number );
				if ( Number.isInteger( regionId ) && Number.isInteger( floorIndex ) ) {
					floorChoice = { regionId: regionId!, floorIndex: floorIndex! };
					choiceFromView = !indoors;
				}
				return null;
			}
			return undefined;
		},
		/*
		================
		present

		The v1.188 window's chrome (map-chrome.ts) with this frame's
		state: the corner and panel edges, the globe off the world page,
		the follow pin, the floor spinner on a dungeon page, the named
		dungeon entrances on the world page, the foot with the level
		filter, and the side tab with the guide panel when it is open.
		================
		*/
		present( input: MapToolsPaint ): { quads: UiQuad[]; controls: UiControl[]; paths: string[]; } {
			const zones = missionZones.offer( input.missionZoneCentre );
			const quads: UiQuad[] = [], controls: UiControl[] = [], paths: string[] = [];
			if ( !input.open ) return { quads, controls, paths };
			const text = input.text;
			lastLayout = input.layout;
			const paint: MapChromePaint = {
				window: input.window,
				// Port-only, not native (v1.696 interface, #5118): the renewal
				// geometry while the skin is on.
				chrome: input.later ? V1696_CHROME : V1188_CHROME,
				full: input.full,
				quads,
				controls,
				paths
			};
			windowCorners( paint );
			if ( input.cave || input.page !== 0 ) globeButton( paint );
			followPin( paint, input.followed );
			if ( input.cave ) {
				shownFloors = input.floors;
				shownFloor = input.floor;
				const index = input.floors.findIndex( floor => floor === input.floor );
				if ( input.floor && index >= 0 ) {
					floorSpinner( paint, text, {
						label: "B" + input.floor.layer,
						upOff: index >= input.floors.length - 1,
						downOff: index <= 0
					} );
				}
			}
			// The dungeon entrances: the icon the world page drew at each
			// door's authored point opens its dungeon, its popup named by
			// the client's own text. A door whose name the text lacks stays
			// the plain icon. The page's own label names the place; a second
			// label here drew it twice (#3516).
			const anchors: { dungeon: number; label: string; pose: Pose; }[] = [];
			for ( const door of input.center && !input.cave && input.doors ? DUNGEON_DOORS : [] ) {
				const label = input.strings?.[door.name];
				const pose = worldMapDungeonPose( dungeonRegionId( door.dungeon ) );
				if ( label && pose ) anchors.push( { dungeon: door.dungeon, label, pose } );
			}
			for (
				const { point, rect } of !input.center ? [] : worldMapPointMarkers( {
					page: input.page,
					clip: input.clip,
					pan: input.pan,
					center: input.center,
					points: anchors.map( row => row.pose ),
					layout: input.layout
				} )
			) {
				const anchor = anchors.find( row => row.pose === point )!;
				// The control covers what the player sees: the icon the world
				// page drew at the door's point (the client's xy_dungeon row);
				// the door's point rect stands in when no icon is drawn there.
				const cx = rect[0] + rect[2] / 2, cy = rect[1] + rect[3] / 2;
				const icon = input.icons.find( r => cx >= r[0] && cx < r[0] + r[2] && cy >= r[1] && cy < r[1] + r[3] );
				controls.push( {
					id: DOOR_CONTROL + anchor.dungeon,
					kind: "button",
					label: anchor.label,
					helpText: "Open the " + anchor.label + " map",
					rect: icon ?? rect
				} );
			}
			mapFoot( paint, text, {
				note: input.levelNote ?? input.strings?.[LEVEL_FILTER_NOTE_KEY],
				checked: levelFilter.checked(),
				spawns: input.offerUniqueSpawns ? uniqueSpawns : undefined,
				zones,
				questNote: input.later?.questNote
			} );
			sideTab( paint, drawerOpen );
			guideScroll.place( drawerOpen ? [ guideLeft( input ), input.window[1], GUIDE_WIDTH, GUIDE_HEIGHT ] : null );
			if ( drawerOpen ) {
				guidePanel( paint, { tab: guideTab, size: input.size } );
				const guide = catalogues.guide();
				const catalog = guide.kind === "ready" ? guide.catalog : undefined;
				if ( input.cave && guideTab === "monster" ) {
					caveDrawer( input, paint );
				} else if ( catalog ) {
					guideTree( input, paint, guideRows( catalog, input ) );
				} else if ( guideTab === "area" ) {
					// The Field tree is the guide catalogue's alone.
					guideTree(
						input,
						paint,
						[],
						guide.kind === "absent" ? "No field guide in this build" : "Loading..."
					);
				} else {
					const rows: GuideTreeRow[] = [];
					for ( const region of drawerGroups( input ) ) {
						const open = region.region === drawerRegion;
						rows.push( {
							id: "map-region:" + region.region,
							label: regionName( region.region, input.zones ) + "  Lv." + region.minLevel + "~" +
								region.maxLevel,
							group: true,
							open,
							color: "group"
						} );
						if ( !open ) continue;
						for ( const entry of region.monsters ) {
							rows.push( speciesRow( "map-monster:" + entry.region + ":", entry, input.characterLevel ) );
						}
					}
					guideTree( input, paint, rows );
				}
			}
			return { quads, controls, paths };
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			catalogues.dispose();
		}
	};
}
