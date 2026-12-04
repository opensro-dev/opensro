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

// The later lobby panel's place, measured on the original client
// (org_ss/char_select.png): 38 pixels from the left edge, 4 below the top
// band, drawn at its authored size.
const LOBBY_INFO_LEFT = 38, LOBBY_INFO_TOP_OFFSET = 4;
// niflobbycharinfo.2dt: name 1, Level 2/3, ST 4/5 (UIO_CHARINFO_STT_SP reads
// "ST", the unspent stat points), EXP 6/7, SP 8/9
// (UIIT_STT_LOGIN_CHARACTER_STATE_1 reads "SP") and text box 10, the town.
const LOBBY_INFO_VALUES = { name: "1", level: "3", stat: "5", exp: "7", skill: "9", town: "10" } as const;
// A control flag of the name and the town: their text is centred, as the
// original draws them; the other statics are left aligned.
const LOBBY_INFO_CENTRED = 0x100;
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
// The art's ID box is shorter than the PW box below it; the owner asked
// for one width (2026-12-04): the ID row takes the PW row's art, one
// pitch lower, and the ID edit takes the PW edit's width.
const LOGIN_ID_ROW_TOP = 28;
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

CNIFLobbyCharInfo is loaded at 0xea17c0. Its place on the screen is
measured on the original client; every control is drawn as authored.
================
*/
export function drawLaterCharacterInfo(
	draw: {
		image( path: string, rect: UiRect, alpha: number, uv: UiRect ): void;
		text( value: string, rect: UiRect, alpha: number, hAlign: number ): void;
		data: { text: Record<string, string>; };
		later: TitleLater;
		top: number;
	},
	character: CharacterRecord
) {
	const { later } = draw,
		records = later.charInfo.controls,
		root = records.find( node => node.key === String( later.charInfo.root ) );
	if ( !root ) return;
	const x = LOBBY_INFO_LEFT, y = draw.top + LOBBY_INFO_TOP_OFFSET;
	const values: Record<string, string> = {
		[LOBBY_INFO_VALUES.name]: character.name,
		[LOBBY_INFO_VALUES.level]: String( character.level ),
		[LOBBY_INFO_VALUES.stat]: String( character.statPoints ?? 0 ),
		[LOBBY_INFO_VALUES.exp]: character.experiencePercent === undefined ?
			"—" :
			character.experiencePercent.toFixed( 2 ) + "%",
		[LOBBY_INFO_VALUES.skill]: String( character.skillPoints ?? 0 ),
		[LOBBY_INFO_VALUES.town]: character.regionId === undefined ?
			"" :
			later.zones[String( character.regionId )] ?? ""
	};
	draw.image( resLayoutImagePath( root.texture, later.images ), [ x, y, root.rect[2], root.rect[3] ], 1, [
		0,
		0,
		1,
		1
	] );
	for ( const node of records ) {
		if ( node === root ) continue;
		const r = node.rect;
		draw.text(
			values[node.key] ?? draw.data.text[node.textKey] ?? "",
			[ x + r[0] - root.rect[0], y + r[1] - root.rect[1], r[2], r[3] ],
			1,
			node.flags & LOBBY_INFO_CENTRED ? 1 : 0
		);
	}
}

/*
================
lobbyBounds

The bounds the lobby's character panel fits into. The later panel sits 4
pixels under the band, inside the retail playfield's 8-pixel inset, so it
fits the scene between the bands instead.
================
*/
export function lobbyBounds(
	later: TitleLater | undefined,
	playfield: UiRect,
	w: number,
	top: number,
	bottom: number
): UiRect {
	return later ? [ 0, top, w, Math.max( 1, bottom - top ) ] : playfield;
}

/*
================
drawLoginArt

Draws the login box art through the title's image call (loginArt's parts).
================
*/
export function drawLoginArt(
	later: TitleLater | undefined,
	node: TitleNode,
	box: UiRect,
	alpha: number,
	image: ( path: string, rect: UiRect, alpha: number, uv: UiRect ) => void
) {
	if ( !node.ddj ) return;
	for ( const part of loginArt( later, box ) ) image( node.ddj.publicPath, part.rect, alpha, part.uv );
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

The login box art as { rect, uv } parts (uv is [u, v, width, height]):
the whole image for the retail box; for the later box, the rows above
the ID row, the PW row's art in the ID row's place, the rows down to
the unused row and the rows below it, joined.
================
*/
export function loginArt(
	later: TitleLater | undefined,
	box: UiRect
): readonly { readonly rect: UiRect; readonly uv: UiRect; }[] {
	if ( !later ) return [ { rect: box, uv: [ 0, 0, 1, 1 ] } ];
	const full = box[3] + LOGIN_ROW_PITCH, below = LOGIN_UNUSED_ROW_TOP + LOGIN_ROW_PITCH;
	const passRow = LOGIN_ID_ROW_TOP + LOGIN_ROW_PITCH;
	// [ box row, art row, rows ]
	const spans: readonly (readonly [number, number, number])[] = [
		[ 0, 0, LOGIN_ID_ROW_TOP ],
		[ LOGIN_ID_ROW_TOP, passRow, LOGIN_ROW_PITCH ],
		[ passRow, passRow, LOGIN_UNUSED_ROW_TOP - passRow ],
		[ LOGIN_UNUSED_ROW_TOP, below, full - below ]
	];
	return spans.map( ( [at, from, rows] ) => ({
		rect: [ box[0], box[1] + at, box[2], rows ],
		uv: [ 0, from / full, 1, rows / full ]
	}) );
}

/*
================
loginRow

A login control's screen rect: in the later box, a control below the
unused row moves up with the art beneath it, and the ID edit takes the
PW edit's width.
================
*/
export function loginRow(
	later: TitleLater | undefined,
	nodes: Record<string, TitleNode>,
	name: string,
	rect: UiRect
): UiRect {
	if ( !later ) return rect;
	const width = name === "GDR_EDIT_ID" ? nodes.GDR_EDIT_PASS?.rect.width ?? rect[2] : rect[2];
	const shift = nodes[name]!.rect.y < LOGIN_UNUSED_ROW_TOP ? 0 : LOGIN_ROW_PITCH;
	return [ rect[0], rect[1] - shift, width, rect[3] ];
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
