/*
===========================================================================

decor-layout.ts - where a character's decorations stand at its name and words

Port-only, custom (contracts/decor.ts). A plate plays under every
board in the world, around the whole name plate; a badge stands beside the
name, words before it, and a drawn board behind what the character says. The
boards stay the original's dark strips for everyone else. The UI device plays
the sheets from its own clock, so the retained interface never rebuilds for
them. The options that hide titles hide all of these as well.

===========================================================================
*/
import type { CharacterDecor, DecorPanel, DecorPictures, DecorRoster, DecorSheet } from "@/engine/contracts/decor";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { EntityState } from "@/engine/contracts/world";
import type { GameOptions } from "@/engine/foundation/gameplay/game-options";
import { decorOf } from "@/engine/foundation/decor/decor-of";
import { nameColorRgba } from "@/engine/foundation/gameplay/name-color";
import { expandTextRuns } from "@/engine/foundation/rendering/text-run";
import { beginnerMarkShown } from "./name-visibility";

// The original's 64 of 255.
const BOARD_ALPHA = 0.25098;
// The alpha of an 0xAARRGGBB colour, added to an 0xRRGGBB one.
const OPAQUE = 0xff000000;
const FULL_STRENGTH = 100;
// The alpha of a sheet's quad is its gain and strength together, a quarter of
// them: the shader multiplies by this (device/ui.ts).
export const SHEET_ALPHA_RANGE = 4;
// A drawn speech board leaves this much more room around the words.
const SPEECH_MARGIN = 4;
// How far the words on one rise above the original's place, so that its margin
// and tail stay clear of the row below (guild, stall, name).
const SPEECH_LIFT = 14;
// The original's room between the words and the row below.
const SPEECH_ROOM = 10;
const BADGE_GAP = 4;
// The beginner mark stands there first, 21.5 px left of the board.
const BEGINNER_MARK_SPACE = 22;

type Named = Pick<EntityState, "gid" | "kind" | "name">;

/*
================
DecorView

What the interface knows of decorations while it lays out the world's labels.
================
*/
export interface DecorView {
	readonly roster: DecorRoster | undefined;
	readonly pictures: DecorPictures | undefined;
	readonly localGid: number | undefined;
	readonly options: Pick<GameOptions, "ownTitle" | "otherTitles">;
}

/*
================
decorView

Begins a layout of the world's labels: the sheets it does not ask for may go.
================
*/
export function decorView(
	game: { readonly decor?: DecorRoster; readonly localGid?: number; } | null | undefined,
	pictures: DecorPictures | undefined,
	options: DecorView["options"]
): DecorView {
	pictures?.layout();
	return { roster: game?.decor, pictures, localGid: game?.localGid, options };
}

/*
================
shownDecor

What a character wears, unless the player hides titles.
================
*/
export function shownDecor( entity: Named | undefined, view: DecorView ): CharacterDecor | undefined {
	if ( !entity ) return undefined;
	const shown = entity.gid === view.localGid ? view.options.ownTitle : view.options.otherTitles;
	return shown ? decorOf( entity, view.roster ) : undefined;
}

/*
================
nameBoard

The strip behind a name.
================
*/
export function nameBoard( rect: UiRect, clip: UiRect, characterAnchor: number ): UiQuad {
	return { characterAnchor, rect, clip, uv: [ 0, 0, 1, 1 ], texture: "", color: [ 0, 0, 0, BOARD_ALPHA ] };
}

/*
================
spans

The parts of a line of this length: start, size, and the same as shares of the
picture. Too short a line shrinks what should have kept its size.
================
*/
function spans( parts: readonly number[], length: number ) {
	const kept = parts.reduce( ( sum, part ) => sum + Math.max( 0, part ), 0 );
	const drawn = parts.reduce( ( sum, part ) => sum + Math.abs( part ), 0 );
	const free = Math.max( 0, length - kept ) / (drawn - kept), shrink = Math.min( 1, length / kept );
	let at = 0, from = 0;
	return parts.map( part => {
		const size = part < 0 ? -part * free : part * shrink, share = Math.abs( part ) / drawn;
		const span = { at, size, from, share };
		at += size;
		from += share;
		return span;
	} );
}

/*
================
panelQuads

A panel over rect, in its parts, as strong and in the colour as worn.
================
*/
function panelQuads( base: UiQuad, panel: DecorPanel, rect: UiRect, worn: DecorSheet ): UiQuad[] {
	const [red, green, blue] = nameColorRgba( worn.tint + OPAQUE );
	const alpha = Math.min( 1, panel.gain * worn.strength / FULL_STRENGTH / SHEET_ALPHA_RANGE );
	const columns = spans( panel.x, rect[2] ), rows = spans( panel.y, rect[3] );
	return rows.flatMap( y =>
		columns.filter( x => x.size > 0 && y.size > 0 ).map( ( x ): UiQuad => ({
			...base,
			texture: panel.texture,
			sheet: panel.loop,
			rect: [ rect[0] + x.at, rect[1] + y.at, x.size, y.size ],
			uv: [ x.from, y.from, x.share, y.share ],
			color: [ red, green, blue, alpha ]
		}) )
	);
}

