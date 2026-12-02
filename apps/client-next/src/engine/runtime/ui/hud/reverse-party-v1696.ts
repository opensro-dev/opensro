/*
===========================================================================

reverse-party-v1696.ts - the later party move window's layout instance

Owns the optional CNIFReversePortalParty window (ui_return.2dt, loaded by
0x809760, string ref 0x809787): the rooted layout the later client draws
one member row per slot from. The caller supplies the rows and the copy
lookup, keeps the interaction routes (the member is the answer) and owns
the window's blocks; nothing is built while the layout has not arrived.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { ResLayout } from "@/engine/foundation/ui/res-layout";
import { resLayoutImagePath } from "@/engine/foundation/ui/res-layout";
import type { UiFrame } from "../frame/frame-contract";
import { createResLayoutWindow, type ResLayoutWindow } from "../res-layout/res-layout";

// ui_return.2dt: the rooted window (714, mframe_wnd_) and the cancel
// button (7, com_button).
const ROOT = "714", CANCEL = "7", CANCEL_ID = "reverse-window-close";
// One member row's records: the slot itself, the leader mark (11,
// com_pt_leader), the name (12), the region (13) and the move button
// (15, com_s_button).
const SLOT_LEADER = "11", SLOT_NAME = "12", SLOT_REGION = "13", SLOT_MOVE = "15";
// The seven CNIFReversePortalPartySlot records, top to bottom by their y
// (16 at 252, 17 284, 18 316, 19 348, 20 380, 21 412, 22 444; the
// published file order is not the drawn order). A party is eight with
// the player, so seven rows is every member the window can list.
const SLOTS = [ "16", "17", "18", "19", "20", "21", "22" ] as const;
// The header bar (4, a static with com_return_combar_title art) and its
// three captions (8 name, 9 region, 10 move). The layout runtime draws a
// static's text alone, so this window paints the bar and then the
// captions over it; the bar stops at the first slot's top, which the
// layout order draws over it (4 comes before 16).
const HEADER_BAR = "4";
const HEADER_TEXTS = [ "8", "9", "10" ] as const;
// Record 7's authored caption key is UIIS_CTL_CANCEL; the port's text
// tables carry its English twin, UIIT_CTL_CANCEL ("Cancel").
const CANCEL_TEXT_KEY = "UIIT_CTL_CANCEL";
const FULL_UV: UiRect = [ 0, 0, 1, 1 ];

/*
================
ReversePartyRow
================
*/
export interface ReversePartyRow {
	readonly gid: number;
	readonly name: string;
	readonly region: string;
	readonly leader: boolean;
}
/*
================
ReversePartyInput
================
*/
export interface ReversePartyInput {
	readonly x: number;
	readonly y: number;
	readonly copy: ( key: string ) => string;
	readonly rows: readonly ReversePartyRow[];
}
/*
================
placed

A control's rect with the window at (x, y): the layout's rects are
designer-canvas coordinates with the root at 262,179, and the runtime
offsets every rect by the root's own origin, so the root lands at (x, y).
================
*/
function placed( window: ResLayoutWindow, key: string, x: number, y: number ): UiRect {
	const r = window.control( key )!.rect, root = window.layout.root.rect;
	return [ x + r[0] - root[0], y + r[1] - root[1], r[2], r[3] ];
}
/*
================
copyControls

Set every control's text from its authored key through the caller's copy
lookup; the type-0 root's key is the window's own title.
================
*/
function copyControls( window: ResLayoutWindow, copy: ( key: string ) => string ) {
	for ( const key of window.layout.order ) {
		const control = window.control( key )!;
		if ( control.textKey ) window.setText( key, copy( control.textKey ) );
	}
}
/*
================
staticImage

A CNIFStatic's own art: the layout runtime draws a static's text alone,
so the members' leader marks are painted here, named for loading and
drawn only while resident like any layout image.
================
*/
function staticImage(
	frame: UiFrame,
	window: ResLayoutWindow,
	key: string,
	x: number,
	y: number,
	clip: UiRect = frame.full
) {
	const control = window.control( key )!;
	if ( !control.texture ) return;
	const path = resLayoutImagePath( control.texture, window.layout.imageRoot );
	frame.paths.push( path );
	if ( !frame.resources.has( path ) ) return;
	frame.quads.push( {
		texture: path,
		rect: placed( window, key, x, y ),
		uv: FULL_UV,
		color: frame.white,
		clip
	} );
}
/*
================
headerBar

The header bar's art, clipped above the first slot, then its captions in
the layout runtime's static style (left, centred vertically, white).
================
*/
function headerBar( frame: UiFrame, window: ResLayoutWindow, input: ReversePartyInput ) {
	const bar = placed( window, HEADER_BAR, input.x, input.y ),
		slotTop = placed( window, SLOTS[0], input.x, input.y )[1];
	staticImage( frame, window, HEADER_BAR, input.x, input.y, [
		bar[0],
		bar[1],
		bar[2],
		Math.max( 0, Math.min( bar[3], slotTop - bar[1] ) )
	] );
	for ( const key of HEADER_TEXTS ) {
		const control = window.control( key )!;
		frame.quads.push(
			...frame.text.quads(
				input.copy( control.textKey ),
				placed( window, key, input.x, input.y ),
				frame.full,
				frame.white,
				{ vAlign: 1 }
			)
		);
	}
}
/*
================
buttonCaption

The layout runtime paints button art but leaves captions to this window.
An explicit caption replaces the control's own key, as the cancel's does.
================
*/
function buttonCaption(
	frame: UiFrame,
	window: ResLayoutWindow,
	key: string,
	input: ReversePartyInput,
	caption?: string
) {
	const control = window.control( key )!;
	const value = caption ?? (control.textKey ? input.copy( control.textKey ) : "");
	if ( !value ) return;
	frame.quads.push(
		...frame.text.quads( value, placed( window, key, input.x, input.y ), frame.full, frame.white, {
			hAlign: 1,
			vAlign: 1
		} )
	);
}
/*
================
fillSlot

One member row: the slot shows with the member's name and region, the
leader mark only for the leader, and the move button answers with the
member's gid. A slot without a row hides its whole subtree.
================
*/
function fillSlot( window: ResLayoutWindow, slot: string, row: ReversePartyRow | undefined ) {
	window.show( slot, !!row );
	if ( !row ) return;
	window.setText( slot + "/" + SLOT_NAME, row.name );
	window.setText( slot + "/" + SLOT_REGION, row.region );
	window.show( slot + "/" + SLOT_LEADER, row.leader );
	window.setId( slot + "/" + SLOT_MOVE, "reverse-party:" + row.gid );
	window.setLabel( slot + "/" + SLOT_MOVE, row.name );
}
/*
================
createReversePartyV1696
================
*/
function createReversePartyV1696( layout: ResLayout ) {
	const window = createResLayoutWindow( layout );
	return {
		/*
================
		draw
================
		*/
		draw( frame: UiFrame, input: ReversePartyInput ) {
			// Port-only, not native (v1.696 interface, #5118): render the
			// later party move window from its own layout.
			copyControls( window, input.copy );
			// The type-0 root's own caption is the window's title, which the
			// layout runtime draws from the text set here.
			window.setText( ROOT, input.copy( window.control( ROOT )!.textKey ) );
			const cancel = input.copy( CANCEL_TEXT_KEY );
			window.setText( CANCEL, cancel );
			window.setId( CANCEL, CANCEL_ID );
			window.setLabel( CANCEL, cancel );
			const rows = input.rows.slice( 0, SLOTS.length );
			SLOTS.forEach( ( slot, i ) => fillSlot( window, slot, rows[i] ) );
			for ( const key of HEADER_TEXTS ) window.hide( key );
			window.draw( frame, input.x, input.y );
			headerBar( frame, window, input );
			buttonCaption( frame, window, CANCEL, input, cancel );
			SLOTS.forEach( ( slot, i ) => {
				const row = rows[i];
				if ( !row ) return;
				if ( row.leader ) staticImage( frame, window, slot + "/" + SLOT_LEADER, input.x, input.y );
				buttonCaption( frame, window, slot + "/" + SLOT_MOVE, input );
			} );
		}
	};
}
/*
================
createReversePartyV1696Views

Instances are created only after a later layout arrives.
================
*/
export function createReversePartyV1696Views() {
	let views: WeakMap<ResLayout, ReturnType<typeof createReversePartyV1696>> | null = null;
	return {
		/*
================
		view
================
		*/
		view( layout: ResLayout ) {
			views ??= new WeakMap();
			let view = views.get( layout );
			if ( !view ) {
				view = createReversePartyV1696( layout );
				views.set( layout, view );
			}
			return view;
		}
	};
}
