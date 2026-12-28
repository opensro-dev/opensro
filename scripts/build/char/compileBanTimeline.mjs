/*
===========================================================================

compileBanTimeline.mjs - project a BAN's timestamp map into a glTF timeline

Turns a clip's frame times into the seconds array and the source indices a
glTF animation needs, without changing key identity.

  Native LoadBanFile (0xa6c421..0xa6c456) inserts {milliseconds, sourceIndex}
  through std::map::insert (0x42fe20): equal keys keep the FIRST insertion.
  SeekKeyframeBracket (0xa68490) samples the stored source indices, not
  adjacent raw BAN records.

===========================================================================
*/

// A BAN timestamp is an unsigned 32-bit millisecond count.
const MAX_TIMESTAMP_MS = 0xffffffff;
const MILLISECONDS_PER_SECOND = 1000;

/*
================
compileBanTimeline

The clip's distinct frame times in seconds, and the frame each one came
from. A repeated timestamp keeps its first frame, the map insert's own
order; two distinct timestamps that land on one float32 second, or a
bone whose key count disagrees with the timeline, is a broken clip.
================
*/
export function compileBanTimeline( clip, label = clip.name ?? "<BAN>" ) {
	if (
		!Number.isSafeInteger( clip.frameCount ) || clip.frameCount < 1 ||
		clip.frameTimesMs.length !== clip.frameCount
	) {
		throw new Error( `${label}: invalid BAN frame count` );
	}
	const firstByTime = new Map();
	for ( let index = 0; index < clip.frameCount; index += 1 ) {
		const milliseconds = clip.frameTimesMs[index];
		if (
			!Number.isInteger( milliseconds ) || milliseconds < 0 || milliseconds > MAX_TIMESTAMP_MS
		) {
			throw new Error( `${label}: invalid BAN timestamp at frame ${index}` );
		}
		if ( !firstByTime.has( milliseconds ) ) firstByTime.set( milliseconds, index );
	}
	const entries = [ ...firstByTime ].sort( ( [a], [b] ) => a - b );
	const times = Float32Array.from( entries, ( [milliseconds] ) => milliseconds / MILLISECONDS_PER_SECOND );
	for ( let index = 1; index < times.length; index += 1 ) {
		if ( times[index] <= times[index - 1] ) {
			throw new Error( `${label}: distinct BAN timestamps collide in glTF float32 seconds` );
		}
	}
	for ( const bone of clip.bones ) {
		if ( bone.keyCount !== clip.frameCount || bone.keys.length !== clip.frameCount ) {
			throw new Error( `${label}: ${bone.name} key count does not match the BAN timeline` );
		}
	}
	return { times, sourceIndices: entries.map( ( [, index] ) => index ) };
}
