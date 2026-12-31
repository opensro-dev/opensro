/*
===========================================================================

show.ts - the five minute firework show, cue by cue

Port-only, custom (SRO_FIREWORKS). A show is a list of shots made from one
seed: the server names the seed, the place and the start, and every client
builds the same show and joins it wherever the clock stands.

The show stands around its middle in four batteries a quarter turn apart,
and every cue is fired from all four: the camera sees a quarter turn, so
whichever way a player looks, the whole show is in front of them. The game
camera looks down on its player and ends 19 degrees above the horizon, so
every shell bursts as high as that line lets it be seen whole (viewTop),
and close enough to stand in front of a town's houses.

===========================================================================
*/

import { fireworkKinds, kindNamed } from "./kinds";
import { seededRandom } from "./patterns";

export const SHOW_SECONDS = 300;
export const BATTERIES = 4;
// How long before its burst a shell leaves the ground, seconds.
export const RISE_SECONDS = 1.25;
const QUARTER = 1.5707963267948966;
// Where a battery's shots stand: metres from the middle, and how far to
// the side of the battery's line, radians.
const NEAR = 24;
const FAR = 46;
const SIDE = 0.42;
// The default camera stands so many metres behind the player and above the
// ground, and sees up to this slope (19 degrees).
const EYE_BACK = 8;
const EYE_UP = 2.9;
const VIEW_SLOPE = 0.344;
// The part of a shell's radius that stays under the line, and the lowest
// burst, metres.
const WHOLE = 0.82;
const LOWEST_BURST = 7;
// The answer to a steady cue: which of its neighbours, how much later (a
// share of the step) and how much nearer.
const ECHO_STEP = 3;
const ECHO_DELAY = 0.45;
const ECHO_DISTANCE = 0.75;
// Seconds between two pairs of the lasting fountains, and of the side shells.
const GLOW_STEP = 6;
const VEIL_STEP = 2.6;
// How far off the year stands: near enough to fill the view, and before
// Jangan's dragon for a player on its square.
const YEAR_FAR = 0.4;
// The last shot of the grand finale, seconds.
const LAST_CUE = 294;

/*
================
Shot

One firework of one battery. angle is about the middle, 0 along +z.
================
*/
export interface Shot {
	readonly at: number;
	readonly kind: number;
	readonly angle: number;
	readonly distance: number;
	readonly height: number;
	readonly seed: number;
}

type Cue = readonly [at: number, name: string, side?: number, far?: number];

/*
================
steady

One name after another, every so many seconds, wandering from side to
side, each answered from the other side by one of its neighbours.
================
*/
function steady( from: number, every: number, names: readonly string[], far = 1 ): Cue[] {
	const sides = [ 0, -0.8, 0.8, -0.4, 0.4 ];
	return names.flatMap( ( name, i ) => {
		const at = from + i * every, side = sides[i % sides.length]!, partner = names[(i + ECHO_STEP) % names.length]!;
		return [
			[ at, name, side, far ],
			[ at + every * ECHO_DELAY, partner, side > 0 ? side - 1.1 : side + 1.1, far * ECHO_DISTANCE ]
		] as Cue[];
	} );
}

/*
================
pair

The same firework left and right at once.
================
*/
function pair( at: number, name: string, side = 0.7, far = 1 ): Cue[] {
	return [ [ at, name, -side, far ], [ at, name, side, far ] ];
}

/*
================
volley

So many shells, spread from left to right in a quick run.
================
*/
function volley( at: number, names: readonly string[], step: number, far = 1 ): Cue[] {
	return names.map( ( name, i ) =>
		[ at + i * step, name, names.length === 1 ? 0 : i / (names.length - 1) * 2 - 1, far ] as const
	);
}

