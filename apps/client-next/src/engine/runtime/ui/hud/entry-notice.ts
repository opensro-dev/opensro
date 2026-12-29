/*
===========================================================================

entry-notice.ts - the notice after world entry (CIFMallNotifyWnd)

CIFMallNotifyWnd (6CCC20): the mall_communicate frame, its two titles, the
notice text with TextMargin between lines, and buttons 4 and 5.

===========================================================================
*/
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { type AuthoredLayout, authoredRect } from "@/engine/foundation/ui/authored-layout";
import {
	MALL_NOTIFY_HEIGHT,
	MALL_NOTIFY_WIDTH,
	type MallNotify,
	mallNotifyOrigin
} from "@/engine/foundation/ui/mall-notify";
import type { AuthoredArtPaint, AuthoredFormPaint, UiAuthoredFrame } from "../frame/frame-contract";

const FRAME = nativeImage( "Media/interface/mall/mall_communicate.ddj" );
const CONTENTS = 3;
const ENTER = 4;
const EXIT = 5;
const DRAWN_HERE = [ CONTENTS, ENTER, EXIT ];

export type EntryNoticePaint =
	& Pick<AuthoredArtPaint, "beginWindow" | "endWindow" | "image" | "authoredLabeledButton">
	& Pick<AuthoredFormPaint, "nativePage">;

/*
================
drawEntryNotice

One window admission: text and buttons wait for the frame, so a cold open
after a teleport never shows them over the world.
================
*/
export function drawEntryNotice(
	frame: UiAuthoredFrame,
	draw: EntryNoticePaint,
	{ layout, notice }: { readonly layout: AuthoredLayout; readonly notice: MallNotify; }
) {
	const admission = draw.beginWindow( frame ), [ox, oy] = mallNotifyOrigin( frame.w, frame.h );
	const place = [ ox, oy, MALL_NOTIFY_WIDTH, MALL_NOTIFY_HEIGHT ] as const;
	frame.blocks.push( place );
	draw.image( frame, { r: place, path: FRAME } );
	draw.nativePage( frame, { layout, px: ox, py: oy, exclude: DRAWN_HERE } );
	drawContents( frame, layout, notice, [ ox, oy ] );
	for (
		const [control, id, caption] of [
			[ ENTER, "mall-notice-enter", "UIIT_STT_SILKMALL_DIRECT_ENTER" ],
			[ EXIT, "mall-notice-close", "UIIT_CTL_LETTER_WINDOWSCLOSE" ]
		] as const
	) {
		const node = nodeOf( layout, control );
		if ( node ) draw.authoredLabeledButton( frame, { node, ox, oy, id, caption: frame.copy( caption ) } );
	}
	draw.endWindow( frame, admission, "mall-notice" );
}

/*
================
nodeOf
================
*/
function nodeOf( layout: AuthoredLayout, id: number ) {
	return Object.values( layout ).find( node => node.id === id );
}

/*
================
drawContents

CIFMallNotifyWnd_LoadText (6CC490) writes the text into static 3, which
keeps its authored FontColor (61,34,0) unless the file names a TextColor;
v1.150's mall_notify.txt names none.
================
*/
function drawContents(
	frame: UiAuthoredFrame,
	layout: AuthoredLayout,
	{ text, lineSpacing }: MallNotify,
	[ox, oy]: readonly [number, number]
) {
	const node = nodeOf( layout, CONTENTS );
	if ( !node ) return;
	const [x, y, width] = authoredRect( node, ox, oy ), height = node.rect[3];
	for ( const [i, line] of text.split( "\n" ).entries() ) {
		const at = [ x, y + i * (height + lineSpacing), width, height ] as const;
		frame.quads.push( ...frame.text.quads( line, at, frame.full, node.color ) );
	}
}
