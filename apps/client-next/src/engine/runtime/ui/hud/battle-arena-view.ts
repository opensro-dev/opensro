/*
===========================================================================

battle-arena-view.ts - the Battle Arena windows as draw operations

Port-only, not native to v1.150 (#3910, the shard's SRO_BATTLE_ARENA).
Turns the windows' state (contracts/battle-arena.ts) into a flat list of
draw operations; the renderer (ui.ts) paints them with its ordinary
primitives. The geometry and art are the later client's own: the five
res_ui/arena_*.2dt layouts of the VSRO Media.pk2 (scripts/
import_vsro_res_layouts.py publishes them and the art the window code
names) and the VSRO sro_client.exe window classes:

  - CNIFBattleArenaScoreWnd (arena_game_score.2dt, 585040): no frame,
    side 1's (blue) score in small digits on the left beside
    gil_red_dregon, a ":", then gil_blue_tiger beside side 0's (red)
    score on the right (584F30); at (width - 262, 258) (584EF0). The art
    is named the wrong way round: gil_red_dregon draws a blue dragon
    (the Blue Dragon team) and gil_blue_tiger a red tiger;
  - CNIFBattleArenaRankWnd (arena_game_rank.2dt): gil_list_frame with
    five rows (place, team mark, name, points), at (width - 262, 288)
    (582D2B); team 1 (blue) draws gil_red_dregon, the blue dragon, any
    other gil_blue_tiger, the red tiger (58308B);
  - CNIFBattleArenaResultWnd (arena_game_result.2dt, 5834C0): a msgbox2
    window, 520x267 at (width / 2 - 260, height / 2 - 133), the two team badges, the verdict picture
    (583770), the final scores in large digits, the reward lines;
  - CNIFBattleArenaRuleWnd (arena_rule_select.2dt, 584C60): the rule
    list left, the rule's description right, two buttons;
  - CNIFBattleArenaGuildWnd (arena_guilduser_select.2dt): the guild's
    online members left, the formation right, arrows between.

Rects below are the .2dt records' minus their root's origin. Every
caption is the later client's own text (BATTLE_ARENA_COPY) or a v1.150
control caption.

===========================================================================
*/

import type { UiRect } from "@/engine/contracts/ui";
import { imageFace, nativeImage } from "@/engine/foundation/assets/native-image-path";
import {
	ARENA_GUILD_ROSTER_MAX,
	ARENA_OUTCOME_DRAW,
	ARENA_OUTCOME_WIN,
	ARENA_RULE_FLAG,
	ARENA_RULE_SCORE,
	arenaModeName,
	arenaRuleName
} from "@/engine/foundation/gameplay/battle-arena";
import type { BattleArenaFeed, BattleArenaHudState, BattleArenaPage } from "@/engine/contracts/battle-arena";
import type { GuildMember } from "@/engine/foundation/gameplay/social-roster";
import { textBoxLines } from "@/engine/foundation/ui/text-lines";

type Color = readonly [number, number, number, number];

const ART = "Media/interface/";
const MESSAGE_FRAME = ART + "messagebox/msgbox2_window_";
const BLACK_SQUARE = ART + "ifcommon/com_blacksquare_";
const TILE_B = nativeImage( ART + "ifcommon/bg_tile/com_bg_tile_b.ddj" );
const TILE_E = nativeImage( ART + "ifcommon/bg_tile/com_bg_tile_e.ddj" );
const BUTTON = nativeImage( ART + "ifcommon/com_mid_button02.ddj" );
// The CNIFBarWnd (.2dt type 15) bars: three pieces, _left, _mid and
// _right. The headers are com_bar02_; the list rows com_bar01_, and
// 5844C0 swaps a chosen row to com_bar01select_ (an unchosen one back).
const BAR_HEADER = ART + "ifcommon/com_bar02_";
const BAR_ROW = ART + "ifcommon/com_bar01_";
const BAR_ROW_SELECTED = ART + "ifcommon/com_bar01select_";
// The pieces' own widths: com_bar02_ 12, com_bar01_ and
// com_bar01select_ 4 (their _left and _right are 12x24 and 4x24).
const HEADER_PIECE = 12;
const ROW_PIECE = 4;
const HEADER_END = nativeImage( ART + "guild/gil_shape.ddj" );
const ARROW_RIGHT = nativeImage( ART + "guild/gil_right_arrow.ddj" );
const ARROW_LEFT = nativeImage( ART + "guild/gil_left_arrow.ddj" );
const LIST_FRAME = nativeImage( ART + "guild/gil_list_frame.ddj" );
// The marks by their file names, which are swapped against their art:
// gil_red_dregon is the blue side's dragon, gil_blue_tiger the red side's
// tiger.
const RED_MARK = nativeImage( ART + "guild/gil_red_dregon.ddj" );
const BLUE_MARK = nativeImage( ART + "guild/gil_blue_tiger.ddj" );
const SMALL_DIGIT = ART + "guild/gil_small_count_";
const SMALL_COLON = nativeImage( ART + "guild/gil_small_count.ddj" );
const LARGE_DIGIT = ART + "guild/gil_count_";
const LARGE_COLON = nativeImage( ART + "guild/gil_count.ddj" );
const DRAGON_BADGE = nativeImage( ART + "guild/gil_arena_dragon_team.ddj" );
const TIGER_BADGE = nativeImage( ART + "guild/gil_arena_tiger_team.ddj" );
const VERDICT_WIN = nativeImage( ART + "guild/gil_win.ddj" );
const VERDICT_LOSE = nativeImage( ART + "guild/gil_lose.ddj" );
const VERDICT_DRAW = nativeImage( ART + "guild/gil_draw.ddj" );

