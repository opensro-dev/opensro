/*
===========================================================================

fortress-map-window.ts - draws the battle aide's fortress map

CIFFortressMap (ginterface GDR_FORTRESS_MAP, resinfo iffortressmap.txt):
OnCreate 65E330 lays it out, 65D970 fills the panel beside the page.
fortress-map-hud.ts owns the open window, its selected zone and the pan;
the clicks and the requests stay with ui.ts.

===========================================================================
*/
import type { GameplayState, Pose } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImageFile } from "@/engine/foundation/assets/native-image-path";
import {
	fortressMapButtons,
	type FortressMapCatalog,
	type FortressMapPage,
	fortressMapPageFor,
	fortressMapStatus,
	type FortressMapZone,
	fortressMarker,
	fortressTowerTypes,
	type FortressZoneRecord
} from "@/engine/foundation/gameplay/fortress-map";
import {
	authoredClientRect,
	type AuthoredControl,
	type AuthoredLayout,
	authoredRect,
	createRelaidLayout,
	type LayoutChanges
} from "@/engine/foundation/ui/authored-layout";
import { fortressWarFormat } from "@/engine/foundation/ui/fortress-war-apply";
import { frameParts, frameRing } from "@/engine/foundation/ui/frame-ring";
import { narrowFace, textLines } from "@/engine/foundation/ui/text-lines";
import { worldMapFrame, worldMapQuads } from "@/engine/foundation/ui/world-map";
import {
	fortressAideHolder,
	fortressMarkerAt,
	fortressZoneTooltip,
	type FortressZoneViewer
} from "@/engine/foundation/ui/world-map-fortress";
import type { AuthoredControlPaint, HudData, UiAuthoredFrame } from "../frame/frame-contract";
import { type createFortressMapHud, fortressMapLayout } from "./fortress-map-hud";

// 65E660: the page's view, inset (3, 2) in its frame control.
const PAGE_VIEW = [ 3, 2, 0x260, 0x182 ] as const;
// The panel's values: name, state, rank, defence and durability.
const NAME_NODE = 50, STATE_NODE = 52, RANK_NODE = 54, DEFENCE_NODE = 56, DURABILITY_NODE = 58;
// The feature row's caption and GDR_FORTRESS_MAP_SPECIAL_STA_STR, its text.
const FEATURE_CAPTION_NODE = 59, FEATURE_NODE = 60;
const PAGE_NODE = 100;
// Port-only, not native: the panel's English rows. The layout leaves 42
// pixels for "Defense power" and 87 for a gate's durability, so names broke
// in two and ran into their values. A name starts at the panel's left edge,
// its value ends at the right one.
const PANEL_X = 638, PANEL_WIDTH = 168, PANEL_GAP = 6, RIGHT = 2;
const PANEL_ROWS = [
	{ name: 51, value: STATE_NODE, y: 87 },
	{ name: 53, value: RANK_NODE, y: 107 },
	{ name: 55, value: DEFENCE_NODE, y: 127 },
	{ name: 57, value: DURABILITY_NODE, y: 147 }
] as const;
const PANEL_ROW_HEIGHT = 15, PANEL_TITLE_Y = 49, FEATURE_CAPTION_Y = 167, FEATURE_Y = 187, FEATURE_HEIGHT = 148;
const PANEL_BUTTON_X = 684;
const relaid = createRelaidLayout( englishPanel() );
// The three action buttons, by the action each asks for.
const BUTTONS = [
	{ node: 61, action: "construct" },
	{ node: 62, action: "repair" },
	{ node: 63, action: "upgrade" }
] as const;
// The controls drawn here with live values, left out of the page's chrome.
const LIVE_CONTROLS = [
	NAME_NODE,
	STATE_NODE,
	RANK_NODE,
	DEFENCE_NODE,
	DURABILITY_NODE,
	FEATURE_CAPTION_NODE,
	FEATURE_NODE,
	...BUTTONS.map( row => row.node ),
	PAGE_NODE
];
// 65DC6A: the feature text's extra pixels between lines (CGFontTexture +0x30,
// which 7824F0 adds to the font height at every wrapped or "\n" line).
const FEATURE_LINE_GAP = 8;
const FULL_UV: UiRect = [ 0, 0, 1, 1 ];
// CheckConfirmWnd's controls (ifcheckconfirmwnd.txt): the parts that grow
// with the rows, the first row's caption and check box, and the two answers.
const TYPE_BACKGROUND_NODES = [ 701, 702, 703 ];
const TYPE_LABEL_NODE = 711, TYPE_BOX_NODE = 720;
const TYPE_ANSWERS = [ { node: 704, id: "fortress-map-type-ok" }, {
	node: 705,
	id: "fortress-map-type-cancel"
} ] as const;
// 64F3B0: each row past the second adds 0x1E pixels.
const TYPE_AUTHORED_ROWS = 2, TYPE_ROW = 0x1e;
// A row's check box, how far its click reaches, and an answer's size.
const TYPE_BOX_SIZE = 16, TYPE_ROW_WIDTH = 140;
const TYPE_ANSWER_SIZE = [ 76, 24 ] as const;

