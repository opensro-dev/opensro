/*
===========================================================================

overhead-lines.ts - what stands above a character's name

From the top: a trade caravan's stars, a stall's title, the fortress war's
mark, the guild line with its crests and the small status bars.
overhead-layout.ts decides which of them a character has and how high.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { EntityState } from "@/engine/contracts/world";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { entityCrestFiles, guildCrestUrl } from "@/engine/foundation/ui/guild-crest";
import { hiddenSilkCos, nameInRange } from "@/engine/foundation/ui/name-visibility";
import type { OverheadLayout } from "@/engine/foundation/ui/overhead-layout";
import type { AuthoredArtPaint, UiAuthoredFrame } from "../frame/frame-contract";
import { blinded, overheadIcon, overheadPlate, type OverheadView, overheadWords } from "./overhead-parts";

const ROOT = "Media/interface/ifcommon/";
const STALL_COLOR = [ 0xfe / 255, 0xb5 / 255, 1, 1 ] as const;
const STALL_PLATE_COLOR = [ 0, 0, 0, 96 / 255 ] as const;
const FORTRESS_MARK_SIZE = 32;
// 86B350: the fortress emblem follows the rendered guild label by five pixels.
const CREST_GAP = 5;
const CREST_SIZE = 16;
const STARS = 5;
const STAR_LEFT = -34;
const STAR_STEP = 14;
const STAR_SIZE = 12;
const STATUS_LEFT = -37;
// The small status window with both bars, and the one with health alone.
const STATUS_PAGE = { page: "ifquickstatewnd", prefix: "GDR_QUICK_STATE_WND_" } as const;
const HEALTH_PAGE = { page: "ifquickstatehalfwnd", prefix: "GDR_QUICK_STATE_HARF_WND_" } as const;

/*
================
drawOverheadLines

Returns the characters that show any of these lines: they show their name
with them (overheadBoardVisible). boardAt is where a rider's board stands.
================
*/
export function drawOverheadLines(
	frame: UiAuthoredFrame,
	draw: Pick<AuthoredArtPaint, "authoredImage">,
	view: OverheadView,
	boardAt: ( entity: EntityState ) => EntityState
): ReadonlySet<number> {
	const overlaid = new Set<number>(), { game, statusPages } = view;
	if ( !game || !statusPages ) return overlaid;
	for ( const entity of view.entities ) {
		const lines = shownLines( entity, view, game, boardAt );
		if ( !lines ) continue;
		if ( hasLine( lines ) ) overlaid.add( entity.gid );
		drawStallTitle( frame, entity.gid, lines );
		drawFortressMark( frame, entity.gid, lines );
		drawCaravanStars( frame, entity.gid, lines );
		drawGuildLine( frame, entity, lines, view );
		drawStatus( frame, draw, entity.gid, lines, statusPages );
	}
	return overlaid;
}

/*
================
shownLines
================
*/
function shownLines(
	entity: EntityState,
	view: OverheadView,
	game: GameplayState,
	boardAt: ( entity: EntityState ) => EntityState
): OverheadLayout | undefined {
	if ( entity.debugHidden || hiddenSilkCos( entity, view.options.hideSilkCos ) || blinded( entity, view ) ) {
		return undefined;
	}
	const lines = view.overheads.get( entity.gid );
	if ( !lines ) return undefined;
	const near = entity.gid === view.hoveredGid || nameInRange( boardAt( entity ), view.local, game.pose );
	return near ? lines : undefined;
}

/*
================
hasLine
================
*/
function hasLine( lines: OverheadLayout ): boolean {
	return !!(lines.duelMark || lines.fortressMark || lines.caravanMark || lines.guildText || lines.tierText ||
		lines.status || lines.stallText);
}

