/*
===========================================================================

shells.ts - the shells burning now, as the renderer draws them

Port-only, custom (SRO_FIREWORKS). Turns a show and the time since its
start into the frame's shell records, the light they throw and the sounds
that became due. Shells the camera cannot see are left out; their light
still counts. Lengths leave here in world units.

A shot's record hardly changes while it burns, so it is written once and
copied into the frame's own arrays; a frame allocates nothing per shell.

===========================================================================
*/

import { type Colour, fireworkKinds, type Kind } from "./kinds";
import { packPattern, STAR_FLOATS } from "./patterns";
import { RISE_SECONDS, type Shot } from "./show";

// World units in a metre.
export const UNIT = 10;
export const SHELL_FLOATS = 36;
export const LIGHT_FLOATS = 8;
export const MOST_LIGHTS = 12;
// The most shells of one frame; a finale has about seventy.
export const MOST_SHELLS = 160;
// Where a record holds what its frame fills in: the place, the age and the
// ground under it.
const AGE = 3;
const FLOOR = 34;
// The power of a lamp whose light is chosen already.
const TAKEN = -1;
// How long a burst's flash is drawn, seconds.
const FLASH_SECONDS = 0.7;
// The smoke hangs on after the last star.
const SMOKE_SECONDS = 7.5;
const RISE_DRAG = 0.5;
const RISE_GRAVITY = 6;
const RISE_SPARKS = 28;
const RISE_COLOUR = [ 1, 0.72, 0.36 ] as const;
// How far a shell lights its surroundings, metres, and how strongly.
const LIGHT_REACH = 15;
const BURST_LIGHT = 3.2;
const BURN_LIGHT = 1.3;
const JET_LIGHT = 0.8;
const PATTERN_SEED = 2027;

export type Point = readonly [number, number, number];

/*
================
ShellRow

What the draw calls need of a record. The rows belong to the frame and are
written again by the next one.
================
*/
export interface ShellRow {
	stars: number;
	sparks: number;
	trail: boolean;
	smoke: boolean;
	flash: boolean;
}

/*
================
ShellFrame

One frame's shells and lights, valid until the next frame of the show.
================
*/
export interface ShellFrame {
	readonly shells: Float32Array<ArrayBuffer>;
	readonly rows: readonly ShellRow[];
	readonly lights: Float32Array<ArrayBuffer>;
}

/*
================
ShellScene

Where the show stands in the picture's space (its ground is taken as level
with the middle), whether a ball can be seen, and the share of the stars
this device draws.
================
*/
export interface ShellScene {
	readonly middle: Point;
	readonly density: number;
	visible( x: number, y: number, z: number, radius: number ): boolean;
}

/*
================
createStarTable

Every kind's stars in one list, the rising comet's single star last, and
where each kind begins. step packs the next kinds and answers the table
once all are in: made at once it would hold a frame up.
================
*/
export function createStarTable() {
	const kinds = fireworkKinds(), packed: Float32Array[] = [];
	return {
		step( count: number ): StarTable | null {
			for ( let i = 0; i < count && packed.length < kinds.length; i++ ) {
				packed.push( packPattern( kinds[packed.length]!.pattern, PATTERN_SEED + packed.length ) );
			}
			return packed.length < kinds.length ? null : joined( kinds, packed );
		}
	};
}

/*
================
joined
================
*/
function joined( kinds: readonly Kind[], packed: readonly Float32Array[] ): StarTable {
	const parts = [ ...packed, packPattern( () => [ { velocity: [ 0, 0, 0 ], life: 1 } ], PATTERN_SEED ) ];
	const first: number[] = [], count = parts.map( part => part.length / STAR_FLOATS );
	let next = 0;
	for ( const n of count ) {
		first.push( next );
		next += n;
	}
	const stars = new Float32Array( next * STAR_FLOATS );
	parts.forEach( ( part, i ) => stars.set( part, first[i]! * STAR_FLOATS ) );
	return { kinds, stars, first, count };
}

/*
================
StarTable
================
*/
export interface StarTable {
	readonly kinds: readonly Kind[];
	readonly stars: Float32Array<ArrayBuffer>;
	readonly first: readonly number[];
	readonly count: readonly number[];
}

/*
================
kindSeconds

How long a kind burns after it is lit, the last star's delay included.
================
*/
export function kindSeconds( table: StarTable, kind: number ): number {
	const from = table.first[kind]! * STAR_FLOATS, to = from + table.count[kind]! * STAR_FLOATS;
	let last = 0;
	for ( let i = from; i < to; i += STAR_FLOATS ) last = Math.max( last, table.stars[i + 3]! );
	return last + table.kinds[kind]!.life * 1.2;
}