/*
================
englishPanel

The panel's controls at their English places, by number.
================
*/
function englishPanel(): LayoutChanges {
	const line = ( y: number, height = PANEL_ROW_HEIGHT ): UiRect => [ PANEL_X, y, PANEL_WIDTH, height ];
	return new Map<number, Partial<AuthoredControl>>( [
		[ NAME_NODE, { rect: line( PANEL_TITLE_Y ) } ],
		...PANEL_ROWS.map( row => [ row.name, { rect: line( row.y ) } ] as const ),
		...PANEL_ROWS.map( row => [ row.value, { rect: line( row.y ), hAlign: RIGHT } ] as const ),
		[ FEATURE_CAPTION_NODE, { rect: line( FEATURE_CAPTION_Y ) } ],
		[ FEATURE_NODE, { rect: line( FEATURE_Y, FEATURE_HEIGHT ) } ]
	] );
}

/*
================
valueFace

The face a row's value is drawn in: the narrow one when it would reach the
row's name ("Repair required" after "Current status:").
================
*/
function valueFace( { frame, node }: MapWindow, value: string, line: AuthoredControl ): number {
	const row = PANEL_ROWS.find( entry => entry.value === line.id ), name = row && node( row.name );
	if ( !name ) return line.fontIndex;
	const measure = ( text: string, face: number ) => frame.text.run( text, 0, face ).width;
	const room = PANEL_WIDTH - PANEL_GAP - measure( frame.copy( name.text ), name.fontIndex );
	return narrowFace( value, room, line.fontIndex, measure );
}

/*
================
FortressMapPaint
================
*/
export interface FortressMapPaint extends AuthoredControlPaint {
	image(
		frame: UiAuthoredFrame,
		spec: { r: UiRect; path: string; color?: UiQuad["color"]; uv?: UiRect; clip?: UiRect; }
	): void;
}

/*
================
FortressMapView

One frame of the window. panel names its placement, selection is the zone
its panel and buttons describe (null until the catalog loads), and role the
player's fortress role, which decides the buttons.
================
*/
export interface FortressMapView {
	readonly panel: string;
	readonly hud: ReturnType<typeof createFortressMapHud>;
	readonly game: GameplayState | null | undefined;
	readonly selection: {
		readonly catalog: FortressMapCatalog;
		readonly zone: FortressMapZone | undefined;
		readonly record: FortressZoneRecord | undefined;
	} | null;
	readonly role: number;
}

// The window being drawn, at its place on the screen.
interface MapWindow {
	readonly frame: UiAuthoredFrame;
	readonly draw: FortressMapPaint;
	readonly view: FortressMapView;
	readonly data: HudData;
	readonly px: number;
	readonly py: number;
	readonly node: ( id: number ) => AuthoredControl | undefined;
}

// The map page in its view: where the page lies, and what a marker's
// tooltip may tell this viewer.
interface MapPage {
	readonly catalog: FortressMapCatalog;
	readonly page: FortressMapPage;
	readonly records: readonly FortressZoneRecord[];
	readonly clip: UiRect;
	readonly at: ReturnType<typeof worldMapFrame>;
	readonly viewer: FortressZoneViewer;
}

