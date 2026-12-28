/*
===========================================================================

community-friend-page.ts - the guild window's friend list tab

The list, its row marks and scroll bar and the three friend commands, on
the community window's friend page. ui.ts keeps the selection, the offset
and the copies; this module draws the page.

604FD0 fills the list from a name-ordered tree: always ascending.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { FRIEND_LIST_LIMIT, friendNameOrder } from "@/engine/foundation/gameplay/friends";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import type { AuthoredControlPaint, UiAuthoredFrame } from "../frame/frame-contract";
import type { HudDrawPrimitives } from "./hud-draw";
import { COMMUNITY_COUNT_IDS, communityCount } from "./community-count";

type Color = UiQuad["color"];
type FriendRow = {
	readonly jid: number;
	readonly name: string;
	readonly online: boolean;
	readonly modelRefId: number;
};

const ROOT = "Media/";
// The list shows eleven rows on a 23 pixel pitch beside a 224 pixel track.
// The visible count and the track length are the drag's too (ui.ts), so they
// are exported; the row step is drawing's own.
export const FRIEND_VISIBLE_ROWS = 11;
export const FRIEND_SCROLL_TRACK = 224;
const FRIEND_ROW_STEP = 23;

/*
================
FriendPagePaint

The frame's own drawing steps, lent by ui.ts: the authored page, its
controls and the authored nodes and rectangle this page draws.
================
*/
export type FriendPagePaint =
	& Pick<
		HudDrawPrimitives,
		"authoredText" | "authoredImage" | "authoredLabeledButton" | "rect"
	>
	& Pick<AuthoredControlPaint, "nativePage">;

/*
================
FriendPageView

The page and its slot layout, where they stand, the friends state, the
selection and offset the tab keeps, the country table and the text
lookup. The clamped selection and offset come back to the owner.
================
*/
export interface FriendPageView {
	readonly page: AuthoredLayout;
	readonly slot: AuthoredLayout;
	readonly x: number;
	readonly y: number;
	readonly rows: readonly FriendRow[];
	readonly selected: number;
	readonly offset: number;
	readonly countries: Readonly<Record<number, number>>;
	readonly copy: ( key: string ) => string;
}

/*
================
drawFriendPage

The friend tab's page: the count line, the name-ordered list with its row
marks, the scroll bar and the sort, whisper, add and remove commands.
================
*/
export function drawFriendPage( frame: UiAuthoredFrame, draw: FriendPagePaint, view: FriendPageView ) {
	const { page, slot, x: gx, y: gy, countries, copy } = view;
	const rows = [ ...view.rows ].sort( ( a, b ) => friendNameOrder( a.name, b.name ) );
	const at = ( id: number ) => Object.values( page ).find( n => n.id === id )!,
		slotAt = ( id: number ) => Object.values( slot ).find( n => n.id === id )!;
	let selected = view.selected;
	if ( selected && !rows.some( row => row.jid === selected ) ) selected = 0;
	const offset = Math.max( 0, Math.min( Math.max( 0, rows.length - FRIEND_VISIBLE_ROWS ), view.offset ) );
	const first = Math.round( offset );
	draw.nativePage( frame, { layout: page, px: gx, py: gy, exclude: [ ...COMMUNITY_COUNT_IDS, 22, 41, 42, 43 ] } );
	communityCount( frame, page, gx, gy, rows.length, FRIEND_LIST_LIMIT );
	draw.authoredLabeledButton( frame, {
		node: at( 22 ),
		ox: gx,
		oy: gy,
		id: "friend-sort",
		caption: copy( at( 22 ).text )
	} );
	const list = at( 30 ), lx = gx + list.rect[0], ly = gy + list.rect[1];
	const select = nativeImage( ROOT + "interface/guild/gil_bar02_select.ddj" ),
		deselect = nativeImage( ROOT + "interface/guild/gil_bar02_deselect.ddj" ),
		contactOn = nativeImage( ROOT + "interface/guild/gil_contact_on.ddj" );
	frame.paths.push( select, deselect, contactOn );
	frame.controls.push( {
		id: "friend-list",
		label: copy( "UIIT_STT_FRIENDLIST" ),
		rect: [ lx, ly, list.rect[2], list.rect[3] ],
		kind: "button"
	} );
	for ( let i = 0; i < FRIEND_VISIBLE_ROWS; i++ ) {
		const row = rows[first + i], r: UiRect = [ lx, ly + i * FRIEND_ROW_STEP, 312, 24 ];
		if ( frame.resources.has( select ) && frame.resources.has( deselect ) ) {
			draw.rect( frame, { r, color: frame.white, textureId: row && row.jid === selected ? select : deselect } );
		}
		if ( !row ) continue;
		if ( row.online ) draw.authoredImage( frame, { node: slotAt( 10 ), ox: lx, oy: r[1], path: contactOn } );
		else draw.authoredImage( frame, { node: slotAt( 10 ), ox: lx, oy: r[1] } );
		draw.authoredImage( frame, {
			node: slotAt( 11 ),
			ox: lx,
			oy: r[1],
			path: slotAt( 11 ).texture.replace( "china", countries[row.modelRefId] === 1 ? "europe" : "china" )
		} );
		draw.authoredText( frame, { node: slotAt( 12 ), ox: lx, oy: r[1], value: row.name } );
		frame.controls.push( { id: "friend-row:" + row.jid, label: row.name, rect: r, kind: "button" } );
	}
	const scroll = chatScrollbar(
		"friend",
		[ lx + list.rect[2] - 16, ly + 16, 16, FRIEND_SCROLL_TRACK ],
		Math.max( FRIEND_VISIBLE_ROWS, rows.length ),
		FRIEND_VISIBLE_ROWS,
		Math.max( 0, rows.length - FRIEND_VISIBLE_ROWS ) - offset,
		frame.resources.size,
		frame.full,
		frame.hover,
		frame.pressed
	);
	frame.paths.push( ...scroll.paths );
	frame.quads.push( ...scroll.quads );
	frame.controls.push( ...scroll.controls );
	draw.authoredLabeledButton( frame, {
		node: at( 41 ),
		ox: gx,
		oy: gy,
		id: "friend-whisper",
		caption: copy( at( 41 ).text )
	} );
	draw.authoredLabeledButton( frame, {
		node: at( 42 ),
		ox: gx,
		oy: gy,
		id: "friend-add",
		caption: copy( at( 42 ).text )
	} );
	// The original never disables Whisper or Delete (no CIFButton_SetEnabled
	// from 6054D0, 604390 or 604FD0): each does nothing without a selection,
	// and Whisper reaches an offline friend too (600740).
	draw.authoredLabeledButton( frame, {
		node: at( 43 ),
		ox: gx,
		oy: gy,
		id: "friend-remove",
		caption: copy( at( 43 ).text )
	} );
	return { selected, offset };
}
