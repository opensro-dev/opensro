/*
===========================================================================

map-chrome.ts - the M window's chrome

The later native client draws its world map window from
res_ui/worldmapguide.2dt (the pinned v1.188 archive): a 650 x 422
mframe window whose map panel stands at 5,33 640 x 384, the foot frame
that carries the monster level note and its checkbox, the top-left
corner the side tab hangs from, the four map-panel corner edges, the
globe and the follow pin at the panel's top right, the floor spinner
under them, and the side tab that opens the guide panel at the
window's left. This module places and paints all of it; the map tools
own the state each piece shows (follow mode, filter, floor, guide).

Under the v1.696 interface the same pieces take the renewal's own
geometry (worldmapguide_renewal.2dt, root 610 at 334,123): a deeper
foot frame with a quest row under the monster row, the globe, pin and
spinner one row lower, and the guide tabs at their authored place.
Both geometries are this module's top constant pair; the paint record
carries the one its caller chose.

Positions are the layout's own, relative to the window's top left. A
window narrower or shorter than 650 x 422 (the compact phone layout)
keeps the right half's pieces at their distance from its right edge
and the foot at its distance from the bottom.

===========================================================================
*/
import { tickBoxArt } from "@/engine/foundation/ui/tick-box-art";
import type { UiControl, UiQuad, UiRect } from "@/engine/contracts/ui";
import type { GlyphStyle } from "@/engine/foundation/rendering/ui-glyphs";
import { frameParts, frameRing } from "@/engine/foundation/ui/frame-ring";
import { nativeImage, nativeImageFile } from "@/engine/foundation/assets/native-image-path";
import { normalTile } from "@/engine/foundation/ui/normal-tile";

const IFACE = "Media/interface/";
// The worldmap art folder, beside which the build imports the later
// client's map art (import_vsro_worldmap_buttons.py).
export const WMAP = IFACE + "worldmap/";
export const GLOBE = nativeImage( WMAP + "wmap_big_button_world.ddj" );
export const PIN_AUTO = nativeImage( WMAP + "wmap_button_automatic.ddj" );
export const PIN_PASSIVE = nativeImage( WMAP + "wmap_button_passivity.ddj" );
export const CHECK_ON = tickBoxArt( "check", true );
export const CHECK_OFF = tickBoxArt( "check", false );
const FLOOR_UP = nativeImage( WMAP + "wmap_up_button.ddj" );
const FLOOR_UP_OFF = nativeImage( WMAP + "wmap_up_button_disable.ddj" );
const FLOOR_DOWN = nativeImage( WMAP + "wmap_down_button.ddj" );
const FLOOR_DOWN_OFF = nativeImage( WMAP + "wmap_down_button_disable.ddj" );
const FOOT_FRAME = nativeImage( WMAP + "wmap_wnd_bottom_frame.ddj" );
const CORNER = nativeImage( WMAP + "wmap_wnd_corner_02.ddj" );
const EDGES = [ 1, 2, 3, 4 ].map( n => nativeImage( WMAP + "wmap_window_edge_" + n + ".ddj" ) );
const SIDE_TAB = nativeImage( IFACE + "guide/gd_side_tab.ddj" );
// The tab's handle points at the way it moves: left (com_side02) to
// open the guide, right (com_side) to close it, as the Game Guide's.
const SIDE_CLOSED = nativeImage( IFACE + "ifcommon/com_side02_button.ddj" );
const SIDE_OPEN = nativeImage( IFACE + "ifcommon/com_side_button.ddj" );
const GUIDE_FRAME = IFACE + "inventory/int_window_";
const GUIDE_INNER = IFACE + "equipment/equip_window_";
const GUIDE_TILE = nativeImage( IFACE + "ifcommon/bg_tile/com_bg_tile_b.ddj" );
const GUIDE_BLACK = nativeImage( IFACE + "ifcommon/bg_tile/com_bg_tile_d.ddj" );
const GUIDE_TABS = {
	area: {
		on: nativeImage( IFACE + "guide/gd_area_tab_on.ddj" ),
		off: nativeImage( IFACE + "guide/gd_area_tab_off.ddj" )
	},
	monster: {
		on: nativeImage( IFACE + "guide/gd_monster_tab_on.ddj" ),
		off: nativeImage( IFACE + "guide/gd_monster_tab_off.ddj" )
	}
} as const;
const WHITE = [ 1, 1, 1, 1 ] as const;
const BLACK = [ 0, 0, 0, 1 ] as const;
const FULL_UV: UiRect = [ 0, 0, 1, 1 ];

