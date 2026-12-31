/*
===========================================================================

map-cave-page.ts - the M window's dungeon page: its painted text and signs

caveMapView (foundation/ui/cave-map.ts) projects a dungeon floor: the page
quads, the floor labels and the gate signs. This module turns one frame of
that projection into the window's images and click hits, and owns what
both pages' player signs share: the control id, the pointer test and the
name label a hovered sign wears. The map HUD (world-map.ts) owns the window and decides which page
shows.

===========================================================================
*/
import type { UiControl, UiQuad, UiRect } from "@/engine/contracts/ui";
import type { GlyphStyle } from "@/engine/foundation/rendering/ui-glyphs";
import type { caveMapView } from "@/engine/foundation/ui/cave-map";

// A dungeon page's gate signs, hovered by index.
export const CAVE_SIGN_PREFIX = "map-cave-sign:";
// A hovered sign's name (57CE80's roster pass): 829F30's text in white
// font 0, its foot 8.0 (BCDC80) above the sign's centre, so it sits on
// the sign's top edge. The gate signs wear the same label above their top.
const SIGN_NAME_FONT = 0;
const SIGN_NAME_RISE = 8;
const WHITE = [ 1, 1, 1, 1 ] as const;
// 57CE80's roster passes (apprenticeship 57D2FC, party 57D7D8) test the
// pointer the map stores on every move (57FB9E, +0x7C8/+0x7CC) against each
// sign inset by 2.0 (C46208), then draw that member's name above the
// sign's centre (mapSignName).
export const MAP_ROSTER_PREFIX = "map-roster:";
const MAP_ROSTER_HOVER_INSET = 2;

/*
================
CavePageText

The font operations the page paints with; the UI owns the fonts.
================
*/
export interface CavePageText {
	run( value: string, style: number, font: number ): { width: number; };
	extentHeight( font: number ): number;
	quads( value: string, rect: UiRect, clip: UiRect, color: UiQuad["color"], style?: GlyphStyle ): UiQuad[];
}

export type CaveMapFrame = NonNullable<ReturnType<typeof caveMapView>>;

/*
================
mapRosterId
================
*/
export function mapRosterId( row: { readonly kind: string; readonly name: string; } ): string {
	return MAP_ROSTER_PREFIX + row.kind + ":" + row.name;
}

/*
================
mapHitRect

A sign's pointer test: the sign inset by 2 on every side (client 57D2FC,
57FD81), cut to the map area; null when nothing of it is left.
================
*/
export function mapHitRect( rect: UiRect, clip: UiRect ): UiRect | null {
	const left = Math.max( rect[0] + MAP_ROSTER_HOVER_INSET, clip[0] ),
		top = Math.max( rect[1] + MAP_ROSTER_HOVER_INSET, clip[1] );
	const right = Math.min( rect[0] + rect[2] - MAP_ROSTER_HOVER_INSET, clip[0] + clip[2] );
	const bottom = Math.min( rect[1] + rect[3] - MAP_ROSTER_HOVER_INSET, clip[1] + clip[3] );
	return right > left && bottom > top ? [ left, top, right - left, bottom - top ] : null;
}

/*
================
mapRosterHit

A player sign's hover area. The native test reads the pointer, not a
control: the sign never takes the press, so a drag that starts on it
still pans the map.
================
*/
export function mapRosterHit(
	row: { readonly kind: string; readonly name: string; },
	rect: UiRect,
	clip: UiRect
): UiControl[] {
	const hit = mapHitRect( rect, clip );
	return hit ? [ { id: mapRosterId( row ), label: row.name, rect: hit, kind: "region", draggable: true } ] : [];
}

/*
================
mapSignName

A map sign's name, centred on x with its foot SIGN_NAME_RISE above y,
clipped to the map area like the sign it belongs to.
================
*/
export function mapSignName( text: CavePageText, name: string, x: number, y: number, clip: UiRect ): UiQuad[] {
	const width = text.run( name, 0, SIGN_NAME_FONT ).width,
		height = text.extentHeight( SIGN_NAME_FONT );
	const box: UiRect = [
		Math.trunc( x - Math.trunc( width / 2 ) ),
		Math.trunc( y - SIGN_NAME_RISE - height ),
		width,
		height
	];
	return text.quads( name, box, clip, WHITE, { fontIndex: SIGN_NAME_FONT, hAlign: 0, vAlign: 0 } );
}

/*
================
cavePageImages

The page quads, then the picked guide monster's ground (already
held to the images that are in, world-map.ts), then its floor
labels, then the hovered gate or player sign's name: the ground tints
over the page's signs and under its names, as the world page's ground
paints under its labels (issue #3395).
================
*/
export function cavePageImages(
	page: CaveMapFrame,
	text: CavePageText,
	clip: UiRect,
	hover: string | null | undefined,
	ground: readonly UiQuad[] = []
): UiQuad[] {
	return [
		...page.quads,
		...ground,
		...page.labels.flatMap( label => {
			const width = text.run( label.text, 0, label.font ).width,
				height = text.extentHeight( label.font ),
				box: UiRect = [ label.x - Math.floor( width / 2 ), label.y, width, height ];
			return text.quads( label.text, box, clip, label.color, { fontIndex: label.font, hAlign: 0, vAlign: 0 } );
		} ),
		...page.signs.flatMap( ( sign, index ) =>
			hover === CAVE_SIGN_PREFIX + index ?
				mapSignName( text, sign.name, sign.rect[0] + sign.rect[2] / 2, sign.rect[1], clip ) :
				[]
		),
		...page.people.filter( row => mapRosterId( row ) === hover ).slice( 0, 1 ).flatMap( ( { name, rect } ) =>
			mapSignName( text, name, rect[0] + rect[2] / 2, rect[1] + rect[3] / 2, clip )
		)
	];
}

/*
================
cavePageHits

Each gate sign and each player sign is a hit: hovering names it, dragging
pans the page. The players come last, as they paint over the gates.
================
*/
export function cavePageHits( page: CaveMapFrame, clip: UiRect ): UiControl[] {
	const gates: UiControl[] = page.signs.map( ( sign, index ) => ({
		id: CAVE_SIGN_PREFIX + index,
		label: sign.name,
		rect: sign.rect,
		kind: "region",
		draggable: true
	}) );
	return [ ...gates, ...page.people.flatMap( row => mapRosterHit( row, row.rect, clip ) ) ];
}