const WHITE: Color = [ 1, 1, 1, 1 ];
// arena_guilduser_select.2dt controls 20/21: 0xFFFFDE00.
const CAPTION_YELLOW: Color = [ 1, 222 / 255, 0, 1 ];

// The windows' sizes (the roots' rects).
const RULE_SIZE = [ 492, 298 ] as const;
const ROSTER_SIZE = [ 616, 345 ] as const;
const RESULT_SIZE = [ 520, 267 ] as const;

// The HUD windows' places: (screen width - 262, 258) and (.., 288)
// (584EF0 and 582D2B move them on every resolution change).
export const ARENA_HUD_RIGHT = 262;
export const ARENA_SCORE_TOP = 258;
export const ARENA_RANK_TOP = 288;

// The digit sizes the number controls are given (SetRect 12x24 at
// 5850E4, 21x31 at 58359D).
const SMALL_DIGIT_SIZE = [ 12, 24 ] as const;
const LARGE_DIGIT_SIZE = [ 21, 31 ] as const;

// arena_game_score.2dt below its root (515, 228): control 10 side 1's
// (blue) score, 11 gil_red_dregon (the blue dragon), 12 the ":", 13
// gil_blue_tiger (the red tiger), 14 side 0's (red) score (584F30 writes its first argument to 14's number, its second to
// 10's). The number control's place mode (55CE10's last argument, laid
// out by 55C500): 10's mode 0 puts digit i from the right at x - (i + 1)
// * width, so its number ends at the rect's x; 14's mode 1 puts digit i
// at x + i * width. Both sit at their rects' top.
const SCORE_LEFT_END = 78;
const SCORE_RED_MARK: UiRect = [ 90, 0, 19, 19 ];
const SCORE_COLON: UiRect = [ 119, -2, 12, 24 ];
const SCORE_BLUE_MARK: UiRect = [ 142, 0, 19, 19 ];
const SCORE_RIGHT_START = 174;
const SCORE_DIGIT_TOP = 0;

// arena_game_rank.2dt below its root (515, 223): five rows 26 apart,
// each the place (100), the team mark (101), the name (102) and the
// points (103).
const RANK_SIZE = [ 252, 136 ] as const;
// v1.696 arena_game_rank.2dt record 35, relative to the root.
const V1696_RANK_STRIP: UiRect = [ 0, 145, 252, 32 ];
const RANK_ROWS = 5;
const RANK_ROW_TOP = 5;
const RANK_ROW_PITCH = 26;
const RANK_PLACE: UiRect = [ 5, 6, 14, 15 ];
const RANK_MARK: UiRect = [ 24, 1, 19, 19 ];
const RANK_NAME: UiRect = [ 49, 6, 149, 15 ];
const RANK_POINTS: UiRect = [ 208, 6, 39, 15 ];
// The place static's format (VSRO 0xD8CE7C, "%d.").
const RANK_PLACE_FORMAT = "%d.";

// arena_game_result.2dt below its root: the tiles and the black square
// (2, 3, 4), the badges (10 dragon, 15 tiger), the verdict (20), the
// final scores (40 second, 60 ":", 50 first; 583260 is handed the score
// window's pair reversed) and the reward lines (21 coins, 22 skill exp).
const RESULT_TILE: UiRect = [ 16, 40, 488, 211 ];
const RESULT_LOWER: UiRect = [ 16, 153, 488, 94 ];
const RESULT_DRAGON: UiRect = [ 98, 57, 34, 34 ];
const RESULT_TIGER: UiRect = [ 388, 57, 34, 34 ];
const RESULT_VERDICT: UiRect = [ 173, 54, 181, 40 ];
// Control 40 is a mode-0 number (as the score window's 10): it ends at
// its rect's x; 50 (mode 1) starts at its own.
const RESULT_LEFT_END = 241;
const RESULT_COLON: UiRect = [ 253, 115, 12, 24 ];
const RESULT_RIGHT_START = 274;
const RESULT_DIGIT_TOP = 110;
const RESULT_COINS: UiRect = [ 27, 164, 227, 15 ];
const RESULT_SKILL: UiRect = [ 27, 184, 227, 15 ];

// arena_rule_select.2dt below its root (421, 195).
const RULE_TILE: UiRect = [ 5, 34, 482, 258 ];
const RULE_LIST_BOX: UiRect = [ 17, 50, 188, 188 ];
const RULE_HEADER: UiRect = [ 21, 53, 167, 24 ];
const RULE_HEADER_END: UiRect = [ 188, 53, 16, 24 ];
const RULE_ROW_LEFT = 21;
const RULE_ROW_TOP = 74;
const RULE_ROW_PITCH = 23;
const RULE_ROW_SIZE = [ 167, 24 ] as const;
// Slots 10..16 (583850 maps ids 10-16 to rows 0-6); every slot's bar
// draws, a rule's name sits in its static 29.
const RULE_SLOTS = 7;
// The two vertical scrolls (type-13 controls 6 and 7: x, y, travel),
// beside the rule list and the description. 584B8A sets the list's range
// to the rules past seven, so with seven slots both stand at rest.
const RULE_SCROLLS = [ [ 188, 90, 115 ], [ 453, 67, 137 ] ] as const;
const RULE_ROW_NAME: UiRect = [ 4, 8, 159, 15 ];
const RULE_TEXT_BOX: UiRect = [ 216, 50, 254, 187 ];
const RULE_TEXT_TILE: UiRect = [ 218, 53, 249, 182 ];
const RULE_DESCRIPTION: UiRect = [ 231, 64, 209, 161 ];
const RULE_OK: UiRect = [ 126, 256, 112, 24 ];
const RULE_CANCEL: UiRect = [ 262, 256, 112, 24 ];
// The room a push button's caption keeps from each end of its art.
const BUTTON_CAPTION_PAD = 8;