// The renewal foot frame's own art (worldmapguide_renewal.2dt id 26,
// wmap_wnd_bottom_bigframe), the one chrome piece the later client
// republishes; every other texture keeps the v1.188 path.
const V1696_WMAP = "/assets/images/v1696/interface/worldmap/";
const FOOT_FRAME_V1696 = nativeImageFile( V1696_WMAP + "wmap_wnd_bottom_bigframe" );
// The window (CNIFWorldMap id 28) and its map panel.
export const MAP_WINDOW_WIDTH = 650;
export const MAP_WINDOW_HEIGHT = 422;
const PANEL_LEFT = 5, PANEL_TOP = 33, PANEL_RIGHT = 5, PANEL_BOTTOM = 5;
// Port-only, not native (v1.696 interface, #5118): the renewal geometry
// beside the v1.188 one; the caller's paint record picks its own.
export const V1188_CHROME: MapChromeGeometry = {
	// The foot frame (id 26) at 0,412, 652 x 44: two wider than the window
	// and 34 below it, so the window with its foot spans 456.
	foot: [ 0, 412, 652, 44 ],
	footArt: FOOT_FRAME,
	// The level note (id 30) and its checkbox (id 31). The note stands one
	// row below its layout rect 428, as map1 shows the text (our glyphs
	// centre one higher than the client's in the same rect).
	note: [ 23, 429, 583, 10 ],
	check: [ 614, 426, 16, 16 ],
	// No quest row: the v1.188 foot lists monsters alone.
	quest: null,
	// The globe (id 6) and the pin (id 20).
	globe: [ 567, 39, 36, 36 ],
	pin: [ 605, 39, 36, 36 ],
	// The floor spinner (id 4): its black box, up (22), label (27), down
	// (24). The layout gives the box 611,89 29x47; map2 shows black only
	// from the up arrow's top row to the down arrow's bottom row, 28 wide.
	spinBox: [ 611, 90, 28, 45 ],
	spinUp: [ 612, 90, 28, 12 ],
	spinLabel: [ 615, 106, 23, 17 ],
	spinDown: [ 612, 123, 28, 12 ],
	// The renewal's guide tabs (worldmapguide_renewal ids 335 and 336)
	// stand at 17 and 77; v1.188 builds them in code three to the right
	// (20 and 80), where map1 shows them.
	areaTab: [ 20, 8, 56, 24 ],
	monsterTab: [ 80, 8, 56, 24 ],
	extent: 456
};
export const V1696_CHROME: MapChromeGeometry = {
	// The renewal foot (id 26, wmap_wnd_bottom_bigframe) at 0,412, 650 x
	// 63: the window's own width and 53 below it, so the window with its
	// foot spans 475.
	foot: [ 0, 412, 650, 63 ],
	footArt: FOOT_FRAME_V1696,
	// The monster row keeps the v1.188 rects (records 30 and 31, authored
	// at the same numbers as v1.188's 428 and 614,426).
	note: [ 23, 429, 583, 10 ],
	check: [ 614, 426, 16, 16 ],
	// The quest row: record 27's note (layout 23,449, drawn one row lower
	// like the monster note) and record 28's checkbox at 614,447.
	quest: { note: [ 23, 450, 583, 10 ], check: [ 614, 447, 16, 16 ] },
	// The globe (id 6) and the pin (id 20), one row lower and eight left.
	globe: [ 555, 47, 36, 36 ],
	pin: [ 594, 47, 36, 36 ],
	// The spinner (id 4, layout box 602,93 29x47) takes the same corrected
	// 28 x 45 box v1.188's does, moved with the buttons.
	spinBox: [ 602, 94, 28, 45 ],
	spinUp: [ 603, 94, 28, 12 ],
	spinLabel: [ 606, 110, 23, 17 ],
	spinDown: [ 603, 127, 28, 12 ],
	areaTab: [ 17, 8, 56, 24 ],
	monsterTab: [ 77, 8, 56, 24 ],
	extent: 475
};
export const MAP_WINDOW_EXTENT = V1188_CHROME.foot[1] + V1188_CHROME.foot[3];
// Port-only, not native: the unique spawns switch at the foot's left
// end, in the level filter's checkbox faces, shown only while the
// Experimental row is on. The level note then starts after its label.
const SHORT_FILTER_WIDTH = 260;
const SPAWN_CHECK: UiRect = [ 23, 426, 16, 16 ];
const SPAWN_LABEL: UiRect = [ 43, 429, 96, 10 ];
const SPAWN_REACH = SPAWN_LABEL[0] + SPAWN_LABEL[2] - V1188_CHROME.note[0] + 4;
export const UNIQUE_SPAWNS_LABEL = "Unique spawns";
// Port-only, custom (server SRO_SERVER_MISSIONS): the Server Mission
// zones switch, after the unique spawns one (or in its place), shown
// only while a running event marks a zone.
export const MISSION_ZONES_LABEL = "Mission zones";
export const MISSION_ZONES_CONTROL = "map-mission-zones";
// The corner (id 30, wmap_wnd_corner_02) and the side tab (id 13) with
// its handle (id 15), left of the window. The layout file says -18,1 and
// -12,97; map1 and map2 show the client draws them at -19,0 and -15,96
// (matched to the pixel against the foot frame), so those are the rects.
const CORNER_RECT: UiRect = [ 0, 0, 28, 72 ];
const SIDE_TAB_RECT: UiRect = [ -19, 0, 20, 297 ];
const SIDE_BUTTON_RECT: UiRect = [ -15, 96, 12, 96 ];
const EDGE_SIZE = 4;
// The guide panel (CNIFWorldMapGuide id 11) and its layers, relative to
// the panel: the int_window_ frame, the tile (id 12), the inner
// equip_window_ frame (id 16) and the black tile (id 21) the tree
// stands on. The tabs are the renewal's own (worldmapguide_renewal ids
// 335 and 336); v1.188 builds them in code.
export const GUIDE_WIDTH = 298;
export const GUIDE_HEIGHT = 296;
const GUIDE_TILE_RECT: UiRect = [ 16, 16, 270, 264 ];
const GUIDE_INNER_RECT: UiRect = [ 11, 32, 279, 258 ];
const GUIDE_BLACK_RECT: UiRect = [ 22, 43, 257, 235 ];

