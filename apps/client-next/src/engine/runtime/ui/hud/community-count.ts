/*
===========================================================================

community-count.ts - one line above the Community action buttons

The Friend and Message statics start only 27 pixels apart. Reserve the
count first, then fit the translated heading in the remaining space.

===========================================================================
*/
import { authoredRect, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { narrowFace } from "@/engine/foundation/ui/text-lines";
import type { UiAuthoredFrame } from "../frame/frame-contract";

const LABEL = 11;
const VALUE = 12;
const FIRST_ACTION = 41;
const GAP = 4;
export const COMMUNITY_COUNT_IDS: readonly number[] = [ LABEL, VALUE ];
export const WHISPER_BLOCK_LIMIT = 20;

/*
================
communityCount

The two block lists share the column. Local blocks have no server limit.
================
*/
export function communityCount(
	frame: UiAuthoredFrame,
	page: AuthoredLayout,
	ox: number,
	oy: number,
	count: number,
	limit?: number
) {
	const nodes = Object.values( page );
	const label = nodes.find( node => node.id === LABEL )!;
	const value = nodes.find( node => node.id === VALUE )!;
	const button = nodes.find( node => node.id === FIRST_ACTION )!;
	const [x, , width] = authoredRect( button, ox, oy );
	const [, y, , height] = authoredRect( value, ox, oy );
	const title = frame.copy( label.text );
	const total = limit === undefined ? String( count ) : count + "/" + limit;
	const measure = ( line: string, face: number ) => frame.text.run( line, 0, face ).width;
	const digits = Math.min( width, measure( total, value.fontIndex ) );
	const room = Math.max( 0, width - GAP - digits );
	const fontIndex = narrowFace( title, room, label.fontIndex, measure );
	frame.quads.push(
		...frame.text.quads( title, [ x, y, room, height ], frame.full, label.color, {
			fontIndex,
			vAlign: label.vAlign,
			overflow: "ellipsis"
		} ),
		...frame.text.quads( total, [ x + width - digits, y, digits, height ], frame.full, value.color, {
			fontIndex: value.fontIndex,
			vAlign: value.vAlign
		} )
	);
}