/*
================
glow

The ground never goes dark: a pair of fountains every few seconds from
the first cue to the last, wide and narrow in turn.
================
*/
function glow(): Cue[] {
	const names = [ "Golden Fountain", "Silver Fountain", "Rainbow Fountain" ], cues: Cue[] = [];
	for ( let i = 0; 8 + i * GLOW_STEP < LAST_CUE - GLOW_STEP; i++ ) {
		cues.push( ...pair( 8 + i * GLOW_STEP, names[i % names.length]!, i % 2 ? 1 : 0.45, i % 2 ? 0.5 : 0 ) );
	}
	return cues;
}

/*
================
veil

Small shells far out to both sides while a figure stands in the middle.
================
*/
function veil( from: number, to: number, names: readonly string[] ): Cue[] {
	const cues: Cue[] = [];
	for ( let i = 0; from + i * VEIL_STEP < to; i++ ) {
		cues.push( ...pair( from + i * VEIL_STEP, names[i % names.length]!, i % 2 ? 1.05 : 0.8, 1 ) );
	}
	return cues;
}

/*
================
cueList

The five minutes, part by part.
================
*/
function cueList(): readonly Cue[] {
	return [
		...glow(),
		...veil( 65, 116, [ "Azalea", "Thousand Flowers", "Turning Colours" ] ),
		...veil( 121, 168, [ "Two Hearts", "Azalea", "Half and Half" ] ),
		...veil( 201, 228, [ "Violet Dahlia", "Rainbow Shell", "Thousand Flowers" ] ),
		...veil( 251, 264, [ "Red Peony", "Emerald Crown", "Blue Chrysanthemum" ] ),
		// Opening: the ground lights up, then the first comets.
		...pair( 1, "Silver Fountain", 0.5, 0 ),
		[ 4, "Comet Fan", 0, 0.3 ],
		[ 6.5, "Comet Fan", 0, 0.3 ],
		...volley( 9, [ "Red Peony", "Emerald Crown", "Blue Chrysanthemum" ], 0.35 ),
		...pair( 11, "Golden Fountain", 0.8, 0 ),
		[ 13, "Kamuro" ],
		[ 16, "Mine", 0, 0.2 ],
		...volley( 17.5, [ "Azalea", "Turning Colours", "Azalea" ], 0.3 ),
		// Round shells, one after another.
		...steady( 21, 2.1, [
			"Violet Dahlia",
			"Two Hearts",
			"Half and Half",
			"Red Peony",
			"Rainbow Shell",
			"Ghost Shell",
			"Blue Chrysanthemum",
			"Azalea"
		] ),
		...pair( 30, "Rainbow Fountain", 0.6, 0 ),
		...volley(
			38.5,
			[ "Emerald Crown", "Violet Dahlia", "Rainbow Shell", "Violet Dahlia", "Emerald Crown" ],
			0.28
		),
		...steady( 42, 2.3, [ "Crossette", "Turning Colours", "Fire Crossette", "Two Hearts", "Crossette" ] ),
		[ 47, "Roman Candles", 0, 0.1 ],
		...volley( 54, [ "Fire Crossette", "Crossette", "Fire Crossette" ], 0.4 ),
		...pair( 57, "Mine", 0.8, 0.2 ),
		...volley( 58, [ "Thousand Flowers", "Shell of Shells", "Thousand Flowers" ], 0.6 ),
		// Figures in the sky.
		...steady( 64, 3, [
			"Heart",
			"Star",
			"Halo",
			"Butterfly",
			"Smile",
			"Atom",
			"Saturn",
			"Snowflake",
			"Diamond",
			"Cube",
			"Rose",
			"Double Helix",
			"Endless",
			"Galaxy"
		], 0.8 ),
		...pair( 66, "Catherine Wheel", 0.55, 0 ),
		...pair( 78, "Silver Fountain", 0.7, 0 ),
		...pair( 92, "Rainbow Fountain", 0.5, 0 ),
		[ 107, "Phoenix", 0, 0.7 ],
		...pair( 107.4, "Golden Willow", 0.75 ),
		...volley( 110, [ "Heart", "Heart", "Heart" ], 0.25, 0.8 ),
		...volley( 113.5, [ "Halo", "Star", "Halo" ], 0.25, 0.8 ),
		// Gold and silver rain.
		[ 118, "Waterfall", 0, 0 ],
		...steady( 120, 3.2, [
			"Golden Willow",
			"Silver Willow",
			"Kamuro",
			"Golden Palm",
			"Brocade Crown",
			"Emerald Palm",
			"Strobe Willow"
		] ),
		...pair( 131, "Golden Fountain", 0.7, 0 ),
		...volley( 143, [ "Golden Palm", "Emerald Palm", "Golden Palm" ], 0.5 ),
		...pair( 147, "Kamuro", 0.6 ),
		...volley( 151, [ "Silver Willow", "Strobe Willow", "Silver Willow" ], 0.6 ),
		[ 152, "Waterfall", 0, 0 ],
		...steady( 156, 2.4, [
			"Falling Leaves",
			"Brocade Crown",
			"Falling Leaves",
			"Golden Willow",
			"Falling Leaves"
		] ),
		// Fast and crackling.
		...pair( 168, "Mine", 0.6, 0.2 ),
		...steady( 170, 1.6, [
			"Silver Bees",
			"Dragon Eggs",
			"Golden Fish",
			"White Strobe",
			"Silver Bees",
			"Dragon Eggs",
			"Golden Fish",
			"White Strobe"
		] ),
		[ 172, "Comet Fan", 0, 0.3 ],
		[ 176, "Roman Candles", 0, 0.1 ],
		...volley( 184, [ "Golden Fish", "Silver Bees", "Golden Fish", "Silver Bees" ], 0.35 ),
		...volley( 187.5, [ "Dragon Eggs", "White Strobe", "Dragon Eggs" ], 0.5 ),
		...pair( 190, "Catherine Wheel", 0.55, 0 ),
		...steady( 192, 1.5, [
			"Shell of Shells",
			"Ghost Shell",
			"Thousand Flowers",
			"Half and Half",
			"Rainbow Shell",
			"Fire Crossette"
		] ),
		...pair( 201, "Phoenix", 0.6, 0.7 ),
		[ 202, "Kamuro" ],
		...volley( 205, [ "Butterfly", "Snowflake", "Butterfly" ], 0.3, 0.8 ),
		...pair( 208, "Rainbow Fountain", 0.8, 0 ),
		...volley( 209, [ "Turning Colours", "Azalea", "Turning Colours", "Azalea", "Turning Colours" ], 0.3 ),
		// A breath: hearts and slow gold.
		[ 214, "Heart", 0, 0.8 ],
		[ 217, "Golden Willow", -0.6 ],
		[ 219, "Golden Willow", 0.6 ],
		[ 222, "Falling Leaves" ],
		...pair( 224, "Silver Fountain", 0.5, 0 ),
		// The build-up.
		...volley( 228, [ "Mine", "Mine", "Mine" ], 0.25, 0.2 ),
		...steady( 230, 1.1, [
			"Red Peony",
			"Blue Chrysanthemum",
			"Emerald Crown",
			"Violet Dahlia",
			"Rainbow Shell",
			"Two Hearts",
			"Crossette",
			"Shell of Shells",
			"Golden Palm",
			"Azalea"
		] ),
		[ 236, "Roman Candles", 0, 0.1 ],
		...volley( 242, [ "Brocade Crown", "Emerald Palm", "Brocade Crown" ], 0.4 ),
		...pair( 245, "Comet Fan", 0.6, 0.3 ),
		...volley( 246.5, [ "Dragon Eggs", "Thousand Flowers", "Dragon Eggs" ], 0.35 ),
		...pair( 250, "Phoenix", 0.55, 0.9 ),
		...volley( 253, [ "Star", "Heart", "Star" ], 0.25, 0.8 ),
		// The year.
		...pair( 256, "Golden Fountain", 0.8, 0 ),
		[ 258, "2027", 0, YEAR_FAR ],
		...pair( 262.5, "White Strobe", 0.9 ),
		// Grand finale.
		[ 264, "Waterfall", 0, 0 ],
		...pair( 266, "Rainbow Fountain", 0.5, 0 ),
		...volley(
			266,
			[ "Red Peony", "Turning Colours", "Blue Chrysanthemum", "Turning Colours", "Red Peony" ],
			0.22
		),
		...pair( 268, "Comet Fan", 0.5, 0.3 ),
		...volley(
			269,
			[ "Shell of Shells", "Rainbow Shell", "Thousand Flowers", "Rainbow Shell", "Shell of Shells" ],
			0.25
		),
		...volley( 271.5, [ "Crossette", "Fire Crossette", "Crossette", "Fire Crossette" ], 0.25 ),
		...volley( 273.5, [ "Mine", "Mine", "Mine", "Mine", "Mine" ], 0.15, 0.2 ),
		...volley( 274.5, [ "Emerald Crown", "Azalea", "Violet Dahlia", "Azalea", "Emerald Crown" ], 0.2 ),
		...volley( 276.5, [ "Golden Palm", "Emerald Palm", "Golden Palm" ], 0.3 ),
		...pair( 278, "Comet Fan", 0.8, 0.3 ),
		...volley( 279, [ "Silver Bees", "Golden Fish", "Silver Bees", "Golden Fish", "Silver Bees" ], 0.18 ),
		...volley( 280.5, [ "Dragon Eggs", "White Strobe", "Dragon Eggs", "White Strobe", "Dragon Eggs" ], 0.2 ),
		...volley( 282.5, [ "Rainbow Shell", "Two Hearts", "Turning Colours", "Two Hearts", "Rainbow Shell" ], 0.18 ),
		...volley( 284, [ "Mine", "Mine", "Mine", "Mine", "Mine" ], 0.1, 0.2 ),
		...volley( 285, [ "Brocade Crown", "Strobe Willow", "Brocade Crown" ], 0.3 ),
		[ 287, "2027", 0, YEAR_FAR ],
		...volley( 289.5, [ "Kamuro", "Brocade Crown", "Kamuro", "Brocade Crown", "Kamuro" ], 0.25 ),
		...volley( 292, [ "Kamuro", "Kamuro", "Kamuro", "Kamuro", "Kamuro" ], 0.12 ),
		[ LAST_CUE, "Kamuro" ]
	];
}

