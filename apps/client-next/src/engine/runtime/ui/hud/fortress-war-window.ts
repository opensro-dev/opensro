/*
===========================================================================

fortress-war-window.ts - draws the fortress war application window

CIFFortressWarApplyWnd (660930; resinfo iffortresswarapplywnd.txt): the
dates, the column heads and eight slots, the official's fortresses first
(662E80, 662D00). fortress-war-hud.ts owns the official and the question
box; the clicks and the requests stay with ui.ts.

===========================================================================
*/
import { type AuthoredControl, authoredRect } from "@/engine/foundation/ui/authored-layout";
import {
	FORTRESS_WAR_APPLY_ROWS,
	FORTRESS_WAR_APPLY_SLOT_HEIGHT,
	FORTRESS_WAR_APPLY_SLOT_WIDTH,
	fortressClock,
	fortressDay,
	fortressWarDates,
	fortressWarFormat,
	type FortressWarSlot
} from "@/engine/foundation/ui/fortress-war-apply";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { AuthoredArtPaint, UiAuthoredFrame } from "../frame/frame-contract";

/*
================
FortressWarView

One frame of the window. warStart is null until the official answers it;
asking says a question box is open, which holds every slot's button.
================
*/
interface FortressWarView {
	readonly panel: string;
	readonly slots: readonly FortressWarSlot[];
	readonly warStart: Parameters<typeof fortressWarDates>[0] | null | undefined;
	readonly asking: boolean;
}

// iffortresswarapplywnd.txt control ids.
const APPLY_DATE = 504, WAR_DATE = 505, LIST = 515;
const HEADS = [ 511, 512, 513 ] as const;
// GDR_FORTRESS_WAR_APPLY_FORTRESS_INFO_SLOT_SLOT_STATIC (gil_shape, id 514)
// closes the header row at x 408..424; 660930 never touches it, so it shows.
// Its "0" caption is a placeholder, drawn without it like the party match's
// "L" (PARTY_MATCH_HEADER_CAP_ID).
const HEADER_CAP = 514;
// Drawn below, left out of the page's chrome.
const LIVE_CONTROLS = [ APPLY_DATE, WAR_DATE, ...HEADS, HEADER_CAP, LIST ] as const;
// 660930 (OnCreate) also sets the four style-0x80 help texts: the info area
// (502) and the three column heads (511..513) carry TP explanations, as the
// tax window's 19..21 do.
const HELP = [
	[ 502, "UIIT_MSG_TP_FORT_WARAPPLY_INFO" ],
	[ 511, "UIIT_MSG_TP_FORT_WARAPPLY_FORTRESS" ],
	[ 512, "UIIT_MSG_TP_FORT_WARAPPLY_GUILD" ],
	[ 513, "UIIT_MSG_TP_FORT_WARAPPLY_APPLICATION" ]
] as const;
// iffortresswarapplywndslot.txt control ids.
const SLOT_NAME = 600, SLOT_OWNER = 601, SLOT_BUTTON = 602;
const SLOT_IMAGE = nativeImage( "Media/interface/guild/gil_bar02_deselect.ddj" );

/*
================
SlotControls

The slot layout's three controls, looked up once per drawn list.
================
*/
interface SlotControls {
	readonly name: AuthoredControl | undefined;
	readonly owner: AuthoredControl | undefined;
	readonly button: AuthoredControl | undefined;
}

/*
================
slotRow

One of the eight bars; a row past the official's fortresses stays empty.
================
*/
function slotRow(
	frame: UiAuthoredFrame,
	draw: AuthoredArtPaint,
	{ x, y, slot, controls, asking }: {
		x: number;
		y: number;
		slot: FortressWarSlot | undefined;
		controls: SlotControls;
		asking: boolean;
	}
) {
	draw.image( frame, {
		r: [ x, y, FORTRESS_WAR_APPLY_SLOT_WIDTH, FORTRESS_WAR_APPLY_SLOT_HEIGHT ],
		path: SLOT_IMAGE
	} );
	if ( !slot ) return;
	const { name, owner, button } = controls;
	if ( name ) draw.authoredText( frame, { node: name, ox: x, oy: y, value: frame.copy( slot.nameSymbol ) } );
	if ( owner ) draw.authoredText( frame, { node: owner, ox: x, oy: y, value: slot.owner } );
	if ( !button ) return;
	draw.authoredLabeledButton( frame, {
		node: button,
		ox: x,
		oy: y,
		id: "fortress-war-slot:" + slot.fortress,
		caption: frame.copy( slot.caption ),
		disabled: !slot.enabled || asking
	} );
}

