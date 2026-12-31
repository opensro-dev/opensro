/*
===========================================================================

job-alias-window.ts - draws the job alias window and words its question

CIFJobAlias (ginterface GDR_JOB_ALIAS, resinfo ifjobalias.txt) as
CIFJobAlias_OpenForMode (645E90) dresses it: the create or modify title and
size, the AliasModify cost row only to modify, Check until the name is
checked and OK only after (646110, 646340). job-hud.ts owns the name typed
and what the server said of it.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { JOB_ALIAS_MAX_LENGTH } from "@/engine/foundation/gameplay/job-guild";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { fillMarkup, groupedNumber } from "@/engine/foundation/ui/guide-content";
import type { AuthoredWindowPaint, UiAuthoredFrame } from "../frame/frame-contract";

const PANEL = "Job alias";
// Modify grows the window to 297 x 180 and its background tile to 265 x 124
// for the AliasModify cost row; create keeps the authored 297 x 165 and
// 265 x 109.
const MODIFY_HEIGHT = 180, MODIFY_GROUND_HEIGHT = 124;
// ifjobalias.txt's control ids.
const GROUND_ID = 5, EDIT_ID = 13, CHECK_ID = 20, OK_ID = 30, CANCEL_ID = 31, COST_ID = 43;
const MODIFY_ROW = [ 40, 41, 42, COST_ID ];
const DRAWN_HERE = [ EDIT_ID, CHECK_ID, OK_ID, CANCEL_ID, COST_ID ];
// CIFJobAlias_OpenSubmitConfirm (646470): changing an alias costs the
// character's level (player +0x820) times this much gold.
const GOLD_PER_LEVEL = 50000;

/*
================
JobAlias

What job-hud.ts says of the window: checked is the name the server called
free, empty until then.
================
*/
interface JobAlias {
	readonly modify: boolean;
	readonly text: string;
	readonly checked: string;
}

/*
================
JobAliasView

edit draws the field being typed in. modal while windows cannot be moved.
================
*/
export interface JobAliasView {
	readonly alias: JobAlias;
	readonly level: number;
	readonly modal: boolean;
	readonly edit: (
		spec: { node: AuthoredControl; ox: number; oy: number; id: string; value: string; maxLength: number; }
	) => void;
}

/*
================
aliasCost
================
*/
function aliasCost( level: number ) {
	return groupedNumber( level * GOLD_PER_LEVEL );
}

/*
================
aliasPage

The window's controls in this mode. 645E90 creates the AliasModify section
after the window's own, so its frame, tile and label paint over the grown
background tile; the hud copy carries no section order.
================
*/
function aliasPage( authored: AuthoredLayout, modify: boolean ): AuthoredLayout {
	const page: Record<string, AuthoredControl> = {};
	for ( const [key, node] of Object.entries( authored ) ) {
		const added = MODIFY_ROW.includes( node.id ), [x, y, width, height] = node.rect;
		if ( added && !modify ) continue;
		const rect: UiRect = [ x, y, width, node.id === GROUND_ID && modify ? MODIFY_GROUND_HEIGHT : height ];
		page[key] = { ...node, rect, creationSection: added ? 1 : 0 };
	}
	return page;
}

/*
================
drawJobAlias
================
*/
export function drawJobAlias( frame: UiAuthoredFrame, draw: AuthoredWindowPaint, view: JobAliasView ) {
	const authored = frame.hud?.windows.ifjobalias, root = frame.hud?.root.GDR_JOB_ALIAS;
	if ( !authored || !root ) return;
	const { alias, level, edit } = view, { modify, checked } = alias, [left, top, width] = root.rect;
	const height = modify ? MODIFY_HEIGHT : root.rect[3], page = aliasPage( authored, modify );
	const nodes = new Map( Object.values( page ).map( node => [ node.id, node ] ) ), mark = draw.beginWindow( frame );
	const initial: UiRect = [
		Math.max( 0, (frame.w - width) / 2 ),
		Math.max( 0, (frame.h - height) / 2 ),
		width,
		height
	];
	const [px, py] = draw.windowOrigin( frame, { name: PANEL, initial } );
	const caption = frame.copy( modify ? "UIIT_PAG_ALIAS_MODIFY" : "UIIT_PAG_ALIAS_CREATE" );
	const box = { ...root, rect: [ left, top, width, height ] as UiRect };
	draw.nativeFrame( frame, { node: box, px, py, caption, closeId: "job-alias-close" } );
	draw.nativePage( frame, { layout: page, px, py, exclude: DRAWN_HERE } );
	const name = nodes.get( EDIT_ID ), cost = nodes.get( COST_ID );
	if ( name ) {
		edit( {
			node: name,
			ox: px,
			oy: py,
			id: "job-alias-text",
			value: alias.text,
			maxLength: JOB_ALIAS_MAX_LENGTH
		} );
	}
	if ( cost ) draw.authoredText( frame, { node: cost, ox: px, oy: py, value: aliasCost( level ) } );
	const buttons = [
		[ CHECK_ID, "job-alias-check", !!checked ],
		[ OK_ID, "job-alias-ok", !checked ],
		[ CANCEL_ID, "job-alias-cancel", false ]
	] as const;
	for ( const [nodeId, id, disabled] of buttons ) {
		const node = nodes.get( nodeId );
		if ( !node ) continue;
		draw.authoredLabeledButton( frame, { node, ox: px, oy: py, id, caption: frame.copy( node.text ), disabled } );
	}
	// Inferred: the talk holds input while the window is open (ui.ts's event
	// handler), so the world behind it takes no click.
	if ( view.modal ) frame.blocks.push( frame.full );
	draw.endWindow( frame, mark, "service:" + PANEL );
}

/*
================
jobAliasQuestion

OK's question before the checked name is taken (646470): the character's own
name and the new one to create, the old name, the new one and the cost to
modify.
================
*/
export function jobAliasQuestion(
	copy: ( key: string ) => string,
	{ alias, level, current, character }: {
		readonly alias: JobAlias;
		readonly level: number;
		readonly current: string;
		readonly character: string;
	}
) {
	const message = copy( alias.modify ? "UIIT_STT_ALIAS_MODIFY_WINDOW" : "UIIT_STT_ALIAS_CREATE_WINDOW" );
	return fillMarkup(
		message,
		alias.modify ? [ current, alias.checked, aliasCost( level ) ] : [ character, alias.checked ]
	);
}
