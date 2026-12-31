/*
===========================================================================

fireworks.ts - a firework show's sound

Port-only, custom (SRO_FIREWORKS). Follows the show's clock and plays each
of its sounds once, from the battery the listener looks at, through one
mix of its own: a tone filter that dulls a far show, a level, and a
compressor that keeps the finale loud without clipping. The sounds are
made when a show begins (worker/entry.ts) and dropped when it ends, so a
player who never sees one never pays for them.

===========================================================================
*/

import type { SoundListener } from "@/engine/contracts/audio";
import type { FireworksShown } from "@/engine/contracts/fireworks";
import { BATTERIES, buildShow } from "@/engine/foundation/fireworks/show";
import {
	type MadeSound,
	SOUND_NAMES,
	SOUND_RATE,
	soundCues,
	type SoundCue,
	type SoundName
} from "@/engine/foundation/fireworks/sound";
import { worldAudioPosition } from "@/engine/foundation/world/world-space";

// World units to a metre.
const UNITS = 10;
const QUARTER = Math.PI / 2;
// A cue this many seconds old was missed (a hidden tab, a late join).
const MISSED_SECONDS = 0.25;
// The most sounds at once; a finale's quietest are not missed.
const MOST_VOICES = 48;
// A cue's written loudness is meant at this many metres.
const NEAR_METRES = 30;
const NEAREST_METRES = 22;
// How far to a side a sound may stand, of the whole.
const WIDTH = 0.75;
// The tone filter: open at the show, dull at the end of its range, hertz.
const OPEN_HERTZ = 18000;
const DULL_HERTZ = 400;
// Level changes glide over so many seconds.
const GLIDE_SECONDS = 0.08;
const COMPRESSOR = { threshold: -16, knee: 12, ratio: 5, attack: 0.004, release: 0.22 } as const;

/*
================
Mix
================
*/
interface Mix {
	readonly tone: BiquadFilterNode;
	readonly level: GainNode;
	readonly out: DynamicsCompressorNode;
}

/*
================
heardFrom

Where a cue sounds for a listener: metres away and how far right of the
view, -1 to 1. All four batteries fire it; the one most in view speaks.
================
*/
export function heardFrom(
	cue: Pick<SoundCue, "angle" | "distance">,
	middle: readonly [number, number, number],
	ear: Pick<SoundListener, "position" | "forward">
): { readonly metres: number; readonly side: number; } {
	const [fx, , fz] = ear.forward, level = Math.hypot( fx, fz ) || 1;
	let best = { metres: cue.distance, side: 0 }, ahead = -Infinity;
	for ( let k = 0; k < BATTERIES; k++ ) {
		const angle = cue.angle + k * QUARTER;
		const x = (middle[0] - ear.position[0]) / UNITS + Math.sin( angle ) * cue.distance;
		const z = (middle[2] - ear.position[2]) / UNITS + Math.cos( angle ) * cue.distance;
		const metres = Math.hypot( x, z ), front = (x * fx + z * fz) / (metres * level || 1);
		if ( front <= ahead ) continue;
		ahead = front;
		// The world is left-handed: facing +Z, right is +X.
		best = { metres, side: (x * fz - z * fx) / (metres * level || 1) };
	}
	return best;
}

