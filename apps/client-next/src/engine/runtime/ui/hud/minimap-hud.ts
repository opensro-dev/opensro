/*
===========================================================================

minimap-hud.ts - draw the minimap and its markers

===========================================================================
*/
import type { UiRect, UiQuad } from "@/engine/contracts/ui";
import type { Pose } from "@/engine/contracts/gameplay";
import { authoredRect } from "@/engine/foundation/ui/authored-layout";
import { VIEWPORT_MINIMAP_INSET } from "@/engine/foundation/ui/flagwar-timer-plate";
import { fitUiGroup } from "@/engine/foundation/ui/layout";
import {
	minimapTiles,
	type minimapDungeons,
	type minimapDungeonRooms,
	type minimapArt
} from "@/engine/foundation/ui/minimap-tiles";
import type { minimapNpcPositions } from "@/engine/foundation/ui/minimap-catalog";
import { minimapSameFloor } from "@/engine/foundation/ui/minimap-floor";
import {
	minimapMarkers,
	minimapOffset,
	minimapEdge,
	minimapJobWar,
	minimapHunting,
	minimapWaypoint,
	questMarkerTargets,
	type MinimapMarker
} from "@/engine/foundation/ui/minimap-markers";
import { questLocationTargets } from "@/engine/foundation/ui/quest-locations";
import { minimapAreaName, minimapCoordinates, minimapRotation } from "@/engine/foundation/ui/hud-readouts";
import { minimapZoomTarget, advanceMinimapZoom } from "@/engine/foundation/ui/minimap-zoom";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { createHudDraw } from "./hud-draw";
import type { HudView } from "./hud-view";
import { ACTIVATION_NONE, ACTIVATION_DIRTY } from "./hud-view";
import type { HudActivation } from "./hud-view";

// Rectangle tuple width index.
const RECT_WIDTH = 2;
// Rectangle tuple height index.
const RECT_HEIGHT = 3;
// Half of the minimap and marker dimensions.
const HALF_DIVISOR = 2;
// Gap under the player mini panel in compact mode.
const COMPACT_MAP_GAP = 4;
// Character marker half-size.
const PLAYER_MARKER_OFFSET = 8;
// Character marker size.
const PLAYER_MARKER_SIZE = 16;
// Index of the blocks length in a [quads, controls, blocks] draw mark.
const MARK_BLOCKS = 2;

// Initial and reset minimap zoom.
const INITIAL_MINIMAP_ZOOM = 160;

/*
================
MinimapHudDeps
================
*/
export interface MinimapHudDeps {
	draw: ReturnType<typeof createHudDraw>;
	minimapResources: {
		dungeons(): ReturnType<typeof minimapDungeons> | undefined;
		rooms(): ReturnType<typeof minimapDungeonRooms> | undefined;
		art(): ReturnType<typeof minimapArt> | undefined;
		positions(): ReturnType<typeof minimapNpcPositions> | undefined;
	};
	experimental: { state(): { saved: { questTrackerMarkers: boolean; guideWaypoint: boolean; }; }; };
	mapHud: { guideWaypoint(): Pose | null; };
	ROOT: string;
}

