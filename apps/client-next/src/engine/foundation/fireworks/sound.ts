/*
===========================================================================

sound.ts - the sounds of a firework show, made from scratch

Port-only, custom (SRO_FIREWORKS). The original's firework sounds are short
low-rate samples; a show of fifty kinds needs deep bangs, whistles and
crackle in full quality. Each sound is synthesized once as two channels
of samples: the crack, the body and the sub-bass of a real report, then
its echoes from the houses and a long diffuse tail.

===========================================================================
*/

import { fireworkKinds, type Kind } from "./kinds";
import { seededRandom } from "./patterns";
import { BATTERIES, RISE_SECONDS, type Shot } from "./show";

export const SOUND_RATE = 48000;
const TURN = 6.283185307179586;
// Metres a second: a far burst is seen before it is heard.
const SPEED_OF_SOUND = 340;
// The walls' echoes of a report: seconds after it, how loud, which side.
const ECHOES = [ [ 0.19, 0.3, -0.7 ], [ 0.31, 0.24, 0.8 ], [ 0.47, 0.17, -0.2 ], [ 0.71, 0.12, 0.5 ], [
	1.02,
	0.07,
	-0.6
] ] as const;
const ECHO_CUTOFF = 900;
// The diffuse tail: comb delays in samples (coprime), left and right.
const COMBS = [ [ 1687, 1931, 2269, 2647 ], [ 1787, 2053, 2381, 2819 ] ] as const;
const COMB_DAMP = 0.35;
// A fountain's crackle: grains a second and how dull they are, and the
// breath of air under them: its band in hertz and how much of it.
const JET_SPARKS = 34;
const JET_SPARK_TOP = 5200;
const JET_AIR_LOW = 260;
const JET_AIR_TOP = 1500;
const JET_AIR = 0.09;
// How loud a fountain or wheel is beside a shell's 0.7.
const JET_LOUD = 0.1;
// The part of a second a sound's last samples fade over.
const FADE_SECONDS = 0.05;

export type SoundName =
	| "burst-1"
	| "burst-2"
	| "burst-3"
	| "small-1"
	| "small-2"
	| "deep-1"
	| "deep-2"
	| "launch-1"
	| "launch-2"
	| "whistle"
	| "crackle"
	| "sizzle"
	| "spray"
	| "spin"
	| "shot";

export type Stereo = readonly [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];

type Random = () => number;

/*
================
Report

A bang: seconds long, the pitch its bass falls between, how long the
bass and the body ring, how bright its crack is.
================
*/
interface Report {
	readonly seconds: number;
	readonly high: number;
	readonly low: number;
	readonly bass: number;
	readonly body: number;
	readonly bright: number;
	readonly tail: number;
}

const REPORTS = {
	"burst-1": { seconds: 3.4, high: 105, low: 40, bass: 0.34, body: 0.17, bright: 0.9, tail: 0.3 },
	"burst-2": { seconds: 3.4, high: 122, low: 44, bass: 0.3, body: 0.14, bright: 1, tail: 0.28 },
	"burst-3": { seconds: 3.6, high: 92, low: 36, bass: 0.4, body: 0.2, bright: 0.75, tail: 0.32 },
	"small-1": { seconds: 2.4, high: 190, low: 74, bass: 0.14, body: 0.08, bright: 1.2, tail: 0.2 },
	"small-2": { seconds: 2.4, high: 230, low: 88, bass: 0.12, body: 0.07, bright: 1.3, tail: 0.2 },
	"deep-1": { seconds: 5, high: 82, low: 27, bass: 0.62, body: 0.3, bright: 0.6, tail: 0.42 },
	"deep-2": { seconds: 5, high: 74, low: 25, bass: 0.7, body: 0.34, bright: 0.5, tail: 0.45 }
} as const;

/*
================
noise
================
*/
function noise( random: Random ) {
	return random() * 2 - 1;
}

/*
================
lowPass

A one-pole filter whose cutoff may move: call it with a sample and the
cutoff in hertz.
================
*/
function lowPass() {
	let held = 0;
	return ( value: number, hertz: number ) => {
		held += (value - held) * (1 - Math.exp( -TURN * hertz / SOUND_RATE ));
		return held;
	};
}

