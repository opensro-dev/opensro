/*
===========================================================================

page-manager.ts - draws a row of page numbers

CIFPageManager (resinfo ifpagemanager.txt): "[" page numbers "]" with the
arrows outside, the current page in the manager's highlight colour and
styled face. The item mall and both looks of the stall network show one;
each keeps its own page.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import {
	authoredControl,
	type AuthoredControl,
	type AuthoredLayout,
	authoredRect
} from "@/engine/foundation/ui/authored-layout";
import { mallPageNumberPresentation, pageManagerLayout } from "@/engine/foundation/ui/item-mall-layout";
import type { AuthoredControlPaint, UiAuthoredFrame } from "../frame/frame-contract";

// ifpagemanager.txt: the two arrows and the number every page is written as.
const PREVIOUS_ID = 1, NEXT_ID = 2, NUMBER_ID = 10;
// The room each bracket is written in.
const BRACKET_WIDTH = 4;
const CENTRED = 1;

/*
================
PageManagerPaint
================
*/
export interface PageManagerPaint extends Pick<AuthoredControlPaint, "authoredButton"> {
	authoredText(
		frame: UiAuthoredFrame,
		spec: { node: AuthoredControl; ox: number; oy: number; value: string; fontStyle?: number; }
	): void;
}

/*
================
PageManagerView

rect is the manager's authored box, placed from ox, oy. Every number and
arrow is the control prefix + page.
================
*/
export interface PageManagerView {
	readonly layout: AuthoredLayout | undefined;
	readonly rect: UiRect;
	readonly ox: number;
	readonly oy: number;
	readonly page: number;
	readonly pages: number;
	readonly prefix: string;
}

/*
================
drawPageNumber
================
*/
function drawPageNumber(
	frame: UiAuthoredFrame,
	draw: PageManagerPaint,
	{ view, node, number }: { view: PageManagerView; node: AuthoredControl; number: number; }
) {
	const { ox, oy } = view, value = String( number + 1 );
	const { color = node.color, fontStyle } = mallPageNumberPresentation( number, view.page );
	draw.authoredText( frame, { node: { ...node, color }, ox, oy, value, fontStyle } );
	frame.controls.push( {
		id: view.prefix + number,
		label: value,
		rect: authoredRect( node, ox, oy ),
		kind: "button"
	} );
}

/*
================
drawPageManager
================
*/
export function drawPageManager( frame: UiAuthoredFrame, draw: PageManagerPaint, view: PageManagerView ) {
	const { layout, ox, oy, prefix } = view, manager = pageManagerLayout( view.rect, view.page, view.pages );
	if ( !layout || manager.count <= 0 ) return;
	const { x, y, width, height } = manager;
	const template: AuthoredControl = {
		...authoredControl( layout, NUMBER_ID ),
		client: [ 0, 0, 0, 0 ],
		hAlign: CENTRED,
		vAlign: CENTRED
	};
	const at = ( rect: UiRect ) => ({ ...template, rect });

	draw.authoredText( frame, { node: at( [ x - BRACKET_WIDTH, y, BRACKET_WIDTH, height ] ), ox, oy, value: "[" } );
	draw.authoredText( frame, {
		node: at( [ x + manager.count * width, y, BRACKET_WIDTH, height ] ),
		ox,
		oy,
		value: "]"
	} );
	for ( let i = 0; i < manager.count; i++ ) {
		drawPageNumber( frame, draw, {
			view,
			node: at( [ x + i * width, y, width, height ] ),
			number: manager.first + i
		} );
	}
	if ( manager.previous >= 0 ) {
		const arrow = authoredControl( layout, PREVIOUS_ID ), left = manager.left - arrow.size[0];
		const node: AuthoredControl = { ...arrow, rect: [ left, y, 0, 0 ] };
		draw.authoredButton( frame, { node, ox, oy, id: prefix + manager.previous, label: "" } );
	}
	if ( manager.next < manager.pages ) {
		const node: AuthoredControl = { ...authoredControl( layout, NEXT_ID ), rect: [ manager.right, y, 0, 0 ] };
		draw.authoredButton( frame, { node, ox, oy, id: prefix + manager.next, label: "" } );
	}
}
