/*
===========================================================================

v1696-community-window.ts - later friends and blocking pages

The published layouts draw the existing friend and block state and emit the
v1.150 interaction ids. The parent guild shell owns placement and closing.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import {
	FRIEND_LIST_LIMIT,
	friendNameOrder,
	type FriendsState,
	type FriendRow
} from "@/engine/foundation/gameplay/friends";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import type { UiFrame } from "../frame/frame-contract";
import type { ResLayoutWindow } from "../res-layout/res-layout";

// cumunity_friend_ko.2dt and community_cut_ko.2dt, ascending y.
const FRIEND_ROWS = [
	"646/339",
	"646/88",
	"646/94",
	"646/100",
	"646/106",
	"646/112",
	"646/118",
	"646/124",
	"646/130",
	"646/136",
	"646/142",
	"646/143",
	"646/144",
	"646/145"
] as const;
const BLOCK_ROWS = [ "398", "47", "50", "53", "56", "60", "63", "66", "69", "72", "74", "75", "76" ] as const;
export const V1696_FRIEND_VISIBLE_ROWS = FRIEND_ROWS.length;
export const V1696_BLOCK_VISIBLE_ROWS = BLOCK_ROWS.length;
// Layout scroll heights include both 16-pixel arrow buttons.
export const V1696_FRIEND_SCROLL_TRACK = 244;
export const V1696_BLOCK_SCROLL_TRACK = 222;
const SCROLL_ARROW = 16;
const WHISPER_BLOCK_LIMIT = 20;
const ERROR_GAP = 8; // Inference: keep the native error beside the later action buttons.
const TABS = [ [ "72", "UIIT_CTL_FRIEND" ], [ "73", "UIIT_STT_BLOCKMAN_BLOCK" ], [ "74", "UIIT_STT_LETTER" ] ] as const;
const BLOCK_TABS = [ [ "395", "UIIT_STT_GET_WHISPER" ], [ "396", "UIIT_CTL_WARENETWORK_DETAIL_TOTAL" ] ] as const;
// The v1.150 community tab ids: friends 3, block 4 (note 5 follows them).
const FRIEND_TAB = 3;
const BLOCK_TAB = 4;
const SELECTED_TINT = [ 1, 1, 1, 1 ] as const;
const UNSELECTED_TINT = [ .75, .75, .75, 1 ] as const;
const DISABLED_TINT = [ .5, .5, .5, 1 ] as const;

/*
================
V1696CommunityInput
================
*/
export interface V1696CommunityInput {
	readonly tab: number;
	readonly friends: FriendsState | null | undefined;
	readonly friendOffset: number;
	readonly friendSelected: number;
	readonly countries: Readonly<Record<number, number>>;
	readonly blockTab: number;
	readonly blockOffset: number;
	readonly blockSelected: string;
	readonly blockedWhisper: readonly string[];
	readonly blockedAll: readonly string[];
	readonly blockPending: boolean;
	readonly blockError?: string | null;
	readonly copy: ( key: string ) => string;
}

/*
================
V1696CommunityResult
================
*/
export interface V1696CommunityResult {
	readonly friendOffset: number;
	readonly friendSelected: number;
	readonly blockOffset: number;
	readonly blockSelected: string;
}

/*
================
CommunityView
================
*/
interface CommunityView {
	readonly frame: UiFrame;
	readonly window: ResLayoutWindow;
	readonly origin: readonly [number, number];
	readonly input: V1696CommunityInput;
}

/*
================
rect
================
*/
function rect( view: CommunityView, key: string ): UiRect {
	const r = view.window.control( key )!.rect, root = view.window.layout.root.rect;
	return [ view.origin[0] + r[0] - root[0], view.origin[1] + r[1] - root[1], r[2], r[3] ];
}

/*
================
child
================
*/
function child( view: CommunityView, parent: string, id: number ): string {
	return view.window.control( parent )!.children.find( key => view.window.control( key )?.id === id )!;
}

/*
================
caption
================
*/
function caption( view: CommunityView, key: string, label: string ) {
	const r = rect( view, key );
	view.frame.quads.push(
		...view.frame.text.quads( label, r, view.frame.full, view.frame.white, {
			hAlign: 1,
			vAlign: 1,
			overflow: "clip"
		} )
	);
}

/*
================
button
================
*/
function button( view: CommunityView, key: string, id: string, disabled = false ) {
	const node = view.window.control( key )!, label = view.input.copy( node.textKey );
	view.window.setTint( key, disabled ? DISABLED_TINT : null );
	view.window.setStates( key, {
		focus: !disabled && view.frame.hover === id,
		press: !disabled && view.frame.pressed === id && view.frame.hover === id
	} );
	view.frame.controls.push( { id, label, rect: rect( view, key ), kind: "button", disabled } );
	caption( view, key, label );
}

