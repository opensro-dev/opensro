/*
===========================================================================

later-title.ts - the v1.696 title screens over the retail title (#5118)

Port-only, not native: behind the v1.696 interface option, the login,
server list and character select take the later layouts, and the select
screen draws the later lobby panel (CNIFLobbyCharInfo). title.ts asks this
module which set to use, where the login and server boxes go, and hands it
its draw calls for the lobby panel.

===========================================================================
*/
import { resLayoutImagePath } from "@/engine/foundation/ui/res-layout";
import type { UiRect } from "@/engine/contracts/ui";
import type { FrontendSnapshot } from "@/engine/contracts/frontend";
import type { CharacterRecord } from "@/engine/contracts/session";
import type { TitleLater, TitleNode } from "./internal/title-contract";

// The part of the title data the later set replaces.
interface TitleData {
	nodes: TitleLater["nodes"];
	dockNodes: TitleLater["dockNodes"];
	dockSections: TitleLater["dockSections"];
	text: TitleLater["text"];
	later?: TitleLater;
}

// The port's inferred right margin and vertical offset for the later lobby panel.
const LOBBY_INFO_RIGHT_MARGIN = 43, LOBBY_INFO_TOP_OFFSET = 41;
// niflobbycharinfo.2dt: name 1, Level 2/3, ST 4/5, EXP 6/7, SP 8/9
// (UIIT_STT_LOGIN_CHARACTER_STATE_1), and text box 10 (its sample text is a
// region name). The lobby's character records carry neither stat points (ST)
// nor a location, so 4/5 and 10 are not drawn.
const LOBBY_INFO_TEXT_KEYS = [ "1", "2", "3", "6", "7", "8", "9" ] as const;
// The SP value's authored 50-unit box overflows the frame for a long skill
// point count; inferred: it runs to the frame's inner edge instead.
const LOBBY_INFO_WIDE_VALUE = "9", LOBBY_INFO_INNER_RIGHT = 272;
// info_europe.ddj rows of the location box that text box 10 fills: left out
// with it, the rows below move up (rows 103 and 149 match, no seam).
const LOBBY_INFO_BOX_TOP = 104, LOBBY_INFO_BOX_BOTTOM = 150;
// Controls with no port feature.
export const LATER_HIDDEN = new Set( [
	"GDR_EDIT_MAIL",
	"GDR_BTN_CHANNEL_JOYMAX",
	"GDR_BTN_CHANNEL_TWO",
	"GDR_STA_CHANNEL_TITLE",
	"GDR_STA_LOCATED",
	"GDR_STA_COUNTRY",
	"GDR_STA_SIGNALLIGHT",
	"GDR_BTN_JOB",
	"GDR_STA_LASTLOGIN"
] );
// The retail login box: its size and its offset below the screen centre.
const RETAIL_LOGIN_WIDTH = 288, RETAIL_LOGIN_HEIGHT = 140, LOGIN_TOP_OFFSET = 6;
// The later box art (login_window_2016_id.ddj) has a third input row, between
// PW and Server, that no port feature fills (GDR_STATIC4 carries no text): the
// art rows it spans, one input pitch, are left out and the rows below move up.
// Rows 78-111 repeat 28 rows lower, so the two parts meet without a seam.
const LOGIN_UNUSED_ROW_TOP = 86, LOGIN_ROW_PITCH = 28;
// The retail server list: its size and its offset above the screen centre.
const RETAIL_SERVER_WIDTH = 240, RETAIL_SERVER_HEIGHT = 340, SERVER_TOP_OFFSET = 175;
// The character create phases keep the retail layout.
const RETAIL_PHASES: readonly FrontendSnapshot["phase"][] = [
	"create-arrival",
	"create",
	"create-return",
	"race-zoom",
	"loading-race",
	"loading-create",
	"customize",
	"create-exit"
];

/*
================
laterTitle

The later set to draw this frame: only when the option is on, the set has
fully loaded and the phase is not a character create phase.
================
*/
export function laterTitle(
	enabled: boolean,
	phase: FrontendSnapshot["phase"],
	data: TitleData | null
): TitleLater | undefined {
	return enabled && !RETAIL_PHASES.includes( phase ) ? data?.later : undefined;
}

/*
================
titleText

A title string: the later table's first while the option is on, then the
retail table's.
================
*/
export function titleText( enabled: boolean, data: TitleData | null, key: string ): string | undefined {
	return (enabled ? data?.later?.text[key] : undefined) ?? data?.text[key];
}

/*
================
laterTitleData

The title data with the later layouts and text in place of the retail ones.
================
*/
export function laterTitleData<T extends TitleData>( data: T | null, later: TitleLater | undefined ): T | null {
	return data && later ?
		{
			...data,
			nodes: later.nodes,
			dockNodes: later.dockNodes,
			dockSections: later.dockSections,
			text: later.text
		} :
		data;
}

