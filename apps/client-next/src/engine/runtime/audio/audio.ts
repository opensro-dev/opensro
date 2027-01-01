/*
===========================================================================

audio.ts - sound playback, decoded residency and scene readiness

Owns Web Audio voices and the bounded decoded buffer cache. Scene sound
preparation fills that same cache before world admission; cue timing remains
owned by character and UI presentation, and expired cues never replay late.

===========================================================================
*/
import { createSoundPreparation, type SoundEffects, type SoundScene, type SoundEntity } from "./preparation";
import {
	initialAudioOptions,
	audioOptions,
	audioAmplitude,
	type AudioOptions
} from "@/engine/foundation/audio/options";
import { audioLoopEnd } from "@/engine/foundation/audio/loop";
import type { PresentationRandom } from "@/engine/contracts/presentation-random";
import {
	decodeAmbientProfiles,
	decodeAudioRegions,
	ambientProfileName,
	ambientPeriod,
	type AmbientProfile,
	type AudioRegion,
	type AmbientLayer
} from "@/engine/foundation/audio/environment";
import type { Pose, WorldClockSeed } from "@/engine/contracts/gameplay";
import { createUiSoundCatalog, type UiSoundHandle } from "@/engine/foundation/ui/sound-catalog";
import { createItemSoundCatalog, createItemDropSoundCatalog } from "@/engine/foundation/audio/item-sound-catalog";
import { itemSoundCategory } from "@/engine/foundation/audio/item-sounds";
import { standInType } from "@/engine/foundation/gameplay/job-gear";
import { createMusic } from "./music/music";
import { createFireworkSounds } from "./fireworks/fireworks";
import { createSoundCache, decodedBytes } from "./sound-cache";
import { regionMusicMode } from "@/engine/foundation/gameplay/event-environment";
import type { AssetOwner } from "@/engine/contracts/assets";
import type { SoundEvent } from "@/engine/contracts/audio";
import { hypot3 } from "@/engine/foundation/math/hypot";
import { audioSpace } from "@/engine/foundation/audio/space";
import { distanceAmplitude, SILENT_DISTANCE } from "@/engine/foundation/audio/attenuation";
const MAX_DECODES = 2, SOUND_INPUT_BYTES = 4 << 20, SOUND_RESIDENT_BYTES = 32 << 20;
const RESIDENCY_RETRY_SECONDS = 2;
const MAX_VOICES = 32;
// CGEffSoundBody_LoadSoundByName (8F0470) makes three buffers for each file.
const MAX_VOICES_PER_FILE = 3;
// The listener's values in Web Audio space: position, forward, up.
const LISTENER_VALUES = 9, LISTENER_FORWARD = 3, LISTENER_UP = 6, VECTOR = 3;
// What each context's listener last received (placeListener). Every
// AudioParam write crosses to the audio thread (0.29 ms a frame for nine
// writes, teamfight replay 2026-12-09), so a value is written only when it
// changes. A new context brings a new listener, which starts unplaced.
const placedListeners = new WeakMap<AudioListener, Float64Array>();
/*
================
placeListener

Moves and turns the context's listener, given in world space (audioSpace
mirrors it into Web Audio's), writing only the values that changed since
its last placement (placedListeners). Firefox's AudioListener has no
position/forward/up AudioParams, only the older setPosition and
setOrientation methods; reading positionX.value there failed the whole
runtime at load.
================
*/
function placeListener(
	target: AudioListener,
	world: readonly [number, number, number],
	worldOrientation?: Pick<import("@/engine/contracts/audio").SoundListener, "forward" | "up">
) {
	let placed = placedListeners.get( target );
	if ( !placed ) {
		placed = new Float64Array( LISTENER_VALUES ).fill( NaN );
		placedListeners.set( target, placed );
	}
	const position = audioSpace( world );
	const orientation = worldOrientation &&
		{ forward: audioSpace( worldOrientation.forward ), up: audioSpace( worldOrientation.up ) };
	if ( !target.positionX ) {
		placeLegacyListener( target, placed, position, orientation );
		return;
	}
	writeListener( target.positionX, placed, 0, position[0] );
	writeListener( target.positionY, placed, 1, position[1] );
	writeListener( target.positionZ, placed, 2, position[2] );
	if ( !orientation ) return;
	writeListener( target.forwardX, placed, LISTENER_FORWARD, orientation.forward[0] );
	writeListener( target.forwardY, placed, LISTENER_FORWARD + 1, orientation.forward[1] );
	writeListener( target.forwardZ, placed, LISTENER_FORWARD + 2, orientation.forward[2] );
	writeListener( target.upX, placed, LISTENER_UP, orientation.up[0] );
	writeListener( target.upY, placed, LISTENER_UP + 1, orientation.up[1] );
	writeListener( target.upZ, placed, LISTENER_UP + 2, orientation.up[2] );
}

