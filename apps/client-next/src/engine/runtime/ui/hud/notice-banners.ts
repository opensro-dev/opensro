/*
===========================================================================

notice-banners.ts - draws the top-centre notice lines

The warning, notice and quest banners' current lines, each on its plate. A
desktop keeps the native draw order and origins. Under a given top (a touch
screen's combat header, a duel's overlay) they stack downwards instead, the
highest native line first, and wrap to the screen. unique-banner.ts and
quest-banner.ts keep the lines and their fades.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { textLines } from "@/engine/foundation/ui/text-lines";
import { type BannerPlateStyle, uniqueBannerQuads } from "@/engine/foundation/ui/unique-banner";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { questBannerPaths } from "./quest-banner";
import {
	centreBannerPaths,
	type createNoticeBanner,
	NOTICE_TEXT_RGB,
	noticeBannerRow,
	uniqueBannerPaths,
	WARNING_PLATE
} from "./unique-banner";

type Rgb = readonly [number, number, number];
type NoticeBanner = ReturnType<typeof createNoticeBanner>;

const WARNING_ROW_Y = 130;
const QUEST_ROW_Y = 160;
const QUEST_PLATE: Rgb = [ 0, 91, 66 ];
const FONT_STYLE = 2;
// The room between two stacked lines, and below the last one.
export const BANNER_GAP = 12;
// A plate's own rim, kept off whatever the lines must stay above.
const PLATE_RIM = 4;
// What wrapped lines leave free of the screen's width.
const WRAP_MARGIN = 80;

/*
================
BannerLine

A banner's current text and how solid it is, 0 when none is up.
================
*/
interface BannerLine {
	value( copy: ( key: string ) => string ): string;
	alpha(): number;
}

/*
================
NoticeBanners
================
*/
export interface NoticeBanners {
	readonly warning: BannerLine;
	readonly notice: BannerLine & Pick<NoticeBanner, "sealTier" | "centreSuccess" | "missionNotice">;
	readonly quest: BannerLine;
}

/*
================
BannerPlace

top stacks the lines below it instead of at their native heights. A line
that would reach over limit is not drawn, so no part of a plate ever crosses
the chat, the touch bar or a window.
================
*/
export interface BannerPlace {
	readonly top: number | undefined;
	readonly limit: number;
}

interface Row {
	readonly value: string;
	readonly alpha: number;
	readonly paths: readonly string[];
	readonly y: number;
	readonly color: Rgb;
	readonly textRgb: Rgb;
	readonly frame: BannerPlateStyle;
}

/*
================
bannerRows

In native draw order. Port-only (#1976): only a seal drop's notice takes its
tier's weight (noticeBannerRow); every other notice on this row keeps the
native plate untouched. A reinforcement success wears the later client's
violet plate (#3260) while its art is published, on the same notice row as
every other line (NOTICE_ROW_Y).
================
*/
function bannerRows( { resources, copy }: UiAuthoredFrame, { warning, notice, quest }: NoticeBanners ): Row[] {
	const plain = { textRgb: NOTICE_TEXT_RGB, frame: {} };
	const centreArt = centreBannerPaths.every( path => !!resources.size( path ) );
	const { color, textRgb, frame, paths, y } = noticeBannerRow( notice, centreArt );
	return [
		{
			...plain,
			value: warning.value( copy ),
			alpha: warning.alpha(),
			paths: uniqueBannerPaths,
			y: WARNING_ROW_Y,
			color: WARNING_PLATE
		},
		{ value: notice.value( copy ), alpha: notice.alpha(), color, textRgb, frame, paths, y },
		{
			...plain,
			value: quest.value( copy ),
			alpha: quest.alpha(),
			paths: questBannerPaths,
			y: QUEST_ROW_Y,
			color: QUEST_PLATE
		}
	];
}

/*
================
drawRow

One line on its plate. Returns where the next stacked line starts, or null
when this one does not fit above the limit.
================
*/
function drawRow( frame: UiAuthoredFrame, row: Row, stackTop: number | null, limit: number ): number | null {
	const { w, h, text, quads } = frame, { value, alpha } = row;
	const measure = ( line: string ) => text.run( line, FONT_STYLE ).width;
	const lines = stackTop === null ? [ value ] : textLines( value, Math.max( 1, w - WRAP_MARGIN ), measure );
	const lineHeight = text.extentHeight( 0, FONT_STYLE ), height = lineHeight * lines.length;
	const width = Math.ceil( Math.max( 0, ...lines.map( measure ) ) );
	const x = (w >> 1) - (width >> 1), y = stackTop ?? row.y;
	if ( y + height + PLATE_RIM > limit ) return null;
	const size = frame.resources.size;
	quads.push( ...uniqueBannerQuads( value, alpha, w, h, width, height, row.paths, size, y, row.color, row.frame ) );
	const color: UiQuad["color"] = [ ...row.textRgb, alpha ];
	const style = { fontIndex: 0, fontStyle: FONT_STYLE, hAlign: 1, vAlign: 0 };
	for ( const [index, line] of lines.entries() ) {
		const r: UiRect = [ x, y + index * lineHeight, width, lineHeight ];
		quads.push( ...text.quads( line, r, frame.full, color, style ) );
	}
	return y + height + BANNER_GAP;
}

/*
================
drawNoticeBanners

Returns the end of the last line drawn, or top (0 without one) when none is
up. The centre plate's art loads ahead of the first success line, the way
the notice art does through its own row.
================
*/
export function drawNoticeBanners( frame: UiAuthoredFrame, banners: NoticeBanners, { top, limit }: BannerPlace ) {
	const rows = bannerRows( frame, banners ), stacked = top !== undefined;
	if ( stacked ) rows.sort( ( a, b ) => a.y - b.y );
	let bottom = top ?? 0;
	frame.paths.push( ...centreBannerPaths );
	for ( const row of rows ) {
		frame.paths.push( ...row.paths );
		if ( row.alpha > 0 ) bottom = drawRow( frame, row, stacked ? bottom : null, limit ) ?? bottom;
	}
	return bottom;
}

/*
================
TransientBannerPlace

Where the HUD's notice lines may start and end this frame: the caller's top
or panelTop, the duel overlay's bottom, the touch screen's top and its chat
strip.
================
*/
export interface TransientBannerPlace {
	readonly top: number | undefined;
	readonly panelTop: number;
	readonly overlayBottom: number | undefined;
	readonly compactTop: number | undefined;
	readonly chatStrip: number;
}

/*
================
drawTransientBanners

A duel's overlay pushes the lines below it; a touch screen keeps them above
the chat and the window. Returns the bottom of what drew.
================
*/
export function drawTransientBanners(
	frame: UiAuthoredFrame,
	banners: NoticeBanners,
	place: TransientBannerPlace
) {
	const occupied = place.overlayBottom;
	return drawNoticeBanners( frame, banners, {
		top: occupied ? Math.max( place.top ?? 0, occupied + BANNER_GAP ) : place.top,
		limit: place.compactTop !== undefined ?
			Math.min( place.panelTop, place.compactTop - place.chatStrip ) :
			Infinity
	} );
}