/*
================
fitButton

A button's record rect, widened about its centre when its caption is
wider than the art leaves room for. The record (control 8, 112x24) is
the VSRO client's, sized for its own font; the later client's
"Registration Completed." measures wider in the port's font and ran
past both ends (PORT INFERENCE: the native caption is drawn inside its
control, so the art grows to hold it rather than the text spilling).
================
*/
export function fitButton( rect: UiRect, captionWidth?: number ): UiRect {
	if ( captionWidth === undefined ) return rect;
	const width = Math.ceil( captionWidth ) + 2 * BUTTON_CAPTION_PAD;
	if ( width <= rect[2] ) return rect;
	return [ rect[0] - Math.ceil( (width - rect[2]) / 2 ), rect[1], width, rect[3] ];
}

// arena_guilduser_select.2dt below its root (303, 153): two lists of
// eight 23-pixel slots, each a level (11) and a name (12) cell.
const ROSTER_TILE: UiRect = [ 5, 33, 606, 306 ];
const ROSTER_BOXES = [ [ 22, 66, 252, 209 ], [ 341, 67, 252, 209 ] ] as const;
const ROSTER_CAPTIONS = [ [ 26, 45, 245, 15 ], [ 345, 47, 245, 15 ] ] as const;
const ROSTER_HEADERS = [ [ 25, 70 ], [ 344, 71 ] ] as const;
const ROSTER_HEADER_LEVEL = 48;
const ROSTER_HEADER_NAME = 184;
const ROSTER_HEADER_HEIGHT = 22;
const ROSTER_SLOT_LEFT = [ 25, 344 ] as const;
// The right list's records sit a pixel lower (200-207 from y 90); both
// lists' cells keep the same text line (controls 100/11 and 200/11 at 96).
const ROSTER_SLOT_TOP = [ 89, 90 ] as const;
const ROSTER_SLOT_PITCH = 23;
const ROSTER_SLOTS = 8;
// Each list's vertical scroll (.2dt type-13 controls 6 and 7, 16 x 136
// below the root): the CIFVerticalScroll pieces the chat's bar draws
// (chat-scrollbar.ts), the up arrow above the thumb's 136-pixel travel
// and the down arrow below it, together the eight rows' height.
const ROSTER_SCROLLS = [ [ 256, 106, 136 ], [ 575, 107, 136 ] ] as const;
// The header bars' right caps above each scroll bar (controls 644, 645).
const ROSTER_HEADER_ENDS = [ [ 257, 70, 16, 23 ], [ 576, 71, 16, 23 ] ] as const;
const SCROLL_PIECE = 16;
const SCROLL_TRACK = nativeImage( ART + "ifcommon/com_scroll_bar.ddj" );
const SCROLL_THUMB = nativeImage( ART + "ifcommon/com_scroll_button.ddj" );
const SCROLL_UP = nativeImage( ART + "chattingwnd/chat_arrow_up.ddj" );
const SCROLL_DOWN = nativeImage( ART + "chattingwnd/chat_arrow_down.ddj" );
const ROSTER_SLOT_SIZE = [ 231, 24 ] as const;
const ROSTER_LEVEL: UiRect = [ 8, 7, 32, 14 ];
const ROSTER_NAME: UiRect = [ 58, 7, 160, 14 ];
const ROSTER_ADD: UiRect = [ 288, 132, 41, 36 ];
const ROSTER_REMOVE: UiRect = [ 286, 183, 41, 36 ];
const ROSTER_OK: UiRect = [ 180, 297, 112, 24 ];
const ROSTER_CANCEL: UiRect = [ 323, 297, 112, 24 ];

// The description's rows (CNIFTextBox 30): the CNIFListCtrl row pitch the
// text box keeps (VSRO 4832AC sets 0x17; nothing on this window changes it).
const RULE_DESCRIPTION_PITCH = 23;
// Control 30's .2dt HAlign and VAlign (record bytes 973 and 974, applied
// by the loader at VSRO 48AE6A) are 1: its rows are centred both ways.
const RULE_DESCRIPTION_ALIGN = 1;
// The window title's rect in the msgbox2 frame (message-box.ts).
const TITLE_LEFT = 10;
const TITLE_TOP = 11;
const TITLE_HEIGHT = 12;

/*
================
BattleArenaOp
================
*/
export type BattleArenaOp =
	| { readonly kind: "tile"; readonly path: string; readonly rect: UiRect; }
	| { readonly kind: "image"; readonly path: string; readonly rect: UiRect; }
	| { readonly kind: "frame"; readonly prefix: string; readonly rect: UiRect; }
	| { readonly kind: "stretch"; readonly prefix: string; readonly rect: UiRect; }
	| { readonly kind: "rect"; readonly rect: UiRect; readonly color: Color; }
	| {
		readonly kind: "text";
		readonly value: string;
		readonly rect: UiRect;
		readonly color: Color;
		readonly hAlign: number;
		readonly vAlign: number;
		// The control's text board: glyphs outside it are cut, as a
		// CNIFStatic/CNIFEdit draws into a board its own size (CNIFTextBoard).
		readonly clip?: UiRect;
	}
	| {
		readonly kind: "button";
		readonly id: string;
		readonly label: string;
		readonly rect: UiRect;
		readonly texture: string;
		readonly color: Color;
		readonly selected: boolean;
	};