/*
================
samples
================
*/
function samples( seconds: number, at: ( t: number, index: number ) => number ): Float32Array<ArrayBuffer> {
	return Float32Array.from( { length: Math.round( seconds * SOUND_RATE ) }, ( _, i ) => at( i / SOUND_RATE, i ) );
}

/*
================
report

The dry bang: a crack of a few milliseconds, a body of noise that grows
dull as it dies, a bass that falls in pitch, and a rumble behind them.
================
*/
function report( form: Report, random: Random ): Float32Array<ArrayBuffer> {
	const crackLow = lowPass(), bodyA = lowPass(), bodyB = lowPass(), rumbleA = lowPass(), rumbleB = lowPass();
	let phase = 0;
	return samples( form.seconds, t => {
		const raw = noise( random );
		const crack = (raw - crackLow( raw, 1400 )) * Math.exp( -t / 0.007 ) * form.bright;
		const cutoff = 160 + 4200 * form.bright * Math.exp( -t / (form.body * 0.45) );
		const body = bodyB( bodyA( noise( random ), cutoff ), cutoff ) * Math.exp( -t / form.body ) * 3.2;
		phase += TURN * (form.low + (form.high - form.low) * Math.exp( -t / 0.07 )) / SOUND_RATE;
		const bass = Math.sin( phase ) * Math.exp( -t / form.bass ) * (1 - Math.exp( -t / 0.003 )) * 1.5;
		const rumble = rumbleB( rumbleA( noise( random ), 130 ), 130 ) * Math.exp( -t / (form.bass * 2.2) ) * 5;
		return Math.tanh( crack * 0.9 + body + bass + rumble );
	} );
}

/*
================
spacious

A dry sound in the open among houses: its echoes, each duller and to one
side, and a diffuse tail, different left and right.
================
*/
function spacious( dry: Float32Array<ArrayBuffer>, tail: number, echo = 1 ): Stereo {
	const channels = [ -1, 1 ].map( ( side, channel ) => {
		const out = Float32Array.from( dry );
		for ( const [after, loud, from] of ECHOES ) {
			addEcho( out, dry, after + 0.004 * side * from, loud * echo * (1 + side * from * 0.7), ECHO_CUTOFF );
		}
		addTail( out, dry, COMBS[channel]!, tail );
		return finished( out );
	} );
	return [ channels[0]!, channels[1]! ];
}

/*
================
addEcho
================
*/
function addEcho( out: Float32Array, dry: Float32Array, after: number, loud: number, cutoff: number ) {
	const filter = lowPass(), start = Math.round( after * SOUND_RATE );
	for ( let i = start; i < out.length; i++ ) out[i]! += filter( dry[i - start]!, cutoff ) * loud;
}

/*
================
addTail

Four damped combs side by side.
================
*/
function addTail( out: Float32Array, dry: Float32Array, delays: readonly number[], amount: number ) {
	for ( const delay of delays ) {
		const line = new Float32Array( delay ), feedback = 0.86;
		let held = 0;
		for ( let i = 0; i < out.length; i++ ) {
			const slot = i % delay, heard = line[slot]!;
			held = heard * (1 - COMB_DAMP) + held * COMB_DAMP;
			line[slot] = dry[i]! * 0.25 + held * feedback;
			out[i]! += heard * amount;
		}
	}
}

/*
================
finished

No click at the end, and nothing past full scale.
================
*/
function finished( out: Float32Array<ArrayBuffer> ) {
	const fade = Math.round( FADE_SECONDS * SOUND_RATE );
	let top = 0;
	for ( const value of out ) top = Math.max( top, Math.abs( value ) );
	const level = 0.95 / Math.max( top, 0.01 );
	for ( let i = 0; i < out.length; i++ ) out[i]! *= level * Math.min( 1, (out.length - i) / fade );
	return out;
}