/*
================
scrollbar
================
*/
function scrollbar( view: CommunityView, key: string, id: string, total: number, visible: number, offset: number ) {
	const r = rect( view, key );
	view.window.hide( key );
	const track = Math.max( 0, r[3] - 2 * SCROLL_ARROW );
	const bar = chatScrollbar(
		id,
		[ r[0], r[1] + SCROLL_ARROW, r[2], track ],
		Math.max( total, visible ),
		visible,
		Math.max( 0, total - visible ) - offset,
		view.frame.resources.size,
		view.frame.full,
		view.frame.hover,
		view.frame.pressed
	);
	view.frame.quads.push( ...bar.quads );
	view.frame.paths.push( ...bar.paths );
	view.frame.controls.push( ...bar.controls );
}

/*
================
listRegion
================
*/
function listRegion( view: CommunityView, keys: readonly string[], id: string, label: string ) {
	const first = rect( view, keys[0]! ), last = rect( view, keys[keys.length - 1]! );
	view.frame.controls.push( {
		id,
		label,
		rect: [ first[0], first[1], first[2], last[1] + last[3] - first[1] ],
		kind: "button"
	} );
}

/*
================
friendRow
================
*/
function friendRow( view: CommunityView, key: string, row: FriendRow | undefined, selected: number ) {
	const win = view.window;
	win.setTint( key, null );
	for ( const name of win.control( key )!.children ) win.show( name, !!row );
	win.hide( child( view, key, 1049 ) );
	win.hide( child( view, key, 87 ) );
	if ( !row ) return;
	win.setText( child( view, key, 341 ), row.name );
	win.show( child( view, key, 52 ), row.online );
	// Inference: the selected row uses a brighter bar; no selected face was traced.
	win.setTint( key, row.jid === selected ? SELECTED_TINT : UNSELECTED_TINT );
	const country = view.input.countries[row.modelRefId] === 1 ? "europe" : "china";
	win.setImage( child( view, key, 51 ), "interface/ifcommon/com_kindred_" + country + "16.ddj" );
	view.frame.controls.push( {
		id: "friend-row:" + row.jid,
		label: row.name,
		rect: rect( view, key ),
		kind: "button",
		selected: row.jid === selected
	} );
}

/*
================
friendPage
================
*/
function friendPage( view: CommunityView ): V1696CommunityResult {
	const input = view.input, win = view.window;
	const rows = [ ...input.friends?.rows ?? [] ].sort( ( a, b ) => friendNameOrder( a.name, b.name ) );
	const selected = rows.some( row => row.jid === input.friendSelected ) ? input.friendSelected : 0;
	const offset = Math.max(
		0,
		Math.min( Math.max( 0, rows.length - V1696_FRIEND_VISIBLE_ROWS ), input.friendOffset )
	);
	const first = Math.round( offset );
	for ( const key of [ "646/255", "646/417", "646/418" ] ) win.hide( key );
	win.setText( "646/18", ": " + rows.length + " / " + FRIEND_LIST_LIMIT );
	listRegion( view, FRIEND_ROWS, "friend-list", input.copy( "UIIT_STT_FRIENDLIST" ) );
	for ( const [index, key] of FRIEND_ROWS.entries() ) friendRow( view, key, rows[first + index], selected );
	button( view, "646/62", "friend-sort" );
	button( view, "646/39", "friend-whisper" );
	button( view, "646/40", "friend-add" );
	button( view, "646/41", "friend-remove" );
	scrollbar( view, "646/338", "friend", rows.length, V1696_FRIEND_VISIBLE_ROWS, offset );
	return {
		friendOffset: offset,
		friendSelected: selected,
		blockOffset: input.blockOffset,
		blockSelected: input.blockSelected
	};
}

/*
================
blockRow
================
*/
function blockRow( view: CommunityView, key: string, name: string | undefined, index: number, selected: string ) {
	const win = view.window;
	win.setTint( key, null );
	for ( const nameKey of win.control( key )!.children ) win.show( nameKey, !!name );
	win.hide( child( view, key, 46 ) );
	if ( !name ) return;
	win.setText( child( view, key, 400 ), name );
	// Inference: brighten the selected bar in the absence of a traced select face.
	win.setTint( key, name === selected ? SELECTED_TINT : UNSELECTED_TINT );
	view.frame.controls.push( {
		id: "blocking-row:" + index,
		label: name,
		rect: rect( view, key ),
		kind: "button",
		selected: name === selected
	} );
}

/*
================
blockTabs
================
*/
function blockTabs( view: CommunityView ) {
	for ( const [index, [key, text]] of BLOCK_TABS.entries() ) {
		const id = "blocking-tab:" + index, label = view.input.copy( text );
		view.window.setChecked( key, view.input.blockTab === index );
		view.window.setId( key, id );
		view.window.setLabel( key, label );
		caption( view, key, label );
	}
}