/*
================
zoneViewer

CIFWorldMap_OnMouseMessage (client 57FDDB): a hovered marker's tooltip,
with both flags under the battle aide's guild match (client 65ED4F).
================
*/
function zoneViewer( { view, data }: MapWindow, catalog: FortressMapCatalog, page: number ): FortressZoneViewer {
	const guild = view.game?.social?.guild?.name ?? "";
	const holder = fortressAideHolder( catalog, view.game?.fortress, page, guild );
	return {
		holder,
		upgrade: holder,
		guild,
		feature: skill => {
			const row = data.tooltipSkills.get( skill );
			return row && { name: row.nameSymbol, text: row.tooltipDescriptionSymbol };
		}
	};
}

/*
================
markerControl

The part of a marker inside the view, or nothing when it is all outside.
================
*/
function markerControl( { frame }: MapWindow, map: MapPage, zone: FortressMapZone, box: UiRect ) {
	const { clip, catalog, viewer } = map;
	const x0 = Math.max( box[0], clip[0] ), y0 = Math.max( box[1], clip[1] );
	const x1 = Math.min( box[0] + box[2], clip[0] + clip[2] );
	const y1 = Math.min( box[1] + box[3], clip[1] + clip[3] );
	if ( x1 <= x0 || y1 <= y0 ) return;
	const record = map.records.find( row => row.zone === zone.id );
	const lines = fortressZoneTooltip( catalog, zone, record, viewer, frame.copy );
	frame.controls.push( {
		id: "fortress-map-zone:" + zone.id,
		label: zone.codeName,
		kind: "button",
		rect: [ x0, y0, x1 - x0, y1 - y0 ],
		...lines && { helpText: lines.join( "\n" ) }
	} );
}

/*
================
drawMarkers

57BE10 then 57C6D0: the markers, then the selected one again.
================
*/
function drawMarkers( window: MapWindow, map: MapPage ) {
	const { frame, draw, view } = window, { catalog, clip } = map, selected = view.hud.zone();
	let highlight: { path: string; r: UiRect; } | null = null;
	for ( const zone of catalog.zones ) {
		if ( zone.world !== map.page.world ) continue;
		const marker = fortressMarker( catalog, zone, map.records.find( row => row.zone === zone.id ) );
		if ( !marker ) continue;
		const [x, y] = fortressMarkerAt( zone, map.at ), size = marker.size, half = size / 2;
		const r: UiRect = [ Math.trunc( x - half ), Math.trunc( y - half ), size, size ];
		const picture = { path: marker.image, r };
		draw.image( frame, { ...picture, color: frame.white, uv: FULL_UV, clip } );
		if ( zone.id === selected ) highlight = picture;
		markerControl( window, map, zone, r );
	}
	if ( highlight ) draw.image( frame, { ...highlight, color: frame.white, uv: FULL_UV, clip } );
}

/*
================
drawPage

CIFFortressMapFrame is a CIFWorldMap on the fortress page. The page and its
markers stream in like item icons (content, not chrome): a missing one
never withholds the window.
================
*/
function drawPage( window: MapWindow, node: AuthoredControl, catalog: FortressMapCatalog, pose: Pose ) {
	const { frame, view, data } = window, { hud } = view, records = view.game?.fortress?.zones ?? [];
	const page = fortressMapPageFor( catalog, records );
	if ( !page ) return;
	const r = authoredRect( node, window.px, window.py ), [left, top, width, height] = PAGE_VIEW;
	const clip: UiRect = [ r[0] + left, r[1] + top, width, height ];
	const drawn = frame.paths.length, layout = fortressMapLayout( page ), center = hud.anchor( pose );
	const at = worldMapFrame( page.id, clip, hud.pan(), center, layout );
	hud.clampPan( [ at.px - at.cx, at.py - at.cy ] );
	for ( const quad of worldMapQuads( pose, page.id, clip, hud.pan(), center, layout ) ) {
		if ( quad.texture ) frame.paths.push( quad.texture );
		frame.quads.push( quad );
	}
	frame.controls.push( {
		id: "fortress-map-pan",
		label: frame.copy( data.root.GDR_FORTRESS_MAP!.text ),
		kind: "region",
		draggable: true,
		rect: clip
	} );
	drawMarkers( window, { catalog, page, records, clip, at, viewer: zoneViewer( window, catalog, page.id ) } );
	for ( const content of frame.paths.slice( drawn ) ) frame.contentImages.add( content );
	const parts = frameParts().map( part => nativeImageFile( node.texture + part ) );
	frame.paths.push( ...parts );
	frame.quads.push( ...frameRing( r, parts, parts.map( part => frame.resources.size( part ) ), frame.full ) );
}