/*
================
grains

Many tiny cracks at random moments, each somewhere between left and
right: crackle. thick is how many a second at time t.
================
*/
function grains( seconds: number, random: Random, thick: ( t: number ) => number, bed: number ): Stereo {
	const length = Math.round( seconds * SOUND_RATE ),
		left = new Float32Array( length ),
		right = new Float32Array( length );
	let t = 0;
	while ( t < seconds ) {
		t += -Math.log( 1 - random() ) / Math.max( 1, thick( t ) );
		addGrain( left, right, Math.round( t * SOUND_RATE ), random );
	}
	const low = lowPass();
	for ( let i = 0; i < length; i++ ) {
		const raw = noise( random ),
			hiss = (raw - low( raw, 4200 )) * bed * Math.min( 1, thick( i / SOUND_RATE ) / 60 );
		left[i]! += hiss;
		right[i]! += hiss * 0.8 + noise( random ) * bed * 0.12;
	}
	return [ finished( left ), finished( right ) ];
}

/*
================
addGrain
================
*/
function addGrain( left: Float32Array, right: Float32Array, start: number, random: Random ) {
	const loud = 0.15 + 0.85 * random() ** 3, side = random(), ring = 0.0012 + 0.004 * random(), low = lowPass();
	const length = Math.min( Math.round( ring * 7 * SOUND_RATE ), left.length - start );
	for ( let i = 0; i < length; i++ ) {
		const raw = noise( random ), value = (raw - low( raw, 900 )) * Math.exp( -i / SOUND_RATE / ring ) * loud;
		left[start + i]! += value * (1 - side);
		right[start + i]! += value * side;
	}
}

/*
================
launch

The mortar's thump and the shell's rush of air as it climbs away.
================
*/
function launch( random: Random, pitch: number ) {
	const high = lowPass(), low = lowPass();
	let phase = 0;
	return samples( 1.7, t => {
		phase += TURN * (46 + 90 * Math.exp( -t / 0.035 )) * pitch / SOUND_RATE;
		const thump = Math.sin( phase ) * Math.exp( -t / 0.09 ) * 1.3;
		const raw = noise( random ), centre = 500 + 1500 * Math.min( 1, t );
		const air = high( raw, centre * 1.6 ) - low( raw, centre * 0.6 );
		return Math.tanh( thump + air * 0.55 * Math.exp( -Math.max( 0, t - 0.15 ) / 0.45 ) * Math.min( 1, t / 0.05 ) );
	} );
}

/*
================
whistle

A rising comet's whistle: a wavering tone with breath in it.
================
*/
function whistle( random: Random ) {
	const breath = lowPass();
	let phase = 0;
	return samples( 1.5, t => {
		const waver = 1 + 0.012 * Math.sin( TURN * 23 * t ) + 0.006 * breath( noise( random ), 60 ) * 20;
		phase += TURN * (1500 + 1500 * Math.sin( Math.min( 1, t / 1.25 ) * 1.4 )) * waver / SOUND_RATE;
		const loud = Math.min( 1, t / 0.12 ) * Math.min( 1, Math.max( 0, 1.28 - t ) / 0.2 );
		return (Math.sin( phase ) + 0.25 * Math.sin( phase * 2.01 ) + 0.16 * noise( random )) * loud * 0.6;
	} );
}

/*
================
jet

A fountain: sparse soft crackle over a breath of air, never a steady hiss,
for one or another burns under the whole show. With turns a second it is
a wheel, whose breath comes and goes as it spins.
================
*/
function jet( random: Random, seconds: number, turns: number ): Stereo {
	const swell = ( t: number ) => Math.min( 1, t / 0.6 ) * Math.min( 1, (seconds - t) / 1.6 );
	const sparks = grains( seconds, random, t => JET_SPARKS * swell( t ), 0 );
	const channels = sparks.map( ( channel, side ) => {
		const low = lowPass(), top = lowPass(), soft = lowPass();
		return channel.map( ( spark, i ) => {
			const t = i / SOUND_RATE, raw = noise( random ), air = top( raw, JET_AIR_TOP ) - low( raw, JET_AIR_LOW );
			const wave = turns ? 0.5 + 0.5 * Math.sin( TURN * turns * t + side * 1.6 ) : 0.8;
			return soft( spark, JET_SPARK_TOP ) * 1.6 + air * wave * swell( t ) * JET_AIR;
		} );
	} );
	return [ channels[0]!, channels[1]! ];
}

/*
================
MadeSound

A made sound on its way out of the worker that made it.
================
*/
export interface MadeSound {
	readonly name: SoundName;
	readonly channels: Stereo;
}