/*
================
burstHeight

The highest burst whose stars the default camera still sees.
================
*/
export function burstHeight( distance: number, size: number ): number {
	return Math.max( LOWEST_BURST, EYE_UP + (distance + EYE_BACK) * VIEW_SLOPE - size * WHOLE );
}

/*
================
buildShow

The show of a seed, by burst time. The cues are the same in every show;
the seed moves each shot a little. facing is the way the player looked
when it began (radians, 0 along +Z): one battery stands right ahead of
them, so nobody has the year half out of the picture.
================
*/
export function buildShow( seed: number, facing: number ): Shot[] {
	const kinds = fireworkKinds(), random = seededRandom( seed ), shots: Shot[] = [];
	for ( const [at, name, side = 0, far = 1] of cueList() ) {
		const kind = kindNamed( kinds, name ), row = kinds[kind]!;
		const angle = facing + side * SIDE + 0.08 * (random() - 0.5);
		const distance = NEAR + (FAR - NEAR) * far + 5 * (random() - 0.5);
		const height = row.ground ?
			0 :
			burstHeight( distance, row.size ) - 1.5 * random();
		const star = Math.floor( random() * 0x7FFFFFFF );
		for ( let k = 0; k < BATTERIES; k++ ) {
			shots.push( { at, kind, angle: angle + k * QUARTER, distance, height, seed: star + k } );
		}
	}
	return shots.sort( ( a, b ) => a.at - b.at );
}
