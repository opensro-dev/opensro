/*
===========================================================================

academy-honor-window.ts - draws the Academy's Honor Ranking window

CIFApprenticeShipHonorRanking (6E8C10; ginterface
GDR_APPRENTICESHIP_HONOR_RANK, resinfo ifapprenticeshiphonorranking.txt): the
column heads, ten CIFApprenticeShipHonorSlot rows (6E91D0, resinfo
ifapprenticeshiphonorslot.txt), Confirm and the page spin control.
academy-hud.ts owns the page and formats the rows; ui.ts takes the clicks.

===========================================================================
*/
import { nativeImage, nativeImageFile } from "@/engine/foundation/assets/native-image-path";
import { authoredRect, type AuthoredControl, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { barChrome, barParts } from "@/engine/foundation/ui/bar";
import type { UiRect } from "@/engine/contracts/ui";
import type { AuthoredArtPaint, UiAuthoredFrame } from "../frame/frame-contract";

// The authored controls: Confirm, the spin control and the first of the ten
// row holders (30 to 39, 0x1E..0x27).
const CONFIRM_NODE = 3, SPIN_NODE = 4, FIRST_ROW_NODE = 30;
// The controls drawn below with live values, left out of the page's chrome.
const LIVE_CONTROLS = [ CONFIRM_NODE, SPIN_NODE, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39 ] as const;
// 6E8C10 creates RankingListBtn and leaves it shown: the five column heads
// (CIFButton ids 20-24: Rank, Class, Guardian, Graduation, Level, on the
// gil_subj_button plates) beside the Guild bar (25). No handler of the window
// reads them, so they draw as plates with their captions and take no input.
const HEAD_NODES = [ 20, 21, 22, 23, 24 ] as const;
// A row's authored cells.
const BADGE_CELL = 2, ROW_CELLS = [ 1, BADGE_CELL, 3, 4, 5, 6 ] as const;
const ROOT = "Media/";

/*
================
AcademyHonorPaint

The frame primitives ui.ts lends this window.
================
*/
export interface AcademyHonorPaint extends AuthoredArtPaint {
	nativeSpin(
		frame: UiAuthoredFrame,
		spec: {
			node: AuthoredControl;
			px: number;
			py: number;
			previous: string;
			next: string;
			page: number;
			pages: number;
		}
	): void;
}

/*
================
AcademyHonorRowText

One filled row as academy-hud.ts formats it; badgePath is empty without a
class badge.
================
*/
interface AcademyHonorRowText {
	readonly rankingText: string;
	readonly badgePath: string;
	readonly nameText: string;
	readonly levelText: string;
	readonly graduatesText: string;
	readonly guildText: string;
}

/*
================
AcademyHonorView

One frame of the window. panel names its placement, rows holds the page's
ten slots (null where empty), and headText is a column head's caption for
its control id and native text.
================
*/
interface AcademyHonorView {
	readonly panel: string;
	readonly rows: readonly (AcademyHonorRowText | null)[];
	readonly page: number;
	readonly pages: number;
	readonly headText: ( id: number, nativeText: string ) => string;
}

/*
================
cellTexts

A row's texts by cell id; the badge cell draws a picture instead.
================
*/
function cellTexts( row: AcademyHonorRowText ): ReadonlyMap<number, string> {
	return new Map( [
		[ 1, row.rankingText ],
		[ 3, row.nameText ],
		[ 4, row.levelText ],
		[ 5, row.graduatesText ],
		[ 6, row.guildText ]
	] );
}

/*
================
drawRow

CIFApprenticeShipHonorSlot (6E91D0) derives from CIFBarWnd (its base 6F5990
sets the CIFBarWnd vtable), so every one of the ten slots 6E8C10 creates
draws its com_bar01_ bar, filled or not.
================
*/
function drawRow(
	frame: UiAuthoredFrame,
	draw: AcademyHonorPaint,
	slot: { holder: AuthoredControl; layout: AuthoredLayout; ox: number; oy: number; row: AcademyHonorRowText | null; }
) {
	const r = authoredRect( slot.holder, slot.ox, slot.oy ), [ox, oy] = r, row = slot.row;
	const parts = barParts().map( part => nativeImageFile( slot.holder.texture + part ) );
	const bar = barChrome( r, parts, frame.resources.size, frame.full );
	frame.paths.push( ...bar.paths );
	frame.quads.push( ...bar.quads );
	draw.nativePage( frame, { layout: slot.layout, px: ox, py: oy, exclude: ROW_CELLS } );
	if ( !row ) return;
	const texts = cellTexts( row );
	for ( const node of Object.values( slot.layout ) ) {
		const value = texts.get( node.id );
		if ( value !== undefined ) draw.authoredText( frame, { node, ox, oy, value } );
		else if ( node.id === BADGE_CELL && row.badgePath ) {
			draw.authoredImage( frame, { node, ox, oy, path: nativeImage( ROOT + row.badgePath ) } );
		}
	}
}

/*
================
drawAcademyHonorWindow
================
*/
export function drawAcademyHonorWindow( frame: UiAuthoredFrame, draw: AcademyHonorPaint, view: AcademyHonorView ) {
	const layout = frame.hud?.windows.ifapprenticeshiphonorranking,
		rowLayout = frame.hud?.windows.ifapprenticeshiphonorslot;
	const root = frame.hud?.root.GDR_APPRENTICESHIP_HONOR_RANK;
	if ( !layout || !rowLayout || !root ) return;
	const [, , width, height] = root.rect, nodes = Object.values( layout );
	const byId = ( id: number ) => nodes.find( node => node.id === id );
	const initial: UiRect = [
		Math.max( 0, (frame.w - width) / 2 ),
		Math.max( 0, (frame.h - height) / 2 ),
		width,
		height
	];
	const mark = draw.beginWindow( frame );
	const [ox, oy] = draw.windowOrigin( frame, { name: view.panel, initial } );

	const title = frame.copy( root.text );
	draw.nativeFrame( frame, { node: root, px: ox, py: oy, caption: title, closeId: "academy-honor-close" } );
	draw.nativePage( frame, { layout, px: ox, py: oy, exclude: LIVE_CONTROLS } );
	for ( const id of HEAD_NODES ) {
		const node = byId( id );
		if ( !node ) continue;
		draw.authoredImage( frame, { node, ox, oy } );
		draw.authoredText( frame, { node, ox, oy, value: view.headText( id, frame.copy( node.text ) ) } );
	}
	const confirm = byId( CONFIRM_NODE ), spin = byId( SPIN_NODE );
	if ( confirm ) {
		const caption = frame.copy( confirm.text );
		draw.authoredLabeledButton( frame, { node: confirm, ox, oy, id: "academy-honor-confirm", caption } );
	}
	for ( const [index, row] of view.rows.entries() ) {
		const holder = byId( FIRST_ROW_NODE + index );
		if ( holder ) drawRow( frame, draw, { holder, layout: rowLayout, ox, oy, row } );
	}
	if ( spin ) {
		draw.nativeSpin( frame, {
			node: spin,
			px: ox,
			py: oy,
			previous: "academy-honor-prev",
			next: "academy-honor-next",
			page: view.page,
			pages: view.pages
		} );
	}
	draw.endWindow( frame, mark, "service:" + view.panel );
}
