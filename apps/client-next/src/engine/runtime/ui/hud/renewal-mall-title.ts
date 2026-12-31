/*
===========================================================================

renewal-mall-title.ts - the title over the renewal mall's goods

Port-only, not native (owner 2026-12-12: "there's no beautiful UI / UX
title what title i am on"). The v1.696 window lists the goods under the
search row with no heading: only the rail's bold yellow sub names the
page. With the Experimental row mallGoodsTitle on (the default), one band
stands over the card grid, in the gap between the middle background's top
and the first card row, drawn from the later client's own mall art:

  - the bronze section plate (mall_subj_03, 180x24), grown to its words;
  - the category's caption, the mall's arrow (mall_arrow), then the
    selected sub's caption in the rail's bold yellow;
  - the goods count at the band's right.

A search names its words where a category names its sub.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { RENEWAL_ART, RENEWAL_GOODS_COLUMNS, renewalGoodsRect } from "@/engine/foundation/ui/renewal-mall";
import {
	RENEWAL_MUTED,
	RENEWAL_WHITE,
	RENEWAL_YELLOW,
	type RenewalMallOp
} from "@/engine/foundation/ui/renewal-mall-ops";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";

// The band: a section plate high, this far over the first card row.
const TITLE_HEIGHT = 24;
const TITLE_GAP = 4;
// The plate (mall_subj_03) and its least width, its art's own.
const PLATE_ART = nativeImage( RENEWAL_ART + "mall_subj_03.ddj" );
const PLATE_MIN_WIDTH = 180;
// The arrow between the category and the page (mall_arrow, 12x8).
const ARROW_ART = nativeImage( RENEWAL_ART + "mall_arrow.ddj" );
const ARROW_WIDTH = 12, ARROW_HEIGHT = 8;
// The words' inset from the plate's ends, and the gap either side of the
// arrow.
const PLATE_PAD = 10;
const ARROW_GAP = 6;

/*
================
RenewalMallTitleInput

section is the category's caption (or the Search button's), page the
selected sub's (or the search words; "" for none), count the goods the
list holds. origin is the window's corner.
================
*/
export interface RenewalMallTitleInput {
	readonly origin: readonly [number, number];
	readonly section: string;
	readonly page: string;
	readonly count: number;
	readonly textWidth: ( value: string, bold: boolean ) => number;
}

/*
================
renewalMallTitle
================
*/
export function renewalMallTitle( input: RenewalMallTitleInput ): RenewalMallOp[] {
	const first = renewalGoodsRect( 0 ), last = renewalGoodsRect( RENEWAL_GOODS_COLUMNS - 1 );
	const left = input.origin[0] + first[0], right = input.origin[0] + last[0] + last[2];
	const top = input.origin[1] + first[1] - TITLE_GAP - TITLE_HEIGHT;
	const count = `${input.count} ${input.count === 1 ? "item" : "items"}`;
	const countWidth = input.textWidth( count, false );
	const sectionWidth = input.textWidth( input.section, false );
	const arrow = input.page ? ARROW_GAP + ARROW_WIDTH + ARROW_GAP : 0;
	const words = PLATE_PAD + sectionWidth + arrow + input.textWidth( input.page, true ) + PLATE_PAD;
	const plateWidth = Math.min( right - left - countWidth - PLATE_PAD, Math.max( PLATE_MIN_WIDTH, words ) );
	const band = ( x: number, width: number ): UiRect => [ x, top, width, TITLE_HEIGHT ];
	const ops: RenewalMallOp[] = [
		{ kind: "image", path: PLATE_ART, rect: band( left, plateWidth ) },
		{
			kind: "text",
			value: input.section,
			rect: band( left + PLATE_PAD, sectionWidth ),
			color: RENEWAL_WHITE,
			hAlign: 0,
			vAlign: 1,
			wrap: false
		},
		{
			kind: "text",
			value: count,
			rect: band( right - countWidth, countWidth ),
			color: RENEWAL_MUTED,
			hAlign: 2,
			vAlign: 1,
			wrap: false
		}
	];
	if ( !input.page ) return ops;
	const arrowLeft = left + PLATE_PAD + sectionWidth + ARROW_GAP, pageLeft = arrowLeft + ARROW_WIDTH + ARROW_GAP;
	ops.push( {
		kind: "image",
		path: ARROW_ART,
		rect: [ arrowLeft, top + (TITLE_HEIGHT - ARROW_HEIGHT) / 2, ARROW_WIDTH, ARROW_HEIGHT ]
	} );
	ops.push( {
		kind: "text",
		value: input.page,
		rect: band( pageLeft, left + plateWidth - PLATE_PAD - pageLeft ),
		color: RENEWAL_YELLOW,
		hAlign: 0,
		vAlign: 1,
		wrap: false,
		bold: true
	} );
	return ops;
}
