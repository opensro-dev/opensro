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

The compact page's helpers, lent by ui.ts: a clipped line of text, a row
button, a plain button and a picture.
================
*/
export interface CompactFriendsPaint {
	put( value: string, r: UiRect, color?: Color ): void;
	memberRow( id: string, label: string, r: UiRect, selected: boolean ): void;
	button( id: string, caption: string, x: number, y: number, width: number, disabled?: boolean ): void;
	image( r: UiRect, path: string, color?: Color ): void;
	region( id: string, label: string, rect: UiRect ): void;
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
	paint.region( "friend-list", copy( "UIIT_STT_FRIENDLIST" ), [ left, listTop, inner, visible * ROW_HEIGHT ] );
	rows.slice( first, first + visible ).forEach( ( row, i ) => {
		const r: UiRect = [ left, listTop + i * ROW_HEIGHT, inner, ROW_HEIGHT - 1 ];
		paint.memberRow( "friend-row:" + row.jid, row.name, r, row.jid === selected );
		paint.image(
			[ r[0] + 6, r[1] + 5, 12, 12 ],
			nativeImageState( ROOT + "interface/guild/gil_contact.ddj", row.online ? "_on" : "_off" )
		);
		paint.put( row.name, [ r[0] + 24, r[1], r[2] - 30, r[3] ] );
	} );
	const actionY = bottom - 54, third = Math.floor( inner / 3 );
	if ( rows.length > visible ) {
		paint.button( "friend-up", "<", left, actionY, 40, first === 0 );
		paint.button( "friend-down", ">", left + inner - 40, actionY, 40, first + visible >= rows.length );
	}
	paint.button( "friend-whisper", copy( "UIIT_STT_GET_WHISPER" ), left, actionY + 28, third - 2 );
	paint.button( "friend-add", copy( "UIIT_CTL_FRIENDADD" ), left + third, actionY + 28, third - 2 );
	paint.button( "friend-remove", copy( "UIIT_CTL_FRIENDDEL" ), left + third * 2, actionY + 28, third - 2 );
	return { selected, offset };
}
