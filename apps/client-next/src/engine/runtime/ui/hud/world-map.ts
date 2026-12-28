/*
===========================================================================

world-map.ts - world map navigation and presentation

Owns map placement, page, follow mode and the optional hunting guide. The UI
calls its explicit input, frame and shutdown entry points; map details never
become additional state in createUi. Native marker order stays here beside
the map projection. Hunting guidance and the unique nest signs are
port-only, not native.

===========================================================================
*/
import { tickBoxArt } from "@/engine/foundation/ui/tick-box-art";
import type { AssetOwner } from "@/engine/contracts/assets";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { Pose } from "@/engine/contracts/gameplay";
import type { UiControl, UiEvent, UiQuad, UiRect, UiView } from "@/engine/contracts/ui";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import type { GlyphStyle } from "@/engine/foundation/rendering/ui-glyphs";
import type { MapLabel, MapIcon, WorldMapLayout } from "@/engine/foundation/ui/world-map";
import type { minimapNpcPositions } from "@/engine/foundation/ui/minimap-catalog";
import type { ExperimentalOptions } from "@/engine/foundation/ui/experimental-options";
import { featuresAt } from "@/engine/foundation/world/plane";
import {
	type CaveMapCatalog,
	caveDungeonFloors,
	caveMapImage,
	caveMapPage,
	caveMapView,
	cavePageLocal,
	cavePlayerSigns
} from "@/engine/foundation/ui/cave-map";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import { minimapSameFloor } from "@/engine/foundation/ui/minimap-floor";
import { questMarkerTargets, rosterPositions } from "@/engine/foundation/ui/minimap-markers";
import { questLocationTargets } from "@/engine/foundation/ui/quest-locations";
import { type LaterPageSet, arenaMapOn, chosenWorldMap } from "@/engine/foundation/ui/world-map-arena";
import {
	betaPlayerSign,
	betaSignIcon,
	expandedWorldMapOn,
	worldMapDemand,
	worldMapDungeonOf,
	worldMapOverviewTilePaths,
	MAP_LOCAL_MARKER,
	worldMapDungeonPose,
	worldMapFrame,
	worldMapPageAt,
	worldMapPageCaption,
	worldMapPages,
	worldMapPresentation,
	worldMapPointMarkers,
	type MapMarker,
	mapLabelVisible
} from "@/engine/foundation/ui/world-map";
import { guideDungeonGround, guideMonsterTarget, guideOverlay, guideRace } from "@/engine/foundation/ui/worldmap-guide";
import { missionZoneCentre, missionZones } from "@/engine/foundation/ui/mission-zones";
import { NATIVE_LEVEL_CAP } from "@/engine/foundation/gameplay/level-cap";
import { huntingPose } from "@/engine/foundation/gameplay/hunting";
import { HUNTING_AREA_PREFIX, HUNTING_MONSTER_SIGN } from "@/engine/foundation/ui/hunting-guide";
import { UNIQUE_NEST_SIGN } from "@/engine/foundation/ui/unique-nests";
import type { AuthoredControlPaint, UiAuthoredFrame, UiWindowMark, WindowPaint } from "../frame/frame-contract";
import { createHuntingGuideHud } from "./hunting-guide";
import type { FortressMapCatalog } from "@/engine/foundation/gameplay/fortress-map";
import {
	fortressLocationTooltip,
	fortressOfPage,
	fortressOverlay,
	fortressMarkerAt,
	fortressPageWorld,
	fortressZoneTooltip
} from "@/engine/foundation/ui/world-map-fortress";
import { createUniqueNestsHud } from "./unique-nests";
import { type ReverseMapLayer, reverseMapButtons } from "./reverse-map-buttons";
import { reverseMapFloors } from "@/engine/foundation/gameplay/reverse-return-map";
import { cavePageHits, cavePageImages, mapSignName } from "./map-cave-page";
import {
	GUIDE_MONSTER,
	GUIDE_TREE_ART,
	MAP_CHROME_ART,
	MAP_CHROME_V1696_ART,
	MAP_WINDOW_HEIGHT,
	MAP_WINDOW_WIDTH,
	MISSION_ZONES_CONTROL,
	createMapToolsHud,
	mapFootDepth,
	mapLeftReach,
	mapPanel
} from "./map-tools";

// The M window is the v1.188 client's (worldmapguide.2dt, map-chrome.ts):
// 650 x 422 with its foot frame reaching 34 below (53 under the v1.696
// skin's deeper renewal foot).
const WORLD_MAP_WIDTH = MAP_WINDOW_WIDTH, WORLD_MAP_HEIGHT = MAP_WINDOW_HEIGHT;
// Port-only, not native (screens below the native 800x600 minimum): the map
// window shrinks to the screen, less this margin per side, and keeps the map
// at native scale for panning; the generic window fit would otherwise draw
// the whole window, labels included, at a fraction of their size.
const COMPACT_MAP_MARGIN = 4;
export const HUNTING_TOGGLE = "map-hunting-toggle";
const HUNTING_LABEL = "Hunting areas";
const HUNTING_COMPACT = "Hunting";
const HUNTING_MARGIN = 8;
const HUNTING_TOP = 7;
const HUNTING_HEIGHT = 20;
const HUNTING_BOX = 16;
const HUNTING_INSET = (HUNTING_HEIGHT - HUNTING_BOX) / 2;
const HUNTING_TEXT_LEFT = HUNTING_MARGIN + HUNTING_INSET + HUNTING_BOX + 4;
const HUNTING_TEXT_COLOR = [ .96, .88, .66, 1 ] as const;
const HUNTING_ON = tickBoxArt( "check", true );
const HUNTING_OFF = tickBoxArt( "check", false );
const ROOT = "Media/";
// Job war: the dungeon pages' blue teleporter sign marks the
// Behemoth; JOB_WAR_MAP_ID + gid is its button (ui.ts asks to teleport).
const JOB_WAR_SIGN = nativeImage( ROOT + "interface/worldmap/dungeon/map_world_iconwf.ddj" );
export const JOB_WAR_MAP_ID = "jobwar-map:";
// The sign is drawn larger than the map's other signs, centred on its point.
const JOB_WAR_SIGN_SIZE = 28;
// The beta roster's sign size: every other player, AI agents included, at
// the minimap's 8 px actor dot. The agents keep their own sign art, not a
// larger sign.
const BETA_PLAYER_SIGN_SIZE = 8;
// 57CE80's roster passes (apprenticeship 57D2FC, party 57D7D8) test the
// pointer the map stores on every move (57FB9E, +0x7C8/+0x7CC) against each
// sign inset by 2.0 (C46208), then draw that member's name above the
// sign's centre (mapSignName, map-cave-page.ts).
const MAP_ROSTER_PREFIX = "map-roster:";
const MAP_ROSTER_HOVER_INSET = 2;
// A fortress page's structure markers take the helper bubble (client
// 57FD11-57FDDB tests each overlay entry inset by 2, as the roster signs).
const MAP_FORTRESS_PREFIX = "map-fortress:";
// The reverse return floor menu's labels (a CIFButton's default white).
const WHITE_TEXT = [ 1, 1, 1, 1 ] as const;

/*
================
mapRosterId
================
*/
function mapRosterId( row: { readonly kind: string; readonly name: string; } ): string {
	return MAP_ROSTER_PREFIX + row.kind + ":" + row.name;
}

/*
================
MapHudOptions
================
*/
interface MapHudOptions {
	assets: Pick<AssetOwner, "available" | "request" | "take" | "cancel">;
	base: string;
	experimental: { state(): { saved: ExperimentalOptions; }; restore( value: ExperimentalOptions ): void; };
	saveExperimental?: ( value: ExperimentalOptions ) => void;
}

