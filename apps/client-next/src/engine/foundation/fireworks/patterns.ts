/*
===========================================================================

patterns.ts - the shapes a firework's stars fly in

Port-only, custom (SRO_FIREWORKS). A pattern is a list of stars: where one
starts, which way it flies, when it lights, and for the kinds that break
again where its pieces go. Directions are unit sized; the kind's speed
(kinds.ts) makes metres of them. Flat figures lie in the x/y plane and are
turned to face the middle of the show.

The numbers are drawn once from a fixed seed, so every client holds the
same stars.

===========================================================================
*/

// One star's floats as the shader reads them (fireworks-shader.ts Star):
// velocity and delay, second velocity and split time, start offset and life
// scale, then size, colour mix, random and a spare.
export const STAR_FLOATS = 16;
// The split time of a star that never breaks again, seconds.
const NO_SPLIT = 1000;
const TURN = 6.283185307179586;
const GOLDEN_ANGLE = 2.399963229728653;
// A wheel's rim and how high its axle stands; the waterfall's line, metres.
const WHEEL_RIM = 1.3;
const WHEEL_AXLE = 5;
const CURTAIN_HEIGHT = 11;
// The glyph cells of drawn numbers, five wide and seven high.
const GLYPH_WIDTH = 5;
const GLYPH_HEIGHT = 7;
const GLYPH_ADVANCE = 6.4;
const GLYPHS = {
	"0": [ "01110", "10001", "10001", "10001", "10001", "10001", "01110" ],
	"2": [ "01110", "10001", "00001", "00110", "01000", "10000", "11111" ],
	"7": [ "11111", "00001", "00010", "00100", "01000", "01000", "01000" ]
} as const;

type Vec = readonly [number, number, number];

/*
================
Star
================
*/
export interface Star {
	readonly velocity: Vec;
	readonly delay?: number;
	readonly second?: Vec;
	readonly split?: number;
	readonly offset?: Vec;
	readonly life?: number;
	readonly size?: number;
	// Which of the kind's colours: 0 the first, 1 the third.
	readonly mix?: number;
}

export type Pattern = ( random: () => number ) => Star[];

/*
================
seededRandom

Numbers from 0 to 1 that depend on the seed alone (mulberry32).
================
*/
export function seededRandom( seed: number ): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6D2B79F5) >>> 0;
		let t = Math.imul( state ^ (state >>> 15), state | 1 );
		t ^= t + Math.imul( t ^ (t >>> 7), t | 61 );
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/*
================
list
================
*/
function list( count: number, make: ( index: number, part: number ) => Star ): Star[] {
	return Array.from( { length: count }, ( _, index ) => make( index, index / count ) );
}

/*
================
scale
================
*/
function scale( v: Vec, by: number ): Vec {
	return [ v[0] * by, v[1] * by, v[2] * by ];
}

/*
================
ballPoint

Point index of count spread evenly over the unit ball's surface.
================
*/
function ballPoint( index: number, count: number ): Vec {
	const y = 1 - 2 * (index + 0.5) / count, r = Math.sqrt( 1 - y * y ), angle = index * GOLDEN_ANGLE;
	return [ Math.cos( angle ) * r, y, Math.sin( angle ) * r ];
}

/*
================
ball

A round shell; rough makes its stars differ in speed.
================
*/
export function ball( count: number, rough = 0.06, star: Partial<Star> = {} ): Pattern {
	return random =>
		list( count, i => ({ velocity: scale( ballPoint( i, count ), 1 - rough + 2 * rough * random() ), ...star }) );
}

/*
================
layered

A shell inside a shell, the inner one in the third colour.
================
*/
export function layered( outer: number, inner: number, innerSpeed: number ): Pattern {
	return random => [
		...ball( outer )( random ),
		...ball( inner )( random ).map( s => ({ ...s, velocity: scale( s.velocity, innerSpeed ), mix: 1 }) )
	];
}