/*
================
namePlate

The board of a name, last, and before it the badge on its left.
================
*/
export function namePlate( rect: UiRect, clip: UiRect, entity: EntityState, view: DecorView ): UiQuad[] {
	const board = nameBoard( rect, clip, entity.gid ), worn = shownDecor( entity, view )?.badge;
	const badge = worn && view.pictures?.badge( worn.sheet );
	if ( !badge ) return [ board ];
	const mark = beginnerMarkShown( entity, view.options as GameOptions ) ? BEGINNER_MARK_SPACE : 0;
	const left = rect[0] - BADGE_GAP - badge.size - mark, top = rect[1] + (rect[3] - badge.size) / 2;
	return [ {
		...board,
		texture: badge.texture,
		sheet: badge.loop,
		rect: [ left, top, badge.size, badge.size ],
		color: [ 1, 1, 1, 1 / SHEET_ALPHA_RANGE ]
	}, board ];
}

/*
================
leadLetters

The letters of a name line's part, at their character. Words that run into an
end colour come apart: each letter takes its place in the blend.
================
*/
export function leadLetters(
	quads: readonly UiQuad[],
	characterAnchor: number,
	lead: CharacterDecor["lead"]
): UiQuad[] {
	if ( lead?.end === undefined ) return quads.map( quad => ({ ...quad, characterAnchor }) );
	const letters = expandTextRuns( quads ), end = nameColorRgba( lead.end + OPAQUE );
	const from = Math.min( ...letters.map( ( { rect } ) => rect[0] ) );
	const wide = Math.max( 1, ...letters.map( ( { rect } ) => rect[0] + rect[2] - from ) );
	const blend = ( color: UiQuad["color"], x: number ): UiQuad["color"] => {
		const at = (x - from) / wide, mix = ( i: 0 | 1 | 2 ) => color[i] + (end[i] - color[i]) * at;
		return [ mix( 0 ), mix( 1 ), mix( 2 ), color[3] ];
	};
	// A layout belongs to a whole run; a label over a character needs none.
	return letters.map( ( { textLayout: _layout, ...quad } ) => ({
		...quad,
		characterAnchor,
		color: blend( quad.color, quad.rect[0] ),
		rightColor: blend( quad.color, quad.rect[0] + quad.rect[2] )
	}) );
}

/*
================
drawnBoard

The panel behind a speaker's words, if it wears one that is here.
================
*/
function drawnBoard( gid: number, speakers: readonly Named[], view: DecorView ) {
	const worn = shownDecor( speakers.find( speaker => speaker.gid === gid ), view )?.board;
	const panel = worn && view.pictures?.board( worn.sheet );
	return panel ? { worn, panel } : undefined;
}

/*
================
speechTop

Where the words of gid begin: height of them above rowY, the top row over the
speaker. A drawn board stands higher, since it is larger and has a tail.
================
*/
export function speechTop(
	rowY: number | undefined,
	height: number,
	gid: number,
	speakers: readonly Named[],
	view: DecorView
): number {
	return (rowY ?? 0) - height - SPEECH_ROOM - (drawnBoard( gid, speakers, view ) ? SPEECH_LIFT : 0);
}

/*
================
speechBoard

The board behind what a character says: the original's strip, or a drawn panel,
never narrower or lower than its corners.
================
*/
export function speechBoard(
	rect: UiRect,
	clip: UiRect,
	gid: number,
	speakers: readonly Named[],
	view: DecorView
): UiQuad[] {
	const board = nameBoard( rect, clip, gid ), drawn = drawnBoard( gid, speakers, view );
	if ( !drawn ) return [ board ];
	const { panel, worn } = drawn, pad = panel.pad + SPEECH_MARGIN;
	const least = ( parts: readonly number[] ) => parts.reduce( ( sum, part ) => sum + Math.max( 0, part ), 0 );
	const width = Math.max( least( panel.x ), rect[2] + 2 * pad );
	const height = Math.max( least( panel.y ), rect[3] + 2 * pad );
	const left = rect[0] + (rect[2] - width) / 2, top = rect[1] + (rect[3] - height) / 2;
	return panelQuads( board, panel, [ left, top, width, height ], worn );
}

/*
================
plateQuads

The plate of a character, if it wears one. It plays around the name's board,
which is the last of quads, and every row the character has from start on
(guild, crest, gauges): a plate's outer parts lie outside them.
================
*/
export function plateQuads( quads: readonly UiQuad[], start: number, entity: Named, view: DecorView ): UiQuad[] {
	const worn = shownDecor( entity, view )?.plate, board = quads.at( -1 );
	if ( !worn || !board ) return [];
	let [left, top, right, bottom] = [ Infinity, Infinity, -Infinity, -Infinity ];
	for ( const { rect, characterAnchor } of quads.slice( start ) ) {
		if ( characterAnchor !== board.characterAnchor ) continue;
		left = Math.min( left, rect[0] );
		top = Math.min( top, rect[1] );
		right = Math.max( right, rect[0] + rect[2] );
		bottom = Math.max( bottom, rect[1] + rect[3] );
	}
	const panel = view.pictures?.plate( worn.sheet, right - left, bottom - top );
	if ( !panel ) return [];
	const outer = ( part: number | undefined ) => Math.max( 0, part ?? 0 );
	const before = outer( panel.x[0] ), above = outer( panel.y[0] );
	return panelQuads( board, panel, [
		left - before,
		top - above,
		right - left + before + outer( panel.x.at( -1 ) ),
		bottom - top + above + outer( panel.y.at( -1 ) )
	], worn );
}