/*
================
slowed

The metres a speed of one covers in t seconds under drag k.
================
*/
function slowed( k: number, t: number ) {
	return (1 - Math.exp( -k * t )) / k;
}

/*
================
burstRecord

A burst's record (fireworks-shader.ts Shell) but for what its frame fills
in.
================
*/
function burstRecord(
	row: Kind,
	shot: Shot,
	first: number,
	sparks: number
): number[] {
	const force = row.size / slowed( row.drag, row.life );
	return [
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		force * UNIT,
		...row.colours[0],
		row.glow,
		...row.colours[1],
		row.change,
		...row.colours[2],
		row.head * UNIT,
		row.drag,
		row.gravity * UNIT,
		row.life,
		row.trail,
		row.width * UNIT,
		row.sparkLife,
		row.sparkSpread,
		row.strobe,
		row.crackle,
		Math.max( 1, sparks ),
		first,
		row.ground ? 0 : 1,
		row.flat ? Math.sin( shot.angle ) : 0,
		row.flat ? Math.cos( shot.angle ) : 1,
		0,
		shot.seed % 997
	];
}

/*
================
riseRecord

The comet that carries a shell up: thrown so that it arrives at the
burst when the time comes.
================
*/
function riseRecord( shot: Shot, first: number ): number[] {
	const f = slowed( RISE_DRAG, RISE_SECONDS );
	const up = (shot.height + RISE_GRAVITY * (RISE_SECONDS - f) / RISE_DRAG) / f;
	return [
		0,
		0,
		0,
		0,
		0,
		up * UNIT,
		0,
		0,
		...RISE_COLOUR,
		0.8,
		...RISE_COLOUR,
		2,
		...RISE_COLOUR,
		0.3 * UNIT,
		RISE_DRAG,
		RISE_GRAVITY * UNIT,
		RISE_SECONDS * 1.6,
		0.22,
		0.1 * UNIT,
		0.7,
		0.35,
		0,
		0,
		RISE_SPARKS,
		first,
		0,
		0,
		1,
		0,
		shot.seed % 991
	];
}