/*
================
drawLaterCharacterInfo

CNIFLobbyCharInfo is loaded at 0xea17c0. Placement is inferred: the later
client's placement has not been traced.
================
*/
export function drawLaterCharacterInfo(
	draw: {
		image( path: string, rect: UiRect, alpha: number, uv: UiRect ): void;
		text( value: string, rect: UiRect ): void;
		data: { text: Record<string, string>; };
		later: TitleLater;
		w: number;
		top: number;
	},
	character: CharacterRecord
) {
	const { later } = draw,
		records = later.charInfo.controls,
		root = records.find( node => node.key === String( later.charInfo.root ) );
	if ( !root ) return;
	const x = draw.w - LOBBY_INFO_RIGHT_MARGIN - root.rect[2],
		y = draw.top + LOBBY_INFO_TOP_OFFSET,
		values: Record<string, string> = {
			"1": character.name,
			"3": String( character.level ),
			"7": character.experiencePercent === undefined ? "—" : character.experiencePercent.toFixed( 2 ) + "%",
			"9": String( character.skillPoints ?? 0 )
		};
	const path = resLayoutImagePath( root.texture, later.images ), w = root.rect[2], h = root.rect[3];
	draw.image( path, [ x, y, w, LOBBY_INFO_BOX_TOP ], 1, [ 0, 0, 1, LOBBY_INFO_BOX_TOP / h ] );
	draw.image( path, [ x, y + LOBBY_INFO_BOX_TOP, w, h - LOBBY_INFO_BOX_BOTTOM ], 1, [
		0,
		LOBBY_INFO_BOX_BOTTOM / h,
		1,
		(h - LOBBY_INFO_BOX_BOTTOM) / h
	] );
	for ( const node of records ) {
		if ( !LOBBY_INFO_TEXT_KEYS.some( key => key === node.key ) ) continue;
		const r = node.rect,
			left = r[0] - root.rect[0],
			width = node.key === LOBBY_INFO_WIDE_VALUE ? LOBBY_INFO_INNER_RIGHT - left : r[2];
		draw.text( values[node.key] ?? draw.data.text[node.textKey] ?? "", [
			x + left,
			y + r[1] - root.rect[1],
			width,
			r[3]
		] );
	}
}

/*
================
loginBox

The login box, centred under the screen centre. The later box takes its
authored size; the retail box keeps the title's size.
================
*/
export function loginBox( later: TitleLater | undefined, node: TitleNode, cx: number, cy: number ): UiRect {
	const width = later ? node.rect.width : RETAIL_LOGIN_WIDTH,
		height = later ? node.rect.height - LOGIN_ROW_PITCH : RETAIL_LOGIN_HEIGHT;
	return [ cx - width / 2, cy + LOGIN_TOP_OFFSET, width, height ];
}

/*
================
loginArt

The login box art as { rect, uv } parts: the whole image for the retail
box; for the later box, the image above the unused row and the image
below it, joined (uv is [u, v, width, height]).
================
*/
export function loginArt(
	later: TitleLater | undefined,
	box: UiRect
): readonly { readonly rect: UiRect; readonly uv: UiRect; }[] {
	if ( !later ) return [ { rect: box, uv: [ 0, 0, 1, 1 ] } ];
	const full = box[3] + LOGIN_ROW_PITCH, below = LOGIN_UNUSED_ROW_TOP + LOGIN_ROW_PITCH;
	return [ {
		rect: [ box[0], box[1], box[2], LOGIN_UNUSED_ROW_TOP ],
		uv: [ 0, 0, 1, LOGIN_UNUSED_ROW_TOP / full ]
	}, {
		rect: [ box[0], box[1] + LOGIN_UNUSED_ROW_TOP, box[2], full - below ],
		uv: [ 0, below / full, 1, (full - below) / full ]
	} ];
}

/*
================
loginRow

A login control's screen rect: in the later box, a control below the
unused row moves up with the art beneath it.
================
*/
export function loginRow( later: TitleLater | undefined, node: TitleNode, rect: UiRect ): UiRect {
	if ( !later || node.rect.y < LOGIN_UNUSED_ROW_TOP ) return rect;
	return [ rect[0], rect[1] - LOGIN_ROW_PITCH, rect[2], rect[3] ];
}

/*
================
serverBox

The server list box, centred on the screen. The later box takes its
authored size; the retail box keeps the title's size.
================
*/
export function serverBox( later: TitleLater | undefined, node: TitleNode, cx: number, cy: number ): UiRect {
	const width = later ? node.rect.width : RETAIL_SERVER_WIDTH,
		height = later ? node.rect.height : RETAIL_SERVER_HEIGHT;
	return [ Math.max( 0, cx - width / 2 ), Math.max( 0, cy - SERVER_TOP_OFFSET ), width, height ];
}

/*
================
serverButtonShift

How far the accept and cancel buttons move right under a wider server box.
Centring them under the later box is inferred; the retail box gives zero.
================
*/
export function serverButtonShift( box: UiRect ): number {
	return (box[2] - RETAIL_SERVER_WIDTH) / 2;
}
