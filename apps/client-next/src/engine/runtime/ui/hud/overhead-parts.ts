/*
===========================================================================

overhead-parts.ts - what everything over a character's head is drawn with

Names, guild lines, status bars and speech stand over a character. Each is a
quad anchored to it; the renderer places it on the screen (world-labels.ts).
OverheadView is what they are drawn from.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { EntityState } from "@/engine/contracts/world";
import type { GameOptions } from "@/engine/foundation/gameplay/game-options";
import type { OverheadLayout } from "@/engine/foundation/ui/overhead-layout";
import { blindableCharacter, blindableCompanion } from "@/engine/foundation/ui/name-visibility";
import type { HudData, UiAuthoredFrame } from "../frame/frame-contract";

type Color = UiQuad["color"];

const WHOLE = [ 0, 0, 1, 1 ] as const;
const ICON_ALPHA_CUTOFF = 128 / 255;
const PLATE_COLOR = [ 0, 0, 0, 64 / 255 ] as const;
// A plate reaches one pixel past its line on each side.
const PLATE_MARGIN = 1;

/*
================
OverheadView

showIds is the /id command's switch, blind V held down, and now the world's
clock. statusPages are the windows the small status bars are drawn from,
once loaded.
================
*/
export interface OverheadView {
	readonly entities: readonly EntityState[];
	readonly local: EntityState | undefined;
	readonly game: GameplayState | null | undefined;
	readonly options: GameOptions;
	readonly overheads: ReadonlyMap<number, OverheadLayout>;
	readonly hoveredGid: number | null | undefined;
	readonly characterName: string | undefined;
	readonly crestPrefix: number | undefined;
	readonly marksBase: string | undefined;
	readonly statusPages: HudData["windows"] | undefined;
	readonly now: number;
	readonly showIds: boolean;
	readonly blind: boolean;
	readonly blindCompanions: boolean;
	readonly dropNames: boolean;
	readonly staffFx: boolean;
	petGearPlate( refObjId: number, tint: number, attackPetExpansion: boolean ): Color | null;
}

/*
================
blinded

Whether V hides this entity: characters, and on the Experimental row other
players' companions.
================
*/
export function blinded( entity: EntityState, { game, blind, blindCompanions }: OverheadView ): boolean {
	if ( !blind ) return false;
	return blindableCharacter( entity, game?.localGid ) ||
		blindCompanions && blindableCompanion( entity, game?.localGid );
}

/*
================
overheadBox
================
*/
export function overheadBox( frame: UiAuthoredFrame, characterAnchor: number, rect: UiRect, color: Color ) {
	frame.quads.push( { characterAnchor, rect, clip: frame.full, uv: WHOLE, texture: "", color } );
}

/*
================
overheadPlate

The dark board behind one line or block of text.
================
*/
export function overheadPlate( frame: UiAuthoredFrame, gid: number, line: UiRect, color: Color = PLATE_COLOR ) {
	const [left, top, width, height] = line, both = 2 * PLATE_MARGIN;
	overheadBox( frame, gid, [ left - PLATE_MARGIN, top - PLATE_MARGIN, width + both, height + both ], color );
}

/*
================
overheadWords
================
*/
export function overheadWords(
	frame: UiAuthoredFrame,
	gid: number,
	words: { readonly value: string; readonly rect: UiRect; readonly color: Color; readonly fontStyle?: number; }
) {
	const { value, rect, color, fontStyle = 0 } = words;
	for ( const quad of frame.text.quads( value, rect, frame.full, color, { vAlign: 0, fontStyle } ) ) {
		frame.quads.push( { ...quad, characterAnchor: gid } );
	}
}

/*
================
pictureReady

Asks for the picture, and tells whether it has loaded.
================
*/
export function pictureReady( frame: UiAuthoredFrame, path: string ): boolean {
	frame.paths.push( path );
	return frame.resources.has( path );
}

/*
================
overheadIcon

An icon, once its picture has loaded.
================
*/
export function overheadIcon(
	frame: UiAuthoredFrame,
	characterAnchor: number,
	texture: string,
	rect: UiRect,
	color: Color = frame.white
) {
	if ( !pictureReady( frame, texture ) ) return;
	frame.quads.push( {
		characterAnchor,
		rect,
		clip: frame.full,
		uv: WHOLE,
		texture,
		color,
		alphaCutoff: ICON_ALPHA_CUTOFF
	} );
}

/*
================
seenThrough

Marks the quads from an index on as drawn over whatever stands in front.
================
*/
export function seenThrough( frame: UiAuthoredFrame, from: number ) {
	for ( let i = from; i < frame.quads.length; i++ ) frame.quads[i] = { ...frame.quads[i]!, occlusion: "none" };
}
