/*
===========================================================================

timedStep.mjs - one line when a build step starts, ends or fails

Every build phase that takes time says so, with its seconds, so a log has
no silent stretch (#5204: 39 s after the resource build's prune and the
closing fingerprint said nothing). Three copies of this logger existed,
in the resource build, the pack-group refresh and the standalone repack;
this is the one.

===========================================================================
*/

const MS_PER_SECOND = 1000;

/*
================
timedStep

A step logger for one publisher: `[label] step: start`, then
`[label] step: done (1.2s)` or `failed after 1.2s`. options.log replaces
console.log for the start and done lines; options.record( step, seconds )
hears every finished step, for a caller's timing table.
================
*/
export function timedStep( label, options = {} ) {
	const log = options.log ?? console.log;
	const record = options.record ?? (() => {});
	return async ( step, task ) => {
		const startedAt = performance.now();
		const seconds = () => (performance.now() - startedAt) / MS_PER_SECOND;
		log( `[${label}] ${step}: start` );
		try {
			const result = await task();
			const took = seconds();
			record( step, took );
			log( `[${label}] ${step}: done (${took.toFixed( 1 )}s)` );
			return result;
		} catch ( error ) {
			console.error( `[${label}] ${step}: failed after ${seconds().toFixed( 1 )}s` );
			throw error;
		}
	};
}