/*
================
writeListener

One listener AudioParam, written when its value changed.
================
*/
function writeListener( param: AudioParam, placed: Float64Array, index: number, value: number ) {
	if ( placed[index] === value ) return;
	placed[index] = value;
	param.value = value;
}

/*
================
placeLegacyListener

The setPosition/setOrientation listener (Firefox): each call when any of
its values changed.
================
*/
function placeLegacyListener(
	target: AudioListener,
	placed: Float64Array,
	position: readonly number[],
	orientation: { forward: readonly number[]; up: readonly number[]; } | undefined
) {
	if ( changedValues( placed, 0, position ) ) target.setPosition( position[0]!, position[1]!, position[2]! );
	if ( !orientation ) return;
	const forward = changedValues( placed, LISTENER_FORWARD, orientation.forward );
	const up = changedValues( placed, LISTENER_UP, orientation.up );
	if ( forward || up ) {
		target.setOrientation(
			...(orientation.forward as [number, number, number]),
			...(orientation.up as [number, number, number])
		);
	}
}

/*
================
changedValues

Whether three values differ from placed at offset; placed takes them.
================
*/
function changedValues( placed: Float64Array, offset: number, values: readonly number[] ): boolean {
	let changed = false;
	for ( let i = 0; i < VECTOR; i++ ) {
		if ( placed[offset + i] === values[i] ) continue;
		placed[offset + i] = values[i]!;
		changed = true;
	}
	return changed;
}

/*
================
VoiceGain

What a live voice's volume is made of. The distance is where it started
from the listener, 0 for a sound with no place in the world.
================
*/
interface VoiceGain {
	readonly gain: GainNode;
	readonly level: number;
	readonly ambient: boolean;
	readonly distance: number;
}

