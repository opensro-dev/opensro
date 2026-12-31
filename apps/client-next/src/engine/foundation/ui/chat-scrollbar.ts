/*
===========================================================================

chat-scrollbar.ts - draws the chat window's scrollbar and its controls

===========================================================================
*/

import type { UiQuad, UiRect, UiControl } from "@/engine/contracts/ui";
import { nativeImage, nativeImageState } from "@/engine/foundation/assets/native-image-path";
import { SCROLLBAR_COPY } from "@/engine/foundation/ui/port-copy";
import { SCROLL_FILES, verticalScrollIds, verticalScrollPieces } from "@/engine/foundation/ui/vertical-scroll";

/*
================
chatScrollbar

CIFVerticalScroll 545190/545290 and linked thumb value 5439D0.
================
*/
export function chatScrollbar(
	id: string,
	r: UiRect,
	total: number,
	visible: number,
	offset: number,
	size: ( path: string ) => readonly [number, number] | undefined,
	clip: UiRect,
	hover: string | null,
	pressed: string | null
) {
	const quads: UiQuad[] = [], paths: string[] = [], controls: UiControl[] = [];
	// The chat's value counts the rows below the thumb, the list's own
	// count down from the first row shown last (vertical-scroll.ts).
	const range = Math.max( 0, total - visible ),
		shown = range - Math.min( range, Math.max( 0, offset ) ),
		pieces = verticalScrollPieces( [ r[0], r[1], r[3] ], shown, range );
	const image = ( path: string, rect: UiRect ) => {
		paths.push( path );
		if ( size( path ) ) quads.push( { texture: path, rect, uv: [ 0, 0, 1, 1 ], color: [ 1, 1, 1, 1 ], clip } );
	};
	function button( key: string, label: string, path: string, rect: UiRect, draggable = false ) {
		const variants = [ "", "_focus", "_press" ].map( s => nativeImageState( path, s ) );
		paths.push( ...variants );
		image( variants[pressed === key ? 2 : hover === key ? 1 : 0]!, rect );
		controls.push( { id: key, label, rect, kind: "button", draggable } );
	}
	const ids = verticalScrollIds( id );
	image( nativeImage( SCROLL_FILES.track ), pieces.track );
	button( ids.up, SCROLLBAR_COPY.UIIT_PORT_SCROLL_UP, SCROLL_FILES.up, pieces.up );
	button( ids.down, SCROLLBAR_COPY.UIIT_PORT_SCROLL_DOWN, SCROLL_FILES.down, pieces.down );
	button( ids.thumb, SCROLLBAR_COPY.UIIT_PORT_SCROLL_MESSAGES, SCROLL_FILES.thumb, pieces.thumb, true );
	return { quads, paths, controls, range, travel: r[3] };
}
