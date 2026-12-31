/*
===========================================================================

board-art.ts - small pixel emblems and shared ink for the game boards

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
type Color = readonly [number, number, number, number];

export const JADE = [ .42, .94, .79, 1 ] as const;
export const SKY = [ .51, .79, 1, 1 ] as const;
export const AMBER = [ 1, .8, .39, 1 ] as const;
export const INK = [ .025, .07, .11, .62 ] as const;
export const STRIPE = [ .43, .68, .85, .085 ] as const;
// Horizontal runs [x, y, width] on a nine-pixel grid.
const MARKS = {
	"crown": [ [ 0, 0, 1 ], [ 4, 0, 1 ], [ 8, 0, 1 ], [ 0, 1, 2 ], [ 3, 1, 3 ], [ 7, 1, 2 ], [ 0, 2, 9 ], [ 1, 3, 7 ], [
		1,
		5,
		7
	] ],
	"sword": [ [ 6, 0, 3 ], [ 5, 1, 4 ], [ 4, 2, 4 ], [ 1, 3, 1 ], [ 3, 3, 4 ], [ 2, 4, 4 ], [ 2, 5, 3 ], [ 1, 6, 1 ], [
		5,
		6,
		1
	], [ 0, 7, 1 ] ],
	"shield": [
		[ 4, 0, 1 ],
		[ 1, 1, 7 ],
		[ 1, 2, 1 ],
		[ 4, 2, 1 ],
		[ 7, 2, 1 ],
		[ 1, 3, 1 ],
		[ 4, 3, 1 ],
		[ 7, 3, 1 ],
		[ 2, 4, 1 ],
		[ 4, 4, 1 ],
		[ 6, 4, 1 ],
		[ 2, 5, 1 ],
		[ 4, 5, 1 ],
		[ 6, 5, 1 ],
		[ 3, 6, 3 ],
		[ 4, 7, 1 ]
	],
	"check": [ [ 7, 0, 2 ], [ 6, 1, 2 ], [ 5, 2, 2 ], [ 0, 3, 2 ], [ 4, 3, 2 ], [ 1, 4, 4 ], [ 2, 5, 2 ] ],
	"medal": [
		[ 0, 0, 2 ],
		[ 7, 0, 2 ],
		[ 1, 1, 2 ],
		[ 6, 1, 2 ],
		[ 2, 2, 2 ],
		[ 5, 2, 2 ],
		[ 3, 3, 3 ],
		[ 2, 4, 2 ],
		[ 5, 4, 2 ],
		[ 2, 5, 5 ],
		[ 3, 6, 3 ]
	],
	"clock": [
		[ 2, 0, 5 ],
		[ 1, 1, 1 ],
		[ 4, 1, 1 ],
		[ 7, 1, 1 ],
		[ 0, 2, 1 ],
		[ 4, 2, 1 ],
		[ 8, 2, 1 ],
		[ 0, 3, 1 ],
		[ 4, 3, 1 ],
		[ 8, 3, 1 ],
		[ 0, 4, 1 ],
		[ 4, 4, 3 ],
		[ 8, 4, 1 ],
		[ 0, 5, 1 ],
		[ 8, 5, 1 ],
		[ 1, 6, 1 ],
		[ 7, 6, 1 ],
		[ 2, 7, 5 ]
	],
	"eye": [
		[ 3, 0, 3 ],
		[ 1, 1, 2 ],
		[ 6, 1, 2 ],
		[ 0, 2, 1 ],
		[ 4, 2, 1 ],
		[ 8, 2, 1 ],
		[ 0, 3, 1 ],
		[ 3, 3, 3 ],
		[ 8, 3, 1 ],
		[ 0, 4, 1 ],
		[ 4, 4, 1 ],
		[ 8, 4, 1 ],
		[ 1, 5, 2 ],
		[ 6, 5, 2 ],
		[ 3, 6, 3 ]
	]
} as const;
export type Mark = keyof typeof MARKS;
type Slab = { kind: "rect"; rect: UiRect; color: Color; };

/*
================
emblem

Paint one solid quad for each run.
================
*/
export function emblem( name: Mark, x: number, y: number, color: Color, size = 1 ): Slab[] {
	return MARKS[name].map( ( [dx, dy, width] ) => ({
		kind: "rect",
		rect: [ x + dx * size, y + dy * size, width * size, size ],
		color
	}) );
}
