/*
===========================================================================

community-compact-friends.ts - the compact community page's friend tab

The friends tab of the compact (three- or six-column) community page: the
count line, the name-ordered roster with its online marks, the pager and
the whisper, add and remove commands. The page's own helpers (put,
memberRow, button, image) are lent by ui.ts, which also keeps the
selection and the offset; the clamped values come back.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImageState } from "@/engine/foundation/assets/native-image-path";
import { FRIEND_LIST_LIMIT, friendNameOrder } from "@/engine/foundation/gameplay/friends";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { HudDrawPrimitives } from "./hud-draw";

type Color = UiQuad["color"];
type FriendRow = {
	readonly jid: number;
	readonly name: string;
	readonly online: boolean;
	readonly modelRefId: number;
};

const ROOT = "Media/";

/*
================
CompactFriendsPaint

The compact page's helpers, a clipped line of text and a row button, with
the frame and what a plain button and a picture draw with.
================
*/
export interface CompactFriendsPaint {
	put( value: string, r: UiRect, color?: Color ): void;
	memberRow( id: string, label: string, r: UiRect, selected: boolean ): void;
	readonly frame: UiAuthoredFrame;
	readonly draw: Pick<HudDrawPrimitives, "button" | "image">;
}

/*
================
CompactFriendsView

Where the compact page's columns stand, the friends rows, the selection
and offset the page keeps, the row and line heights, and the text lookup.
================
*/
export interface CompactFriendsView {
	readonly left: number;
	readonly top: number;
	readonly inner: number;
	readonly bottom: number;
	readonly rows: readonly FriendRow[];
	readonly selected: number;
	readonly offset: number;
	readonly lineHeight: number;
	readonly rowHeight: number;
	readonly copy: ( key: string ) => string;
}

/*
================
drawCompactFriends

The friend tab of the compact page; the clamped selection and offset go
back to the page that owns them.
================
*/
export function drawCompactFriends( paint: CompactFriendsPaint, view: CompactFriendsView ) {
	const { frame, draw } = paint;
	const { left, top, inner, bottom, lineHeight: LINE_HEIGHT, rowHeight: ROW_HEIGHT, copy } = view;
	const rows = [ ...view.rows ].sort( ( a, b ) => friendNameOrder( a.name, b.name ) );
	let selected = view.selected;
	if ( selected && !rows.some( row => row.jid === selected ) ) selected = 0;
	const listTop = top + LINE_HEIGHT + 4,
		visible = Math.max( 1, Math.floor( (bottom - 60 - listTop) / ROW_HEIGHT ) );
	const offset = Math.max( 0, Math.min( Math.max( 0, rows.length - visible ), view.offset ) );
	const first = Math.round( offset );
	paint.put( copy( "UIIT_CTL_FRIEND" ) + ": " + rows.length + " / " + FRIEND_LIST_LIMIT, [
		left,
		top,
		inner,
		LINE_HEIGHT
	] );
	frame.controls.push( {
		id: "friend-list",
		label: copy( "UIIT_STT_FRIENDLIST" ),
		rect: [ left, listTop, inner, visible * ROW_HEIGHT ],
		kind: "button"
	} );
	rows.slice( first, first + visible ).forEach( ( row, i ) => {
		const r: UiRect = [ left, listTop + i * ROW_HEIGHT, inner, ROW_HEIGHT - 1 ];
		paint.memberRow( "friend-row:" + row.jid, row.name, r, row.jid === selected );
		draw.image( frame, {
			r: [ r[0] + 6, r[1] + 5, 12, 12 ],
			path: nativeImageState( ROOT + "interface/guild/gil_contact.ddj", row.online ? "_on" : "_off" )
		} );
		paint.put( row.name, [ r[0] + 24, r[1], r[2] - 30, r[3] ] );
	} );
	const actionY = bottom - 54, third = Math.floor( inner / 3 );
	if ( rows.length > visible ) {
		draw.button( frame, { id: "friend-up", value: "<", x: left, y: actionY, width: 40, disabled: first === 0 } );
		draw.button( frame, {
			id: "friend-down",
			value: ">",
			x: left + inner - 40,
			y: actionY,
			width: 40,
			disabled: first + visible >= rows.length
		} );
	}
	draw.button( frame, {
		id: "friend-whisper",
		value: copy( "UIIT_STT_GET_WHISPER" ),
		x: left,
		y: actionY + 28,
		width: third - 2
	} );
	draw.button( frame, {
		id: "friend-add",
		value: copy( "UIIT_CTL_FRIENDADD" ),
		x: left + third,
		y: actionY + 28,
		width: third - 2
	} );
	draw.button( frame, {
		id: "friend-remove",
		value: copy( "UIIT_CTL_FRIENDDEL" ),
		x: left + third * 2,
		y: actionY + 28,
		width: third - 2
	} );
	return { selected, offset };
}
