/*
===========================================================================

particle-holder-link.ts - linked EFP elements ride their holder every frame

Native CEFEffect_Render (B153A0, IEasyFxEffect slot 1) takes the holder's
turn and move since its last draw, inverse(previous) x current, and runs
CEFEffect_UpdateElementMatrices (AF13D0) over the element tree on every
draw: an element linked to its holder (follow +0x68, position, matrix
+0x6C) moves with it at the frame rate, not only on the 50 ms effect tick.
The particle graph ticks at 20 Hz (particle-graph-shader.ts), so presentation
applies the holder's motion since the graph's last tick to the elements
whose links reach the holder. Drawing them by their last tick velocity
instead, which carried the holder's irregular per-tick steps, made auras
shake and lag behind a moving or turning character.

Presentation only: the tick state is unchanged, and at the next tick the
graph lands where the follow carried the element.

===========================================================================
*/

// rootLink bits, also record flag bits (particle-records.ts). AF13D0
// applies each link of an element in turn: TURN, the position link (+0x68),
// turns the position about the ancestor's previous position; TRANSLATE,
// the follow link (+0x64), moves it by the ancestor's move; MATRIX, the
// matrix link (+0x6C), turns the element frame. A link carries the holder
// when its ancestor is the holder (the graph root) or carries it itself.
export const LINK_TRANSLATE = 4;
export const LINK_TURN = 8;
export const LINK_MATRIX = 16;

// Floats of one holder follow: the holder's turn since the graph's last
// tick (a 4x4 whose translation is the holder's move since then), then the
// holder's position at that tick and a pad. The graph step writes it on
// the GPU (particle-graph-shader.ts writeFollow).
export const HOLDER_FOLLOW = 20;
export const FOLLOW_PIVOT = 16;

/*
================
LinkNode

What the link rule reads of a graph element: its holder links.
================
*/
export interface LinkNode {
	rootLink: number;
}

/*
================
rootLinkFlags

The holder links one element carries, from the ancestors its own links
name (undefined when the depth names none). A follow link carries the
holder's move when its ancestor is the holder or moves with it; a position
or matrix link carries the holder's turn when its ancestor is the holder
or its frame turns with it.
================
*/
export function rootLinkFlags(
	position: LinkNode | undefined,
	follow: LinkNode | undefined,
	matrix: LinkNode | undefined,
	root: LinkNode
): number {
	let flags = 0;
	if ( position && (position === root || (position.rootLink & LINK_MATRIX) !== 0) ) flags |= LINK_TURN;
	if ( follow && (follow === root || (follow.rootLink & LINK_TRANSLATE) !== 0) ) flags |= LINK_TRANSLATE;
	if ( matrix && (matrix === root || (matrix.rootLink & LINK_MATRIX) !== 0) ) flags |= LINK_MATRIX;
	return flags;
}

/*
================
followMatrix

Carry one drawn element matrix (at out[offset]) by its holder links, in
AF13D0's order: the position turned about the holder's tick position,
then moved by the holder's move, and the frame turned. The particle
shader mirrors this.
================
*/
export function followMatrix(
	flags: number,
	follow: ArrayLike<number>,
	followAt: number,
	out: Float32Array,
	offset: number
): void {
	if ( flags & LINK_TURN ) {
		const x = out[offset + 12]! - follow[followAt + FOLLOW_PIVOT]!,
			y = out[offset + 13]! - follow[followAt + FOLLOW_PIVOT + 1]!,
			z = out[offset + 14]! - follow[followAt + FOLLOW_PIVOT + 2]!;
		for ( let row = 0; row < 3; row++ ) {
			out[offset + 12 + row] = follow[followAt + row]! * x + follow[followAt + 4 + row]! * y +
				follow[followAt + 8 + row]! * z + follow[followAt + FOLLOW_PIVOT + row]!;
		}
	}
	if ( flags & LINK_TRANSLATE ) {
		for ( let row = 0; row < 3; row++ ) out[offset + 12 + row]! += follow[followAt + 12 + row]!;
	}
	if ( flags & LINK_MATRIX ) {
		for ( let column = 0; column < 3; column++ ) {
			const x = out[offset + column * 4]!, y = out[offset + column * 4 + 1]!, z = out[offset + column * 4 + 2]!;
			for ( let row = 0; row < 3; row++ ) {
				out[offset + column * 4 + row] = follow[followAt + row]! * x + follow[followAt + 4 + row]! * y +
					follow[followAt + 8 + row]! * z;
			}
		}
	}
}