/*
================
drawFeature

65DC50 wraps the feature static at its own bounds width
(CGFontTexture_SetWrapWidth), its lines down from its top, each a font
height plus the line gap.
================
*/
function drawFeature( { frame, px, py, node }: MapWindow, feature: string ) {
	const line = node( FEATURE_NODE ), { text } = frame;
	if ( !line || !feature ) return;
	const { fontIndex, hAlign } = line, [x, y, width] = authoredClientRect( line, px, py );
	const pitch = text.extentHeight( fontIndex ?? 0 ) + FEATURE_LINE_GAP;
	const lines = textLines( feature, width, value => text.run( value, 0, fontIndex ).width );
	for ( const [i, value] of lines.entries() ) {
		const r: UiRect = [ x, y + i * pitch, width, pitch ];
		frame.quads.push( ...text.quads( value, r, frame.full, line.color, { fontIndex, hAlign, vAlign: 0 } ) );
	}
}

/*
================
drawPanel

The selected structure's values. 65D970 hides the feature row when the
structure has none.
================
*/
function drawPanel( window: MapWindow ) {
	const { frame, draw, view, data, px, py, node } = window, { selection } = view;
	const status = selection ? fortressMapStatus( selection.catalog, selection.record ) : null;
	const top = status?.topRank ? frame.copy( "UIIT_STT_FORT_BATTLEAIDE_UPGRADE_MAX" ) : "";
	const values = [
		[ NAME_NODE, status ? frame.copy( status.name ) + top : "" ],
		[ STATE_NODE, status?.state ? frame.copy( status.state ) : "" ],
		[ RANK_NODE, status ? fortressWarFormat( frame.copy( "UIIT_STT_RANK" ), [ status.rank ] ) : "" ],
		[ DEFENCE_NODE, status ? String( status.defence ) : "" ],
		[ DURABILITY_NODE, status ? status.hp + "/" + status.maxHp : "" ]
	] as const;
	for ( const [id, value] of values ) {
		const line = node( id );
		if ( !line ) continue;
		const fontIndex = valueFace( window, value, line );
		draw.authoredText( frame, { node: { ...line, fontIndex }, ox: px, oy: py, value } );
	}
	const skill = status?.feature ? data.tooltipSkills.get( status.feature ) : undefined;
	const feature = skill ? frame.copy( skill.nameSymbol ) : "", caption = node( FEATURE_CAPTION_NODE );
	drawFeature( window, feature );
	if ( caption && (!status || feature) ) {
		draw.authoredText( frame, { node: caption, ox: px, oy: py, value: frame.copy( caption.text ) } );
	}
}

/*
================
drawButtons

65CF40 decides the three buttons; an open question or tower type popup
holds them all.
================
*/
function drawButtons( { frame, draw, view, px, py, node }: MapWindow ) {
	const { hud, selection, role } = view;
	const may = selection && fortressMapButtons( selection.catalog, selection.zone, selection.record, role );
	const asking = hud.question() !== null || hud.popup() !== null;
	for ( const row of BUTTONS ) {
		const button = node( row.node );
		if ( !button ) continue;
		draw.authoredLabeledButton( frame, {
			node: { ...button, rect: [ PANEL_BUTTON_X, button.rect[1], button.rect[2], button.rect[3] ] },
			ox: px,
			oy: py,
			id: "fortress-map-" + row.action,
			caption: frame.copy( button.text ),
			disabled: !may?.[row.action] || asking
		} );
	}
}