/*
================
MAP_CHROME_ART

Every image these paint functions can draw, in every state and face: the
edges and corner, the globe, both follow pins, the level filter's faces,
the floor spinner's arrows (live and disabled), the foot frame, the side
tab and its handle, the guide panel's tile and frames, the black tile the
tree stands on, and both guide tabs on and off. The shut M window asks for
this set (world-map.ts), so a press that opens it in any state is admitted
on its own frame: admission holds a window whole until its art is resident
(frame/admission.ts), while native loads it synchronously and never waits
(53FF00, 5405DF).
================
*/
export const MAP_CHROME_ART: readonly string[] = [
	...EDGES,
	CORNER,
	GLOBE,
	PIN_AUTO,
	PIN_PASSIVE,
	FLOOR_UP,
	FLOOR_UP_OFF,
	FLOOR_DOWN,
	FLOOR_DOWN_OFF,
	FOOT_FRAME,
	CHECK_ON,
	CHECK_OFF,
	SIDE_TAB,
	SIDE_OPEN,
	SIDE_CLOSED,
	GUIDE_TILE,
	GUIDE_BLACK,
	...frameParts().map( part => nativeImage( GUIDE_FRAME + part + ".ddj" ) ),
	...frameParts().map( part => nativeImage( GUIDE_INNER + part + ".ddj" ) ),
	...Object.values( GUIDE_TABS ).flatMap( tab => [ tab.on, tab.off ] )
];

// Port-only, not native (v1.696 interface, #5118): the renewal chrome's
// one new piece, demanded beside MAP_CHROME_ART while the skin is on.
export const MAP_CHROME_V1696_ART: readonly string[] = [ FOOT_FRAME_V1696 ];

