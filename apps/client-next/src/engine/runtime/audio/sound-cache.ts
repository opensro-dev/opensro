/*
===========================================================================

sound-cache.ts - the decoded sounds kept ready to play

Owns the decoded buffers and the bytes they are charged for, never more than
its limit. Audio decodes and plays; this file only decides what stays. The
oldest sound goes first, but the sounds world entry waits for (the player's
own and the interface's) go last: they are prepared before everyone else's,
so age alone would drop them first and the next entry would load them again.

===========================================================================
*/

// Web Audio holds every decoded sample as a 32-bit float.
const SAMPLE_BYTES = 4;

/*
================
SoundRoom

What admit may drop for one sound: own are the entry's sounds, and yields
says the arriving sound is only a warmup, which must leave them alone.
================
*/
export interface SoundRoom {
	readonly own: ReadonlySet<string>;
	readonly yields: boolean;
}

/*
================
decodedBytes
================
*/
export function decodedBytes( buffer: AudioBuffer ): number {
	return buffer.length * buffer.numberOfChannels * SAMPLE_BYTES;
}

/*
================
createSoundCache

voices are the live ones: a playing buffer keeps its memory even when dropped
here, so it stays charged until its voices have ended.
================
*/
export function createSoundCache( limitBytes: number, voices: ReadonlySet<AudioBufferSourceNode> ) {
	const buffers = new Map<string, AudioBuffer>();
	let resident = 0;

	/*
	================
	makeRoom
	================
	*/
	function makeRoom( bytes: number, { own, yields }: SoundRoom ) {
		const playing = new Set( [ ...voices ].map( voice => voice.buffer ) );
		const held = [ ...buffers ];
		const others = held.filter( ( [path] ) => !own.has( path ) );
		const mine = yields ? [] : held.filter( ( [path] ) => own.has( path ) );
		for ( const [path, buffer] of [ ...others, ...mine ] ) {
			if ( resident + bytes <= limitBytes ) return;
			if ( playing.has( buffer ) ) continue;
			resident -= decodedBytes( buffer );
			buffers.delete( path );
		}
	}

	return {
		limitBytes,
		bytes: () => resident,
		has: ( path: string ) => buffers.has( path ),
		paths: () => buffers.keys(),
		entries: () => buffers.entries(),
		/*
		================
		use

		The sound of a cue, which is now the newest.
		================
		*/
		use( path: string ): AudioBuffer | undefined {
			const buffer = buffers.get( path );
			if ( !buffer ) return undefined;
			buffers.delete( path );
			buffers.set( path, buffer );
			return buffer;
		},
		/*
		================
		admit

		Whether the sound found room.
		================
		*/
		admit( path: string, buffer: AudioBuffer, room: SoundRoom ): boolean {
			const bytes = decodedBytes( buffer );
			makeRoom( bytes, room );
			if ( resident + bytes > limitBytes ) return false;
			buffers.set( path, buffer );
			resident += bytes;
			return true;
		},
		/*
		================
		clear
		================
		*/
		clear() {
			buffers.clear();
			resident = 0;
		}
	};
}