/*
================
createShellFrames

One show's frames. table is the star table the renderer holds.
================
*/
export function createShellFrames( table: StarTable, show: readonly Shot[] ) {
	const seconds = table.kinds.map( ( _, kind ) => kindSeconds( table, kind ) );
	const longest = Math.max( ...seconds, SMOKE_SECONDS );
	const comet = table.first[table.kinds.length]!;
	// Where each shot stands from the middle, world units.
	const east = Float64Array.from( show, shot => Math.sin( shot.angle ) * shot.distance * UNIT );
	const north = Float64Array.from( show, shot => Math.cos( shot.angle ) * shot.distance * UNIT );
	const shells = new Float32Array( MOST_SHELLS * SHELL_FLOATS ),
		lights = new Float32Array( MOST_LIGHTS * LIGHT_FLOATS );
	const spare: ShellRow[] = Array.from(
		{ length: MOST_SHELLS },
		() => ({ stars: 0, sparks: 0, trail: false, smoke: false, flash: false })
	);
	const rows: ShellRow[] = [];
	// Records written when their shot is first drawn; dropped with the show.
	const rises: (Float32Array | undefined)[] = [], bursts: (Float32Array | undefined)[] = [];
	// The burning shots, for the choice of the strongest lights.
	const lamps = Array.from( { length: MOST_SHELLS }, () => ({ index: 0, age: 0, power: 0 }) );
	let lampCount = 0, from = 0, last = 0;

	/*
	================
	put

	The next free row, its record copied in at the shot's place.
	================
	*/
	function put( record: Float32Array, index: number, height: number, age: number, middle: Point ): ShellRow {
		const at = rows.length * SHELL_FLOATS, row = spare[rows.length]!;
		shells.set( record, at );
		shells[at] = middle[0] + east[index]!;
		shells[at + 1] = middle[1] + height * UNIT;
		shells[at + 2] = middle[2] + north[index]!;
		shells[at + AGE] = age;
		shells[at + FLOOR] = middle[1];
		rows.push( row );
		return row;
	}

	/*
	================
	visible
	================
	*/
	function visible( index: number, radius: number, scene: ShellScene ) {
		return scene.visible(
			scene.middle[0] + east[index]!,
			scene.middle[1] + show[index]!.height * UNIT,
			scene.middle[2] + north[index]!,
			radius
		);
	}

	/*
	================
	addRise
	================
	*/
	function addRise( index: number, age: number, scene: ShellScene ) {
		const shot = show[index]!;
		if ( table.kinds[shot.kind]!.ground || !visible( index, shot.height * UNIT, scene ) ) return;
		const record = rises[index] ??= Float32Array.from( riseRecord( shot, comet ) );
		const row = put( record, index, 0, age + RISE_SECONDS, scene.middle );
		row.stars = 1;
		row.sparks = RISE_SPARKS;
		row.trail = true;
		row.smoke = row.flash = false;
	}

	/*
	================
	addBurst
	================
	*/
	function addBurst( index: number, age: number, scene: ShellScene ) {
		const shot = show[index]!, kind = table.kinds[shot.kind]!, burning = age < seconds[shot.kind]!;
		if ( burning && lampCount < lamps.length ) {
			const lamp = lamps[lampCount++]!;
			lamp.index = index;
			lamp.age = age;
			lamp.power = lightPower( kind, age, seconds[shot.kind]! );
		}
		if ( !burning && (kind.ground || age > SMOKE_SECONDS) ) return;
		if ( !visible( index, kind.size * 1.5 * UNIT, scene ) ) return;
		const sparks = Math.round( kind.sparks * Math.min( 1, scene.density * 1.2 ) );
		const record = bursts[index] ??= Float32Array.from(
			burstRecord( kind, shot, table.first[shot.kind]!, sparks )
		);
		const row = put( record, index, shot.height, age, scene.middle );
		row.stars = burning ? Math.ceil( table.count[shot.kind]! * (kind.flat ? 1 : scene.density) ) : 0;
		row.sparks = sparks;
		row.trail = kind.trail > 0;
		row.smoke = !kind.ground;
		row.flash = !kind.ground && age < FLASH_SECONDS;
	}

	/*
	================
	strongest

	The strongest lamp not taken yet. Of two alike the earlier shot wins.
	================
	*/
	function strongest() {
		let best = 0;
		for ( let i = 1; i < lampCount; i++ ) if ( lamps[i]!.power > lamps[best]!.power ) best = i;
		return lamps[best]!;
	}

	/*
	================
	light

	The next strongest lamp's light, as the shader reads it.
	================
	*/
	function light( at: number, middle: Point ) {
		const lamp = strongest(),
			{ index, age, power } = lamp,
			shot = show[index]!,
			kind = table.kinds[shot.kind]!,
			to = at * LIGHT_FLOATS;
		const colour: Colour = kind.colours[age / kind.life > kind.change ? 1 : 0];
		lamp.power = TAKEN;
		lights[to] = middle[0] + east[index]!;
		lights[to + 1] = middle[1] + shot.height * UNIT + (kind.ground ? 2 * UNIT : 0);
		lights[to + 2] = middle[2] + north[index]!;
		// The shader wants one over the reach squared.
		lights[to + 3] = 1 / (LIGHT_REACH * UNIT) ** 2;
		for ( let i = 0; i < 3; i++ ) lights[to + 4 + i] = colour[i]! * power;
	}

	/*
	================
	frame

	The shells burning elapsed seconds into the show.
	================
	*/
	function frame( elapsed: number, scene: ShellScene ): ShellFrame {
		rows.length = lampCount = 0;
		if ( elapsed < last ) from = 0;
		last = elapsed;
		while ( from < show.length && show[from]!.at + longest < elapsed ) from++;
		for ( let i = from; i < show.length && rows.length < MOST_SHELLS; i++ ) {
			const age = elapsed - show[i]!.at;
			if ( age < -RISE_SECONDS ) break;
			if ( age < 0 ) addRise( i, age, scene );
			else addBurst( i, age, scene );
		}
		const lit = Math.min( MOST_LIGHTS, lampCount );
		for ( let i = 0; i < lit; i++ ) light( i, scene.middle );
		return {
			shells: shells.subarray( 0, rows.length * SHELL_FLOATS ),
			rows,
			lights: lights.subarray( 0, lit * LIGHT_FLOATS )
		};
	}

	return { frame };
}

/*
================
lightPower

How strongly a shell lights the scene: a blink at the burst, then its
burning stars.
================
*/
function lightPower( row: Kind, age: number, seconds: number ) {
	const left = Math.max( 0, 1 - age / seconds );
	return row.ground ?
		JET_LIGHT * Math.min( 1, age * 3 ) * Math.sqrt( left ) :
		BURST_LIGHT * Math.exp( -age * 6 ) + BURN_LIGHT * left * left;
}
