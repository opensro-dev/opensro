/*
===========================================================================

kinds.ts - the fifty kinds of firework

Port-only, custom (SRO_FIREWORKS). A kind is a pattern (patterns.ts) and how
its stars burn: how fast they fly, how the air holds them, how long they
glow, what they leave behind and in which colours. Lengths are metres,
times are seconds. A show names a kind by its place in this list, so new
kinds go to the end.

===========================================================================
*/

import {
	arms,
	ball,
	breaking,
	curtain,
	curve,
	digits,
	edges,
	fan,
	fountain,
	joined,
	layered,
	painted,
	type Pattern,
	polygon,
	ring,
	starPoints,
	swarm,
	tilted,
	wheel
} from "./patterns";

export type Colour = readonly [number, number, number];

const TURN = 6.283185307179586;
const RED = [ 1, 0.13, 0.08 ] as const;
const ORANGE = [ 1, 0.42, 0.08 ] as const;
const GOLD = [ 1, 0.63, 0.2 ] as const;
const LEMON = [ 1, 0.9, 0.25 ] as const;
const GREEN = [ 0.2, 1, 0.28 ] as const;
const AQUA = [ 0.15, 0.95, 0.9 ] as const;
const BLUE = [ 0.2, 0.4, 1 ] as const;
const VIOLET = [ 0.6, 0.25, 1 ] as const;
const MAGENTA = [ 1, 0.2, 0.75 ] as const;
const PINK = [ 1, 0.48, 0.66 ] as const;
const SILVER = [ 0.88, 0.94, 1 ] as const;
const EMBER = [ 1, 0.28, 0.05 ] as const;
// A change of the kinds whose stars take a hue of the rainbow by their mix.
const RAINBOW = -1;

/*
================
Kind

size is the figure's radius when its stars have slowed down. A kind on the
ground (ground) starts where it is lit and has no rising comet.
================
*/
export interface Kind {
	readonly name: string;
	readonly pattern: Pattern;
	readonly size: number;
	readonly life: number;
	readonly colours: readonly [Colour, Colour, Colour];
	// The share of its life after which a star takes the second colour, or
	// RAINBOW.
	readonly change: number;
	readonly drag: number;
	readonly gravity: number;
	// The glowing line behind a star: how many seconds of its way, how wide.
	readonly trail: number;
	readonly width: number;
	readonly head: number;
	// The sparks a star drops: how many glow at once, how long, how far.
	readonly sparks: number;
	readonly sparkLife: number;
	readonly sparkSpread: number;
	// Flashes a second, and the share of stars that end in a crackle.
	readonly strobe: number;
	readonly crackle: number;
	readonly glow: number;
	readonly ground: boolean;
	// A flat figure is turned to face the middle of the show.
	readonly flat: boolean;
	readonly sound: "burst" | "small" | "deep" | "spray" | "spin" | "shot";
}

const BASE = {
	size: 9,
	life: 2.3,
	change: 2,
	drag: 1.9,
	gravity: 1.5,
	trail: 0.28,
	width: 0.09,
	head: 0.34,
	sparks: 0,
	sparkLife: 0.8,
	sparkSpread: 0.5,
	strobe: 0,
	crackle: 0,
	glow: 1,
	ground: false,
	flat: false,
	sound: "burst"
} as const;
// Long gold rain: the stars slow down at once and hang.
const RAIN = {
	life: 4.2,
	drag: 2.2,
	gravity: 2.1,
	trail: 1.1,
	width: 0.07,
	head: 0.2,
	sparks: 12,
	sparkLife: 1.3,
	sparkSpread: 0.35,
	sound: "deep"
} as const;
// A figure drawn in the air: no drooping, crisp stars.
const FIGURE = { drag: 2.8, gravity: 0.35, trail: 0.1, head: 0.42, life: 2.7, flat: true } as const;
// Jets that burn on the ground.
const JET = { ground: true, gravity: 7, drag: 0.6, trail: 0.12, width: 0.05, head: 0.13, sound: "spray" } as const;

/*
================
kind
================
*/
function kind( name: string, pattern: Pattern, colours: readonly Colour[], burn: Partial<Kind> = {} ): Kind {
	const first = colours[0]!;
	return { ...BASE, name, pattern, colours: [ first, colours[1] ?? first, colours[2] ?? first ], ...burn };
}