/*
================
BattleArenaMember

One guild member the formation may pick.
================
*/
export interface BattleArenaMember {
	readonly id: number;
	readonly name: string;
	readonly level: number;
}

/*
================
BattleArenaViewInput
================
*/
export interface BattleArenaViewInput {
	readonly origin: readonly [number, number];
	readonly state: BattleArenaHudState;
	readonly copy: ( key: string ) => string;
	readonly members: readonly BattleArenaMember[];
	// The completion button's caption width in the HUD's font 0
	// (UIIT_CTL_ARENA_JOIN_WINDOW_COMPLETION); without it the button
	// keeps its record's size.
	readonly completionWidth?: number;
	// A string's width in the HUD's font 0: the description box breaks
	// its rows at its own width with it (textBoxLines).
	readonly measure: ( value: string ) => number;
}

/*
================
battleArenaGuildMembers

The formation's members: every guild member the client holds, offline
ones too, as list rows. The VSRO fill (582B40) copies the guild list's
id, name and level whole and the row draw (580F40) tests no online
state; an offline entrant is dropped at the close instead (the shard
manager's guild CheckAndGo looks each one up among the online users).
================
*/
export function battleArenaGuildMembers(
	guild: { readonly members: readonly Pick<GuildMember, "id" | "name" | "level">[]; } | null | undefined
): BattleArenaMember[] {
	return (guild?.members ?? [])
		.map( member => ({ id: member.id, name: member.name, level: member.level }) );
}

/*
================
battleArenaRosterLists

The formation's two lists: the guild members still out of the entry,
and those in it, each in the guild's order.
================
*/
export function battleArenaRosterLists(
	members: readonly BattleArenaMember[],
	roster: ReadonlySet<number>
): readonly [BattleArenaMember[], BattleArenaMember[]] {
	return [
		members.filter( member => !roster.has( member.id ) ),
		members.filter( member => roster.has( member.id ) )
	];
}

/*
================
battleArenaRosterLastTop

The highest first row a formation list of length rows may scroll to.
================
*/
export function battleArenaRosterLastTop( length: number ): number {
	return Math.max( 0, length - ROSTER_SLOTS );
}

/*
================
battleArenaWindowSize

The panel window's size for a page (the roots' rects); the rule
window's when no page stands.
================
*/
export function battleArenaWindowSize( page: BattleArenaPage | null ): readonly [number, number] {
	if ( page === "roster" ) return ROSTER_SIZE;
	if ( page === "result" ) return RESULT_SIZE;
	return RULE_SIZE;
}

// Where each window opens. The result window is moved to (screen width
// / 2 - 0x104, height / 2 - 0x85) when it opens (5834E9); the rule and
// formation windows' inits (703A4C, 703AC0) move nothing, so they stand
// at their .2dt roots, (421, 195) and (303, 153).
const RESULT_HALF = [ 0x104, 0x85 ] as const;
const RULE_ROOT = [ 421, 195 ] as const;
const ROSTER_ROOT = [ 303, 153 ] as const;

/*
================
battleArenaWindowOrigin

The page's window's top left on a screen of this size.
================
*/
export function battleArenaWindowOrigin(
	page: BattleArenaPage | null,
	screenWidth: number,
	screenHeight: number
): readonly [number, number] {
	if ( page === "result" ) {
		return [ Math.trunc( screenWidth / 2 ) - RESULT_HALF[0], Math.trunc( screenHeight / 2 ) - RESULT_HALF[1] ];
	}
	return page === "roster" ? ROSTER_ROOT : RULE_ROOT;
}

/*
================
formatPair

The client's "%s-%s" / "%d/%d" templates filled in order.
================
*/
export function formatPair( template: string, first: string, second: string ): string {
	return template.replace( /%[sd]/, first ).replace( /%[sd]/, second );
}

/*
================
at

A rect below an origin.
================
*/
function at( ox: number, oy: number, r: UiRect ): UiRect {
	return [ ox + r[0], oy + r[1], r[2], r[3] ];
}

/*
================
digitOps

A number in digit pictures (the prefix's digit files), its left edge at
left, or its right edge there when rightAligned.
================
*/
function digitOps(
	value: number,
	prefix: string,
	size: readonly [number, number],
	edge: readonly [number, number],
	rightAligned: boolean
): BattleArenaOp[] {
	const digits = String( Math.max( 0, Math.trunc( value ) ) );
	const left = rightAligned ? edge[0] - digits.length * size[0] : edge[0];
	return [ ...digits ].map( ( digit, index ) => ({
		kind: "image" as const,
		path: nativeImage( prefix + digit + ".ddj" ),
		rect: [ left + index * size[0], edge[1], size[0], size[1] ] as UiRect
	}) );
}

/*
================
staticImage

A CIFStatic's picture: the texture setter (655680) leaves the control's
rect as the layout gave it, and a static draws its texture over that
whole rect (the native renderer's authoredImage does the same), so the
marks, badges and verdicts fill their controls whatever their own size.
================
*/
function staticImage( path: string, rect: UiRect ): BattleArenaOp {
	return { kind: "image", path, rect };
}