/*
================
painted

A round shell whose colour follows the star's direction.
================
*/
export function painted(
	count: number,
	mix: ( direction: Vec ) => number,
	delay?: ( direction: Vec ) => number
): Pattern {
	return random =>
		list( count, i => {
			const v = ballPoint( i, count );
			return { velocity: scale( v, 0.95 + 0.1 * random() ), mix: mix( v ), delay: delay?.( v ) ?? 0 };
		} );
}

/*
================
arms

A few thick arms, each a string of stars at rising speed.
================
*/
export function arms( count: number, stars: number, up: number ): Pattern {
	return random => balls( count ).flatMap( way => arm( way, stars, up, random ) );
}

/*
================
balls

Every point of a ball of count.
================
*/
function balls( count: number ): Vec[] {
	return Array.from( { length: count }, ( _, i ) => ballPoint( i, count ) );
}

/*
================
arm
================
*/
function arm( way: Vec, stars: number, up: number, random: () => number ): Star[] {
	return list( stars, ( _, part ) => ({
		velocity: [
			way[0] * (0.55 + 0.45 * part) + 0.03 * (random() - 0.5),
			way[1] * (0.55 + 0.45 * part) + up,
			way[2] * (0.55 + 0.45 * part) + 0.03 * (random() - 0.5)
		],
		size: 0.7 + 0.6 * part
	}) );
}

/*
================
breaking

A shell whose stars each break into pieces after split seconds: four in a
cross, or a small ball.
================
*/
export function breaking( count: number, pieces: number, split: number, force: number ): Pattern {
	return random => balls( count ).flatMap( way => broken( way, pieces, split, force, random ) );
}

/*
================
broken

One star's pieces.
================
*/
function broken( way: Vec, pieces: number, split: number, force: number, random: () => number ): Star[] {
	const turn = random() * TURN, four = pieces === 4;
	return list( pieces, k => ({
		velocity: way,
		second: four ? crossPiece( way, k, turn, force ) : scale( ballPoint( k, pieces ), force ),
		split: split * (0.94 + 0.12 * random()),
		mix: four ? 0 : ringMix( k, pieces )
	}) );
}

/*
================
ringMix

Half of a small ball's pieces in the third colour.
================
*/
function ringMix( index: number, count: number ) {
	return index % 2 && count > 4 ? 1 : 0;
}

/*
================
crossPiece

One of four pieces flying apart at right angles to the parent.
================
*/
function crossPiece( along: Vec, index: number, turn: number, force: number ): Vec {
	const flat = Math.hypot( along[0], along[2] ) || 1;
	const side: Vec = [ along[2] / flat, 0, -along[0] / flat ];
	const other: Vec = [
		along[1] * side[2] - along[2] * side[1],
		along[2] * side[0] - along[0] * side[2],
		along[0] * side[1] - along[1] * side[0]
	];
	const c = Math.cos( turn + index * TURN / 4 ) * force, s = Math.sin( turn + index * TURN / 4 ) * force;
	return [ side[0] * c + other[0] * s, side[1] * c + other[1] * s, side[2] * c + other[2] * s ];
}

/*
================
swarm

Stars that turn off in a new direction again and again: bees and fish.
================
*/
export function swarm( count: number, force: number, split: number ): Pattern {
	return random =>
		list( count, i => {
			const v = ballPoint( i, count ), turn = ballPoint( Math.floor( random() * count ), count );
			return {
				velocity: scale( v, 0.35 + 0.5 * random() ),
				second: scale( turn, force * (0.6 + 0.8 * random()) ),
				split: split * (0.4 + 1.2 * random())
			};
		} );
}

/*
================
curve

A flat figure drawn by a function of the way along it.
================
*/
export function curve(
	count: number,
	at: ( part: number ) => readonly [number, number, number?],
	mix?: ( part: number ) => number
): Pattern {
	return () =>
		list( count, ( _, part ) => {
			const [x, y, z] = at( part );
			return { velocity: [ x, y, z ?? 0 ], mix: mix?.( part ) ?? 0 };
		} );
}