/*
================
MapChromeGeometry

One skin's chrome rects, window-relative. `quest` is the renewal foot's
quest row, null on the v1.188 foot; `extent` is how far the window
reaches with its foot, from the window frame's top.
================
*/
interface MapChromeGeometry {
	readonly foot: UiRect;
	readonly footArt: string;
	readonly note: UiRect;
	readonly check: UiRect;
	readonly quest: { readonly note: UiRect; readonly check: UiRect; } | null;
	readonly globe: UiRect;
	readonly pin: UiRect;
	readonly spinBox: UiRect;
	readonly spinUp: UiRect;
	readonly spinLabel: UiRect;
	readonly spinDown: UiRect;
	readonly areaTab: UiRect;
	readonly monsterTab: UiRect;
	readonly extent: number;
}

/*
================
MapChromeText

Only the font operation the chrome uses.
================
*/
interface MapChromeText {
	quads( value: string, rect: UiRect, clip: UiRect, color: UiQuad["color"], style?: GlyphStyle ): UiQuad[];
}

/*
================
MapChromePaint

One frame's paint target: the window rect (its frame, not the foot),
the chosen skin's geometry, the screen clip and the output lists.
================
*/
export interface MapChromePaint {
	window: UiRect;
	chrome: MapChromeGeometry;
	full: UiRect;
	quads: UiQuad[];
	controls: UiControl[];
	paths: string[];
}

/*
================
place

A layout rect on this window: the right half keeps its distance from
the right edge, the lower half from the bottom.
================
*/
function place( box: UiRect, rel: UiRect ): UiRect {
	const x = rel[0] >= MAP_WINDOW_WIDTH / 2 ?
		box[0] + box[2] - (MAP_WINDOW_WIDTH - rel[0]) :
		box[0] + rel[0];
	const y = rel[1] >= MAP_WINDOW_HEIGHT / 2 ?
		box[1] + box[3] - (MAP_WINDOW_HEIGHT - rel[1]) :
		box[1] + rel[1];
	return [ x, y, rel[2], rel[3] ];
}

/*
================
image
================
*/
function image( paint: MapChromePaint, texture: string, rect: UiRect, clip: UiRect = paint.full ) {
	paint.paths.push( texture );
	paint.quads.push( { texture, rect, uv: FULL_UV, color: WHITE, clip } );
}

/*
================
mapPanel

The map's screen rect inside a window of this size. A window squeezed
below its own frame insets (a viewport a few pixels wide, as while
DevTools docks) gets an empty panel: the page tiles are clipped to it, and
a negative extent fails the renderer's admission (copyUi) and stops the
runtime.
================
*/
export function mapPanel( box: UiRect ): UiRect {
	return [
		box[0] + PANEL_LEFT,
		box[1] + PANEL_TOP,
		Math.max( 0, box[2] - PANEL_LEFT - PANEL_RIGHT ),
		Math.max( 0, box[3] - PANEL_TOP - PANEL_BOTTOM )
	];
}

/*
================
mapFootDepth

How far the foot reaches below the window frame: 34 on the v1.188
chrome, 53 on the renewal's deeper foot (worldmapguide_renewal.2dt).
The map HUD's size clamps and its end rect follow the skin's own depth.
================
*/
export function mapFootDepth( later: boolean ): number {
	return (later ? V1696_CHROME : V1188_CHROME).extent - MAP_WINDOW_HEIGHT;
}

/*
================
windowCorners

The corner the side tab hangs from and the map panel's four edges,
drawn over the frame and the map.
================
*/
export function windowCorners( paint: MapChromePaint ) {
	const panel = mapPanel( paint.window );
	const right = panel[0] + panel[2] - EDGE_SIZE, bottom = panel[1] + panel[3] - EDGE_SIZE;
	const corners: [number, number][] = [ [ panel[0], panel[1] ], [ right, panel[1] ], [ panel[0], bottom ], [
		right,
		bottom
	] ];
	corners.forEach( ( [x, y], index ) => image( paint, EDGES[index]!, [ x, y, EDGE_SIZE, EDGE_SIZE ] ) );
	image( paint, CORNER, place( paint.window, CORNER_RECT ) );
}