/*
================
battleArenaView

The panel's window for its page: the msgbox2 frame, its title and the
page's controls.
================
*/
export function battleArenaView( input: BattleArenaViewInput ): BattleArenaOp[] {
	const ops: BattleArenaOp[] = [];
	const [ox, oy] = input.origin;
	const { state, copy } = input;
	const [width, height] = battleArenaWindowSize( state.page );

	/*
 ================
 text
 ================
 */
	function text( value: string, rect: UiRect, color: Color = WHITE, hAlign = 0, vAlign = 1 ) {
		ops.push( { kind: "text", value, rect: at( ox, oy, rect ), color, hAlign, vAlign } );
	}

	/*
 ================
 image
 ================
 */
	function image( path: string, rect: UiRect ) {
		ops.push( { kind: "image", path, rect: at( ox, oy, rect ) } );
	}

	/*
 ================
 button

 A com_mid_button02 push button with its caption.
 ================
 */
	function button( id: string, label: string, rect: UiRect, texture = BUTTON ) {
		const r = at( ox, oy, rect );
		ops.push( { kind: "button", id, label, rect: r, texture, color: WHITE, selected: false } );
		if ( label ) ops.push( { kind: "text", value: label, rect: r, color: WHITE, hAlign: 1, vAlign: 1 } );
	}

	/*
 ================
 box

 A com_blacksquare_ CNIFStretch border (the lists' and text boxes'
 frames): six pieces, corners and sides (v1.696 0x5648D0), never the
 eight-piece frame ring, whose mid_* pieces this family does not ship.
 ================
 */
	function box( rect: UiRect ) {
		ops.push( { kind: "stretch", prefix: BLACK_SQUARE, rect: at( ox, oy, rect ) } );
	}

	/*
 ================
 bar

 One CNIFBarWnd: its left and right pieces at their own widths, the
 middle stretched between.
 ================
 */
	function bar( prefix: string, rect: UiRect ) {
		const left = prefix === BAR_HEADER ? HEADER_PIECE : ROW_PIECE, right = left;
		image( nativeImage( prefix + "left.ddj" ), [ rect[0], rect[1], left, rect[3] ] );
		image( nativeImage( prefix + "mid.ddj" ), [ rect[0] + left, rect[1], rect[2] - left - right, rect[3] ] );
		image( nativeImage( prefix + "right.ddj" ), [ rect[0] + rect[2] - right, rect[1], right, rect[3] ] );
	}

	/*
 ================
 window
 ================
 */
	function window( title: string, tile: UiRect ) {
		ops.push( { kind: "tile", path: TILE_B, rect: at( ox, oy, tile ) } );
		ops.push( { kind: "frame", prefix: MESSAGE_FRAME, rect: [ ox, oy, width, height ] } );
		text( title, [ TITLE_LEFT, TITLE_TOP, width - 2 * TITLE_LEFT, TITLE_HEIGHT ], WHITE, 1, 0 );
	}

	/*
 ================
 scroll

 One .2dt vertical scroll (type 13; x, y and the thumb's travel): the
 track, the thumb at the first shown row, and the arrows above and below
 the travel. With ids the arrows are buttons (up, down); without, the
 bar stands at rest.
 ================
 */
	function scroll( bar: readonly [number, number, number], top: number, lastTop: number, ids?: [string, string] ) {
		const { track, thumb, up, down } = verticalScrollPieces( bar, top, lastTop );
		image( SCROLL_TRACK, track );
		image( SCROLL_THUMB, thumb );
		if ( ids ) {
			button( ids[0], "", up, SCROLL_UP );
			button( ids[1], "", down, SCROLL_DOWN );
		} else {
			image( SCROLL_UP, up );
			image( SCROLL_DOWN, down );
		}
	}

	if ( state.page === "roster" ) {
		window( copy( "UIIT_STT_ARENA_CONSTITUTION_WINDOW" ), ROSTER_TILE );
		const [left, right] = battleArenaRosterLists( input.members, state.roster );
		const captions = [
			// The captions' arguments (VSRO 580DD0): the members still
			// outside and the whole guild list, then the entry and its 16.
			formatPair(
				copy( "UIIT_STT_ARENA_CONSTITUTION_WINDOW_GUILDSMAN" ),
				String( left.length ),
				String( left.length + right.length )
			),
			formatPair(
				copy( "UIIT_STT_ARENA_CONSTITUTION_WINDOW_ARENA_ENTRY" ),
				String( state.roster.size ),
				String( ARENA_GUILD_ROSTER_MAX )
			)
		];
		// The header bars' captions are the .2dt records' text keys (4/68
		// and 5/67).
		const nameHeader = copy( "UIIT_STT_ARENA_CONSTITUTION_WINDOW_CHARACTER_NAME" );
		const levelHeader = copy( "UIIT_STT_LEVEL_LV" );
		[ left, right ].forEach( ( list, side ) => {
			box( ROSTER_BOXES[side]! as unknown as UiRect );
			text( captions[side]!, ROSTER_CAPTIONS[side]! as unknown as UiRect, CAPTION_YELLOW );
			const [hx, hy] = ROSTER_HEADERS[side]!;
			bar( BAR_HEADER, [ hx, hy, ROSTER_HEADER_LEVEL, ROSTER_HEADER_HEIGHT ] );
			bar( BAR_HEADER, [ hx + ROSTER_HEADER_LEVEL, hy, ROSTER_HEADER_NAME, ROSTER_HEADER_HEIGHT ] );
			text( levelHeader, [ hx, hy, ROSTER_HEADER_LEVEL, ROSTER_HEADER_HEIGHT ], WHITE, 1 );
			text(
				nameHeader,
				[ hx + ROSTER_HEADER_LEVEL, hy, ROSTER_HEADER_NAME, ROSTER_HEADER_HEIGHT ],
				WHITE,
				1
			);
			const lastTop = battleArenaRosterLastTop( list.length );
			const top = Math.min( state.rosterTop[side] ?? 0, lastTop );
			scroll( ROSTER_SCROLLS[side]!, top, lastTop, [
				"battle-arena-roster-up:" + side,
				"battle-arena-roster-down:" + side
			] );
			image( HEADER_END, ROSTER_HEADER_ENDS[side]! as unknown as UiRect );
			// Every one of the eight row bars stands, filled or not (the
			// .2dt's slot controls 100-107 and 200-207 each carry their
			// com_bar01 bar); a member's level and name fill a bar.
			for ( let index = 0; index < ROSTER_SLOTS; index++ ) {
				const slot: UiRect = [
					ROSTER_SLOT_LEFT[side]!,
					ROSTER_SLOT_TOP[side]! + index * ROSTER_SLOT_PITCH,
					ROSTER_SLOT_SIZE[0],
					ROSTER_SLOT_SIZE[1]
				];
				const textTop = ROSTER_SLOT_TOP[0] + index * ROSTER_SLOT_PITCH;
				const member = list[top + index];
				const picked = member !== undefined && state.picks[side] === member.id;
				bar( picked ? BAR_ROW_SELECTED : BAR_ROW, slot );
				if ( !member ) continue;
				ops.push( {
					kind: "button",
					id: "battle-arena-member:" + member.id,
					label: member.name,
					rect: at( ox, oy, slot ),
					texture: "",
					color: WHITE,
					selected: picked
				} );
				text(
					String( member.level ),
					[ slot[0] + ROSTER_LEVEL[0], textTop + ROSTER_LEVEL[1], ROSTER_LEVEL[2], ROSTER_LEVEL[3] ],
					WHITE,
					1
				);
				// Both cells (11 level, 12 name) are centred (HAlign 1).
				text(
					member.name,
					[ slot[0] + ROSTER_NAME[0], textTop + ROSTER_NAME[1], ROSTER_NAME[2], ROSTER_NAME[3] ],
					WHITE,
					1
				);
			}
		} );
		button( "battle-arena-member-add", "", ROSTER_ADD, ARROW_RIGHT );
		button( "battle-arena-member-remove", "", ROSTER_REMOVE, ARROW_LEFT );
		// Buttons 12 and 13 carry UIIS_CTL_CONFIRM and UIIS_CTL_CANCEL.
		button( "battle-arena-roster-next", copy( "UIIS_CTL_CONFIRM" ), ROSTER_OK );
		button( "battle-arena-close", copy( "UIIS_CTL_CANCEL" ), ROSTER_CANCEL );
		return ops;
	}

	const result = state.feed?.result ?? null;
	if ( state.page === "result" && result ) {
		window( copy( "UIIT_STT_ARENA_RESULT_WINDOW" ), RESULT_TILE );
		ops.push( { kind: "tile", path: TILE_E, rect: at( ox, oy, RESULT_LOWER ) } );
		box( RESULT_LOWER );
		ops.push( staticImage( DRAGON_BADGE, at( ox, oy, RESULT_DRAGON ) ) );
		ops.push( staticImage( TIGER_BADGE, at( ox, oy, RESULT_TIGER ) ) );
		const win = result.outcome === ARENA_OUTCOME_WIN, draw = result.outcome === ARENA_OUTCOME_DRAW;
		ops.push( staticImage( win ? VERDICT_WIN : draw ? VERDICT_DRAW : VERDICT_LOSE, at( ox, oy, RESULT_VERDICT ) ) );
		ops.push(
			...digitOps(
				result.scoreB,
				LARGE_DIGIT,
				LARGE_DIGIT_SIZE,
				[ ox + RESULT_LEFT_END, oy + RESULT_DIGIT_TOP ],
				true
			)
		);
		image( LARGE_COLON, RESULT_COLON );
		ops.push(
			...digitOps(
				result.scoreA,
				LARGE_DIGIT,
				LARGE_DIGIT_SIZE,
				[ ox + RESULT_RIGHT_START, oy + RESULT_DIGIT_TOP ],
				false
			)
		);
		// Statics 21 and 22 are centred (their .2dt HAlign 1).
		text(
			copy( "UIIT_MSG_ARENA_RESULT_WINDOW_HONORMEDAL" ).replace( "%d", String( result.coins ) ),
			RESULT_COINS,
			WHITE,
			1
		);
		text(
			copy( "UIIT_MSG_ARENA_RESULT_WINDOW_SKILLPOINT" ).replace( "%d", String( result.skillExp ) ),
			RESULT_SKILL,
			WHITE,
			1
		);
		return ops;
	}

	// The rule select (CNIFBattleArenaRuleWnd). Every caption is a .2dt
	// record's text key: the root UIIT_STT_ARENA_JOIN_WINDOW, the list's
	// header bar (control 5, a com_bar02_ CNIFBarWnd over the rule list
	// with gil_shape 563 capping it above the scroll bar)
	// UIIT_STT_ARENA_JOIN_WINDOW_RULE, button 8
	// UIIT_CTL_ARENA_JOIN_WINDOW_COMPLETION, button 9 UIIS_CTL_CANCEL. No
	// rule starts chosen (the constructor clears +0x7E8, 583F14) and the
	// description box (CNIFTextBox 30, 583A70) stays empty until a row is
	// clicked (584AB0).
	window( copy( "UIIT_STT_ARENA_JOIN_WINDOW" ), RULE_TILE );
	box( RULE_LIST_BOX );
	bar( BAR_HEADER, RULE_HEADER );
	image( HEADER_END, RULE_HEADER_END );
	text( copy( "UIIT_STT_ARENA_JOIN_WINDOW_RULE" ), RULE_HEADER, WHITE, 1 );
	const labels = new Map<number, string>();
	for ( const rule of state.rules ) labels.set( rule, copy( arenaRuleName( rule ) ) );
	for ( let index = 0; index < RULE_SLOTS; index++ ) {
		const row: UiRect = [
			RULE_ROW_LEFT,
			RULE_ROW_TOP + index * RULE_ROW_PITCH,
			RULE_ROW_SIZE[0],
			RULE_ROW_SIZE[1]
		];
		const rule = state.rules[index];
		const chosen = rule !== undefined && rule === state.rule;
		bar( chosen ? BAR_ROW_SELECTED : BAR_ROW, row );
		if ( rule === undefined ) continue;
		const label = labels.get( rule ) ?? "";
		ops.push( {
			kind: "button",
			id: "battle-arena-rule:" + rule,
			label,
			rect: at( ox, oy, row ),
			texture: "",
			color: WHITE,
			selected: chosen
		} );
		text(
			label,
			[ row[0] + RULE_ROW_NAME[0], row[1] + RULE_ROW_NAME[1], RULE_ROW_NAME[2], RULE_ROW_NAME[3] ],
			WHITE,
			1
		);
	}
	scroll( RULE_SCROLLS[0], 0, 0 );
	box( RULE_TEXT_BOX );
	ops.push( { kind: "tile", path: TILE_E, rect: at( ox, oy, RULE_TEXT_TILE ) } );
	scroll( RULE_SCROLLS[1], 0, 0 );
	if ( state.rule ) {
		// 584C60 pairs each entry with its rule's description.
		const description = copy(
			state.rule === ARENA_RULE_SCORE ?
				"UIIT_MSG_ARENA_JOIN_WINDOW_DESCRIPTION_SCORE" :
				"UIIT_MSG_ARENA_JOIN_WINDOW_DESCRIPTION_FLAG"
		);
		// The box breaks its rows as every CIFTextBox does (text-lines.ts
		// textBoxLines, at the box's 209 pixels). The row draw (VSRO
		// CNIFTextBox render 483460) centres each row across the box
		// (HAlign 1: left + (width - row width) / 2) and within its pitch
		// (VAlign 1: (pitch - text height) / 2), one pitch per row.
		textBoxLines( description, RULE_DESCRIPTION[2], input.measure ).forEach( ( line, index ) => {
			text(
				line,
				[
					RULE_DESCRIPTION[0],
					RULE_DESCRIPTION[1] + index * RULE_DESCRIPTION_PITCH,
					RULE_DESCRIPTION[2],
					RULE_DESCRIPTION_PITCH
				],
				WHITE,
				RULE_DESCRIPTION_ALIGN,
				RULE_DESCRIPTION_ALIGN
			);
		} );
	}
	// Button 8 asks the confirm box (584030); button 9 closes (5838A0).
	const completion = copy( "UIIT_CTL_ARENA_JOIN_WINDOW_COMPLETION" );
	button( "battle-arena-apply", completion, fitButton( RULE_OK, input.completionWidth ) );
	button( "battle-arena-close", copy( "UIIS_CTL_CANCEL" ), RULE_CANCEL );
	return ops;
}