/*
================
joined
================
*/
export function joined( ...patterns: readonly Pattern[] ): Pattern {
	return random => patterns.flatMap( pattern => pattern( random ) );
}

/*
================
tilted

A flat figure turned about x and z, for rings that cross each other.
================
*/
export function tilted( pattern: Pattern, aboutX: number, aboutZ: number ): Pattern {
	const cx = Math.cos( aboutX ), sx = Math.sin( aboutX ), cz = Math.cos( aboutZ ), sz = Math.sin( aboutZ );
	return random =>
		pattern( random ).map( star => {
			const [x, y, z] = star.velocity, ty = y * cx - z * sx, tz = y * sx + z * cx;
			return { ...star, velocity: [ x * cz - ty * sz, x * sz + ty * cz, tz ] as Vec };
		} );
}

/*
================
ring
================
*/
export function ring( count: number, size = 1, mix = 0 ): Pattern {
	return curve( count, part => [ Math.cos( part * TURN ) * size, Math.sin( part * TURN ) * size ], () => mix );
}

/*
================
polygon

A closed line through points, its stars evenly spaced.
================
*/
export function polygon( count: number, points: readonly (readonly [number, number])[], mix = 0 ): Pattern {
	return curve( count, part => {
		const at = part * points.length,
			from = points[Math.floor( at )]!,
			to = points[(Math.floor( at ) + 1) % points.length]!;
		const k = at - Math.floor( at );
		return [ from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k ];
	}, () => mix );
}

/*
================
starPoints

The outline of a star with so many tips.
================
*/
export function starPoints( tips: number, inner: number ): (readonly [number, number])[] {
	return Array.from( { length: tips * 2 }, ( _, i ) => {
		const angle = Math.PI / 2 + i * Math.PI / tips, r = i % 2 ? inner : 1;
		return [ Math.cos( angle ) * r, Math.sin( angle ) * r ] as const;
	} );
}

/*
================
edges

The edges of a solid, each a line of stars.
================
*/
export function edges( corners: readonly Vec[], length: number, stars: number ): Pattern {
	const joined = ( a: Vec, b: Vec ) =>
		Math.abs( Math.hypot( a[0] - b[0], a[1] - b[1], a[2] - b[2] ) - length ) < 0.01;
	const pairs = corners.flatMap( ( a, i ) =>
		corners.slice( i + 1 ).filter( b => joined( a, b ) ).map( b => [ a, b ] as const )
	);
	return () => pairs.flatMap( ( [a, b] ) => edge( a, b, stars ) );
}

/*
================
edge
================
*/
function edge( a: Vec, b: Vec, stars: number ): Star[] {
	return list( stars, ( _, k ) => ({
		velocity: [ a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k ]
	}) );
}

/*
================
digits

Drawn numbers, four stars to a cell.
================
*/
export function digits( text: string ): Pattern {
	const width = text.length * GLYPH_ADVANCE - (GLYPH_ADVANCE - GLYPH_WIDTH);
	const cells = [ ...text ].flatMap( glyphCells );
	return () => cells.flatMap( cell => cellStars( cell, width ) );
}

/*
================
glyphCells

The lit cells of the n-th character: across, down and n.
================
*/
function glyphCells( character: string, n: number ): Vec[] {
	const rows = (GLYPHS as Readonly<Record<string, readonly string[]>>)[character]!, cells: Vec[] = [];
	for ( let i = 0; i < GLYPH_WIDTH * GLYPH_HEIGHT; i++ ) {
		const x = i % GLYPH_WIDTH, y = Math.floor( i / GLYPH_WIDTH );
		if ( rows[y]![x] === "1" ) cells.push( [ n * GLYPH_ADVANCE + x, y, n ] );
	}
	return cells;
}