/*
================
core

A small bright heart inside a shell, in the third colour.
================
*/
function core( count: number ): Pattern {
	return random =>
		ball( count )( random ).map( s => ({
			...s,
			velocity: [ s.velocity[0] * 0.33, s.velocity[1] * 0.33, s.velocity[2] * 0.33 ] as const,
			mix: 1,
			life: 0.7
		}) );
}

/*
================
heart

================
*/
function heart( part: number ): [number, number] {
	const t = part * TURN;
	return [
		Math.sin( t ) ** 3,
		(13 * Math.cos( t ) - 5 * Math.cos( 2 * t ) - 2 * Math.cos( 3 * t ) - Math.cos( 4 * t )) / 16
	];
}

/*
================
butterfly

Fay's curve, one turn of it.
================
*/
function butterfly( part: number ): [number, number] {
	const t = part * TURN, r = Math.exp( Math.cos( t ) ) - 2 * Math.cos( 4 * t ) + Math.sin( t / 12 ) ** 5;
	return [ Math.sin( t ) * r / 3.2, Math.cos( t ) * r / 3.2 ];
}

/*
================
galaxy

Three arms winding out from the middle.
================
*/
function galaxy( part: number ): [number, number] {
	const arm = Math.floor( part * 3 ),
		k = part * 3 - arm,
		angle = arm * TURN / 3 + k * TURN * 0.8,
		r = 0.08 + 0.92 * k;
	return [ Math.cos( angle ) * r, Math.sin( angle ) * r ];
}

/*
================
rose
================
*/
function rose( part: number ): [number, number] {
	const t = part * TURN, r = 0.35 + 0.65 * Math.abs( Math.cos( 3 * t ) );
	return [ Math.cos( t ) * r, Math.sin( t ) * r ];
}

/*
================
snowflake

Six arms with two pairs of side branches each.
================
*/
function snowflake( part: number ): [number, number] {
	const arm = Math.floor( part * 6 ), k = part * 6 - arm, angle = arm * TURN / 6 + TURN / 12;
	let along = k / 0.5, side = 0;
	if ( k >= 0.5 ) {
		const branch = Math.floor( (k - 0.5) * 8 ), out = (k - 0.5) * 8 - branch;
		along = (branch < 2 ? 0.45 : 0.75) + 0.2 * out;
		side = (branch % 2 ? 1 : -1) * 0.24 * out;
	}
	return [
		Math.cos( angle ) * along - Math.sin( angle ) * side,
		Math.sin( angle ) * along + Math.cos( angle ) * side
	];
}

/*
================
helix

Two strands winding about each other.
================
*/
function helix( part: number ): [number, number, number] {
	const strand = part < 0.5 ? 0 : 1, k = part * 2 - strand, angle = k * TURN * 2 + strand * Math.PI;
	return [ Math.cos( angle ) * 0.45, k * 2 - 1, Math.sin( angle ) * 0.45 ];
}

/*
================
infinity
================
*/
function infinity( part: number ): [number, number] {
	const t = part * TURN, k = 1.2 / (1 + Math.sin( t ) ** 2);
	return [ Math.cos( t ) * k, Math.sin( t ) * Math.cos( t ) * k ];
}

/*
================
wings

A phoenix: two wings of feathers, a body and a long tail.
================
*/
function wings( part: number ): [number, number] {
	if ( part > 0.86 ) {
		const k = (part - 0.86) / 0.14;
		return [ 0.12 * Math.sin( k * 9 ), 0.45 - 1.4 * k ];
	}
	const side = part < 0.43 ? -1 : 1,
		along = (part % 0.43) / 0.43,
		feather = Math.floor( along * 7 ),
		k = along * 7 - feather;
	const reach = 0.35 + 0.65 * feather / 6, drop = 0.75 * (1 - feather / 6);
	return [
		side * reach * (0.25 + 0.75 * k),
		0.15 + 0.75 * Math.sin( k * 1.4 ) * (0.35 + feather / 9) - drop * k * k
	];
}

/*
================
shiftedRing

A ring beside the middle: eyes and dots.
================
*/
function shiftedRing( count: number, x: number, y: number, size: number, mix = 0 ): Pattern {
	return curve(
		count,
		part => [ x + Math.cos( part * TURN ) * size, y + Math.sin( part * TURN ) * size ],
		() => mix
	);
}

