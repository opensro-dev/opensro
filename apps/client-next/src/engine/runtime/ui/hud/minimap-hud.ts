/*
===========================================================================

minimap-hud.ts - draw the minimap and its markers

===========================================================================
*/
import { createMinimapMotion } from "./minimap-motion";
import type { UiControl, UiRect, UiQuad } from "@/engine/contracts/ui";
import type { Pose } from "@/engine/contracts/gameplay";
import { authoredRect, type AuthoredControl, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { imageFace, imageUrlStem, isNativeImageUrl, nativeImage } from "@/engine/foundation/assets/native-image-path";
import {
	anchorResLayout,
	resLayoutImagePath,
	resLayoutUvRect,
	type ResLayout,
	type ResLayoutControl,
	type ResLayoutImages
} from "@/engine/foundation/ui/res-layout";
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
import {
	minimapAreaName,
	minimapCoordinates,
	minimapRotation,
	movementSpeedReadout
} from "@/engine/foundation/ui/hud-readouts";
import { minimapZoomTarget, advanceMinimapZoom } from "@/engine/foundation/ui/minimap-zoom";
import { NARROW_FONT_INDEX } from "@/engine/foundation/rendering/ui-glyphs";
import type { LabelFit, UiAuthoredFrame } from "../frame/frame-contract";
import type { createHudDraw } from "./hud-draw";
import type { HudView } from "./hud-view";
import { ACTIVATION_NONE, ACTIVATION_DIRTY } from "./hud-view";
import type { HudActivation } from "./hud-view";
import type { V1696HudData } from "./v1696-resources";

// Rectangle tuple width index.
const RECT_WIDTH = 2;
// Rectangle tuple height index.
const RECT_HEIGHT = 3;
// The pitch of a place name on two lines: both stay off the plate's rim.
const NAME_LINE_PITCH = 10;
// Half of the minimap and marker dimensions.
const HALF_DIVISOR = 2;
// Gap under the player mini panel in compact mode.
const COMPACT_MAP_GAP = 4;
// Character marker half-size.
const PLAYER_MARKER_OFFSET = 8;
// Character marker size.
const PLAYER_MARKER_SIZE = 16;
// How wide the zoom out button is for a finger, as the touch layout's tools.
const COMPACT_TOUCH_SIZE = 40;
// Index of the blocks length in a [quads, controls, blocks] draw mark.
const MARK_BLOCKS = 2;

// The movement speed's plate, from the dial's corner: over the S mark, in the
// widest free row of the ring. The text sits centred on it.
const SPEED_PLATE: UiRect = [ 22, 80, 60, 13 ];
const SPEED_PLATE_COLOR = [ 0, 0, 0, 0.5 ] as const;
const ALIGN_CENTER = 1;

// Initial and reset minimap zoom.
const INITIAL_MINIMAP_ZOOM = 160;
// Marker names produced by minimap-markers.ts; other world-map markers stay unchanged.
const LATER_MARKERS = [
	"animal",
	"apprenticeship",
	"apprenticeshiparrow",
	"character",
	"monster",
	"npc",
	"otherplayer",
	"party",
	"partyarrow",
	"unique"
] as const;
const MINIMAP_MARKER_STEM = "interface/minimap/mm_sign_";

/*
================
widenTouch

Port-only, the touch layout: the dial's buttons are 14 to 24 pixels on a
phone, too small for a finger. The whole dial above the zoom buttons opens
the world map, and the strip with the zoom buttons is shared between them.
Only the pointer area grows; the buttons draw where they were.
================
*/
function widenTouch( controls: UiControl[], first: number, corner: UiRect, zoomIn: UiRect, zoomOut: UiRect ): void {
	const [left, top, width] = corner, strip = zoomIn[1];
	const height = zoomOut[1] + zoomOut[RECT_HEIGHT] - strip;
	const split = (zoomIn[0] + zoomOut[0] + zoomOut[RECT_WIDTH]) / HALF_DIVISOR;
	const areas: Record<string, UiRect> = {
		"toggle-window:Map": [ left, top, width, strip - top ],
		"minimap-in": [ split, strip, left + width - split, height ],
		"minimap-out": [ split - COMPACT_TOUCH_SIZE, strip, COMPACT_TOUCH_SIZE, height ]
	};
	for ( let i = first; i < controls.length; i++ ) {
		const hitRect = areas[controls[i]!.id];
		if ( hitRect ) controls[i] = { ...controls[i]!, hitRect };
	}
}

/*
================
MinimapHudDeps
================
*/
export interface MinimapHudDeps {
	draw: ReturnType<typeof createHudDraw>;
	fitLabel(
		frame: UiAuthoredFrame,
		node: AuthoredControl,
		room: UiRect,
		values: readonly string[]
	): LabelFit | undefined;
	drawFittedLabel( frame: UiAuthoredFrame, fit: LabelFit ): void;
	skin: { v1696(): boolean; };
	v1696: { hud(): V1696HudData | null; };
	minimapResources: {
		dungeons(): ReturnType<typeof minimapDungeons> | undefined;
		rooms(): ReturnType<typeof minimapDungeonRooms> | undefined;
		art(): ReturnType<typeof minimapArt> | undefined;
		positions(): ReturnType<typeof minimapNpcPositions> | undefined;
	};
	experimental: {
		state(): { saved: { questTrackerMarkers: boolean; guideWaypoint: boolean; movementSpeed: boolean; }; };
	};
	mapHud: { guideWaypoint(): Pose | null; };
	ROOT: string;
}

/*
================
createMinimapHud
================
*/
export function createMinimapHud( deps: MinimapHudDeps ) {
	const { authoredImage, authoredText, authoredButton, rect } = deps.draw;
	const { minimapResources, experimental, mapHud, ROOT, fitLabel, drawFittedLabel } = deps;
	const motion = createMinimapMotion();
	// The published marker stem and the native character sign, spelled once:
	// built per marker per frame, they were most of the HUD's garbage after
	// the .texture flip (#5390, verify:allocations).
	const laterMarkerPrefix = imageUrlStem( nativeImage( ROOT + "interface/minimap/mm_sign_a.ddj" ) ).slice(
		0,
		-"a".length
	);
	const nativeCharacterSign = nativeImage( ROOT + "interface/minimap/mm_sign_character.ddj" );
	// laterMarker's answers for the current v1.696 image set; a new set clears them.
	let laterMarkers = new Map<string, string>(), laterMarkerImages: ResLayoutImages | null = null;
	// The last dungeon room name the area-name control showed; native
	// keeps it when the current room has none (865690 returns null).
	let minimapRoomName = "";
	let minimapZoom = INITIAL_MINIMAP_ZOOM, minimapTarget = INITIAL_MINIMAP_ZOOM, minimapLast: number | null = null;
	/*
	================
	laterNode

	Convert a designer-canvas control to the renderer's existing node shape.
	================
	*/
	function laterNode(
		template: AuthoredControl,
		control: ResLayoutControl,
		images: ResLayoutImages | null
	): AuthoredControl {
		const uv = resLayoutUvRect( control.uv );
		return {
			...template,
			rect: control.rect,
			uv: uv ? [ uv[0], uv[1], uv[2] - uv[0], uv[3] - uv[1] ] : [ 0, 0, 1, 1 ],
			texture: resLayoutImagePath( control.texture, images )
		};
	}

	/*
	================
	laterMarker

	The later skin's face for one native marker path, remembered per path
	while the image set stands: a frame asks the same few paths again.
	================
	*/
	function laterMarker( path: string, images: ResLayoutImages | null ): string {
		if ( images !== laterMarkerImages ) {
			laterMarkers = new Map();
			laterMarkerImages = images;
		}
		let face = laterMarkers.get( path );
		if ( face === undefined ) {
			face = laterMarkerFace( path, images );
			laterMarkers.set( path, face );
		}
		return face;
	}

	/*
	================
	laterMarkerFace
	================
	*/
	function laterMarkerFace( path: string, images: ResLayoutImages | null ): string {
		if ( !path.startsWith( laterMarkerPrefix ) || !isNativeImageUrl( path ) ) return path;
		const name = imageUrlStem( path ).slice( laterMarkerPrefix.length );
		// The quest_b selection is not traced (0xc887a4); use quest_a for both quest signs.
		if ( name === "questnpc" || name === "questarrow" ) {
			return resLayoutImagePath( MINIMAP_MARKER_STEM + "quest_a", images );
		}
		return (LATER_MARKERS as readonly string[]).includes( name ) ?
			resLayoutImagePath( MINIMAP_MARKER_STEM + name, images ) :
			path;
	}

	/*
	================
	drawLaterButton

	The native button family only indexes v1.150 warm paths; request the
	later skin's three published faces directly.
	================
	*/
	function drawLaterButton(
		frame: UiAuthoredFrame,
		node: AuthoredControl,
		x: number,
		y: number,
		id: string,
		label: string
	) {
		const r = authoredRect( node, x, y ), normal = node.texture;
		const focus = imageFace( normal, "_focus" ), press = imageFace( normal, "_press" );
		frame.paths.push( normal, focus, press );
		frame.controls.push( { id, label, rect: r, kind: "button", disabled: false } );
		frame.blocks.push( r );
		const face = frame.pressed === id && frame.hover === id ?
			press :
			frame.pressed === null && (frame.hover === id || frame.focus === id) ?
			focus :
			normal;
		const shown = frame.resources.has( face ) ? face : normal;
		if ( frame.resources.has( shown ) ) rect( frame, r, frame.white, shown );
	}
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
		mask: NonNullable<UiQuad["mask"]>,
		later: boolean,
		images: ResLayoutImages | null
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
		const dynamicPins = markers.length;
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
				experimental.state().saved.questTrackerMarkers,
				trackedQuest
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
		const pinStart = quads.length;
		for ( const marker of markers ) {
			sprite(
				[
					cx + marker.x - marker.size / HALF_DIVISOR,
					cy + marker.y - marker.size / HALF_DIVISOR,
					marker.size,
					marker.size
				],
				later ? laterMarker( marker.path, images ) : marker.path,
				marker.rotation
			);
		}
		if ( !view.compact ) motion.capture( quads, pinStart, markers, dynamicPins, inner, minimapZoom );
		sprite(
			[ cx - PLAYER_MARKER_OFFSET, cy - PLAYER_MARKER_OFFSET, PLAYER_MARKER_SIZE, PLAYER_MARKER_SIZE ],
			later ? laterMarker( nativeCharacterSign, images ) : nativeCharacterSign,
			minimapRotation( pose.angle )
		);
	}

	/*
	================
	drawAreaName

	Port-only, not native: a place name wider than its plate ("Serpent Hall
	Central Passage") ran out over both edges. Such a name takes the small
	face, on one line or on two; the plate has no height for two lines of the
	authored face.
	================
	*/
	function drawAreaName( drawFrame: UiAuthoredFrame, node: AuthoredControl, mx: number, my: number, name: string ) {
		const room = authoredRect( node, mx, my ), [x, y, width, height] = room;
		const wide = drawFrame.text.run( name, 0, node.fontIndex ).width > width;
		const fit = wide && fitLabel( drawFrame, { ...node, fontIndex: NARROW_FONT_INDEX }, room, [ name ] );
		if ( !fit ) {
			authoredText( drawFrame, node, mx, my, name );
			return;
		}
		const top = y + (height - fit.lines.length * NAME_LINE_PITCH) / HALF_DIVISOR;
		fit.lines.forEach( ( line, index ) =>
			drawFittedLabel( drawFrame, {
				...fit,
				lines: [ line ],
				room: [ x, top + index * NAME_LINE_PITCH, width, NAME_LINE_PITCH ]
			} )
		);
	}

	/*
	================
	drawLabels
	================
	*/
	function drawLabels( drawFrame: UiAuthoredFrame, view: HudView, mx: number, my: number, nodes: AuthoredLayout ) {
		const { pose: localPose, game } = view;
		const pose = localPose!, hudData = view.hudData!;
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
		drawAreaName( drawFrame, nodes.GDR_MINIMAP_TEXT_AREANAME!, mx, my, areaName );
		authoredText( drawFrame, nodes.GDR_MINIMAP_TEXT_POS_X!, mx, my, xText );
		authoredText( drawFrame, nodes.GDR_MINIMAP_TEXT_POS_Y!, mx, my, yText );
		if ( experimental.state().saved.movementSpeed ) drawSpeed( drawFrame, view, mx, my, nodes );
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
	drawSpeed

	Port-only, not native: the movement speed in the coordinates' own type, on
	a dark plate so it reads over any map tile.
	================
	*/
	function drawSpeed( drawFrame: UiAuthoredFrame, view: HudView, mx: number, my: number, nodes: AuthoredLayout ) {
		const value = movementSpeedReadout( view.next!.entities, view.game?.localGid );
		if ( !value ) return;
		const dial = nodes.GDR_MINIMAP_ALPHA!.rect;
		const plate: UiRect = [
			dial[0] + SPEED_PLATE[0],
			dial[1] + SPEED_PLATE[1],
			SPEED_PLATE[RECT_WIDTH],
			SPEED_PLATE[RECT_HEIGHT]
		];
		const node = {
			...nodes.GDR_MINIMAP_TEXT_POS_X!,
			rect: plate,
			hAlign: ALIGN_CENTER,
			vAlign: ALIGN_CENTER,
			room: undefined
		};
		rect( drawFrame, authoredRect( node, mx, my ), SPEED_PLATE_COLOR );
		authoredText( drawFrame, node, mx, my, value );
	}

	/*
	================
	drawLater

	CNIFMinimap anchors its root at W-129 (0x7e46ac); child rects remain in
	the designer canvas, so subtract the root's authored origin.
	================
	*/
	function drawLater( drawFrame: UiAuthoredFrame, view: HudView, layout: ResLayout ): UiRect {
		const native = view.hudData!, source = native.minimap, c = layout.controls;
		const root = laterNode( native.root.GDR_MINIMAP!, layout.root, layout.images );
		const nodes: AuthoredLayout = {
			GDR_MINIMAP_ALPHA: laterNode( source.GDR_MINIMAP_ALPHA!, c["1"]!, layout.images ),
			GDR_MINIMAP_TEXT_AREANAME: laterNode( source.GDR_MINIMAP_TEXT_AREANAME!, c["2"]!, layout.images ),
			GDR_MINIMAP_TEXT_POS_X: laterNode( source.GDR_MINIMAP_TEXT_POS_X!, c["3"]!, layout.images ),
			GDR_MINIMAP_TEXT_POS_Y: laterNode( source.GDR_MINIMAP_TEXT_POS_Y!, c["4"]!, layout.images ),
			GDR_MINIMAP_ZOOMIN: laterNode( source.GDR_MINIMAP_ZOOMIN!, c["5"]!, layout.images ),
			GDR_MINIMAP_ZOOMOUT: laterNode( source.GDR_MINIMAP_ZOOMOUT!, c["6"]!, layout.images ),
			GDR_MINIMAP_BTN_TOG_MAP: laterNode( source.GDR_MINIMAP_BTN_TOG_MAP!, c["8"]!, layout.images ),
			GDR_MINIMAP_DUNGEON_FLOOR_INFO: laterNode( source.GDR_MINIMAP_DUNGEON_FLOOR_INFO!, c["11"]!, layout.images )
		};
		const [x, y] = anchorResLayout( layout, "topRight129", { width: drawFrame.w, height: drawFrame.h } );
		const ox = x - layout.root.rect[0], oy = y - layout.root.rect[1];
		const corner: UiRect = [ x, y, root.rect[RECT_WIDTH], root.rect[RECT_HEIGHT] ];
		authoredImage( drawFrame, root, ox, oy );
		drawFrame.blocks.push( corner );
		const inner = authoredRect( nodes.GDR_MINIMAP_ALPHA!, ox, oy );
		const mask = { texture: nodes.GDR_MINIMAP_ALPHA!.texture, rect: inner };
		drawFrame.paths.push( mask.texture );
		if ( view.pose ) drawMarkers( drawFrame, view, inner, mask, true, layout.images );
		if ( view.pose ) drawLabels( drawFrame, view, ox, oy, nodes );
		drawLaterButton( drawFrame, nodes.GDR_MINIMAP_ZOOMIN!, ox, oy, "minimap-in", "Zoom in" );
		drawLaterButton( drawFrame, nodes.GDR_MINIMAP_ZOOMOUT!, ox, oy, "minimap-out", "Zoom out" );
		drawLaterButton( drawFrame, nodes.GDR_MINIMAP_BTN_TOG_MAP!, ox, oy, "toggle-window:Map", "Map" );
		return corner;
	}

	/*
	================
	deskCorner

	The v1.150 minimap's rect on the desktop layout (not compact), known
	before it draws: the HUD's right column hangs under it, and the
	extended bar in that column draws first (right-column-layout.ts).
	================
	*/
	function deskCorner( view: HudView, w: number ): UiRect | undefined {
		const root = view.hudData?.root.GDR_MINIMAP;
		if ( !root ) return undefined;
		return [ Math.max( 0, w - VIEWPORT_MINIMAP_INSET ), 0, root.rect[RECT_WIDTH], root.rect[RECT_HEIGHT] ];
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
		// Port-only, not native (v1.696 interface, #5118): use later chrome only after its layout loads.
		const later = !compact && deps.skin.v1696() ? deps.v1696.hud()?.resUi.minimap : null;
		if ( later ) return drawLater( drawFrame, view, later );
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
		if ( pose ) drawMarkers( drawFrame, view, inner, mask, false, null );
		if ( pose ) drawLabels( drawFrame, view, mx, my, nodes );
		authoredButton( drawFrame, nodes.GDR_MINIMAP_ZOOMIN!, mx, my, "minimap-in", "Zoom in" );
		authoredButton( drawFrame, nodes.GDR_MINIMAP_ZOOMOUT!, mx, my, "minimap-out", "Zoom out" );
		authoredButton( drawFrame, nodes.GDR_MINIMAP_BTN_TOG_MAP!, mx, my, "toggle-window:Map", "Map" );
		if ( compact ) {
			const zoomIn = authoredRect( nodes.GDR_MINIMAP_ZOOMIN!, mx, my );
			const zoomOut = authoredRect( nodes.GDR_MINIMAP_ZOOMOUT!, mx, my );
			widenTouch( controls, mapMark[1], hudCorner, zoomIn, zoomOut );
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
	return { draw, deskCorner, activate, advance, reset, motion };
}
