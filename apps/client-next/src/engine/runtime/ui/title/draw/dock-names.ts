/*
===========================================================================

dock-names.ts - the names over the dock's characters

A character's name fades in over its head while the pointer is over it,
on a faint black backing. Each name's fade is kept by character id while
the dock is up and forgotten for characters that left the roster.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { CharacterRecord } from "@/engine/contracts/session";
import { dockSlot } from "@/engine/foundation/rendering/dock-slots";
import { screenPoint } from "@/engine/foundation/rendering/screen-point";
import type { TitleNode } from "../internal/title-contract";
import { fade, fill, lineWidth, text, type TitleFades, type TitleFrame } from "./frame";

// The dock shows the first four characters of the roster.
const DOCK_SLOTS = 4;
// A name's hover fade, in milliseconds.
const NAME_FADE_MS = 500;
// The name's lift above the slot, scaled by the character's height: lower
// over a character pending deletion, which kneels.
const NAME_LIFT = 20;
const NAME_LIFT_DELETING = 9;
// The name line's height and its backing's alpha and margin.
const NAME_HEIGHT = 15;
const BACKING_ALPHA = .251;
const BACKING_MARGIN = 1;
// The names draw in the title font's first face.
const NAME_FONT = "0";

/*
================
keepRosterNames

Forget every name fade off the dock, and the fades of characters that
left the roster.
================
*/
export function keepRosterNames( fades: TitleFades, dock: boolean, roster: readonly CharacterRecord[] ) {
	if ( !dock ) {
		fades.names.clear();
		return;
	}
	for ( const id of fades.names.keys() ) {
		if ( !roster.some( row => row.id === id ) ) fades.names.delete( id );
	}
}

/*
================
drawDockNames
================
*/
export function drawDockNames( frame: TitleFrame ) {
	const roster = frame.view.roster ?? [], shown = Math.min( DOCK_SLOTS, roster.length );
	for ( let index = 0; index < shown; index++ ) drawDockName( frame, roster, index );
}

/*
================
drawDockName
================
*/
function drawDockName( frame: TitleFrame, roster: readonly CharacterRecord[], index: number ) {
	const row = roster[index]!, names = frame.fades.names;
	const alpha = fade(
		(names.get( row.id ) ?? 0) + (frame.state.hoveredCharacter === row.id ? 1 : -1) * frame.elapsed / NAME_FADE_MS
	);
	names.set( row.id, alpha );
	if ( !alpha ) return;
	const slot = dockSlot( index, roster.length ),
		lift = (row.deletePending ? NAME_LIFT_DELETING : NAME_LIFT) * row.visualLoadout.heightScale,
		point = screenPoint( frame.state.camera!, [ slot.x, slot.y + lift, slot.z ], frame.w, frame.h );
	if ( !point ) return;
	const width = lineWidth( frame.data!.font.fonts[NAME_FONT]!, row.name );
	const r: UiRect = [
		Math.round( point[0] - width / 2 ),
		Math.round( point[1] - NAME_HEIGHT / 2 ),
		width,
		NAME_HEIGHT
	];
	fill(
		frame,
		[ r[0] - BACKING_MARGIN, r[1] - BACKING_MARGIN, r[2] + 2 * BACKING_MARGIN, r[3] + 2 * BACKING_MARGIN ],
		BACKING_ALPHA
	);
	text( frame, row.name, r, { alpha, node: nameNode( width ) } );
}

/*
================
nameNode

The name line's style: the first face, top aligned, as wide as the name.
================
*/
function nameNode( width: number ): TitleNode {
	return { id: 0, name: "dock-name", rect: { x: 0, y: 0, width, height: NAME_HEIGHT }, fontIndex: 0, vAlign: 0 };
}