/*
================
followPin

The follow pin (id 20). v1.188 has no captioned AUTO_MOVE button: the
pin is the one follow switch, wmap_button_automatic while the map
follows the character, wmap_button_passivity while it stands where it
was put. The press lands on the map HUD's own follow state.
================
*/
export function followPin( paint: MapChromePaint, followed: boolean ) {
	const rect = place( paint.window, paint.chrome.pin );
	image( paint, followed ? PIN_AUTO : PIN_PASSIVE, rect );
	paint.paths.push( PIN_AUTO, PIN_PASSIVE );
	paint.controls.push( {
		id: "map-pin",
		kind: "button",
		label: followed ? "Auto move" : "Manual move",
		helpText: followed ?
			"The map follows you; press for manual move" :
			"The map stands where you put it; press for auto move",
		rect,
		selected: followed
	} );
}

/*
================
globeButton

The big globe back to the world (id 6), beside the pin. map1 and map2
show it on a dungeon page and not on the world page: it stands on any
page but the world.
================
*/
export function globeButton( paint: MapChromePaint ) {
	const rect = place( paint.window, paint.chrome.globe );
	image( paint, GLOBE, rect );
	paint.controls.push( {
		id: "map-globe",
		kind: "button",
		label: "World map",
		helpText: "Back to the world map",
		rect
	} );
}

/*
================
floorSpinner

The floor spinner (id 4): a black box with the up arrow, the shown
floor's label and the down arrow. The up arrow takes the next floor
down; on the first floor the client greys the down arrow, and the
ends hold.
================
*/
export function floorSpinner(
	paint: MapChromePaint,
	text: MapChromeText,
	spin: { label: string; upOff: boolean; downOff: boolean; }
) {
	const box = place( paint.window, paint.chrome.spinBox ),
		up = place( paint.window, paint.chrome.spinUp ),
		label = place( paint.window, paint.chrome.spinLabel ),
		down = place( paint.window, paint.chrome.spinDown );
	paint.paths.push( FLOOR_UP, FLOOR_UP_OFF, FLOOR_DOWN, FLOOR_DOWN_OFF );
	paint.quads.push( { texture: "", rect: box, uv: FULL_UV, color: BLACK, clip: paint.full } );
	image( paint, spin.upOff ? FLOOR_UP_OFF : FLOOR_UP, up );
	paint.controls.push( {
		id: "map-floor-up",
		kind: "button",
		label: "Next floor",
		helpText: "Show the next floor down",
		rect: up,
		disabled: spin.upOff
	} );
	paint.quads.push( ...text.quads( spin.label, label, paint.full, WHITE, { hAlign: 1, vAlign: 1 } ) );
	image( paint, spin.downOff ? FLOOR_DOWN_OFF : FLOOR_DOWN, down );
	paint.controls.push( {
		id: "map-floor-down",
		kind: "button",
		label: "Previous floor",
		helpText: "Show the floor before",
		rect: down,
		disabled: spin.downOff
	} );
}