/*
================
blockPage
================
*/
function blockPage( view: CommunityView ): V1696CommunityResult {
	const input = view.input, win = view.window;
	const rows = input.blockTab === 0 ? input.blockedWhisper : input.blockedAll;
	const selected = rows.includes( input.blockSelected ) ? input.blockSelected : "";
	const offset = Math.max( 0, Math.min( Math.max( 0, rows.length - V1696_BLOCK_VISIBLE_ROWS ), input.blockOffset ) );
	const first = Math.round( offset );
	for ( const key of [ "107", "108", "109", "49", "189", "255" ] ) win.hide( key );
	blockTabs( view );
	win.setText( "18", ": " + rows.length + (input.blockTab === 0 ? " / " + WHISPER_BLOCK_LIMIT : "") );
	caption(
		view,
		"336",
		input.copy( input.blockTab === 0 ? "UIIT_STT_CHATING_SHUT_SAVE_SERVER" : "UIIT_STT_CHATING_SHUT_SAVE_PC" )
	);
	listRegion( view, BLOCK_ROWS, "blocking-list", "Block list" );
	for ( const [index, key] of BLOCK_ROWS.entries() ) {
		blockRow( view, key, rows[first + index], first + index, selected );
	}
	const pending = input.blockTab === 0 && input.blockPending;
	button( view, "40", "blocking-add", pending );
	button( view, "41", "blocking-remove", !selected || pending );
	if ( input.blockTab === 0 && input.blockError ) {
		// Inference: the later layout has room beside the buttons for the native error.
		const action = rect( view, "41" ), root = win.layout.root.rect;
		const errorRect: UiRect = [
			action[0] + action[2] + ERROR_GAP,
			action[1],
			Math.max( 0, view.origin[0] + root[2] - action[0] - action[2] - ERROR_GAP ),
			action[3]
		];
		view.frame.quads.push(
			...view.frame.text.quads( input.blockError, errorRect, errorRect, view.frame.white, { overflow: "clip" } )
		);
	}
	scrollbar( view, "338", "blocking", rows.length, V1696_BLOCK_VISIBLE_ROWS, offset );
	view.frame.controls.push( {
		id: "blocking-help",
		label: input.copy(
			input.blockTab === 0 ? "UIIT_STT_CHATING_SHUT_SAVE_SERVER_HELP" : "UIIT_STT_CHATING_SHUT_SAVE_PC_HELP"
		),
		rect: rect( view, "337" ),
		kind: "button"
	} );
	return {
		friendOffset: input.friendOffset,
		friendSelected: input.friendSelected,
		blockOffset: offset,
		blockSelected: selected
	};
}

/*
================
communityTabs
================
*/
function communityTabs( view: CommunityView ) {
	for ( const [index, [key, text]] of TABS.entries() ) {
		const id = "guild-tab:" + (index + FRIEND_TAB), label = view.input.copy( text );
		view.window.setChecked( key, view.input.tab === index + FRIEND_TAB );
		view.window.setId( key, id );
		view.window.setLabel( key, label );
		caption( view, key, label );
	}
}

/*
================
drawWindow

Collect the layout's overlays before drawing, then paint them above its art.
================
*/
function drawWindow( view: CommunityView, page: "friend" | "block" | "tabs" ): V1696CommunityResult {
	const frame = view.frame, input = view.input;
	const quadStart = frame.quads.length, pathStart = frame.paths.length, controlStart = frame.controls.length;
	let result: V1696CommunityResult = {
		friendOffset: input.friendOffset,
		friendSelected: input.friendSelected,
		blockOffset: input.blockOffset,
		blockSelected: input.blockSelected
	};
	if ( page !== "block" ) communityTabs( view );
	if ( page === "friend" ) result = friendPage( view );
	if ( page === "block" ) result = blockPage( view );
	const quads = frame.quads.splice( quadStart ),
		paths = frame.paths.splice( pathStart ),
		controls = frame.controls.splice( controlStart );
	view.window.draw( frame, view.origin[0], view.origin[1] );
	frame.quads.push( ...quads );
	frame.paths.push( ...paths );
	frame.controls.push( ...controls );
	return result;
}

/*
================
drawV1696Community

The community root shares the shell's origin; the block root is positioned
by its authored difference from the guild shell root.
================
*/
export function drawV1696Community(
	frame: UiFrame,
	community: ResLayoutWindow,
	block: ResLayoutWindow | null,
	shell: UiRect,
	shellRoot: UiRect,
	input: V1696CommunityInput
): V1696CommunityResult {
	// Port-only, not native (v1.696 interface, #5118): friends and blocking layouts.
	const root = community.layout.root.rect;
	const origin: readonly [number, number] = [ shell[0] + root[0] - shellRoot[0], shell[1] + root[1] - shellRoot[1] ];
	community.show( "646", input.tab === FRIEND_TAB );
	const view: CommunityView = { frame, window: community, origin, input };
	const result = drawWindow( view, input.tab === FRIEND_TAB ? "friend" : "tabs" );
	if ( input.tab !== BLOCK_TAB || !block ) return result;
	const blockRoot = block.layout.root.rect;
	const blockOrigin: readonly [number, number] = [
		shell[0] + blockRoot[0] - shellRoot[0],
		shell[1] + blockRoot[1] - shellRoot[1]
	];
	return drawWindow( { frame, window: block, origin: blockOrigin, input }, "block" );
}