/*
================
battleArenaConfirmLine

The confirm box's question ("Do you want to enter [%s-%s]?", 5840A8),
or null while no confirm stands.
================
*/
export function battleArenaConfirmLine( input: {
	readonly state: BattleArenaHudState;
	readonly copy: ( key: string ) => string;
} ): string | null {
	const { state, copy } = input;
	if ( state.page !== "rule" || !state.confirming || !state.rule ) return null;
	return formatPair(
		copy( "UIIT_MSG_ARENA_JOIN_WINDOW_CONFIRMATION" ),
		copy( arenaModeName( state.mode ) ),
		copy( arenaRuleName( state.rule ) )
	);
}

/*
================
battleArenaHudOps

The score window, and the rank window unless the rule is Flag (4DE5C0),
while an armed match stands; screenWidth places them (584EF0, 582D2B).
================
*/
export function battleArenaHudOps( input: {
	readonly screenWidth: number;
	readonly state: BattleArenaHudState;
	readonly v1696?: boolean;
} ): BattleArenaOp[] {
	const match = input.state.feed?.match;
	if ( !match ) return [];
	const ox = input.screenWidth - ARENA_HUD_RIGHT;
	const ops: BattleArenaOp[] = [];
	const sy = ARENA_SCORE_TOP;
	ops.push(
		...digitOps( match.scoreB, SMALL_DIGIT, SMALL_DIGIT_SIZE, [ ox + SCORE_LEFT_END, sy + SCORE_DIGIT_TOP ], true )
	);
	ops.push( staticImage( RED_MARK, at( ox, sy, SCORE_RED_MARK ) ) );
	ops.push( staticImage( SMALL_COLON, at( ox, sy, SCORE_COLON ) ) );
	ops.push( staticImage( BLUE_MARK, at( ox, sy, SCORE_BLUE_MARK ) ) );
	ops.push(
		...digitOps(
			match.scoreA,
			SMALL_DIGIT,
			SMALL_DIGIT_SIZE,
			[ ox + SCORE_RIGHT_START, sy + SCORE_DIGIT_TOP ],
			false
		)
	);
	if ( match.rule === ARENA_RULE_FLAG ) return ops;
	const ry = ARENA_RANK_TOP;
	ops.push( { kind: "image", path: LIST_FRAME, rect: [ ox, ry, RANK_SIZE[0], RANK_SIZE[1] ] } );
	// Port-only, not native (v1.696 interface, #5118): record 35 is an unfilled framed strip.
	if ( input.v1696 ) ops.push( staticImage( LIST_FRAME, at( ox, ry, V1696_RANK_STRIP ) ) );
	// The rows fill in order and stop at the first entry with no points
	// (the rank fill's cmp [entry - 8], 0): a pointless entry and every
	// one after it leave their rows empty.
	const scored = match.ranks.findIndex( row => row.points === 0 );
	const shown = match.ranks.slice( 0, scored < 0 ? RANK_ROWS : Math.min( scored, RANK_ROWS ) );
	shown.forEach( ( row, index ) => {
		const y = ry + RANK_ROW_TOP + index * RANK_ROW_PITCH;
		const cell = ( r: UiRect ): UiRect => [ ox + r[0], y + r[1], r[2], r[3] ];
		ops.push( {
			kind: "text",
			value: RANK_PLACE_FORMAT.replace( "%d", String( index + 1 ) ),
			rect: cell( RANK_PLACE ),
			color: WHITE,
			hAlign: 1,
			vAlign: 1
		} );
		ops.push( staticImage( row.team === 1 ? RED_MARK : BLUE_MARK, cell( RANK_MARK ) ) );
		ops.push( { kind: "text", value: row.name, rect: cell( RANK_NAME ), color: WHITE, hAlign: 0, vAlign: 1 } );
		ops.push( {
			kind: "text",
			value: String( row.points ),
			rect: cell( RANK_POINTS ),
			color: WHITE,
			// Static 103 is centred (HAlign 1); the name (102) is the
			// row's one left-aligned cell.
			hAlign: 1,
			vAlign: 1
		} );
	} );
	return ops;
}