/*
================
cellStars
================
*/
function cellStars( [x, y, n]: Vec, width: number ): Star[] {
	const unit = 2 / width;
	return list( 4, k => ({
		velocity: [
			(x + 0.25 + 0.5 * (k % 2) - width / 2) * unit,
			(GLYPH_HEIGHT / 2 - y - 0.25 - 0.5 * (k >> 1)) * unit,
			0
		],
		mix: n % 2
	}) );
}

/*
================
fountain

Stars thrown up in a cone, one after another for so many seconds.
================
*/
export function fountain(
	count: number,
	seconds: number,
	spread: number,
	mix: ( part: number ) => number = () => 0
): Pattern {
	return random =>
		list( count, ( _, part ) => {
			const angle = random() * TURN, out = spread * Math.sqrt( random() );
			return {
				velocity: [ Math.cos( angle ) * out, 0.82 + 0.3 * random(), Math.sin( angle ) * out ],
				delay: part * seconds,
				mix: mix( part ),
				life: 0.7 + 0.5 * random()
			};
		} );
}

/*
================
fan

Comets side by side, leaning from left to right, fired in a sweep.
================
*/
export function fan( count: number, lean: number, sweep: number ): Pattern {
	return () =>
		list( count, i => {
			const at = count === 1 ? 0 : i / (count - 1) * 2 - 1;
			return {
				velocity: [ Math.sin( at * lean ), Math.cos( at * lean ), 0 ],
				delay: (at + 1) / 2 * sweep,
				mix: i % 2
			};
		} );
}

/*
================
wheel

Sparks thrown off a turning rim.
================
*/
export function wheel( count: number, seconds: number, turns: number, jets: number ): Pattern {
	return random =>
		list( count, ( i, part ) => {
			const angle = part * turns * TURN + (i % jets) * TURN / jets, c = Math.cos( angle ), s = Math.sin( angle );
			return {
				velocity: [ -s + 0.12 * (random() - 0.5), c + 0.12 * (random() - 0.5), 0.1 * (random() - 0.5) ],
				offset: [ c * WHEEL_RIM, WHEEL_AXLE + s * WHEEL_RIM, 0 ],
				delay: part * seconds,
				mix: i % jets % 2,
				life: 0.6 + 0.7 * random()
			};
		} );
}

/*
================
curtain

Sparks falling from a line of so many metres: the waterfall.
================
*/
export function curtain( count: number, seconds: number, width: number ): Pattern {
	return random =>
		list( count, ( _, part ) => ({
			velocity: [ 0.12 * (random() - 0.5), -0.1 * random(), 0.12 * (random() - 0.5) ],
			offset: [ width * (random() - 0.5), CURTAIN_HEIGHT, 0 ],
			delay: part * seconds,
			life: 0.7 + 0.5 * random()
		}) );
}

/*
================
packPattern

A pattern's stars as the shader reads them, in a shuffled order so any
first part of them still shows the whole figure.
================
*/
export function packPattern( pattern: Pattern, seed: number ): Float32Array {
	const random = seededRandom( seed ), stars = pattern( random );
	for ( let i = stars.length - 1; i > 0; i-- ) {
		const j = Math.floor( random() * (i + 1) ), kept = stars[i]!;
		stars[i] = stars[j]!;
		stars[j] = kept;
	}
	const out = new Float32Array( stars.length * STAR_FLOATS );
	stars.forEach( ( star, i ) => {
		const at = i * STAR_FLOATS;
		out.set( star.velocity, at );
		out[at + 3] = star.delay ?? 0;
		if ( star.second ) out.set( star.second, at + 4 );
		out[at + 7] = star.split ?? NO_SPLIT;
		if ( star.offset ) out.set( star.offset, at + 8 );
		out[at + 11] = star.life ?? 0.88 + 0.24 * random();
		out[at + 12] = star.size ?? 1;
		out[at + 13] = star.mix ?? 0;
		out[at + 14] = random();
	} );
	return out;
}