/*
================
drawFortressMap
================
*/
export function drawFortressMap(
	frame: UiAuthoredFrame,
	draw: FortressMapPaint,
	view: FortressMapView,
	page: AuthoredLayout
) {
	const data = frame.hud, root = data?.root.GDR_FORTRESS_MAP;
	if ( !data || !root ) return;
	const layout = relaid( page ), mark = draw.beginWindow( frame ), [, , width, height] = root.rect;
	const initial: UiRect = [
		Math.max( 0, (frame.w - width) / 2 ),
		Math.max( 0, (frame.h - height) / 2 ),
		width,
		height
	];
	const [px, py] = draw.windowOrigin( frame, { name: view.panel, initial } ), nodes = Object.values( layout );
	const window: MapWindow = { frame, draw, view, data, px, py, node: id => nodes.find( row => row.id === id ) };
	const map = window.node( PAGE_NODE ), pose = view.game?.pose;
	draw.nativeFrame( frame, { node: root, px, py, caption: frame.copy( root.text ), closeId: "fortress-map-close" } );
	if ( map && data.fortressMap && pose ) drawPage( window, map, data.fortressMap, pose );
	draw.nativePage( frame, { layout, px, py, exclude: LIVE_CONTROLS } );
	drawPanel( window );
	drawButtons( window );
	draw.endWindow( frame, mark, "service:" + view.panel );
}

/*
================
drawTowerType

One row of drawTowerTypes: its check box, its caption, and the control over
both.
================
*/
function drawTowerType(
	frame: UiAuthoredFrame,
	draw: FortressMapPaint,
	{ box, label, ox, oy, index, key, ticked }: {
		box: AuthoredControl;
		label: AuthoredControl;
		ox: number;
		oy: number;
		index: number;
		key: string;
		ticked: boolean;
	}
) {
	const down = index * TYPE_ROW, caption = frame.copy( key ), [x, y, width, height] = label.rect;
	const node: AuthoredControl = { ...box, rect: [ box.rect[0], box.rect[1] + down, TYPE_BOX_SIZE, TYPE_BOX_SIZE ] };
	draw.authoredImage( frame, { node, ox, oy, path: box.texture.replace( "_off", ticked ? "_on" : "_off" ) } );
	const at = authoredRect( node, ox, oy );
	frame.controls.push( {
		id: "fortress-map-type:" + index,
		label: caption,
		kind: "button",
		rect: [ at[0], at[1], TYPE_ROW_WIDTH, TYPE_BOX_SIZE ]
	} );
	draw.authoredText( frame, { node: { ...label, rect: [ x, y + down, width, height ] }, ox, oy, value: caption } );
}

/*
================
drawTowerTypes

CheckConfirmWnd (69ED30, filled by 64F3B0): one radio row per tower type,
choice the ticked one, over OK and Cancel.
================
*/
export function drawTowerTypes(
	frame: UiAuthoredFrame,
	draw: FortressMapPaint,
	{ root, page, choice }: { root: AuthoredControl; page: AuthoredLayout; choice: number; }
) {
	const types = fortressTowerTypes(), grow = (types.length - TYPE_AUTHORED_ROWS) * TYPE_ROW;
	const nodes = Object.values( page ), [left, top, width, authored] = root.rect, height = authored + grow;
	const node = ( id: number ) => nodes.find( row => row.id === id );
	const ox = Math.max( 0, (frame.w - width) / 2 ), oy = Math.max( 0, (frame.h - height) / 2 );
	draw.nativeFrame( frame, {
		node: { ...root, rect: [ left, top, width, height ] },
		px: ox,
		py: oy,
		caption: frame.copy( "UIIT_PAG_FORT_BATTLEAIDE_UPGRADETYPE" ),
		closeId: "fortress-map-type-close"
	} );
	for ( const id of TYPE_BACKGROUND_NODES ) {
		const part = node( id );
		if ( !part ) continue;
		const [x, y, w, h] = part.rect;
		draw.authoredChrome( frame, { node: { ...part, rect: [ x, y, w, h + grow ] }, ox, oy } );
	}
	const box = node( TYPE_BOX_NODE ), label = node( TYPE_LABEL_NODE );
	for ( const [index, key] of box && label ? types.entries() : [] ) {
		drawTowerType( frame, draw, { box: box!, label: label!, ox, oy, index, key, ticked: index === choice } );
	}
	for ( const { node: id, id: control } of TYPE_ANSWERS ) {
		const button = node( id );
		if ( !button ) continue;
		const rect: UiRect = [ button.rect[0], button.rect[1] + grow, ...TYPE_ANSWER_SIZE ];
		draw.authoredLabeledButton( frame, {
			node: { ...button, rect },
			ox,
			oy,
			id: control,
			caption: frame.copy( button.text )
		} );
	}
}