const GEM = [ [ 1, 0, 0 ], [ -1, 0, 0 ], [ 0, 1.2, 0 ], [ 0, -1.2, 0 ], [ 0, 0, 1 ], [ 0, 0, -1 ] ] as const;
// The length of a diamond's edge and of a cube's, and half that cube.
const GEM_EDGE = 1.5620499351813308;
const CUBE_EDGE = 1.24;
const CUBE_HALF = 0.62;

/*
================
cubeCorners

The bits of a corner's number say which end of x, y and z it is at.
================
*/
function cubeCorners() {
	const end = ( bit: number ) => bit ? CUBE_HALF : -CUBE_HALF;
	return Array.from( { length: 8 }, ( _, i ) => [ end( i & 4 ), end( i & 2 ), end( i & 1 ) ] as const );
}

/*
================
fireworkKinds

The fifty kinds. A kind's place in the list is its number everywhere.
================
*/
export function fireworkKinds(): readonly Kind[] {
	return [
		// Round shells.
		kind( "Red Peony", joined( ball( 420 ), core( 70 ) ), [ RED, RED, LEMON ] ),
		kind( "Blue Chrysanthemum", joined( ball( 360 ), core( 60 ) ), [ BLUE, AQUA, SILVER ], {
			trail: 0.75,
			change: 0.55
		} ),
		kind( "Violet Dahlia", joined( ball( 130, 0.12 ), core( 80 ) ), [ VIOLET, PINK, LEMON ], {
			head: 0.7,
			width: 0.16,
			trail: 0.4,
			change: 0.6
		} ),
		kind( "Two Hearts", layered( 380, 150, 0.45 ), [ GREEN, GREEN, MAGENTA ] ),
		kind( "Turning Colours", ball( 440 ), [ RED, GREEN ], { change: 0.45, life: 2.7 } ),
		kind( "Half and Half", painted( 440, v => v[0] > 0 ? 1 : 0 ), [ AQUA, AQUA, ORANGE ] ),
		kind( "Rainbow Shell", painted( 520, v => (v[1] + 1) * 0.42 ), [ RED, LEMON, VIOLET ], {
			change: RAINBOW,
			life: 2.8
		} ),
		kind( "Ghost Shell", painted( 480, () => 0, v => (v[0] + 1) * 0.45 ), [ SILVER, AQUA ], {
			change: 0.4,
			life: 1.9
		} ),
		kind( "Azalea", layered( 260, 240, 0.68 ), [ MAGENTA, PINK, SILVER ], { change: 0.65, head: 0.44 } ),
		kind( "Emerald Crown", joined( ball( 320, 0.03 ), core( 60 ) ), [ GREEN, GOLD, SILVER ], {
			trail: 0.6,
			change: 0.7,
			sparks: 5,
			size: 10
		} ),
		// Gold and silver rain.
		kind( "Golden Willow", ball( 210, 0.2 ), [ GOLD, EMBER ], { ...RAIN, size: 10, change: 0.7 } ),
		kind( "Kamuro", ball( 330, 0.08 ), [ GOLD, GOLD ], { ...RAIN, size: 13, life: 5, sparks: 14 } ),
		kind( "Brocade Crown", ball( 300 ), [ LEMON, GOLD ], { ...RAIN, size: 12, crackle: 0.5, change: 0.5 } ),
		kind( "Silver Willow", ball( 220, 0.2 ), [ SILVER, BLUE ], { ...RAIN, size: 10, change: 0.6 } ),
		kind( "Strobe Willow", ball( 210, 0.15 ), [ GOLD, SILVER ], { ...RAIN, size: 11, strobe: 9, change: 0.5 } ),
		kind( "Golden Palm", arms( 13, 12, 0.12 ), [ GOLD, ORANGE ], {
			size: 11,
			trail: 0.9,
			width: 0.2,
			head: 0.5,
			life: 2.9,
			sparks: 10,
			sound: "deep"
		} ),
		kind( "Emerald Palm", arms( 11, 12, 0.12 ), [ GREEN, SILVER ], {
			size: 10,
			trail: 0.8,
			width: 0.18,
			head: 0.5,
			life: 2.7,
			sparks: 6,
			sound: "deep"
		} ),
		kind( "Falling Leaves", ball( 130, 0.45 ), [ ORANGE, RED, LEMON ], {
			drag: 3.4,
			gravity: 3.2,
			life: 5.2,
			trail: 0.05,
			head: 0.55,
			strobe: 1.6,
			size: 9
		} ),
		// Shells that break again.
		kind( "Crossette", breaking( 44, 4, 0.75, 0.55 ), [ SILVER, AQUA ], {
			trail: 0.6,
			width: 0.12,
			life: 2.1,
			change: 0.4
		} ),
		kind( "Fire Crossette", breaking( 60, 4, 0.6, 0.5 ), [ ORANGE, GOLD ], {
			trail: 0.7,
			width: 0.12,
			sparks: 5,
			life: 2.4,
			change: 0.4
		} ),
		kind( "Shell of Shells", breaking( 20, 34, 0.85, 0.42 ), [ MAGENTA, BLUE, LEMON ], {
			life: 2.7,
			size: 12,
			change: 0.45
		} ),
		kind( "Thousand Flowers", breaking( 46, 18, 1, 0.24 ), [ PINK, GREEN, LEMON ], {
			life: 2.6,
			size: 12,
			change: 0.5,
			head: 0.3
		} ),
		kind( "Dragon Eggs", ball( 340, 0.25 ), [ EMBER, GOLD ], { crackle: 1, life: 2.4, sparks: 3, change: 0.55 } ),
		kind( "Golden Fish", swarm( 160, 0.8, 0.7 ), [ LEMON, GOLD ], {
			life: 2.9,
			trail: 0.45,
			sparks: 6,
			drag: 1.4,
			size: 9
		} ),
		kind( "Silver Bees", swarm( 200, 1.2, 0.5 ), [ SILVER, AQUA ], { life: 2.4, trail: 0.35, drag: 1.6, size: 8 } ),
		kind( "White Strobe", ball( 320, 0.3 ), [ SILVER ], { strobe: 11, life: 3.6, trail: 0, head: 0.6, drag: 2.6 } ),
		// Figures.
		kind(
			"Heart",
			joined(
				curve( 130, heart ),
				curve( 60, part => [ heart( part )[0] * 0.55, heart( part )[1] * 0.55 ], () => 1 )
			),
			[ RED, RED, PINK ],
			{ ...FIGURE, size: 7.5 }
		),
		kind(
			"Star",
			joined(
				polygon( 140, starPoints( 5, 0.42 ) ),
				polygon( 60, starPoints( 5, 0.42 ).map( ( [x, y] ) => [ x * 0.5, y * 0.5 ] as const ), 1 )
			),
			[ LEMON, LEMON, SILVER ],
			{ ...FIGURE, size: 7.5 }
		),
		kind( "Halo", ring( 150 ), [ AQUA, BLUE ], { ...FIGURE, size: 8, change: 0.5 } ),
		kind(
			"Atom",
			joined(
				tilted( ring( 90 ), 1.2, 0 ),
				tilted( ring( 90, 1, 1 ), 1.2, 1.05 ),
				tilted( ring( 90 ), 1.2, 2.1 ),
				ball( 30, 0.5, { life: 1.1 } )
			),
			[ AQUA, AQUA, VIOLET ],
			{ ...FIGURE, size: 8 }
		),
		kind(
			"Saturn",
			joined( random =>
				ball( 170 )( random ).map( s => ({
					...s,
					velocity: [ s.velocity[0] * 0.5, s.velocity[1] * 0.5, s.velocity[2] * 0.5 ] as const
				}) ), tilted( ring( 130, 1, 1 ), 1.25, 0.35 ) ),
			[ GOLD, ORANGE, SILVER ],
			{ ...FIGURE, size: 8.5 }
		),
		kind( "Galaxy", curve( 260, galaxy, part => part * 3 % 1 * 0.8 + 0.1 ), [ SILVER, BLUE, VIOLET ], {
			...FIGURE,
			size: 7.5,
			trail: 0.3,
			change: RAINBOW
		} ),
		kind( "Butterfly", curve( 260, butterfly, part => Math.abs( part - 0.5 ) * 2 ), [ ORANGE, ORANGE, VIOLET ], {
			...FIGURE,
			size: 8
		} ),
		kind(
			"Smile",
			joined(
				ring( 120 ),
				shiftedRing( 22, -0.36, 0.3, 0.1, 1 ),
				shiftedRing( 22, 0.36, 0.3, 0.1, 1 ),
				curve(
					46,
					part => [
						Math.cos( Math.PI * (1.15 + 0.7 * part) ) * 0.6,
						Math.sin( Math.PI * (1.15 + 0.7 * part) ) * 0.6
					],
					() => 1
				)
			),
			[ LEMON, LEMON, SILVER ],
			{ ...FIGURE, size: 7.5 }
		),
		kind( "Cube", edges( cubeCorners(), CUBE_EDGE, 20 ), [ GREEN, AQUA ], { ...FIGURE, size: 8, change: 0.5 } ),
		kind( "Diamond", edges( GEM, GEM_EDGE, 20 ), [ AQUA, SILVER ], { ...FIGURE, size: 7.5, change: 0.5 } ),
		kind( "Snowflake", curve( 270, snowflake ), [ SILVER, AQUA ], { ...FIGURE, size: 8, strobe: 3 } ),
		kind(
			"Rose",
			joined(
				curve( 170, rose ),
				curve( 80, part => [ rose( part )[0] * 0.5, rose( part )[1] * 0.5 ], () => 1 )
			),
			[ MAGENTA, RED, PINK ],
			{ ...FIGURE, size: 7.5, change: 0.6 }
		),
		kind( "Double Helix", curve( 200, helix, part => part < 0.5 ? 0 : 1 ), [ GREEN, GREEN, MAGENTA ], {
			...FIGURE,
			size: 8.5
		} ),
		kind( "Endless", curve( 190, infinity, part => part ), [ VIOLET, VIOLET, AQUA ], { ...FIGURE, size: 8.5 } ),
		kind( "Phoenix", curve( 330, wings, part => part > 0.86 ? 1 : 0 ), [ ORANGE, RED, LEMON ], {
			...FIGURE,
			size: 9.5,
			life: 3.4,
			trail: 0.35,
			sparks: 4,
			change: 0.55,
			sound: "deep"
		} ),
		kind( "2027", digits( "2027" ), [ LEMON, GOLD, SILVER ], {
			...FIGURE,
			size: 13,
			life: 4.8,
			drag: 3.2,
			gravity: 0.25,
			head: 0.5,
			change: 0.6,
			sound: "deep"
		} ),
		// On the ground.
		kind( "Silver Fountain", fountain( 1500, 9, 0.16 ), [ SILVER, SILVER ], {
			...JET,
			size: 17,
			life: 1.9,
			sparks: 2,
			sparkLife: 0.4
		} ),
		kind( "Golden Fountain", fountain( 1500, 9, 0.2 ), [ GOLD, EMBER ], {
			...JET,
			size: 16,
			life: 2,
			sparks: 2,
			sparkLife: 0.5,
			change: 0.5,
			crackle: 0.15
		} ),
		kind( "Rainbow Fountain", fountain( 1500, 9, 0.19, part => part * 5 % 1 ), [ MAGENTA, AQUA, GREEN ], {
			...JET,
			size: 16,
			life: 1.9,
			change: RAINBOW
		} ),
		kind( "Catherine Wheel", wheel( 1400, 8, 14, 4 ), [ GOLD, ORANGE, SILVER ], {
			...JET,
			gravity: 4,
			size: 7,
			life: 1,
			flat: true,
			sound: "spin"
		} ),
		kind( "Waterfall", curtain( 1600, 10, 26 ), [ SILVER, GOLD ], {
			...JET,
			gravity: 5.5,
			drag: 0.9,
			size: 5,
			life: 2.1,
			trail: 0.2,
			flat: true,
			change: 0.5
		} ),
		kind( "Mine", fountain( 420, 0.12, 0.42 ), [ RED, LEMON, AQUA ], {
			...JET,
			size: 20,
			life: 2.2,
			trail: 0.4,
			width: 0.09,
			head: 0.3,
			change: 0.55,
			sound: "shot"
		} ),
		kind( "Roman Candles", fan( 14, 0.4, 5 ), [ GREEN, GREEN, MAGENTA ], {
			...JET,
			size: 21,
			life: 1.6,
			trail: 0.35,
			width: 0.22,
			head: 0.9,
			sparks: 14,
			sound: "shot"
		} ),
		kind( "Comet Fan", fan( 21, 0.85, 1.1 ), [ GOLD, SILVER, LEMON ], {
			...JET,
			size: 22,
			life: 1.7,
			trail: 0.5,
			width: 0.2,
			head: 0.7,
			sparks: 18,
			sparkLife: 0.9,
			crackle: 0.3,
			sound: "shot"
		} )
	];
}

/*
================
kindNamed
================
*/
export function kindNamed( kinds: readonly Kind[], name: string ): number {
	const index = kinds.findIndex( row => row.name === name );
	if ( index < 0 ) throw Error( "Unknown firework " + name );
	return index;
}