/*
================
createAudio
================
*/
export function createAudio( assets: AssetOwner, origin: string, random: PresentationRandom, timerStartMs = 0 ) {
	if ( !Number.isInteger( timerStartMs ) || timerStartMs < 0 || timerStartMs > 0xffffffff ) {
		throw Error( "Invalid audio timer registration clock" );
	}
	const uiSoundCatalog = createUiSoundCatalog();
	const itemSoundCatalog = createItemSoundCatalog();
	const itemDropSoundCatalog = createItemDropSoundCatalog();
	const music = createMusic( assets, origin );
	const preparation = createSoundPreparation( assets, origin ), fireworks = createFireworkSounds();
	let admittedGid = 0, admittedSounds = false;
	let preferences = initialAudioOptions();
	const voiceGains = new Map<AudioBufferSourceNode, VoiceGain>();
	/*
================
mixGain
================
	*/
	function mixGain( { level, ambient, distance }: Omit<VoiceGain, "gain"> ) {
		if ( ambient ) return level * audioAmplitude( preferences.environment, preferences.muteEnvironment );
		return level * audioAmplitude( preferences.effects, preferences.muteEffects ) *
			distanceAmplitude( distance, preferences.effects );
	}
	/*
================
playing

How many live voices sound one decoded file.
================
	*/
	function playing( buffer: AudioBuffer ): number {
		let count = 0;
		for ( const voice of voices ) if ( voice.buffer === buffer ) count++;
		return count;
	}
	let context: AudioContext | null = null,
		disposed = false,
		epoch = 0,
		failure: string | null = null,
		// The asset the standing failure came from, when it names one:
		// a decode error without its file cannot be acted on (#2559).
		failurePath: string | null = null,
		// Whether the standing failure is one bounded transport retries
		// already spent themselves on, as the asset owner reported it
		// (#2863): the incident names its cause, or stays silent on it.
		failureTransient: boolean | undefined = undefined,
		job: {
			id: number;
			path: string;
		} | null = null;
	// Native decodes cannot be cancelled. Their slots survive reset until settlement.
	const decoding = new Map<string, number>();
	const pending = new Map<string, SoundEvent>(),
		seen = new Set<string>(),
		voices = new Set<AudioBufferSourceNode>();
	const cache = createSoundCache( SOUND_RESIDENT_BYTES, voices );
	const loops = new Map<string, AudioBufferSourceNode>();
	// Preparation is one pass per world admission. Eviction must not turn
	// speculative warmup into an endless decode/evict cycle during play.
	const preparedPaths = new Set<string>();
	let ambientProfiles: readonly AmbientProfile[] | null = null,
		audioRegions: ReadonlyMap<number, AudioRegion> | null = null,
		ambientJob: number | null = null;
	let ambientEnabled = false, ambientLookup = true, ambientFailure: string | null = null;
	let requestedAmbient: AmbientProfile | null = null,
		requestedPeriod: "day" | "night" = "day",
		activeAmbient: AmbientProfile | null = null,
		activePeriod: "day" | "night" = "day";
	// The bug reporter's copy of what the player hears (issue #90). Until a
	// capture is requested nothing changes; afterwards every voice's last
	// node also feeds the capture. Music plays through its own element and
	// is tapped from it.
	let capture: MediaStreamAudioDestinationNode | null = null,
		musicTap: { element: HTMLAudioElement; source: MediaStreamAudioSourceNode; gain: GainNode; } | null = null;
	const voiceOutputs = new Set<AudioNode>();
	/*
================
speak

Connects a voice's last node to the speakers, and to the capture if any.
================
	*/
	function speak( node: AudioNode, audio: AudioContext ) {
		node.connect( audio.destination );
		if ( capture ) node.connect( capture );
		voiceOutputs.add( node );
	}
	/*
================
tapMusic

Follows the music owner's current element into the capture. The element
changes with every track; its stream is tapped once it has media.
================
	*/
	function tapMusic() {
		if ( !capture || !context ) return;
		const element = music.element();
		if ( musicTap && musicTap.element !== element ) {
			musicTap.source.disconnect();
			musicTap.gain.disconnect();
			musicTap = null;
		}
		const tappable = element as (HTMLAudioElement & { captureStream?: () => MediaStream; }) | null;
		if ( !musicTap && tappable && tappable.readyState >= 2 && typeof tappable.captureStream === "function" ) {
			const stream = tappable.captureStream();
			if ( stream.getAudioTracks().length ) {
				const source = context.createMediaStreamSource( stream ), gain = context.createGain();
				source.connect( gain );
				gain.connect( capture );
				musicTap = { element: tappable, source, gain };
			}
		}
		// The element's own volume is the player's music setting and fades.
		if ( musicTap ) musicTap.gain.gain.value = musicTap.element.volume;
	}
	let ambientTimer = timerStartMs, ambientSequence = 0, ambientGeneration = 0, musicMode = 0;
	let ambientLayers: { layer: AmbientLayer; remaining: number; }[] = [];
	/*
================
clearAmbient
================
	*/
	function clearAmbient() {
		for ( const [id, event] of pending ) if ( id.startsWith( "ambient:" ) ) pending.delete( id );
		for ( const [id, voice] of loops ) {
			if ( id.startsWith( "ambient:" ) ) {
				loops.delete( id );
				voice.stop();
			}
		}
		activeAmbient = null;
		ambientLayers = [];
	}
	/*
================
ambientCue
================
	*/
	function ambientCue( layer: AmbientLayer, loop: boolean, seconds: number ) {
		const id = `ambient:${ambientGeneration}:${++ambientSequence}`;
		if ( layer.path && pending.size < 128 ) {
			pending.set( id, {
				id,
				path: layer.path,
				gain: 1,
				x: 0,
				y: 0,
				z: 0,
				expires: seconds + 2,
				spatial: false,
				loop
			} );
		}
	}
	/*
================
stepAmbient
================
	*/
	function stepAmbient( seconds: number ) {
		// Resource completion and playback readiness never consume this stream.
		if ( ambientJob !== null ) {
			const result = assets.take( ambientJob );
			if ( result ) {
				ambientJob = null;
				try {
					if ( result.kind !== "bytes" ) {
						throw Error( result.kind === "error" ? result.error : "Invalid ambient catalog response" );
					}
					const value: unknown = JSON.parse(
						new TextDecoder( "utf-8", { fatal: true } ).decode( result.buffer )
					);
					if ( !ambientProfiles ) ambientProfiles = decodeAmbientProfiles( value );
					else audioRegions = decodeAudioRegions( value );
				} catch ( error ) {
					ambientFailure = String( error );
				}
			}
		}
		if (
			ambientEnabled && !ambientFailure && (!ambientProfiles || !audioRegions) && ambientJob === null &&
			assets.available() > 0
		) {
			ambientJob = assets.request(
				new URL(
					!ambientProfiles ? "/assets/audio/effectenvsnd.json" : "/assets/audio/regioninfo.json",
					origin
				).href,
				1 << 20
			);
		}
		const now = Math.floor( seconds * 1000 ) >>> 0;
		if ( ((now - ambientTimer) >>> 0) < 2000 ) return;
		ambientTimer = now;
		// CGEffSoundBody::OnTimer(1), 8F7590: switch on the timer, not on the
		// profile setter; initialize each countdown to min without drawing RNG.
		if ( ambientLookup && (requestedAmbient !== activeAmbient || requestedPeriod !== activePeriod) ) {
			clearAmbient();
			activeAmbient = requestedAmbient;
			activePeriod = requestedPeriod;
			ambientGeneration++;
			ambientLayers = (activeAmbient?.[activePeriod] ?? []).map( layer => ({ layer, remaining: layer.min }) );
			for ( const { layer } of ambientLayers ) if ( layer.min === 0 ) ambientCue( layer, true, seconds );
		}
		// 8F7688..8F7965: null region or missing named profile skips music;
		// a valid profile reaches all four mode arms on this same timer.
		// Port-only: the town carols play only inside a carol town's profile.
		if ( ambientEnabled && ambientLookup && requestedAmbient ) {
			music.regional( requestedAmbient.music, regionMusicMode( musicMode, requestedAmbient.name ) );
		}
		for ( const state of ambientLayers ) {
			const { layer } = state;
			if ( layer.min === 0 ) continue;
			if ( state.remaining > 2 ) {
				state.remaining -= 2;
				continue;
			}
			ambientCue( layer, false, seconds );
			state.remaining = random.range( layer.min, layer.max );
		}
	}
	// Prewarm authored UI buffers through the same bounded queue as live cues.
	const uiFiles = {
		click: [ "uibutton_a.wav", "uibutton_b.wav" ],
		open: [ "uiwinopen.wav" ],
		close: [ "uiwinclose.wav" ],
		message: [ "error.wav" ],
		quest: [ "questopen.wav" ]
	} as const;
	const buffEndPath = "/assets/audio/sfx/prim/snd/ui/buf_disappear.wav";
	const uiPaths: readonly string[] = [
		buffEndPath,
		...new Set(
			[
				...Object.values( uiSoundCatalog ).flat(),
				...Object.values( itemSoundCatalog ).flat(),
				...Object.values( itemDropSoundCatalog ).flat()
			].map( row => row.path )
		)
	];
	/*
================
entrySounds

What world entry may wait for, in loading order: the player's own sounds,
then the interface's. The cache drops everyone else's before these.
================
	*/
	function entrySounds(): readonly string[] {
		return [ ...preparation.required(), ...uiPaths ];
	}
	const retryAt = new Map<string, number>();
	let uiSequence = 0, clock = 0, uiActive = false;
	// 8FAA30 passes null position. A88C2A skips A89190's per-sound
	// weighting for that branch; A88F16 installed the master volume alone.
	// The table's 80 is not an extra linear 0.8 amplitude on UI playback.
	/*
================
nativeUi
================
	*/
	function nativeUi( handle: UiSoundHandle, at = clock, position?: readonly [number, number, number] ) {
		// 6B734E -> manager +30 (8FAA90) passes the local actor position.
		// Its float 1 is distance scale (A886A0), not UI volume.
		const alarm = handle === "SND_ALARM";
		if ( disposed || pending.size >= 128 || (alarm && !position) ) return;
		if ( alarm && !position!.every( Number.isFinite ) ) throw Error( "Invalid alarm position" );
		const rows = uiSoundCatalog[handle], row = rows[random.range( 0, rows.length )]!, id = "ui:" + ++uiSequence;
		const [x, y, z] = alarm ? position! : [ 0, 0, 0 ];
		pending.set( id, { id, path: row.path, gain: 1, x, y, z, expires: at + .5, spatial: alarm } );
	}
	/*
================
uiSound
================
	*/
	function uiSound( kind: keyof typeof uiFiles ) {
		nativeUi(
			({
				click: "SND_BUTTON_CLICK",
				open: "SND_WINDOW_OPEN",
				close: "SND_WINDOW_CLOSE",
				message: "SND_ERROR",
				quest: "SND_QUEST"
			} as const)[kind]
		);
	}
	/*
================
nativeItem
================
	*/
	function nativeItem( cue: import("@/engine/contracts/audio").ItemSoundRequest, at = clock ) {
		if ( disposed || pending.size >= 128 ) return;
		if (
			![ "SND_EQUIP", "SND_DROPITEM" ].includes( cue.handle ) || !Number.isInteger( cue.typeFlags ) ||
			cue.typeFlags < 0 || cue.typeFlags > 0xffff
		) throw Error( "Invalid ITEM sound request" );
		const rows = (cue.handle === "SND_EQUIP" ? itemSoundCatalog : itemDropSoundCatalog)[
			itemSoundCategory( standInType( cue.typeFlags ) )
		];
		if ( !rows?.length ) return; // Native exact key miss is silent, including avatar TIDs.
		const row = rows[random.range( 0, rows.length )]!, id = "item:" + ++uiSequence;
		// 8F9710 -> 8F9280(null position): master effects volume only.
		pending.set( id, { id, path: row.path, gain: 1, x: 0, y: 0, z: 0, expires: at + .5, spatial: false } );
	}
	/*
================
playByName

The /snd console row (690C40 case 603) hands its word to the sound
manager's play-by-name (8F9280 at a null position): the label map
answers, and a name with no row stays silent. The authored catalogues
are keyed by the same labels, so a UI-catalogue name plays exactly as
nativeUi plays it. Item labels stay silent here: their files are
chosen per item type, and the name alone cannot choose one.
================
	*/
	function playByName( name: string ) {
		if ( Object.hasOwn( uiSoundCatalog, name ) ) nativeUi( name as UiSoundHandle );
	}
	/*
================
applyPreferences

Gain changes preserve live source identity, authored weighting and timers.
================
	*/
	function applyPreferences() {
		music.volume(
			audioAmplitude( preferences.bgm, preferences.muteBgm )
		);
		for ( const voice of voiceGains.values() ) voice.gain.gain.value = mixGain( voice );
	}
	return {
		/*
================
effectsEnabled

Cue owners must reject muted triggers before consuming native countdowns.
================
		*/
		effectsEnabled() {
			return !preferences.muteEffects && preferences.effects > 0;
		},
		/*
================
options
================
		*/
		options( value: AudioOptions ) {
			preferences = audioOptions( value );
			applyPreferences();
		},
		/*
================
world
================
		*/
		world( pose: Pose | null, seed: WorldClockSeed | undefined, simulationMs: number, mode = 0 ) {
			if ( disposed ) return;
			musicMode = mode;
			ambientEnabled = pose !== null;
			const name = pose && audioRegions ? ambientProfileName( audioRegions, pose ) : null;
			ambientLookup = !pose || name !== null;
			// Native null region-name skips the profile lookup and preserves the
			// active layer set. A named but absent profile tears it down.
			if ( !pose ) requestedAmbient = null;
			else if ( name ) requestedAmbient = ambientProfiles?.find( p => p.name === name ) ?? null;
			if ( seed ) requestedPeriod = ambientPeriod( seed, simulationMs );
		},
		// CIFButton mouse-up sends SND_BUTTON_CLICK; effect sound rows 40/41
		// supply the two non-spatial variants at volume 80.
		/*
================
uiClick
================
		*/
		uiClick() {
			uiSound( "click" );
		},
		uiSound,
		nativeUi,
		nativeItem,
		playByName,
		/*
================
buffEnded
================
		*/
		buffEnded( at: number, position: readonly [number, number, number] ) {
			if ( disposed || pending.size >= 128 ) return;
			if ( !Number.isFinite( at ) || !position.every( Number.isFinite ) ) {
				throw Error( "Invalid buff sound position" );
			}
			const id = "buff:" + ++uiSequence;
			pending.set( id, {
				id,
				path: buffEndPath,
				gain: 1,
				x: position[0],
				y: position[1],
				z: position[2],
				expires: at + .5,
				spatial: true
			} );
		},
		/*
================
prepareCombat
================
		*/
		prepareCombat( gameplay: SoundScene | null, entities: readonly SoundEntity[], effects: SoundEffects | null ) {
			const gid = gameplay?.localGid ?? 0;
			if ( gid !== admittedGid ) {
				admittedGid = gid;
				admittedSounds = false;
				preparedPaths.clear();
				for ( const path of cache.paths() ) preparedPaths.add( path );
			}
			preparation.step( gameplay, entities, effects );
		},
		/*
================
ready

World entry is a one-time admission barrier. Preparation proves that each sound decodes, not that an unbounded scene fits
in the resident cache. New nearby entities warm once without reopening entry.
================
		*/
		ready() {
			const complete = preparation.ready() && preparation.required().every( path => preparedPaths.has( path ) ) &&
				(!uiActive || uiPaths.every( path => preparedPaths.has( path ) ));
			if ( admittedGid && complete ) admittedSounds = true;
			return admittedGid ? admittedSounds : complete;
		},
		/*
================
prepareUi
================
		*/
		prepareUi( active: boolean ) {
			if ( disposed ) return;
			uiActive = active;
			if ( active && !context ) context = new AudioContext();
		},
		music: music.active,
		fireworks: fireworks.set,
		musicStatus: music.status,
		musicSnapshot: music.snapshot,
		/*
================
unlock
================
		*/
		unlock() {
			if ( disposed ) {
				return;
			}
			music.unlock();
			if ( !context ) {
				context = new AudioContext();
			}
			context.resume().catch( error => {
				failure = String( error );
				failurePath = null;
				failureTransient = undefined;
			} );
		},
		/*
================
enqueue
================
		*/
		enqueue( event: SoundEvent ) {
			if ( event.stop ) {
				pending.delete( event.id );
				seen.delete( event.id );
				const voice = loops.get( event.id );
				if ( voice ) {
					loops.delete( event.id );
					voice.stop();
				}
				return;
			}
			if ( disposed || seen.has( event.id ) ) {
				return;
			}
			if (
				!event.path.startsWith( "/assets/audio/" ) || event.path.includes( ".." ) ||
				![ event.gain, event.x, event.y, event.z, event.expires ].every( Number.isFinite )
			) {
				throw new Error( "Invalid spatial audio event" );
			}
			if ( pending.size >= 128 ) {
				return;
			}
			seen.add( event.id );
			if ( seen.size > 4096 ) {
				seen.delete( seen.values().next().value! );
			}
			pending.set( event.id, { ...event } );
		},
		/*
================
step
================
		*/
		step(
			seconds: number,
			listener: readonly [
				number,
				number,
				number
			],
			orientation?: Pick<import("@/engine/contracts/audio").SoundListener, "forward" | "up">
		) {
			if ( disposed ) {
				return;
			}
			stepAmbient( seconds );
			tapMusic();
			music.step();
			clock = seconds;
			for ( const [id, event] of pending ) {
				if ( !event.loop && event.expires < seconds ) {
					pending.delete( id );
				}
			}
			if ( !context ) {
				return;
			}
			placeListener( context.listener, listener, orientation );
			const ear = { position: listener, forward: orientation?.forward ?? [ 0, 0, 1 ] } as const;
			fireworks.step( context, ear, audioAmplitude( preferences.effects, preferences.muteEffects ), speak );
			// Cue expiry cancels playback, not a bounded resource load. A cold
			// footstep must be able to populate the cache for its next occurrence.
			if ( job ) {
				const result = assets.take( job.id );
				if ( result ) {
					const path = job.path;
					job = null;
					if ( result.kind === "bytes" ) {
						const generation = epoch;
						const reject = ( error: unknown ) => {
							decoding.delete( path );
							if ( generation === epoch && !disposed ) {
								// The bytes arrived and would not decode: a
								// content verdict the standing error keeps,
								// while the path backs off like any failure.
								retryAt.set( path, clock + 2 );
								failure = String( error );
								failurePath = path;
								failureTransient = false;
								for ( const [id, event] of pending ) {
									if ( event.path === path ) {
										pending.delete( id );
									}
								}
							}
						};
						try {
							if ( result.buffer.byteLength > SOUND_INPUT_BYTES ) {
								throw new Error( "Encoded sound exceeds decode budget" );
							}
							decoding.set( path, generation );
							context.decodeAudioData( result.buffer ).then( buffer => {
								decoding.delete( path );
								if ( disposed || generation !== epoch ) {
									return;
								}
								const bytes = decodedBytes( buffer );
								if ( !Number.isSafeInteger( bytes ) || bytes < 0 || bytes > SOUND_RESIDENT_BYTES ) {
									reject( "Decoded sound exceeds residency budget" );
									return;
								}
								const demanded = [ ...pending.values() ].some( event => event.path === path );
								const own = new Set( entrySounds() );
								if ( !cache.admit( path, buffer, { own, yields: !demanded && !own.has( path ) } ) ) {
									// Decode succeeded, but live voices, or the entry sounds
									// before a warmup, own the available capacity. Remember
									// preparation and retry demand after those voices can end.
									preparedPaths.add( path );
									retryAt.set( path, clock + RESIDENCY_RETRY_SECONDS );
									return;
								}
								preparedPaths.add( path );
								retryAt.delete( path );
							} ).catch( reject );
						} catch ( error ) {
							reject( error );
						}
					} else if ( result.kind === "error" ) {
						retryAt.set( path, clock + 2 );
						// A transient fault on a world sound is a cue that
						// did not play, not a session failure (#2863): the
						// loader already spent its bounded retries, so the
						// cue drops, the path backs off, and a later cue
						// tries again. The critical sets (the UI kit, the
						// player's own combat sounds, which gate entry) and
						// every permanent failure keep the standing error:
						// entry depends on them, or the asset is broken.
						if (
							result.transient !== true || uiPaths.includes( path ) ||
							preparation.required().includes( path )
						) {
							failure = result.error;
							failurePath = path;
							failureTransient = result.transient === true;
						}
						for ( const [id, event] of pending ) {
							if ( event.path === path ) {
								pending.delete( id );
							}
						}
					}
				}
			}
			for ( const [id, event] of pending ) {
				// A89190 rejects inaudible positional voices before allocating playback.
				const distance = event.spatial === false ?
					0 :
					hypot3( event.x - listener[0], event.y - listener[1], event.z - listener[2] );
				if ( distance >= SILENT_DISTANCE ) {
					pending.delete( id );
					continue;
				}
				const buffer = cache.use( event.path );
				if ( !buffer ) {
					if (
						!job && decoding.size < MAX_DECODES && !decoding.has( event.path ) &&
						(retryAt.get( event.path ) ?? 0) <= clock && assets.available() > 0
					) {
						job = {
							id: assets.request( new URL( event.path, origin ).href, SOUND_INPUT_BYTES ),
							path: event.path
						};
					}
					continue;
				}
				if ( context.state !== "running" ) continue;
				// A87FE0 finds no free buffer once a file's three are playing, and
				// A88AB0 then plays one that already sounds: nothing new is heard.
				if ( voices.size >= MAX_VOICES || playing( buffer ) >= MAX_VOICES_PER_FILE ) {
					if ( !event.loop ) pending.delete( id );
					continue;
				}
				pending.delete( id );
				const source = context.createBufferSource(),
					gain = context.createGain(),
					panner = event.spatial === false ? null : context.createPanner();
				source.buffer = buffer;
				source.loop = event.loop === true;
				if ( source.loop ) source.loopEnd = audioLoopEnd( buffer.length, buffer.sampleRate );
				if ( event.loop || id.startsWith( "ambient:" ) ) loops.set( id, source );
				const level = Math.max( 0, Math.min( 1, event.gain ) ), ambient = id.startsWith( "ambient:" );
				const voice = { gain, level, ambient, distance };
				gain.gain.value = mixGain( voice );
				voiceGains.set( source, voice );
				if ( panner ) {
					panner.panningModel = "equalpower";
					// The panner only places the sound: mixGain holds its volume,
					// fixed at the start as A89190 fixes it.
					panner.distanceModel = "linear";
					panner.rolloffFactor = 0;
					const [x, y, z] = audioSpace( [ event.x, event.y, event.z ] );
					panner.positionX.value = x;
					panner.positionY.value = y;
					panner.positionZ.value = z;
				}
				source.connect( gain );
				if ( panner ) {
					gain.connect( panner );
					speak( panner, context );
				} else speak( gain, context );
				voices.add( source );
				source.onended = () => {
					voiceOutputs.delete( panner ?? gain );
					voiceGains.delete( source );
					voices.delete( source );
					if ( loops.get( id ) === source ) loops.delete( id );
					source.disconnect();
					gain.disconnect();
					panner?.disconnect();
				};
				source.start();
			}
			if ( !job && decoding.size < MAX_DECODES && assets.available() > 0 ) {
				const candidates = [ ...(uiActive ? entrySounds() : []), ...preparation.paths() ];
				const path = candidates.find( path =>
					!preparedPaths.has( path ) && !cache.has( path ) && !decoding.has( path ) &&
					(retryAt.get( path ) ?? 0) <= clock
				);
				if ( path ) job = { id: assets.request( new URL( path, origin ).href, SOUND_INPUT_BYTES ), path };
			}
		},
		/*
================
snapshot
================
		*/
		snapshot(): import("@/engine/contracts/audio").AudioResidencySnapshot {
			const required = preparation.required();
			return {
				sampleRate: context?.sampleRate ?? 0,
				limitBytes: cache.limitBytes,
				residentBytes: cache.bytes(),
				admitted: admittedSounds,
				required: [ ...required ],
				decoding: [ ...decoding.keys() ],
				buffers: [ ...cache.entries() ].map( ( [path, buffer] ) => ({
					path,
					bytes: decodedBytes( buffer ),
					playing: [ ...voices ].some( source => source.buffer === buffer ),
					preparing: !admittedSounds && required.includes( path ),
					ui: (uiActive || admittedGid !== 0) && uiPaths.includes( path )
				}) )
			};
		},
		error: () => preparation.error() ?? failure ?? ambientFailure ?? music.error(),
		/*
		================
		failure

		The standing decode/take failure with the asset that produced
		it (#2559): error() keeps the bare text for the HUD line, this
		names the file for the incident report.
		================
		*/
		failure: () =>
			failure ?
				{
					path: failurePath,
					message: failure,
					...(failureTransient !== undefined ? { transient: failureTransient } : {})
				} :
				null,
		/*
================
captureAudio

A live copy of the game's sound for the bug reporter's replay, or null
before the page has an audio context (no user gesture yet).
================
		*/
		captureAudio(): MediaStream | null {
			if ( disposed || !context ) return null;
			if ( !capture ) {
				capture = context.createMediaStreamDestination();
				// Voices already playing (ambient loops) join the capture too.
				for ( const node of voiceOutputs ) node.connect( capture );
			}
			return capture.stream;
		},
		/*
================
reset
================
		*/
		reset() {
			music.sceneReset();
			fireworks.end();
			clearAmbient();
			requestedAmbient = null;
			epoch++;
			if ( job ) {
				assets.cancel( job.id );
			}
			job = null;
			pending.clear();
			seen.clear();
			failure = null;
			failurePath = null;
			failureTransient = undefined;
			for ( const source of voices ) {
				source.stop();
			}
			voices.clear();
			voiceGains.clear();
			loops.clear();
		},
		/*
================
dispose
================
		*/
		dispose() {
			if ( disposed ) {
				return;
			}
			disposed = true;
			preparation.dispose();
			music.dispose();
			fireworks.end();
			if ( ambientJob !== null ) assets.cancel( ambientJob );
			ambientJob = null;
			clearAmbient();
			requestedAmbient = null;
			ambientProfiles = null;
			audioRegions = null;
			epoch++;
			if ( job ) {
				assets.cancel( job.id );
			}
			job = null;
			for ( const source of voices ) {
				source.stop();
			}
			voices.clear();
			voiceGains.clear();
			loops.clear();
			cache.clear();
			preparedPaths.clear();
			pending.clear();
			seen.clear();
			musicTap = null;
			capture = null;
			voiceOutputs.clear();
			context?.close().catch( () => {} );
			context = null;
		}
	};
}