/*
================
mapHitRect

A sign's pointer test: the sign inset by 2 on every side (client 57D2FC,
57FD81), cut to the map area; null when nothing of it is left.
================
*/
function mapHitRect( rect: UiRect, clip: UiRect ): UiRect | null {
	const left = Math.max( rect[0] + MAP_ROSTER_HOVER_INSET, clip[0] ),
		top = Math.max( rect[1] + MAP_ROSTER_HOVER_INSET, clip[1] );
	const right = Math.min( rect[0] + rect[2] - MAP_ROSTER_HOVER_INSET, clip[0] + clip[2] );
	const bottom = Math.min( rect[1] + rect[3] - MAP_ROSTER_HOVER_INSET, clip[1] + clip[3] );
	return right > left && bottom > top ? [ left, top, right - left, bottom - top ] : null;
}

/*
================
MapPaint

The existing UI drawing primitives and frame inputs, borrowed for this call.
No callbacks or frame arrays are retained by the map owner.
================
*/
interface MapPaint {
	next: UiView;
	game: UiView["gameplay"];
	pose: Pose | undefined | null;
	panel: string;
	w: number;
	h: number;
	full: UiRect;
	// The compact layout's window area (above the quickslots), when that
	// layout fits windows into it; undefined on the desktop layout.
	bounds?: UiRect;
	hover: string | null;
	hudData:
		| {
			map: AuthoredLayout;
			mapLabels: readonly MapLabel[];
			mapIcons: readonly MapIcon[];
			mapLayout?: WorldMapLayout;
			expandedMapLabels?: readonly MapLabel[];
			expandedMapIcons?: readonly MapIcon[];
			// The later regional page sets (#3910, the Forgotten World's),
			// null unless imported.
			arenaMap?: LaterPageSet | null;
			forgottenWorldMap?: LaterPageSet | null;
			zones?: Readonly<Record<string, string>>;
			// The object and UI text (textdataname over textuisystem).
			strings?: Readonly<Record<string, string>>;
			// The fortress pages' zones and structures (the battle aide's
			// catalog) and the skill rows a structure's feature names.
			fortressMap?: FortressMapCatalog | null;
			tooltipSkills?: ReadonlyMap<
				number,
				{ readonly nameSymbol: string; readonly tooltipDescriptionSymbol: string; }
			>;
		}
		| null
		| undefined;
	trackedQuest: number;
	locatedQuest?: number | undefined;
	// The world map's +0x7DA flag (client 580222): the local guild occupies
	// the player's fortress, so a structure's tooltip shows its details.
	fortressHolder?: boolean;
	minimapResources: { positions(): ReturnType<typeof minimapNpcPositions> | undefined; };
	// The dungeon pages, read by the caller this frame.
	caveMaps?: CaveMapCatalog | undefined;
	mapTeleport: {
		view( page: number, clip: UiRect, pan: readonly [number, number], center: Pose, layout?: WorldMapLayout ): void;
		viewCave( pick: ( x: number, y: number ) => { regionId: number; x: number; z: number; } | null ): void;
		hide(): void;
	};
	reverseScrollHud: { mapping(): boolean; menu(): number | null; };
	// Port-only, not native (v1.696 interface, #5118): the renewal chrome
	// (worldmapguide_renewal.2dt) with its quest row's note; null or
	// undefined keeps the v1.188 chrome.
	later?: { readonly questNote: string; } | null;
	text: MapText;
	resources: MapImages;
	paths: string[];
	quads: UiQuad[];
	controls: UiControl[];
	hudCopy: ( key: string ) => string;
	frame: UiAuthoredFrame;
	draw: MapWindowPaint;
}

/*
================
MapWindowPaint

What the map window draws with. source is the window's own rect: its page
tiles reach past it through a clip, and the fit measures this instead.
================
*/
export type MapWindowPaint =
	& Pick<AuthoredControlPaint, "authoredButton" | "image">
	& Pick<WindowPaint, "beginWindow" | "closeButton" | "windowBox">
	& {
		endWindow( frame: UiAuthoredFrame, mark: UiWindowMark, owner: string, source: UiRect ): void;
		rect( frame: UiAuthoredFrame, spec: { r: UiRect; color: UiQuad["color"]; textureId?: string; } ): void;
	};

/*
================
MapDetails
================
*/
interface MapDetails {
	worldVisible: boolean;
	panel: string;
	pressed: string | null;
	hover: string | null;
	full: UiRect;
	paths: string[];
	quads: UiQuad[];
	text: MapText;
	resources: MapImages;
	frame: UiAuthoredFrame;
	draw: Pick<MapWindowPaint, "rect">;
}

/*
================
MapText

Only the font operations used by the map; the UI retains font ownership.
================
*/
interface MapText {
	path(): string | null;
	run( value: string, style: number, font: number ): { width: number; };
	extentHeight( font: number ): number;
	quads( value: string, rect: UiRect, clip: UiRect, color: UiQuad["color"], style?: GlyphStyle ): UiQuad[];
}

/*
================
MapImages
================
*/
interface MapImages {
	has( path: string ): boolean;
	size( path: string ): readonly [number, number] | undefined;
}

/*
================
huntingToggle

The small map leaves less room before its centred title. Keep the whole
visible caption clickable and explain the shorter one on hover.
================
*/
function huntingToggle( input: MapPaint, [x, y, width]: UiRect, caption: string, selected: boolean ) {
	const { text, controls, paths, quads, full } = input;
	const room = (width - text.run( caption, 0, 0 ).width) / 2 - HUNTING_TEXT_LEFT - HUNTING_MARGIN;
	const compact = text.run( HUNTING_LABEL, 0, 0 ).width > room;
	const label = compact ? HUNTING_COMPACT : HUNTING_LABEL;
	const labelWidth = Math.max( 0, Math.min( room, text.run( label, 0, 0 ).width ) );
	const left = x + HUNTING_MARGIN, top = y + HUNTING_TOP;
	paths.push( HUNTING_ON, HUNTING_OFF );
	input.draw.image( input.frame, {
		r: [ left + HUNTING_INSET, top + HUNTING_INSET, HUNTING_BOX, HUNTING_BOX ],
		path: selected ? HUNTING_ON : HUNTING_OFF
	} );
	const line: UiRect = [ x + HUNTING_TEXT_LEFT, top, labelWidth, HUNTING_HEIGHT ];
	if ( labelWidth ) quads.push( ...text.quads( label, line, full, HUNTING_TEXT_COLOR, { vAlign: 1 } ) );
	controls.push( {
		id: HUNTING_TOGGLE,
		kind: "button",
		label: HUNTING_LABEL,
		...compact ? { helpText: (selected ? "Hide" : "Show") + " hunting areas" } : {},
		rect: [ left, top, HUNTING_TEXT_LEFT + labelWidth, HUNTING_HEIGHT ],
		selected
	} );
}

