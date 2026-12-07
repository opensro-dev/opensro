/*
===========================================================================

race.ts - the race table: choosing Chinese or European

The dock's region title cross-fades in, and each race's label hangs over
its group of characters in the scene, fading in while the pointer is over
that group. The table's own fades in and out of the loading and zoom
phases close the screen.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { FrontendSnapshot } from "@/engine/contracts/frontend";
import { titleTextBox } from "@/engine/foundation/rendering/ui-glyphs";
import { screenPoint } from "@/engine/foundation/rendering/screen-point";
import type { TitleNode } from "../internal/title-contract";
import { bottomButtonRect, button, RIGHT_SLOT } from "./button";
import { childRect, fade, fill, layoutColor, picture, type TitleFrame } from "./frame";

// The region title's cross-fade on arrival and return, in seconds.
const RACE_FADE_SECONDS = 5;
// A race label's hover fade, per millisecond.
const LABEL_FADE_PER_MS = .003;
// A race label never starts left of this.
const LABEL_MIN_LEFT = 5;
// The race labels' nodes (GDR_STA_<name>) and their sections, by race index.
const RACE_NODES = [ "GDR_STA_EUROPE", "GDR_STA_CHINA" ];
const RACE_SECTIONS = [ "Europe", "China" ];

/*
================
drawRaceTable
================
*/
export function drawRaceTable( frame: TitleFrame ) {
	const state = frame.state, phase = state.phase, amount = arrival( state );
	picture( frame, "GDR_STA_TITLE", undefined, 1 - amount );
	picture( frame, "GDR_STA_REGIONTITLE", undefined, amount );
	button( frame, {
		name: "GDR_BTN_CANCEL",
		id: "frontend:back",
		rect: bottomButtonRect( frame, RIGHT_SLOT ),
		alpha: amount,
		interactive: phase === "create"
	} );
	for ( let index = 0; index < RACE_NODES.length; index++ ) drawRaceLabel( frame, index );
	if ( phase === "loading-race" ) fill( frame, frame.full );
	if ( phase === "race-zoom" ) fill( frame, frame.full, Math.min( 1, state.elapsed ) );
}

/*
================
arrival

How far the region title has faded in.
================
*/
function arrival( state: FrontendSnapshot ) {
	if ( state.phase === "create-arrival" ) return Math.min( 1, state.elapsed / RACE_FADE_SECONDS );
	if ( state.phase === "create-return" ) return Math.max( 0, 1 - state.elapsed / RACE_FADE_SECONDS );
	return 1;
}

/*
================
drawRaceLabel

One race's label over its characters. Its fade advances even while the
group is off screen.
================
*/
function drawRaceLabel( frame: TitleFrame, index: number ) {
	const { state, fades } = frame;
	const alpha = fade(
		fades.race[index]! + (state.hoveredRace === index ? 1 : -1) * frame.elapsed * LABEL_FADE_PER_MS
	);
	fades.race[index] = alpha;
	const node = frame.nodes![RACE_NODES[index]!]!,
		center = state.raceCenters?.[index],
		point = center && state.camera ? screenPoint( state.camera, center, frame.w, frame.h ) : null;
	if ( !point ) return;
	const parent: UiRect = [
		Math.max( LABEL_MIN_LEFT, Math.round( point[0] - node.rect.width / 2 ) ),
		Math.round( point[1] ),
		node.rect.width,
		node.rect.height
	];
	picture( frame, node.name, parent, alpha );
	const section = frame.data!.dockSections.find( s => s.name === RACE_SECTIONS[index] );
	for ( const child of section?.nodes ?? [] ) drawRaceLine( frame, child, parent, alpha );
}

/*
================
drawRaceLine
================
*/
function drawRaceLine( frame: TitleFrame, child: TitleNode, parent: UiRect, alpha: number ) {
	const data = frame.data!, area = childRect( child, parent ), value = data.text[child.text ?? ""] ?? "";
	frame.quads.push( ...titleTextBox( data.font, value, area, area, layoutColor( child.fontColor!, alpha ), child ) );
}