/*
================
drawStallTitle
================
*/
function drawStallTitle( frame: UiAuthoredFrame, gid: number, { stallText, stallY }: OverheadLayout ) {
	if ( !stallText ) return;
	const rect = centredLine( frame, stallText, stallY );
	overheadPlate( frame, gid, rect, STALL_PLATE_COLOR );
	overheadWords( frame, gid, { value: stallText, rect, color: STALL_COLOR } );
}

/*
================
centredLine

The place of one line centred over the character at height y.
================
*/
function centredLine( frame: UiAuthoredFrame, value: string, y: number ) {
	const width = frame.text.run( value ).width, height = frame.text.boardHeight();
	return [ -(width >> 1), y - (height >> 1), width, height ] as const;
}

/*
================
drawFortressMark
================
*/
function drawFortressMark( frame: UiAuthoredFrame, gid: number, { fortressMark }: OverheadLayout ) {
	if ( !fortressMark ) return;
	const size = fortressMark.size ?? FORTRESS_MARK_SIZE;
	overheadIcon( frame, gid, fortressMark.path, [ -size / 2, fortressMark.y, size, size ] );
}

/*
================
drawCaravanStars

Port-only (#2958): the 5-star caravan's stars over its transport, the bag
window's art and tint.
================
*/
function drawCaravanStars( frame: UiAuthoredFrame, gid: number, { caravanMark }: OverheadLayout ) {
	if ( !caravanMark ) return;
	const { path, y, tint } = caravanMark;
	for ( let i = 0; i < STARS; i++ ) {
		overheadIcon( frame, gid, path, [ STAR_LEFT + i * STAR_STEP, y, STAR_SIZE, STAR_SIZE ], tint );
	}
}

/*
================
drawGuildLine

The guild's name, the crest of its fortress after it, and the guild's and
the union's own crests.
================
*/
function drawGuildLine( frame: UiAuthoredFrame, entity: EntityState, lines: OverheadLayout, view: OverheadView ) {
	const { guildText, guildColor, guildY, fortressCrest } = lines, { gid } = entity;
	if ( !guildText ) return;
	const rect = centredLine( frame, guildText, guildY ), [left, top, width] = rect;
	overheadPlate( frame, gid, rect );
	overheadWords( frame, gid, { value: guildText, rect, color: guildColor } );
	if ( fortressCrest ) {
		overheadIcon( frame, gid, fortressCrest, [ left + width + CREST_GAP, top, CREST_SIZE, CREST_SIZE ] );
	}
	const { game, crestPrefix, marksBase } = view;
	if ( !game || crestPrefix === undefined || !marksBase ) return;
	for ( const crest of entityCrestFiles( entity, game, crestPrefix ) ) {
		const path = guildCrestUrl( marksBase, crest.file );
		overheadIcon( frame, gid, path, [ left + crest.left, top, CREST_SIZE, CREST_SIZE ] );
	}
}

/*
================
drawStatus

The authored bars stand in their own window's place, so they are drawn first
and anchored afterwards.
================
*/
function drawStatus(
	frame: UiAuthoredFrame,
	draw: Pick<AuthoredArtPaint, "authoredImage">,
	gid: number,
	{ status, statusY: oy }: OverheadLayout,
	pages: NonNullable<OverheadView["statusPages"]>
) {
	if ( !status ) return;
	const { page, prefix } = status.mp === undefined ? HEALTH_PAGE : STATUS_PAGE;
	const layout = pages[page]!, from = frame.quads.length, ox = STATUS_LEFT;
	draw.authoredImage( frame, { node: layout[prefix + "BACKGROUND"]!, ox, oy } );
	for ( const [kind, fraction] of [ [ "HP", status.hp ], [ "MP", status.mp ] ] as const ) {
		if ( fraction === undefined ) continue;
		const path = nativeImage( ROOT + "quick_" + kind.toLowerCase() + ".ddj" );
		draw.authoredImage( frame, { node: layout[prefix + kind]!, ox, oy, path, fraction } );
	}
	for ( let i = from; i < frame.quads.length; i++ ) frame.quads[i] = { ...frame.quads[i]!, characterAnchor: gid };
}