/*
================
createMinimapHud
================
*/
export function createMinimapHud( deps: MinimapHudDeps ) {
	const { authoredImage, authoredText, authoredButton } = deps.draw;
	const { minimapResources, experimental, mapHud, ROOT } = deps;
	// The last dungeon room name the area-name control showed; native
	// keeps it when the current room has none (865690 returns null).
	let minimapRoomName = "";
	let minimapZoom = INITIAL_MINIMAP_ZOOM, minimapTarget = INITIAL_MINIMAP_ZOOM, minimapLast: number | null = null;
	/*
	================
	addWaypoint
	================
	*/
	function addWaypoint( markers: MinimapMarker[], pose: Pose, game: HudView["game"], minimapZoom: number ) {
		const waypoint = mapHud.guideWaypoint();
		if ( !waypoint || !minimapSameFloor( pose, waypoint, game ?? null ) ) return;
		const marker = minimapWaypoint( pose, waypoint, minimapZoom );
		if ( marker ) markers.push( marker );
	}

	/*
	================
	drawMarkers
	================
	*/
	function drawMarkers(
		drawFrame: UiAuthoredFrame,
		view: HudView,
		inner: UiRect,
		mask: NonNullable<UiQuad["mask"]>
	) {
		const { pose: localPose, game, trackedQuest, next: nextView } = view;
		const pose = localPose!, next = nextView!;
		const { paths, quads, resources, white } = drawFrame;
		const cx = inner[0] + inner[RECT_WIDTH] / HALF_DIVISOR, cy = inner[1] + inner[RECT_HEIGHT] / HALF_DIVISOR;
		/*
		================
		sprite
		================
		*/
		const sprite = ( r: UiRect, path: string, rotation = 0 ) => {
			paths.push( path );
			if ( resources.has( path ) && resources.has( mask.texture ) ) {
				quads.push( {
					rect: r,
					texture: path,
					uv: [ 0, 0, 1, 1 ],
					color: white,
					clip: inner,
					mask,
					rotation
				} );
			}
		};
		const floor = minimapResources.dungeons()?.get( pose.regionId )?.find( f =>
			f.floorIndex === game?.navigationFloor
		);
		for ( const tile of minimapTiles( pose, minimapZoom, floor, minimapResources.art() ) ) {
			sprite( [ cx + tile.x, cy + tile.y, minimapZoom, minimapZoom ], tile.path );
		}
		const markers = [
			...minimapMarkers( pose, game, next.entities, minimapZoom, inner[RECT_WIDTH] / HALF_DIVISOR )
		];
		for (
			const id of questMarkerTargets(
				game?.quests,
				trackedQuest,
				experimental.state().saved.questTrackerMarkers
			)
		) {
			const target = minimapResources.positions()?.get( id );
			if ( !target || !minimapSameFloor( pose, target, game ?? null ) ) continue;
			const offset = minimapOffset( pose, target, minimapZoom );
			if ( offset ) markers.push( minimapEdge( offset, "quest" ) );
		}
		// Port-only: the spot a quest tool is used at (quest-locations.ts).
		for (
			const spot of questLocationTargets(
				game?.quests,
				experimental.state().saved.questTrackerMarkers
			)
		) {
			if ( !minimapSameFloor( pose, spot, game ?? null ) ) continue;
			const offset = minimapOffset( pose, spot, minimapZoom );
			if ( offset ) markers.push( minimapEdge( offset, "quest" ) );
		}
		markers.push( ...minimapHunting( pose, game, next.entities, minimapZoom ) );
		// Job war (port-only, not native): the Behemoth's marker.
		markers.push( ...minimapJobWar( pose, game, minimapZoom ) );
		// Port-only, not native (#3394): the M map guide's
		// picked hunting ground also on the minimap.
		if ( experimental.state().saved.guideWaypoint ) addWaypoint( markers, pose, game, minimapZoom );
		for ( const marker of markers ) {
			sprite(
				[
					cx + marker.x - marker.size / HALF_DIVISOR,
					cy + marker.y - marker.size / HALF_DIVISOR,
					marker.size,
					marker.size
				],
				marker.path,
				marker.rotation
			);
		}
		sprite(
			[ cx - PLAYER_MARKER_OFFSET, cy - PLAYER_MARKER_OFFSET, PLAYER_MARKER_SIZE, PLAYER_MARKER_SIZE ],
			ROOT + "interface/minimap/mm_sign_character.png",
			minimapRotation( pose.angle )
		);
	}

	/*
	================
	drawLabels
	================
	*/
	function drawLabels( drawFrame: UiAuthoredFrame, view: HudView, mx: number, my: number ) {
		const { pose: localPose, game } = view;
		const pose = localPose!, hudData = view.hudData!, nodes = hudData.minimap;
		const [xText, yText] = minimapCoordinates( pose );
		const roomLabels = minimapResources.rooms()?.get( pose.regionId ),
			roomLabel = game?.navigationRoom !== undefined && roomLabels ?
				roomLabels[game.navigationRoom] :
				undefined,
			areaName = minimapAreaName( {
				dungeon: roomLabels !== undefined,
				roomLabel,
				outdoorName: hudData.zones[String( pose.regionId )] ?? "",
				zones: hudData.zones,
				strings: hudData.strings,
				lastRoomName: minimapRoomName
			} );
		if ( roomLabels !== undefined ) minimapRoomName = areaName;
		authoredText( drawFrame, nodes.GDR_MINIMAP_TEXT_AREANAME!, mx, my, areaName );
		authoredText( drawFrame, nodes.GDR_MINIMAP_TEXT_POS_X!, mx, my, xText );
		authoredText( drawFrame, nodes.GDR_MINIMAP_TEXT_POS_Y!, mx, my, yText );
		const floor = minimapResources.dungeons()?.get( pose.regionId )?.find( f =>
				f.floorIndex === game?.navigationFloor
			),
			node = nodes.GDR_MINIMAP_DUNGEON_FLOOR_INFO;
		if ( floor && node ) {
			authoredImage( drawFrame, node, mx, my );
			authoredText(
				drawFrame,
				node,
				mx,
				my,
				hudData.zones[floor.floorLabel] ?? hudData.strings[floor.floorLabel] ?? ""
			);
		}
	}

	/*
	================
	draw
	================
	*/
	function draw( drawFrame: UiAuthoredFrame, view: HudView ): UiRect | undefined {
		const { hudData, compact, pose, targetBottom } = view;
		const { w, quads, controls, blocks, paths, full } = drawFrame;
		if ( !hudData || (compact && compact.overlay !== "map") ) return undefined;
		const mapMark = [ quads.length, controls.length, blocks.length ] as const;
		const root = hudData.root.GDR_MINIMAP!,
			nodes = hudData.minimap,
			mx = Math.max( 0, w - VIEWPORT_MINIMAP_INSET ),
			my = compact ?
				Math.max( hudData.root.GDR_PLAYER_MINI_INFO!.rect[RECT_HEIGHT] + COMPACT_MAP_GAP, targetBottom ) :
				0;
		const hudCorner: UiRect = [ mx, my, root.rect[RECT_WIDTH], root.rect[RECT_HEIGHT] ];
		authoredImage( drawFrame, root, mx - root.rect[0], my - root.rect[1] );
		blocks.push( hudCorner );
		const inner = authoredRect( nodes.GDR_MINIMAP_ALPHA!, mx, my ),
			mask = { texture: nodes.GDR_MINIMAP_ALPHA!.texture, rect: inner };
		paths.push( mask.texture );
		if ( pose ) drawMarkers( drawFrame, view, inner, mask );
		if ( pose ) drawLabels( drawFrame, view, mx, my );
		authoredButton( drawFrame, nodes.GDR_MINIMAP_ZOOMIN!, mx, my, "minimap-in", "Zoom in" );
		authoredButton( drawFrame, nodes.GDR_MINIMAP_ZOOMOUT!, mx, my, "minimap-out", "Zoom out" );
		authoredButton( drawFrame, nodes.GDR_MINIMAP_BTN_TOG_MAP!, mx, my, "toggle-window:Map", "Map" );
		if ( compact ) {
			fitUiGroup(
				quads,
				controls,
				mapMark[0],
				mapMark[1],
				[ 0, my, w, Math.max( 1, compact.top - my ) ],
				full,
				{ blocks, firstBlock: mapMark[MARK_BLOCKS], sourceBounds: hudCorner }
			);
		}
		return hudCorner;
	}
	/*
	================
	activate
	================
	*/
	function activate( id: string ): HudActivation {
		if ( id === "minimap-in" ) minimapTarget = minimapZoomTarget( minimapTarget, 1 );
		else if ( id === "minimap-out" ) minimapTarget = minimapZoomTarget( minimapTarget, -1 );
		else return ACTIVATION_NONE;
		return ACTIVATION_DIRTY;
	}
	/*
	================
	advance
	================
	*/
	function advance( now: number ): boolean {
		const minimapDelta = minimapLast === null ? 0 : Math.max( 0, now - minimapLast );
		minimapLast = now;
		const zoom = advanceMinimapZoom( minimapZoom, minimapTarget, minimapDelta );
		if ( zoom !== minimapZoom ) {
			minimapZoom = zoom;
			return true;
		}
		return false;
	}
	/*
	================
	reset
	================
	*/
	function reset() {
		minimapZoom = minimapTarget = INITIAL_MINIMAP_ZOOM;
		minimapLast = null;
	}
	return { draw, activate, advance, reset };
}
