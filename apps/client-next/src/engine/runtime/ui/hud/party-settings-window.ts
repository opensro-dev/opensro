/*
===========================================================================

party-settings-window.ts - draws the party settings box

CIFSetPartyMode (resinfo ifsetpartymode.txt) in a message frame: how a new
party shares experience and items, and whether any member may invite.
party-settings-hud.ts owns the draft it shows.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { type AuthoredControl, type AuthoredLayout, authoredPaintOrder } from "@/engine/foundation/ui/authored-layout";
import { frameRing, nativeFrameParts } from "@/engine/foundation/ui/frame-ring";
import { EXP_SHARE, ITEM_SHARE, JOIN_ANYONE } from "@/engine/foundation/ui/party-options";
import { MESSAGE_FRAME } from "@/engine/foundation/ui/party-proposal";
import type { AuthoredControlPaint, TickBox, UiAuthoredFrame } from "../frame/frame-contract";
import { SETTING_ROW_SHARE } from "./party-settings-hud";

const WIDTH = 300;
const HEIGHT = 200;
const CAPTION: UiRect = [ 10, 11, 279, 12 ];

// Control ids of ifsetpartymode.txt.
const EXP_ROWS = 13;
const ITEM_ROWS = 14;
const INVITE_TEXT = 18;
const CONFIRM = 20;
// The invite line's text, level with its box.
const INVITE_TEXT_RECT: UiRect = [ 12, 132, 246, 17 ];

const SHARE_ROWS = [ 0, 1 ] as const;
const ROW_PITCH = 22;
const BOX = 16;
// A labelled line: the box and the 100 wide caption band 20 pixels to its
// right (the shared tick box's 4 pixel gap).
const LINE_WIDTH = 120;

/*
================
PartySettingsPaint
================
*/
export interface PartySettingsPaint extends AuthoredControlPaint {
	tickBox( frame: UiAuthoredFrame, line: TickBox ): void;
}

/*
================
PartySettingsView
================
*/
export interface PartySettingsView {
	readonly layout: AuthoredLayout;
	readonly draft: number;
}

/*
================
drawFrame
================
*/
function drawFrame( frame: UiAuthoredFrame, r: UiRect ) {
	const parts = nativeFrameParts( MESSAGE_FRAME ), { full, white } = frame;
	const caption: UiRect = [ r[0] + CAPTION[0], r[1] + CAPTION[1], CAPTION[2], CAPTION[3] ];
	frame.blocks.push( r );
	frame.paths.push( ...parts );
	frame.quads.push(
		...frameRing( r, parts, parts.map( frame.resources.size ), full ),
		...frame.text.quads( frame.copy( "UIIT_STT_CONFIRM_BOX" ), caption, full, white, { hAlign: 1, vAlign: 0 } )
	);
}

/*
================
drawShareRows

One group's two lines, of which one is lit.
================
*/
function drawShareRows(
	frame: UiAuthoredFrame,
	draw: PartySettingsPaint,
	{ node, bit, ox, oy, draft }: { node: AuthoredControl; bit: number; ox: number; oy: number; draft: number; }
) {
	const text = "UIIT_STT_PARTY_" + (bit === EXP_SHARE ? "EXP" : "ITEM");
	for ( const row of SHARE_ROWS ) {
		const share = row === SETTING_ROW_SHARE, caption = frame.copy( text + (share ? "_SHARE" : "_SELF") );
		draw.tickBox( frame, {
			id: `party-setting:${bit}:${row}`,
			caption,
			label: caption,
			r: [ ox + node.rect[0], oy + node.rect[1] + row * ROW_PITCH, LINE_WIDTH, BOX ],
			selected: !!(draft & bit) === share,
			color: frame.white,
			kind: "radio",
			whole: true
		} );
	}
}

/*
================
drawPartySettingsBox
================
*/
export function drawPartySettingsBox(
	frame: UiAuthoredFrame,
	draw: PartySettingsPaint,
	{ layout, draft }: PartySettingsView
) {
	frame.gameWindows?.child( frame, "party-settings" );
	const ox = Math.max( 0, (frame.w - WIDTH) / 2 ), oy = Math.max( 0, (frame.h - HEIGHT) / 2 );
	drawFrame( frame, [ ox, oy, WIDTH, HEIGHT ] );
	for ( const node of authoredPaintOrder( layout ) ) {
		if ( node.id === INVITE_TEXT ) {
			draw.authoredText( frame, {
				node: { ...node, rect: INVITE_TEXT_RECT },
				ox,
				oy,
				value: frame.copy( node.text )
			} );
			continue;
		}
		draw.authoredChrome( frame, { node, ox, oy } );
		if ( node.type === "CIFButton" ) {
			const id = node.id === CONFIRM ? "party-settings-ok" : "party-settings-cancel";
			draw.authoredLabeledButton( frame, { node, ox, oy, id, caption: frame.copy( node.text ) } );
		}
		if ( node.id === EXP_ROWS ) drawShareRows( frame, draw, { node, bit: EXP_SHARE, ox, oy, draft } );
		if ( node.id === ITEM_ROWS ) drawShareRows( frame, draw, { node, bit: ITEM_SHARE, ox, oy, draft } );
		if ( node.type === "CIFCheckBox" ) {
			draw.tickBox( frame, {
				id: `party-setting:${JOIN_ANYONE}:0`,
				caption: "",
				label: frame.copy( "UIIT_STT_PARTY_INVITATION_ANYONE" ),
				r: [ ox + node.rect[0], oy + node.rect[1], BOX, BOX ],
				selected: !!(draft & JOIN_ANYONE),
				color: frame.white,
				kind: "radio",
				whole: true
			} );
		}
	}
}