/*
================
battleArenaGauge

The timed gauge a character's dress bar shows: native keeps one gauge per
player (+0x7BC seconds, +0x7B8 start tick, set by 9DAFE0 from the dress
action and the arena's flag case 0x82 alike), so for the local player the
one armed last wins.
================
*/
export function battleArenaGauge(
	own: { readonly seconds: number; readonly startedAtMs: number; } | undefined,
	feed: BattleArenaFeed | null | undefined,
	local: boolean
): { readonly seconds: number; readonly startedAtMs: number; } | undefined {
	const arena = local ? feed?.gauge : undefined;
	if ( !arena ) return own;
	if ( !own ) return arena;
	return arena.startedAtMs >= own.startedAtMs ? arena : own;
}

/*
================
verticalScrollPieces

One .2dt vertical scroll's (type 13) pieces: x, y and the thumb's
travel give the track, the thumb at the first shown row of lastTop, and
the arrows just above and below the travel. The Collection Book's bars
use the same geometry.
================
*/
export function verticalScrollPieces( bar: readonly [number, number, number], top: number, lastTop: number ) {
	const [x, y, travel] = bar;
	const offset = lastTop ? Math.trunc( top * travel / lastTop ) : 0;
	return {
		track: [ x, y, SCROLL_PIECE, travel + SCROLL_PIECE ] as UiRect,
		thumb: [ x, y + offset, SCROLL_PIECE, SCROLL_PIECE ] as UiRect,
		up: [ x, y - SCROLL_PIECE, SCROLL_PIECE, SCROLL_PIECE ] as UiRect,
		down: [ x, y + travel + SCROLL_PIECE, SCROLL_PIECE, SCROLL_PIECE ] as UiRect
	};
}