/*
================
createWorldMapHud
================
*/
export function createWorldMapHud( options: MapHudOptions ) {
	const experimental = options.experimental;
	const huntingGuide = createHuntingGuideHud( options.assets, options.base );
	const mapTools = createMapToolsHud( options );
	const uniqueNests = createUniqueNestsHud( options.assets, options.base );
	let mapSmall = false, mapFollow = true, mapPage = 0, mapX = 100, mapY = 100;
	let mapPan: [number, number] = [ 0, 0 ], mapCenter: Pose | null = null;
	// The last pose the world map could place. 5758D0 finds no page for a
	// dungeon point, so 57FE60 keeps the loaded page; a dungeon without a map
	// point (worldMapDungeonPose) holds the view here instead.
	let mapPose: Pose | null = null;
	// The window drew a cave floor last frame, so a manual view holds cave
	// coordinates rather than the dungeon's point on the world map.
	let mapCaveShown = false;
	// The dungeon the player stood in when the globe chose the world page
	// (issue #3429): while they stay in it the world page holds, instead of
	// their floor's page, until the pin, a dungeon entrance or a finished
	// load brings the cave page back. The v1.188 globe returns to the world
	// from any dungeon page; inferred, as the port's own floor default is
	// otherwise re-derived from the pose every frame and overruled it.
	let mapWorldDungeon: number | null = null;
	// The character level the last painted frame saw; clicks arrive after
	// a paint, and the tools' level filter reads it (issue #3167).
	let lastLevel: number | undefined;
	/*
	================
	mapViewPose

	The pose the view centres on. 57A570 centres a dungeon on its map point,
	never on the cave's own coordinates, which lie off every page.
	================
	*/
	function mapViewPose<T extends Pose | null | undefined>( pose: T ): T | Pose {
		if ( !pose || featuresAt( pose.regionId ).worldMap ) return pose;
		return worldMapDungeonPose( pose.regionId ) ?? mapPose ?? pose;
	}
	/*
	================
	heldCenter

	A manual view's centre: its own copy of the pose the view shows now.
	================
	*/
	function heldCenter( pose: Pose | null | undefined ): Pose | null {
		const view = mapCaveShown ? pose : mapViewPose( pose );
		return view ? { ...view } : null;
	}
	// guideAvailable: the shard offers the port-only portrait overlay;
	// catalogueAvailable: it publishes the atlas the lists read (#3489).
	let guideAvailable = false, catalogueAvailable = false;
	// The expanded world map's layout (port-only, Experimental), as the last
	// presented frame read it; undefined is the native layout.
	let mapLayout: WorldMapLayout | undefined;
	// The art the last presented frame warms (chrome, overview tiles and
	// markers), and the layout and icons it was listed for: a list of
	// some 300 paths is not rebuilt per frame.
	let warmMemo: {
		readonly layout: WorldMapLayout | undefined;
		readonly icons: unknown;
		readonly paths: readonly string[];
	} | null = null;
	let warmDemand: readonly string[] = [];
	// The chosen page set for the last presented frame's inputs:
	// chosenWorldMap copies the icon and label tables when a later set
	// rides on top, and its inputs (the admitted data object, the two
	// shard switches) change on admission, not per frame, so the copy is
	// made once per change instead of once per frame (#5022).
	let chosenMemo: {
		readonly data: MapPaint["hudData"];
		readonly expanded: boolean;
		readonly arena: boolean;
		readonly value: ReturnType<typeof chosenWorldMap>;
	} | null = null;
	return {
		/*
		================
		position
		================
		*/
		position(): readonly [number, number] {
			return [ mapX, mapY ];
		},
		/*
		================
		guideWaypoint

		The guide pick's point for the minimap (port-only, #3394),
		delegated from the guide's tool state; see hud/map-tools.ts.
		================
		*/
		guideWaypoint(): Pose | null {
			return mapTools.guideWaypoint();
		},
		/*
		================
		restorePosition
		================
		*/
		restorePosition( position: readonly [number, number] | undefined, next: UiView ) {
			[mapX, mapY] = position ??
				[
					Math.trunc( next.width / 2 ) - WORLD_MAP_WIDTH / 2,
					Math.trunc( next.height / 2 ) - WORLD_MAP_HEIGHT / 2
				];
		},
		/*
		================
		reset
		================
		*/
		reset() {
			mapTools.clearView();
			mapFollow = true;
			mapSmall = false;
			mapPan = [ 0, 0 ];
			mapCenter = null;
			mapPose = null;
			mapWorldDungeon = null;
			warmDemand = [];
		},
		/*
		================
		warmPaths

		The art the last presented frame warms: the chrome, the 224
		overview tiles and their markers. The caller lists it after the
		frame's drawn demand, so what the player sees in the world (the
		minimap first) never queues behind it.
		================
		*/
		warmPaths(): readonly string[] {
			return warmDemand;
		},
		/*
		================
		follow
		================
		*/
		follow() {
			mapWorldDungeon = null;
			mapFollow = true;
			mapPan = [ 0, 0 ];
			mapCenter = null;
		},
		/*
		================
		shortcut
		================
		*/
		shortcut( id: string ) {
			if ( guideAvailable && mapPage === 0 && id === HUNTING_TOGGLE ) {
				const saved = experimental.state().saved;
				experimental.restore( { ...saved, monsterGuide: !saved.monsterGuide } );
				options.saveExperimental?.( experimental.state().saved );
				return true;
			}
			return false;
		},
		/*
		================
		locate

		Centres the map on an external point (the quest list's locate
		button, issue #4245): the view leaves follow mode, holds this
		centre and picks its page, like the guide pick in activate.
		================
		*/
		locate( center: Pose ) {
			mapTools.clearView();
			mapFollow = false;
			mapPan = [ 0, 0 ];
			mapCenter = { ...center };
			mapPage = worldMapPageAt( center, mapLayout );
		},
		/*
		================
		showZone

		The Server Mission panel's "Show on map" (port-only, custom,
		2026-12-21): the "Mission zones" box ticked and the world page
		centred on the zone, where the zones are drawn.
		================
		*/
		showZone( center: Pose ) {
			mapTools.missionZones.show();
			mapTools.clearView();
			mapFollow = false;
			mapPan = [ 0, 0 ];
			mapCenter = { ...center };
			mapPage = 0;
		},
		/*
		================
		locateHunt

		The quest list's world button on a hunt (port-only, custom,
		#6167): the world page with the monster's hunting ground
		picked, as the guide's own pick shows it; step snaps the view
		onto it once the guide catalogue is in.
		================
		*/
		locateHunt( codename: string ) {
			mapTools.clearView();
			mapFollow = false;
			mapPan = [ 0, 0 ];
			mapPage = 0;
			mapTools.huntMonster( codename );
		},
		/*
		================
		activate
		================
		*/
		activate( id: string, pose: Pose | null | undefined ) {
			// The map tools (issue #3167) take their ids first; a picked
			// species hands back the pose to centre on.
			const picked = mapTools.activate(
				id,
				huntingGuide.catalogue(),
				lastLevel,
				!!pose && !featuresAt( pose.regionId ).worldMap
			);
			if ( picked !== undefined ) {
				if ( id.startsWith( "map-dungeon" ) ) mapWorldDungeon = null;
				if ( picked ) {
					mapFollow = false;
					mapPan = [ 0, 0 ];
					mapCenter = { ...picked };
					// A guide monster stays on the world page: its hunting
					// ground is drawn there only (sub_e75d50), and the town
					// page its point falls in would hide the yellow tiles.
					// The Server Mission zones are drawn there only too.
					mapPage = id.startsWith( GUIDE_MONSTER ) || id === MISSION_ZONES_CONTROL ?
						0 :
						worldMapPageAt( picked, mapLayout );
					mapTools.clearView();
				}
				return true;
			}
			// 57F43D swallows city buttons in AUTO. The port allows the click and
			// selects Manual Movement State, preserving its existing behavior.
			if ( id.startsWith( "map-town:" ) ) {
				mapTools.clearView();
				const page = Number.parseInt( id.slice( 9 ), 10 );
				if ( worldMapPages( mapLayout ).some( p => p.id === page ) ) {
					mapPage = page;
					mapFollow = false;
					mapPan = [ 0, 0 ];
					mapCenter = heldCenter( pose );
				}
				return true;
			}
			// 57AEA0 resizes, then 57A570 recentres in either mode.
			if ( id === "map-size" ) {
				mapSmall = !mapSmall;
				mapPan = [ 0, 0 ];
				mapCenter = mapFollow ? null : heldCenter( pose );
				return true;
			}
			// 575E90 flips AUTO MOVE only; keep the last automatic centre.
			// The v1.188 window has no captioned AUTO_MOVE button: its
			// follow pin (issue #3210) is the one switch.
			if ( id === "map-pin" ) {
				mapTools.clearView();
				mapFollow = !mapFollow;
				if ( mapFollow ) mapWorldDungeon = null;
				mapCenter = heldCenter( pose );
				mapPan = [ 0, 0 ];
				return true;
			}
			// 57F410 selects the world and Manual Movement State.
			// The dungeon page's big globe (issue #3210) lands here too.
			if ( id === "map-world" || id === "map-globe" ) {
				mapTools.clearView();
				mapWorldDungeon = pose && !featuresAt( pose.regionId ).worldMap ?
					worldMapDungeonOf( pose.regionId ) ?? pose.regionId :
					null;
				mapPage = 0;
				mapFollow = false;
				// The world page centres on the dungeon's map point, never
				// on the cave coordinates the floor page held.
				const view = mapViewPose( pose );
				mapCenter = view ? { ...view } : null;
				mapPan = [ 0, 0 ];
				return true;
			}
			return false;
		},
		/*
		================
		surface
		================
		*/
		surface( id: string ) {
			return id === "map-pan" || id.startsWith( MAP_ROSTER_PREFIX ) ||
				(guideAvailable && id.startsWith( HUNTING_AREA_PREFIX ));
		},
		/*
		================
		drag
		================
		*/
		drag( event: Extract<UiEvent, { kind: "drag"; }>, touchPose?: Pose | null ) {
			if ( mapTools.drag( event.id, event.dy ) ) return;
			if ( event.id === "map-drag" ) {
				mapX = Math.max( 0, mapX + event.dx );
				mapY = Math.max( 0, mapY + event.dy );
			} else if (
				event.id === "map-pan" || event.id.startsWith( MAP_ROSTER_PREFIX ) ||
				event.id.startsWith( "map-town:" ) || event.id.startsWith( HUNTING_AREA_PREFIX )
			) {
				// On touch the first deliberate swipe unpins the view, as if
				// the follow pin was tapped. Mouse AUTO still follows the player.
				if ( mapFollow && touchPose && (event.dx || event.dy) ) {
					mapTools.clearView();
					mapFollow = false;
					mapCenter = heldCenter( touchPose );
				}
				if ( mapFollow ) return;
				mapPan = [ mapPan[0] + event.dx, mapPan[1] + event.dy ];
			}
		},
		/*
		================
		scroll

		The wheel over the M window's guide panel; false when the panel
		does not take it.
		================
		*/
		scroll( event: Extract<UiEvent, { kind: "scroll"; }> ): boolean {
			return mapTools.scroll( event.x, event.y, event.delta );
		},
		/*
		================
		step
		================
		*/
		step( next: UiView, panel: string ) {
			const source = next.session?.phase === "world" ? next.session.huntingGuide : undefined;
			catalogueAvailable = source !== undefined;
			guideAvailable = !!source?.overlay;
			const stepPose = next.gameplay?.pose;
			const page = mapFollow && stepPose && featuresAt( stepPose.regionId ).worldMap ?
				worldMapPageAt( stepPose, mapLayout ) :
				mapPage;
			// The catalogue bytes load when something asks for them:
			// the guide opt-in, or the monster drawer (issue #3167)
			// opening. The portrait art still waits for the opt-in.
			const guideChanged = huntingGuide.step(
				source,
				panel === "Map" && (guideAvailable && experimental.state().saved.monsterGuide || mapTools.drawerOpen()),
				panel === "Map" && page === 0 && guideAvailable && experimental.state().saved.monsterGuide
			);
			// Two switches, both needed: the Experimental row offers the
			// M window's unique spawns box, and the box (off by default)
			// draws the signs. Nothing loads before both are on.
			const nestsChanged = uniqueNests.step(
				panel === "Map" && experimental.state().saved.uniqueSpawnPoints && mapTools.uniqueSpawns()
			);
			const toolsChanged = mapTools.step( panel );
			// Checking the foot's level filter moves the map onto the kept
			// hunting grounds (v1.696 E724F0), once the catalogue is in.
			const snap = panel === "Map" ? mapTools.takeLevelSnap( lastLevel ) ?? mapTools.takeHuntSnap() : null;
			if ( snap ) {
				mapFollow = false;
				mapPan = [ 0, 0 ];
				mapCenter = { ...snap };
				mapPage = 0;
				mapTools.clearView();
			}
			return toolsChanged || !!snap || guideChanged || nestsChanged;
		},
		/*
		================
		present
		================
		*/
		present( input: MapPaint ) {
			const next = input.next,
				game = input.game,
				pose = input.pose,
				panel = input.panel,
				w = input.w,
				h = input.h,
				full = input.full,
				hudData = input.hudData,
				trackedQuest = input.trackedQuest,
				minimapResources = input.minimapResources,
				mapTeleport = input.mapTeleport,
				reverseScrollHud = input.reverseScrollHud,
				text = input.text,
				resources = input.resources,
				paths = input.paths,
				quads = input.quads,
				controls = input.controls,
				hudCopy = input.hudCopy,
				frame = input.frame,
				draw = input.draw;
			// A page's caption string: a town's UIIT_STT_ text, a fortress's
			// SN_ object text (576949), or a later regional page's own text.
			const pageName = ( page: { readonly name: string; readonly caption?: string; } ) => {
				const key = worldMapPageCaption( page );
				// A later page's caption is the later client's text (#3910).
				const arenaText = hudData?.arenaMap?.strings[key];
				if ( arenaText ) return arenaText;
				const forgottenWorldText = hudData?.forgottenWorldMap?.strings[key];
				if ( forgottenWorldText ) return forgottenWorldText;
				return key.startsWith( "SN_" ) ? hudData?.strings?.[key] ?? key : hudCopy( key );
			};

			let hover = input.hover;
			lastLevel = game?.progression?.level;
			// The current map is a world-lifetime resource, not a popup-lifetime
			// resource. Closing M must not release the image and flash on the next open.
			const expanded = expandedWorldMapOn( game ),
				arena = arenaMapOn( game );
			if (
				!chosenMemo || chosenMemo.data !== hudData || chosenMemo.expanded !== expanded ||
				chosenMemo.arena !== arena
			) {
				chosenMemo = { data: hudData, expanded, arena, value: chosenWorldMap( game, hudData ) };
			}
			const chosen = chosenMemo.value;
			mapLayout = chosen.layout;
			const mapIcons = chosen.icons;
			const mapLabels = chosen.labels;
			// One page list per frame, read by the page checks below;
			// worldMapPages builds it, so it is built once, not per check.
			const pages = worldMapPages( mapLayout );
			// 5758D0 finds no page for a dungeon point and 57FE60 then keeps the
			// loaded page and its scroll: only a pose on the map may derive a
			// page or hold the view, so an off-map pose leaves both untouched.
			const poseOnMap = pose && featuresAt( pose.regionId ).worldMap ? pose : null;
			if ( poseOnMap ) mapPose = poseOnMap;
			if (
				(mapFollow && poseOnMap) || (mapPage !== 0 && !pages.some( p => p.id === mapPage ))
			) {
				mapPage = poseOnMap ? worldMapPageAt( poseOnMap, mapLayout ) : 0;
				mapPan = [ 0, 0 ];
				mapCenter = null;
			}
			const area: UiRect = input.bounds ?? [ 0, 0, w, h ];
			// Port-only, not native (v1.696 interface, #5118): the renewal
			// foot is deeper, so every reach below the window follows the
			// skin's own depth (worldmapguide_renewal.2dt record 26).
			const footDepth = mapFootDepth( !!input.later );
			const mapWidth = Math.min(
					mapSmall ? 268 : WORLD_MAP_WIDTH,
					Math.max( 0, area[2] - Math.max( COMPACT_MAP_MARGIN * 2, mapLeftReach( false ) ) )
				),
				mapHeight = Math.min(
					mapSmall ? 296 : WORLD_MAP_HEIGHT,
					Math.max( 0, area[3] - COMPACT_MAP_MARGIN * 2 - footDepth )
				);
			// The side tab, and the guide while it is open, stand left of
			// the window: keep them on the screen where the area allows.
			const mapRight = area[0] + area[2] - mapWidth,
				mapLeftMost = Math.min(
					area[0] + mapLeftReach( mapTools.drawerOpen() ),
					Math.max( area[0], mapRight )
				);
			const mapLeft = Math.max( mapLeftMost, Math.min( mapX, mapRight ) ),
				mapTop = Math.max( area[1], Math.min( mapY, area[1] + area[3] - mapHeight - footDepth ) );
			mapX = mapLeft;
			mapY = mapTop;
			if ( mapPage !== 0 && hover?.startsWith( HUNTING_AREA_PREFIX ) ) hover = null;
			const mapGuideEnabled = guideAvailable && experimental.state().saved.monsterGuide;
			const mapClip: UiRect = mapPanel( [ mapLeft, mapTop, mapWidth, mapHeight ] );
			const mapHits: UiControl[] = [];
			let reverseMenu: ReverseMapLayer | null = null;
			// 57FE60's marker passes, in its order: quest NPCs (57B1C0), hunting points
			// (57B550), then the apprenticeship and party rosters (57CE80). Each is a
			// 16x16 quad centred on the projected world position; the world map has no
			// 47px ring, so unlike the minimap there is no edge clamp and no arrow
			// sprite swap, and off-page members are simply clipped by the window.
			// The quest pass draws the tracked quest's targets; port-only, the
			// quest tracker row widens it to every active quest (#840).
			const mapOpen = panel === "Map";
			const mapMarkers: MapMarker[] = [];
			const roster = pose ? rosterPositions( pose, game ?? null, next.entities ) : [];
			// The party set is read only by the beta pass below, so it is
			// built only when a beta player is on the roster to test.
			const partyGids = game?.betaPlayers?.length ?
				new Set( (game?.social?.members ?? []).map( member => member.id ) ) :
				null;
			const betaRoster: {
				readonly kind: "beta";
				readonly name: string;
				readonly regionId: number;
				readonly x: number;
				readonly z: number;
				readonly size: number;
			}[] = [];
			let betaStart = 0;
			let rosterStart = 0;
			// Port-only, not native: the unique nest signs, under every native
			// pass. Only an open map lists them; a closed one demands the one
			// sign image below, never a path per nest.
			const nestSigns = experimental.state().saved.uniqueSpawnPoints && mapTools.uniqueSpawns();
			if ( pose && nestSigns && panel === "Map" ) mapMarkers.push( ...uniqueNests.nests() );
			if ( pose ) {
				for (
					const id of questMarkerTargets(
						game?.quests,
						trackedQuest,
						experimental.state().saved.questTrackerMarkers
					)
				) {
					const target = minimapResources.positions()?.get( id );
					if ( target && minimapSameFloor( pose, target, game ?? null ) ) {
						mapMarkers.push( {
							regionId: target.regionId,
							x: target.x,
							z: target.z,
							rotation: 0,
							path: nativeImage( ROOT + "interface/worldmap/wmap_sign_questnpc.ddj" )
						} );
					}
				}
				// Issue #4245: the located quest's own sign (the later
				// client's wmap_quest_icon), over its NPC sign pass.
				if ( input.locatedQuest !== undefined && game ) {
					for ( const quest of game.quests ?? [] ) {
						if ( quest.refId !== input.locatedQuest ) continue;
						for ( const id of quest.targetIds ) {
							const target = minimapResources.positions()?.get( id );
							if ( target && minimapSameFloor( pose, target, game ?? null ) ) {
								mapMarkers.push( {
									regionId: target.regionId,
									x: target.x,
									z: target.z,
									rotation: 0,
									path: nativeImage( ROOT + "interface/worldmap/wmap_quest_icon.ddj" )
								} );
							}
						}
					}
				}
				// Port-only: the spot a quest tool is used at (quest-locations.ts).
				for (
					const spot of questLocationTargets(
						game?.quests,
						experimental.state().saved.questTrackerMarkers,
						trackedQuest
					)
				) {
					if ( !minimapSameFloor( pose, spot, game ?? null ) ) continue;
					mapMarkers.push( {
						regionId: spot.regionId,
						x: spot.x,
						z: spot.z,
						rotation: 0,
						path: nativeImage( ROOT + "interface/worldmap/wmap_sign_questnpc.ddj" )
					} );
				}
				for ( const point of game?.huntingPoints ?? [] ) {
					const live = huntingPose( point, next.entities );
					mapMarkers.push( {
						regionId: live.regionId,
						x: live.x,
						z: live.z,
						rotation: -live.angle * Math.PI * 2 / 65536,
						path: nativeImage( ROOT + "interface/worldmap/wmap_sign_huntingpoint.ddj" )
					} );
				}
				// Beta operator roster (port-only, beta-map.ts): every other online
				// player, drawn before the party pass so party signs stay on top.
				betaStart = mapMarkers.length;
				// A closed map needs each sign texture once. The roster can
				// contain hundreds of players sharing the same three signs.
				const closedSigns = !mapOpen && game?.betaPlayers?.length ? new Set<string>() : null;
				for ( const player of game?.betaPlayers ?? [] ) {
					if ( player.gid === game?.localGid || partyGids?.has( player.gid ) ) continue;
					if ( closedSigns ) {
						const icon = betaSignIcon( player.name );
						if ( closedSigns.has( icon ) ) continue;
						closedSigns.add( icon );
					}
					const { path } = betaPlayerSign( player.name );
					const size = BETA_PLAYER_SIGN_SIZE;
					if ( mapOpen ) {
						betaRoster.push( {
							kind: "beta",
							name: player.name,
							regionId: player.regionId,
							x: player.x,
							z: player.z,
							size
						} );
					}
					mapMarkers.push( {
						regionId: player.regionId,
						x: player.x,
						z: player.z,
						rotation: 0,
						size,
						path
					} );
				}
				rosterStart = mapMarkers.length;
				for ( const row of roster ) {
					mapMarkers.push( {
						regionId: row.regionId,
						x: row.x,
						z: row.z,
						rotation: 0,
						path: nativeImage( ROOT + "interface/worldmap/wmap_sign_" + row.kind + ".ddj" )
					} );
				}
				// The species picked from the monster drawer (issue
				// #3167), marked where it lives, above the roster signs.
				const picked = mapTools.mark();
				if ( picked ) {
					mapMarkers.push( {
						regionId: picked.regionId,
						x: picked.x,
						z: picked.z,
						rotation: 0,
						path: nativeImage( ROOT + "interface/worldmap/wmap_sign_huntingpoint.ddj" )
					} );
				}
			}
			// A closed map only demands its images, so opening it is instant: the
			// demand is computed without the projection (worldMapDemand). Its label
			// glyphs (the largest allocation of a HUD step) and click hits are built
			// while it is open. The font atlas is demanded either way.
			// A dungeon floor with a page shows it; the rest keep the world map.
			// The tools (issue #3167) may overrule the page: a chosen floor,
			// or a dungeon opened from its entrance while the player is out.
			const poseDungeon = pose && !poseOnMap ? worldMapDungeonOf( pose.regionId ) ?? pose.regionId : null;
			if ( poseDungeon !== mapWorldDungeon ) mapWorldDungeon = null;
			const indoorPage = pose && !poseOnMap && mapWorldDungeon === null ?
				caveMapPage( input.caveMaps, pose.regionId, game?.navigationFloor ) :
				undefined;
			const toolsPage = mapTools.cavePage( input.caveMaps, pose );
			const cavePage = toolsPage?.page ?? indoorPage;
			const caveMark = mapTools.mark();
			// The monster picked in the guide, when the floor on screen
			// is its own: its hunting ground for the cave page
			// (worldmap-guide.ts guideDungeonGround, issue #3395).
			const cavePick = mapTools.guidePick();
			const caveTarget = cavePick ? guideMonsterTarget( cavePick.catalog, cavePick.index ) : null;
			const caveFloor = caveTarget?.kind === "dungeon" && input.caveMaps ?
				caveDungeonFloors( input.caveMaps, caveTarget.dungeon )[caveTarget.floor] :
				undefined;
			const guideCaveGround = cavePick && caveFloor && cavePage &&
					caveFloor.regionId === cavePage.regionId && caveFloor.floorIndex === cavePage.floorIndex ?
				guideDungeonGround( cavePick.catalog, cavePick.index ) :
				null;
			// The roster signs stand only on the page of the floor
			// the player stands on (issue #3775): the roster is
			// already admitted to that floor, so a page of another
			// floor - or one browsed from above ground - is a chart.
			const caveLocal = pose && cavePage && input.caveMaps ?
				cavePageLocal( input.caveMaps, cavePage, pose, game?.navigationFloor ) :
				false;
			// The party and academy rows the dungeon page draws: only on the
			// player's own floor, so a beta sign stands in for them elsewhere.
			const caveRoster = caveLocal && cavePage ? roster.filter( row => row.regionId === cavePage.regionId ) : [];
			const caveMap = mapOpen && pose && cavePage && input.caveMaps ?
				caveMapView( {
					pose,
					center: toolsPage?.center ??
						(mapCenter?.regionId === pose.regionId ? mapCenter : pose),
					page: cavePage,
					catalog: input.caveMaps,
					clip: mapClip,
					pan: mapFollow ? [ 0, 0 ] : mapPan,
					// The "you are here" sign stands only on the floor
					// the player is on (issue #3239).
					local: caveLocal,
					mark: caveMark && caveMark.regionId === cavePage.regionId ? caveMark : null,
					// The beta roster's players first, so party signs
					// stay on top, as on the world page.
					roster: [
						...cavePlayerSigns(
							cavePage,
							game?.betaPlayers ?? [],
							game?.localGid,
							new Set( caveRoster.map( row => row.name ) )
						),
						...caveRoster.map( row => ({
							x: row.x,
							z: row.z,
							path: nativeImage( ROOT + "interface/worldmap/wmap_sign_" + row.kind + ".ddj" )
						}) )
					],
					ground: guideCaveGround
				} ) :
				null;
			mapCaveShown = caveMap !== null;
			if ( caveMap ) mapPan = caveMap.pan;
			// The teleport's inverse pick must track the painted projection: it
			// is only valid while the map is open and a pose exists, so record the
			// frame under the same condition that builds the projection.
			if ( mapOpen && pose && caveMap ) {
				mapTeleport.viewCave( caveMap.point );
			} else if ( mapOpen && pose ) {
				mapTeleport.view(
					mapPage,
					mapClip,
					mapPan,
					mapCenter ?? mapViewPose( pose ),
					mapLayout
				);
			} else {
				mapTeleport.hide();
			}
			const mapProjection = pose && mapOpen && !caveMap ?
				worldMapPresentation(
					pose,
					mapPage,
					mapClip,
					mapPan,
					mapCenter ?? mapViewPose( pose ),
					mapLabels,
					mapIcons,
					mapMarkers,
					mapLayout
				) :
				null;
			// MANUAL drags (AUTO swallows them, 57F43D) move the stored position by the
			// clamped delta (579920); keep the displayed pan so reversing never has to
			// unwind an overshoot first.
			if ( mapProjection && !mapFollow ) mapPan = mapProjection.pan;
			// 57E9A0 builds the 6200 overlay in ascending record id, so the SN_ labels
			// (11xxx-14xxx) enter before the kind-2 icons (92xxx) and the icons paint
			// over them; 57FE60 then runs every marker pass after that whole overlay.
			// Paint background, label glyphs, icons, markers - the arrow is last and
			// can never be hidden by a shop icon or a zone label.
			// 57BBB0 traverses icons first, then labels. 57ED01 centres each label by
			// its own font extent, subtracting the integer half-width from the anchor.
			const mapGuide = mapOpen && mapGuideEnabled && pose && !caveMap ?
				huntingGuide.present(
					mapPage,
					mapClip,
					mapPan,
					mapCenter ?? mapViewPose( pose ),
					hover,
					mapLayout,
					mapTools.filterBand( game?.progression?.level )
				) :
				null;
			// The monster picked in the guide (sub_e75d50, issue #3390):
			// its hunting ground tinted on the world page, under the labels.
			const guidePick = mapProjection && mapPage === 0 && pose ? mapTools.guidePick() : null;
			// The level filter's kept grounds (v1.696 E72300), on the world
			// page as the pick's are, under them.
			const levelGround = mapProjection && mapPage === 0 && pose ?
				mapTools.levelGround(
					lastLevel,
					worldMapFrame( mapPage, mapClip, mapPan, mapCenter ?? mapViewPose( pose ), mapLayout ),
					mapClip
				) :
				null;
			// Port-only, custom: the running Server Mission events' zones,
			// offered while the Experimental row shows the mission UI and
			// drawn on the world page while the foot's switch is on.
			const zones = experimental.state().saved.serverMissions ? missionZones( game?.serverMission ) : [];
			const zoneGround = mapProjection && mapPage === 0 && pose ?
				mapTools.missionZones.overlay(
					zones,
					worldMapFrame( mapPage, mapClip, mapPan, mapCenter ?? mapViewPose( pose ), mapLayout ),
					mapClip
				) :
				null;
			const guideGround = guidePick && pose ?
				guideOverlay(
					guidePick.catalog,
					guidePick.index,
					worldMapFrame( mapPage, mapClip, mapPan, mapCenter ?? mapViewPose( pose ), mapLayout ),
					mapClip
				) :
				null;
			const fontPath = text.path();
			if ( !mapOpen && fontPath ) paths.push( fontPath );
			// The roster sign points are consumed only by the open map's
			// sign pass, so the indexed copies are built only there: a
			// closed map demands the signs' images from mapMarkers above
			// and never reads a point (#5022).
			const rosterSigns = mapOpen && pose && !caveMap ?
				worldMapPointMarkers( {
					page: mapPage,
					clip: mapClip,
					pan: mapPan,
					center: mapCenter ?? mapViewPose( pose ),
					points: [
						...betaRoster.map( ( row, index ) => ({ ...row, markerIndex: betaStart + index }) ),
						...roster.map( ( row, index ) => ({ ...row, markerIndex: rosterStart + index }) )
					],
					layout: mapLayout
				} ) :
				[];
			const mapSigns = mapProjection ? [ ...mapProjection.markers ] : [];
			const hovered = rosterSigns.find( sign => mapRosterId( sign.point ) === hover );
			const signAt = mapProjection && hovered ?
				mapProjection.markerRows.indexOf( hovered.point.markerIndex ) :
				-1;
			if ( hovered && signAt >= 0 ) {
				// Painted right after the member's own sign, so later signs cover it.
				// Native names at most one member per pass (flag reset at 57D4DF);
				// one hover names one member in all. Inference: the name is clipped
				// to the map area like the signs it belongs to.
				const rect = hovered.rect;
				mapSigns.splice(
					signAt + 1,
					0,
					...mapSignName( text, hovered.point.name, rect[0] + rect[2] / 2, rect[1] + rect[3] / 2, mapClip )
				);
			}
			// Client 57E250: a fortress page draws its structures over the page
			// art, under the signs; each marker names its structure on hover.
			const fortressWorld = mapProjection && pose ?
				fortressPageWorld( hudData?.fortressMap, mapPage ) :
				undefined;
			const fortressQuads: UiQuad[] = [];
			if ( fortressWorld && hudData?.fortressMap && pose ) {
				const catalog = hudData.fortressMap,
					records = game?.fortress?.zones ?? [],
					frame = worldMapFrame( mapPage, mapClip, mapPan, mapCenter ?? mapViewPose( pose ), mapLayout );
				const viewer = {
					holder: input.fortressHolder ?? false,
					upgrade: false,
					guild: game?.social?.guild?.name ?? "",
					feature: ( skill: number ) => {
						const row = hudData.tooltipSkills?.get( skill );
						return row && { name: row.nameSymbol, text: row.tooltipDescriptionSymbol };
					}
				};
				for ( const { zone, image: path, size } of fortressOverlay( catalog, fortressWorld, records ) ) {
					const [x, y] = fortressMarkerAt( zone, frame ), half = size / 2;
					const rect: UiRect = [ Math.trunc( x - half ), Math.trunc( y - half ), size, size ];
					fortressQuads.push( {
						rect,
						texture: path,
						uv: [ 0, 0, 1, 1 ],
						color: [ 1, 1, 1, 1 ],
						clip: mapClip
					} );
					const lines = fortressZoneTooltip(
						catalog,
						zone,
						records.find( row => row.zone === zone.id ),
						viewer,
						hudCopy
					);
					const hit = mapHitRect( rect, mapClip );
					if ( lines && hit ) {
						mapHits.push( {
							id: MAP_FORTRESS_PREFIX + zone.id,
							label: zone.codeName,
							rect: hit,
							kind: "region",
							draggable: true,
							helpText: lines.join( "\n" )
						} );
					}
				}
			}
			const mapImages = caveMap ?
				// A mask drawn before its image loads would tint the
				// whole tile square: each waits for its own texture.
				cavePageImages(
					caveMap,
					text,
					mapClip,
					hover,
					caveMap.ground.filter( q => resources.has( q.texture ) )
				) :
				mapProjection ?
				[
					...mapProjection.background,
					...(mapGuide?.quads ?? []).map( q =>
						q.texture.startsWith( "/assets/npc/hunting-portraits/" ) && !resources.has( q.texture ) ?
							{ ...q, texture: nativeImage( HUNTING_MONSTER_SIGN ) } :
							q
					),
					...(mapGuide?.labels ?? []).flatMap( row =>
						text.quads( row.value, row.rect, mapClip, row.color, {
							hAlign: 1,
							vAlign: 1,
							overflow: "clip"
						} )
					),
					// A mask drawn before its image loads would tint the
					// whole tile square: each waits for its own texture.
					...(levelGround?.quads ?? []).filter( q => resources.has( q.texture ) ),
					...(guideGround?.quads ?? []).filter( q => resources.has( q.texture ) ),
					// A disc is untextured; a hunting ground's tint waits for its mask.
					...(zoneGround?.quads ?? []).filter( q => q.texture === "" || resources.has( q.texture ) ),
					...mapProjection.overlay,
					...(mapOpen ? mapProjection.labels : []).flatMap( ( { label: entry, x, y, clip } ) => {
						const width = text.run( entry.text, 0, entry.font ).width,
							height = text.extentHeight( entry.font ),
							left = x - Math.floor( width / 2 );
						if ( !mapLabelVisible( [ left, y, width, height ], clip ) ) return [];
						return text.quads(
							entry.text,
							[ left, y, width, height ],
							clip,
							entry.color,
							{ fontIndex: entry.font, hAlign: 0, vAlign: 0 }
						);
					} ),
					...fortressQuads,
					...mapSigns
				] :
				[];
			if ( caveMap ) mapHits.push( ...cavePageHits( caveMap ) );
			// Several icons can open one page (the three fort_worldmap icons
			// 91006-91008 all open 1001): each later one gets a "#n" suffix so
			// control identities stay unique; the activation reads the page id.
			// While a reverse return scroll holds the map, the page icons take
			// no clicks: the v1.188 button-up (0x6971c8) tests only the return
			// icons in that mode, and the town and dungeon icons (0x6973e3) only
			// outside it. The Ch'in Tomb's icon sits under the cave flag, and so
			// does the tools' entrance button over it (map-tools.ts doors).
			const townHitCount = new Map<number, number>();
			const pageIcons = mapOpen && !(pose && !caveMap && reverseScrollHud.mapping());
			for ( const { icon, rect: r } of pageIcons ? mapProjection?.hits ?? [] : [] ) {
				const page = pages.find( p => p.id === icon.destination );
				if ( page ) {
					const seen = townHitCount.get( page.id ) ?? 0;
					townHitCount.set( page.id, seen + 1 );
					// Client 57FBF4: on the world page an icon that opens a fortress
					// page names the fortress in the helper bubble.
					const fortress = mapPage === 0 && game?.fortress ?
						fortressOfPage( hudData?.fortressMap, game.fortress, page.id ) :
						undefined;
					mapHits.push( {
						id: "map-town:" + page.id + (seen > 0 ? "#" + seen : ""),
						label: pageName( page ),
						rect: r,
						kind: "button",
						draggable: true,
						...(fortress && game?.fortress ?
							{ helpText: fortressLocationTooltip( fortress, game.fortress, hudCopy ).join( "\n" ) } :
							{})
					} );
				}
			}
			for ( const { point, rect } of rosterSigns ) {
				const hit = mapHitRect( rect, mapClip );
				if ( !hit ) continue;
				// The native test reads the pointer, not a control: the sign never
				// takes the press, so a drag that starts on it still pans the map.
				mapHits.push( {
					id: mapRosterId( point ),
					label: point.name,
					rect: hit,
					kind: "region",
					draggable: true
				} );
			}
			// Port-only: the reverse return map points while the map holds a scroll.
			if ( mapOpen && pose && !caveMap && reverseScrollHud.mapping() ) {
				// A dungeon group's floors are never painted: its flag's menu
				// lists them (reverse-map-buttons.ts).
				const published = game?.reverseMapPoints ?? [],
					group = reverseScrollHud.menu(),
					flag = group === null ?
						undefined :
						published.find( point => point.group === group && !point.floor );
				const buttons = reverseMapButtons( {
					points: worldMapPointMarkers( {
						page: mapPage,
						clip: mapClip,
						pan: mapPan,
						center: mapCenter ?? mapViewPose( pose ),
						points: published.filter( point => !point.floor ),
						layout: mapLayout
					} ),
					menu: flag && group !== null ? { group, floors: reverseMapFloors( published, flag ) } : null,
					clip: mapClip,
					screen: full,
					hover,
					has: path => resources.has( path )
				} );
				reverseMenu = buttons.menu;
				paths.push( ...buttons.paths, ...buttons.menu.images.map( quad => quad.texture ).filter( Boolean ) );
				mapImages.push(
					...buttons.images,
					...buttons.labels.flatMap( label =>
						text.quads( label.value, label.rect, mapClip, WHITE_TEXT, {
							hAlign: 1,
							vAlign: 1,
							overflow: "clip"
						} )
					)
				);
				mapHits.push( ...buttons.hits );
			}
			// Job war (port-only, not native): the caravan Behemoth, the dungeon
			// pages' blue teleporter sign; a click asks to teleport onto it.
			if ( mapOpen && pose && !caveMap ) {
				for (
					const { point, rect } of worldMapPointMarkers( {
						page: mapPage,
						clip: mapClip,
						pan: mapPan,
						center: mapCenter ?? mapViewPose( pose ),
						points: game?.jobWar ?? [],
						layout: mapLayout
					} )
				) {
					const half = JOB_WAR_SIGN_SIZE / 2, x = rect[0] + rect[2] / 2, y = rect[1] + rect[3] / 2;
					const sign: UiRect = [ x - half, y - half, JOB_WAR_SIGN_SIZE, JOB_WAR_SIGN_SIZE ];
					mapImages.push( {
						rect: sign,
						texture: JOB_WAR_SIGN,
						uv: [ 0, 0, 1, 1 ],
						color: [ 1, 1, 1, 1 ],
						clip: mapClip
					} );
					const id = JOB_WAR_MAP_ID + point.gid;
					if ( hover === id ) mapImages.push( ...mapSignName( text, point.name, x, y, mapClip ) );
					mapHits.push( {
						id,
						label: point.name,
						rect: sign,
						kind: "button"
					} );
				}
			}
			if ( mapOpen ) {
				paths.push(
					...(mapGuide?.paths ?? []),
					...(levelGround?.paths ?? []),
					...(guideGround?.paths ?? []),
					...(zoneGround?.paths ?? []),
					...(guideCaveGround?.paths ?? []),
					...mapImages.map( q => q.texture ).filter( Boolean )
				);
			} else if ( cavePage && input.caveMaps ) {
				// Demanded on the floor, so M opens on a loaded page.
				paths.push( caveMapImage( input.caveMaps, cavePage ) );
			} else if ( pose ) {
				worldMapDemand(
					mapPage,
					mapClip,
					mapPan,
					mapCenter ?? mapViewPose( pose ),
					mapIcons ?? [],
					paths,
					mapLayout
				);
				for ( const row of mapMarkers ) paths.push( row.path );
				if ( nestSigns ) paths.push( nativeImage( UNIQUE_NEST_SIGN ) );
				paths.push( nativeImage( MAP_LOCAL_MARKER ) );
			}
			// Admission holds a window until its art is resident (admission.ts;
			// native never waits, 53FF00/5405DF), and trim() releases what no
			// frame demands. So all of the window's art, in every state, is
			// demanded in the world, shut or open; demand is a set, so repeats
			// are free. The overview tiles are warm too (#5467): native
			// creates every tile at window build, and the whole grid decodes
			// to 13 MiB, so a drag never waits either. The warm art is
			// handed back through warmPaths, not listed here: the frame lists
			// this map before the minimap, and some 300 paths ahead of it held
			// the minimap blank after a recall. The town pages stay content -
			// each is a separate picture a pick loads (28 MiB for the nine
			// published pages).
			// Port-only, not native (v1.696 interface, #5118): the renewal
			// chrome's one new piece is demanded only while the skin is on.
			if ( pose && (!warmMemo || warmMemo.layout !== mapLayout || warmMemo.icons !== mapIcons) ) {
				warmMemo = {
					layout: mapLayout,
					icons: mapIcons,
					paths: [
						...MAP_CHROME_ART,
						...GUIDE_TREE_ART,
						...worldMapOverviewTilePaths( mapLayout ),
						// The overview's markers stand on it wherever it opens;
						// the town pages below them stay content (above).
						...(mapIcons ?? []).map( icon => icon.path ),
						JOB_WAR_SIGN
					]
				};
			}
			warmDemand = pose && warmMemo ? warmMemo.paths : [];
			if ( pose && input.later ) paths.push( ...MAP_CHROME_V1696_ART );
			if ( panel === "Map" && hudData ) {
				// Map tiles and icons stream in as a pan reveals them (demanded above, and
				// absent textures simply do not draw). Gating admission on them disabled
				// map-pan mid-drag, which cancelled the drag. Chrome stays gated.
				const admission = draw.beginWindow( frame );
				const mw = mapWidth, mh = mapHeight, mx = mapLeft, my = mapTop;
				if ( mapFollow && poseOnMap ) {
					mapPage = worldMapPageAt( poseOnMap, mapLayout );
					mapPan = [ 0, 0 ];
					mapCenter = null;
				}
				const page = pages.find( row => row.id === mapPage ),
					// 576949: a town page captions as UIIT_PAG_LOCALMAP, the three
					// wide chars at 0xBD959C (space dash space), then the town's
					// own string; mode 0 keeps UIIT_PAG_WORLDMAP (5768EC). A
					// dungeon page heads with the later client's zone name of
					// its floor's region (issue #3238), which the catalogue
					// carries: "Underground Level 1 of Tomb of Qin-Shi".
					caption = (cavePage && caveMap ? cavePage.caption : undefined) ||
						(page ?
							hudCopy( "UIIT_PAG_LOCALMAP" ) + " - " + pageName( page ) :
							hudCopy( "UIIT_PAG_WORLDMAP" )) ||
						"World Map";
				draw.windowBox( frame, { title: caption, x: mx, y: my, width: mw, height: mh } );
				const inner = mapClip;
				// The map surface is CIFWorldMap itself, not a CIFButton: pressing or
				// dragging it never activates or plays SND_BUTTON_CLICK.
				controls.push( { id: "map-pan", label: "Pan map", kind: "region", draggable: true, rect: inner }, {
					id: "map-drag",
					label: "Move map",
					kind: "button",
					draggable: true,
					rect: [ mx + 20, my + 4, mw - 96, 24 ]
				} );
				quads.push( ...mapImages );
				controls.push( ...(mapGuide?.controls ?? []), ...mapHits );
				const nodes = hudData.map;
				draw.authoredButton( frame, {
					node: { ...nodes.GDR_WM_BTN_WNDSIZE!, rect: [ mw - 44, 10, 16, 16 ] },
					ox: mx,
					oy: my,
					id: "map-size",
					label: "Change map size"
				} );
				draw.closeButton( frame, mx + mw - 26, my + 10, panelCloseId( "Map" ) );
				// The tools strip and drawer (issue #3167) draw inside
				// the window, above the map and its hits.
				const tools = mapTools.present( {
					open: true,
					cave: caveMap !== null,
					followed: mapFollow,
					floors: caveMap && input.caveMaps && cavePage ?
						caveDungeonFloors( input.caveMaps, cavePage.regionId ) :
						[],
					floor: caveMap ? cavePage : undefined,
					window: [ mx, my, mw, mh ],
					clip: mapClip,
					full,
					catalogue: huntingGuide.catalogue(),
					guidePublished: catalogueAvailable,
					characterLevel: game?.progression?.level,
					race: guideRace( next.entities.find( e => e.gid === game?.localGid )?.countryByte9c ),
					hover,
					zones: hudData.zones,
					strings: hudData.strings,
					levelNote: input.caveMaps?.monsterLevelNote,
					offerUniqueSpawns: experimental.state().saved.uniqueSpawnPoints,
					missionZoneCentre: missionZoneCentre( zones ) ?? undefined,
					later: input.later,
					icons: (mapProjection?.hits ?? []).map( hit => hit.rect ),
					doors: pageIcons,
					text,
					page: mapPage,
					pan: mapPan,
					center: pose ? mapCenter ?? mapViewPose( pose ) : null,
					layout: mapLayout,
					size: path => input.resources.size( path )
				} );
				paths.push( ...tools.paths );
				quads.push( ...tools.quads );
				controls.push( ...tools.controls );
				// The map corner covers the checkbox if it paints last.
				if ( guideAvailable && mapPage === 0 && !caveMap ) {
					huntingToggle( input, [ mx, my, mw, mh ], caption, mapGuideEnabled );
				}
				// The reverse floor menu is its own window in the v1.188
				// client: above the map, its tools and the window edge.
				if ( reverseMenu ) {
					quads.push(
						...reverseMenu.images,
						...reverseMenu.labels.flatMap( label =>
							text.quads( label.value, label.rect, full, WHITE_TEXT, {
								hAlign: 1,
								vAlign: 1,
								overflow: "clip"
							} )
						)
					);
					controls.push( ...reverseMenu.hits );
				}
				// The page tiles reach past the window through mapClip; the
				// window rect is what the compact fit must measure.
				draw.endWindow( frame, admission, "primary", [ mx, my, mw, mh + footDepth ] );
			}
			return hover;
		},
		/*
================
details
================
		*/
		details( input: MapDetails ) {
			if (
				guideAvailable && input.worldVisible && input.panel === "Map" && mapPage === 0 &&
				experimental.state().saved.monsterGuide && !input.pressed
			) {
				huntingGuide.presentDetails( input );
			}
		},
		/*
================
dispose
================
		*/
		dispose() {
			mapTools.dispose();
			huntingGuide.dispose();
			uniqueNests.dispose();
		}
	};
}