/*
================
createFireworkSounds
================
*/
export function createFireworkSounds() {
	let shown: FireworksShown | null = null, worker: Worker | null = null, mix: Mix | null = null;
	let cues: readonly SoundCue[] = [], next = 0, playingId: number | null = null;
	const buffers = new Map<SoundName, AudioBuffer>(), voices = new Set<AudioBufferSourceNode>();

	/*
	================
	rest

	The worker has made its sounds, or is not needed any more.
	================
	*/
	function rest() {
		worker?.terminate();
		worker = null;
	}

	/*
	================
	end

	Silence, and nothing kept.
	================
	*/
	function end() {
		rest();
		for ( const voice of voices ) voice.stop();
		voices.clear();
		buffers.clear();
		// The compressor would work on through the silence.
		mix?.out.disconnect();
		mix = null;
		cues = [];
		playingId = null;
	}

	/*
	================
	begin

	The show's cues from where its clock stands, and the worker unless the
	sounds are there or on their way.
	================
	*/
	function begin( value: FireworksShown, context: AudioContext ) {
		playingId = value.show.id;
		cues = soundCues( buildShow( value.show.seed, value.facing ) );
		next = cues.findIndex( cue => cue.at >= value.seconds );
		if ( next < 0 ) next = cues.length;
		if ( worker || buffers.size ) return;
		worker = new Worker( new URL( "./worker/entry.ts", import.meta.url ), {
			type: "module",
			name: "sro-fireworks"
		} );
		worker.onmessage = ( event: MessageEvent<MadeSound> ) => {
			const { name, channels } = event.data, buffer = context.createBuffer( 2, channels[0].length, SOUND_RATE );
			channels.forEach( ( channel, i ) => buffer.copyToChannel( channel, i ) );
			buffers.set( name, buffer );
			if ( buffers.size === SOUND_NAMES.length ) rest();
		};
	}

	/*
	================
	mixOf
	================
	*/
	function mixOf( context: AudioContext, speak: ( node: AudioNode, context: AudioContext ) => void ): Mix {
		const tone = context.createBiquadFilter(),
			level = context.createGain(),
			out = context.createDynamicsCompressor();
		tone.type = "lowpass";
		level.gain.value = 0;
		for ( const [name, value] of Object.entries( COMPRESSOR ) ) out[name as keyof typeof COMPRESSOR].value = value;
		tone.connect( level );
		level.connect( out );
		speak( out, context );
		return { tone, level, out };
	}

	/*
	================
	play
	================
	*/
	function play( cue: SoundCue, value: FireworksShown, context: AudioContext, into: Mix, ear: SoundEar ) {
		const buffer = buffers.get( cue.name );
		if ( !buffer || voices.size >= MOST_VOICES ) return;
		const { metres, side } = heardFrom( cue, worldAudioPosition( value.show ), ear );
		const source = context.createBufferSource(), gain = context.createGain(), pan = context.createStereoPanner();
		source.buffer = buffer;
		source.playbackRate.value = cue.rate;
		gain.gain.value = cue.loud * NEAR_METRES / Math.max( NEAREST_METRES, metres );
		pan.pan.value = side * WIDTH;
		source.connect( gain );
		gain.connect( pan );
		pan.connect( into.tone );
		voices.add( source );
		source.onended = () => {
			voices.delete( source );
			source.disconnect();
			gain.disconnect();
			pan.disconnect();
		};
		source.start();
	}

	return {
		/*
		================
		set
		================
		*/
		set( value: FireworksShown | null ) {
			shown = value;
			if ( !value ) end();
		},
		/*
		================
		step

		amplitude is the player's effect volume.
		================
		*/
		step(
			context: AudioContext,
			ear: SoundEar,
			amplitude: number,
			speak: ( node: AudioNode, context: AudioContext ) => void
		) {
			if ( !shown || context.state !== "running" ) return;
			if ( playingId !== shown.show.id ) begin( shown, context );
			mix ??= mixOf( context, speak );
			const now = context.currentTime, near = shown.nearness;
			mix.level.gain.setTargetAtTime( amplitude * near * near, now, GLIDE_SECONDS );
			mix.tone.frequency.setTargetAtTime( DULL_HERTZ * (OPEN_HERTZ / DULL_HERTZ) ** near, now, GLIDE_SECONDS );
			for ( ; next < cues.length && cues[next]!.at <= shown.seconds; next++ ) {
				if ( shown.seconds - cues[next]!.at < MISSED_SECONDS ) play( cues[next]!, shown, context, mix, ear );
			}
		},
		end
	};
}

type SoundEar = Pick<SoundListener, "position" | "forward">;