/*
================
restingScrollOps

A vertical scroll with nothing to scroll, as image ops: the track, the
thumb at the top and both arrows.
================
*/
export function restingScrollOps( bar: readonly [number, number, number] ) {
	const { track, thumb, up, down } = verticalScrollPieces( bar, 0, 0 );
	return [
		{ kind: "image" as const, path: SCROLL_TRACK, rect: track },
		{ kind: "image" as const, path: SCROLL_THUMB, rect: thumb },
		{ kind: "image" as const, path: SCROLL_UP, rect: up },
		{ kind: "image" as const, path: SCROLL_DOWN, rect: down }
	];
}

/*
================
battleArenaPictures

Every picture a list of ops may draw, for resource admission (a frame's
ring pieces are named by the renderer).
================
*/
export function battleArenaPictures( ops: readonly BattleArenaOp[] ): string[] {
	const out = new Set<string>();
	for ( const op of ops ) {
		if ( op.kind === "tile" || op.kind === "image" ) out.add( op.path );
		else if ( op.kind === "button" && op.texture ) {
			for ( const face of BUTTON_FACES ) out.add( buttonFace( op.texture, face ) );
		}
	}
	return [ ...out ];
}

// A CIFButton's three faces: the authored art, "_focus" under the cursor and
// "_press" while held over it (com_mid_button02{,_focus,_press}.ddj; the
// other windows' buttons choose the same way).
const BUTTON_FACES = [ "", "_focus", "_press" ] as const;
type ButtonFace = typeof BUTTON_FACES[number];

/*
================
buttonFace
================
*/
function buttonFace( texture: string, face: ButtonFace ): string {
	return face ? imageFace( texture, face ) : texture;
}

/*
================
battleArenaButtonTexture

The face a button op draws: pressed while the press that started on it is
still over it, focus while only hovered, else its authored art.
================
*/
export function battleArenaButtonTexture(
	op: Extract<BattleArenaOp, { kind: "button"; }>,
	hover: string | null,
	pressed: string | null
): string {
	if ( !op.texture ) return "";
	if ( hover !== op.id ) return op.texture;
	return buttonFace( op.texture, pressed === op.id ? "_press" : "_focus" );
}