/*
================
mapFoot

The foot frame (id 26) with the monster level note (id 30) right
against its checkbox (id 31), on the world and a dungeon page alike.
The note is the client's UIIT_STT_WORLDMAP_LEVEL_MONSTER_LIST text.
The renewal geometry adds the quest row under it (records 27 and 28),
whose note is the caller's UIIT_STT_WORLDMAP_LEVEL_QUEST_LIST line.
================
*/
export function mapFoot(
	paint: MapChromePaint,
	text: MapChromeText,
	foot: { note: string | undefined; checked: boolean; spawns?: boolean; zones?: boolean; questNote?: string; }
) {
	const chrome = paint.chrome;
	const extra = paint.window[2] - MAP_WINDOW_WIDTH;
	const frame = place( paint.window, chrome.foot ),
		note = place( paint.window, chrome.note ),
		check = place( paint.window, chrome.check );
	const footRect: UiRect = [ frame[0], frame[1], frame[2] + extra, frame[3] ];
	const noteShift = (foot.spawns === undefined ? 0 : SPAWN_REACH) + (foot.zones === undefined ? 0 : SPAWN_REACH);
	// The foot reaches below the window frame: its surface keeps clicks
	// off the world as the window's own does.
	paint.controls.push( { id: "map-foot", label: "Map foot", kind: "region", rect: footRect } );
	image( paint, chrome.footArt, footRect );
	if ( foot.note ) {
		paint.quads.push(
			// Keep the full text in the tooltip when the native copy would clip.
			...text.quads(
				note[2] + extra - noteShift < SHORT_FILTER_WIDTH ? "My level" : foot.note,
				[ note[0] + noteShift, note[1], note[2] + extra - noteShift, note[3] ],
				[
					note[0] + noteShift,
					footRect[1],
					Math.max( 0, note[2] + extra - noteShift ),
					footRect[3]
				],
				WHITE,
				{
					hAlign: 2,
					vAlign: 1
				}
			)
		);
	}
	paint.paths.push( CHECK_ON, CHECK_OFF );
	image( paint, foot.checked ? CHECK_ON : CHECK_OFF, check );
	paint.controls.push( {
		id: "map-level-filter",
		kind: "button",
		label: "Monster level filter",
		helpText: foot.note,
		rect: check,
		selected: foot.checked
	} );
	// Port-only, not native (v1.696 interface, #5118): the renewal foot's
	// quest row. The port has no quest-level map filter (BACKLOG), so the
	// checkbox stays in its off face and its control is inert.
	if ( chrome.quest ) {
		const questNote = place( paint.window, chrome.quest.note ),
			questCheck = place( paint.window, chrome.quest.check );
		if ( foot.questNote ) {
			paint.quads.push(
				...text.quads(
					questNote[2] + extra < SHORT_FILTER_WIDTH ? "Quest level" : foot.questNote,
					[ questNote[0], questNote[1], questNote[2] + extra, questNote[3] ],
					[ questNote[0], footRect[1], Math.max( 0, questNote[2] + extra ), footRect[3] ],
					WHITE,
					{
						hAlign: 2,
						vAlign: 1
					}
				)
			);
		}
		image( paint, CHECK_OFF, questCheck );
		paint.controls.push( {
			id: "map-quest-filter",
			kind: "button",
			label: "Quest level filter",
			helpText: foot.questNote,
			rect: questCheck,
			selected: false,
			disabled: true
		} );
	}
	if ( foot.spawns !== undefined ) {
		footSwitch( paint, text, 0, {
			id: "map-unique-spawns",
			text: UNIQUE_SPAWNS_LABEL,
			label: "Show unique spawns",
			helpText: "Show every nest a unique may spawn from",
			on: foot.spawns
		} );
	}
	if ( foot.zones !== undefined ) {
		footSwitch( paint, text, foot.spawns === undefined ? 0 : SPAWN_REACH, {
			id: MISSION_ZONES_CONTROL,
			text: MISSION_ZONES_LABEL,
			label: "Show Server Mission zones",
			helpText: "Show where the running Server Mission event's targets are",
			on: foot.zones
		} );
	}
}

/*
================
footSwitch

Port-only, not native: one of the foot's left switches, in the level
filter's checkbox faces, shift pixels right of the first one's place.
================
*/
function footSwitch(
	paint: MapChromePaint,
	text: MapChromeText,
	shift: number,
	row: { id: string; text: string; label: string; helpText: string; on: boolean; }
) {
	const box = place( paint.window, [ SPAWN_CHECK[0] + shift, SPAWN_CHECK[1], SPAWN_CHECK[2], SPAWN_CHECK[3] ] ),
		label = place( paint.window, [ SPAWN_LABEL[0] + shift, SPAWN_LABEL[1], SPAWN_LABEL[2], SPAWN_LABEL[3] ] );
	image( paint, row.on ? CHECK_ON : CHECK_OFF, box );
	paint.quads.push( ...text.quads( row.text, label, label, WHITE, { hAlign: 0, vAlign: 1 } ) );
	paint.controls.push( {
		id: row.id,
		kind: "button",
		label: row.label,
		helpText: row.helpText,
		rect: [ box[0], box[1], label[0] + label[2] - box[0], box[3] ],
		selected: row.on
	} );
}

/*
================
mapLeftReach

How far left of the window its chrome reaches: the side tab, and the
guide panel beside it while open. The map HUD keeps the window that far
in from the screen's left edge.
================
*/
export function mapLeftReach( guideOpen: boolean ): number {
	return (guideOpen ? GUIDE_WIDTH : 0) - SIDE_TAB_RECT[0];
}