/*
================
drawFortressWar
================
*/
export function drawFortressWar( frame: UiAuthoredFrame, draw: AuthoredArtPaint, view: FortressWarView ) {
	const layout = frame.hud?.windows.iffortresswarapplywnd, root = frame.hud?.root.GDR_FORTRESS_WAR_APPLY_WND;
	const slotLayout = frame.hud?.windows.iffortresswarapplywndslot;
	if ( !layout || !root || !slotLayout ) return;
	const nodes = Object.values( layout ), byId = ( id: number ) => nodes.find( node => node.id === id );
	const [, , width, height] = root.rect;
	const mark = draw.beginWindow( frame );
	const [px, py] = draw.windowOrigin( frame, {
		name: view.panel,
		initial: [ Math.max( 0, (frame.w - width) / 2 ), Math.max( 0, (frame.h - height) / 2 ), width, height ]
	} );
	const dateLine = ( id: number, format: string, values: readonly string[] ) => {
		const node = byId( id );
		if ( !node ) return;
		draw.authoredText( frame, { node, ox: px, oy: py, value: fortressWarFormat( frame.copy( format ), values ) } );
	};
	const day = ( month: number, date: number ) => fortressDay( month, date, frame.copy );

	draw.nativeFrame( frame, { node: root, px, py, caption: frame.copy( root.text ), closeId: "fortress-war-close" } );
	draw.nativePage( frame, { layout, px, py, exclude: LIVE_CONTROLS } );
	const cap = byId( HEADER_CAP );
	if ( cap ) draw.authoredImage( frame, { node: cap, ox: px, oy: py } );
	if ( view.warStart ) {
		const { war, apply } = fortressWarDates( view.warStart ), [month, date, from, until] = war;
		const hours = [ fortressClock( from ), fortressClock( until ) ];
		dateLine( WAR_DATE, "UIIT_PORT_FORTRESS_WAR_HOURS", [ day( month, date ), ...hours ] );
		dateLine( APPLY_DATE, "UIIT_PORT_FORTRESS_APPLY_DAYS", [
			day( apply[0], apply[1] ),
			day( apply[2], apply[3] )
		] );
	}
	for ( const id of HEADS ) {
		const node = byId( id );
		if ( !node ) continue;
		draw.authoredLabeledButton( frame, {
			node,
			ox: px,
			oy: py,
			id: "fortress-war-head:" + id,
			caption: frame.copy( node.text ),
			disabled: true
		} );
	}
	for ( const [id, key] of HELP ) {
		const node = byId( id );
		if ( !node ) continue;
		frame.controls.push( {
			id: "fortress-war-help:" + id,
			label: frame.copy( node.text ),
			kind: "region",
			rect: authoredRect( node, px, py ),
			helpText: frame.copy( key )
		} );
	}
	const list = byId( LIST );
	if ( list ) {
		const [x, top] = authoredRect( list, px, py ), slotNodes = Object.values( slotLayout );
		const slotById = ( id: number ) => slotNodes.find( node => node.id === id );
		const controls = {
			name: slotById( SLOT_NAME ),
			owner: slotById( SLOT_OWNER ),
			button: slotById( SLOT_BUTTON )
		};
		for ( let row = 0; row < FORTRESS_WAR_APPLY_ROWS; row++ ) {
			const y = top + row * FORTRESS_WAR_APPLY_SLOT_HEIGHT;
			slotRow( frame, draw, { x, y, slot: view.slots[row], controls, asking: view.asking } );
		}
	}
	draw.endWindow( frame, mark, "service:" + view.panel );
}