/*
================
makeSound
================
*/
export function makeSound( name: SoundName ): Stereo {
	const random = seededRandom( [ ...name ].reduce( ( sum, letter ) => sum * 31 + letter.charCodeAt( 0 ) | 0, 7 ) );
	const bang = (REPORTS as Readonly<Record<string, Report>>)[name];
	if ( bang ) return spacious( report( bang, random ), bang.tail );
	switch ( name ) {
		case "launch-1":
			return spacious( launch( random, 1 ), 0.12, 0.5 );
		case "launch-2":
			return spacious( launch( random, 1.22 ), 0.12, 0.5 );
		case "whistle":
			return spacious( whistle( random ), 0.3, 0.6 );
		case "crackle":
			return grains( 2.4, random, t => 150 * Math.sin( Math.min( 1, t / 2.4 ) * Math.PI ) ** 1.3, 0.008 );
		case "sizzle":
			return grains( 4, random, t => 110 * Math.min( 1, t / 0.5 ) * Math.exp( -t / 1.6 ), 0.02 );
		case "spray":
			return jet( random, 9.5, 0 );
		case "spin":
			return jet( random, 8.5, 1.75 );
		default:
			return spacious( launch( random, 1.6 ), 0.25, 1 );
	}
}

export const SOUND_NAMES = [
	"launch-1",
	"launch-2",
	"burst-1",
	"burst-2",
	"burst-3",
	"small-1",
	"small-2",
	"deep-1",
	"deep-2",
	"whistle",
	"crackle",
	"sizzle",
	"spray",
	"spin",
	"shot"
] as const;

/*
================
SoundCue

One sound of a show: when it reaches the middle, where it comes from (the
first battery's angle; the others stand a quarter turn on), how loud and
how fast it plays.
================
*/
export interface SoundCue {
	readonly at: number;
	readonly name: SoundName;
	readonly angle: number;
	readonly distance: number;
	readonly height: number;
	readonly loud: number;
	readonly rate: number;
}

/*
================
soundCues

A show's sounds in order. The four batteries fire together, so one of
them speaks for all.
================
*/
export function soundCues( show: readonly Shot[] ): SoundCue[] {
	const kinds = fireworkKinds(), one = show.filter( ( _, i ) => i % BATTERIES === 0 );
	const cues = one.flatMap( shot => shotCues( shot, kinds[shot.kind]! ) );
	return cues.sort( ( a, b ) => a.at - b.at );
}

/*
================
shotCues
================
*/
function shotCues( shot: Shot, row: Kind ): SoundCue[] {
	const random = seededRandom( shot.seed ), late = shot.distance / SPEED_OF_SOUND;
	const cue = ( at: number, name: string, loud: number, height = shot.height ): SoundCue => ({
		at: at + late,
		name: name as SoundName,
		angle: shot.angle,
		distance: shot.distance,
		height,
		loud,
		rate: 0.92 + 0.16 * random()
	});
	const pick = ( count: number ) => 1 + Math.floor( random() * count );
	const cues: SoundCue[] = [];
	if ( row.ground ) {
		cues.push(
			cue( shot.at, row.sound === "shot" ? "shot" : row.sound, row.sound === "shot" ? 0.7 : JET_LOUD, 1 )
		);
		if ( row.sound === "shot" ) cues.push( cue( shot.at, "small-" + pick( 2 ), 0.35, 1 ) );
	} else {
		cues.push( cue( shot.at - RISE_SECONDS, "launch-" + pick( 2 ), 0.32, 1 ) );
		if ( random() < 0.22 ) cues.push( cue( shot.at - RISE_SECONDS, "whistle", 0.1 ) );
		cues.push(
			cue(
				shot.at,
				row.sound === "deep" ? "deep-" + pick( 2 ) : "burst-" + pick( 3 ),
				row.sound === "deep" ? 0.85 : 0.7
			)
		);
	}
	if ( row.crackle > 0 && !row.ground ) {
		cues.push( cue( shot.at + row.life * 0.55, "crackle", 0.2 + 0.25 * row.crackle ) );
	} else if ( row.sparks >= 6 && !row.ground ) cues.push( cue( shot.at + 0.5, "sizzle", 0.2 ) );
	return cues;
}