/*
================
guideLeft

Reserve the close handle to the left of the guide when a small screen
cannot fit both panels side by side (port-only: the
v1.188 client's 800-wide minimum always fits them side by side).
================
*/
export function guideLeft( paint: { window: UiRect; full: UiRect; } ): number {
	return Math.max( paint.full[0] + mapLeftReach( false ), paint.window[0] - GUIDE_WIDTH );
}

/*
================
sideTab

The side tab (id 13) and its handle (id 15): at the window's left edge
while the guide is shut, at the guide panel's left edge while it is
open, as map2 and map1 show them.
================
*/
export function sideTab( paint: MapChromePaint, open: boolean ) {
	const shift = open ? guideLeft( paint ) - paint.window[0] : 0;
	const tab = place( paint.window, SIDE_TAB_RECT ), handle = place( paint.window, SIDE_BUTTON_RECT );
	const height = Math.min( tab[3], paint.window[3] );
	image( paint, SIDE_TAB, [ tab[0] + shift, tab[1], tab[2], height ] );
	const top = Math.min( handle[1], tab[1] + Math.max( 0, (height - handle[3]) / 2 ) );
	const handleRect: UiRect = [ handle[0] + shift, top, handle[2], Math.min( height, handle[3] ) ];
	image( paint, open ? SIDE_OPEN : SIDE_CLOSED, handleRect );
	paint.paths.push( SIDE_OPEN, SIDE_CLOSED );
	paint.controls.push( {
		id: "map-side-tab",
		kind: "button",
		label: open ? "Close the guide" : "Open the guide",
		helpText: (open ? "Close" : "Open") + " the field and monster guide",
		rect: handleRect,
		selected: open
	} );
}

/*
================
guidePanel

The guide panel left of the window (CNIFWorldMapGuide): its frame,
tiles, inner frame and black tile, the Field and Monster tabs, and a
region control that keeps clicks off the world. Returns the black
tile's rect, where the tree stands.
================
*/
export function guidePanel(
	paint: MapChromePaint,
	guide: { tab: "area" | "monster"; size: ( path: string ) => readonly [number, number] | undefined; }
): UiRect {
	const left = guideLeft( paint ), top = paint.window[1];
	const at = ( rel: UiRect ): UiRect => [ left + rel[0], top + rel[1], rel[2], rel[3] ];
	const rect: UiRect = [ left, top, GUIDE_WIDTH, GUIDE_HEIGHT ];
	const ring = ( prefix: string, r: UiRect ) => {
		const parts = frameParts().map( part => nativeImage( prefix + part + ".ddj" ) );
		paint.paths.push( ...parts );
		paint.quads.push(
			...frameRing(
				r,
				frameParts().map( part => nativeImage( prefix + part + ".ddj" ) ),
				parts.map( part => guide.size( part ) ),
				paint.full
			)
		);
	};
	const tile = ( texture: string, r: UiRect ) => {
		paint.paths.push( texture );
		paint.quads.push( ...normalTile( r, texture, guide.size( texture ), paint.full ) );
	};
	paint.controls.push( { id: "map-guide", label: "Guide", kind: "region", rect } );
	tile( GUIDE_TILE, at( GUIDE_TILE_RECT ) );
	ring( GUIDE_FRAME, rect );
	ring( GUIDE_INNER, at( GUIDE_INNER_RECT ) );
	tile( GUIDE_BLACK, at( GUIDE_BLACK_RECT ) );
	for (
		const [tab, rel, label] of [ [ "area", paint.chrome.areaTab, "Field" ], [
			"monster",
			paint.chrome.monsterTab,
			"Monster"
		] ] as const
	) {
		const r = at( rel );
		paint.paths.push( GUIDE_TABS[tab].on, GUIDE_TABS[tab].off );
		image( paint, guide.tab === tab ? GUIDE_TABS[tab].on : GUIDE_TABS[tab].off, r );
		paint.controls.push( {
			id: "map-guide-tab:" + tab,
			kind: "button",
			label,
			helpText: "The " + label.toLowerCase() + " guide",
			rect: r,
			selected: guide.tab === tab
		} );
	}
	return at( GUIDE_BLACK_RECT );
}
