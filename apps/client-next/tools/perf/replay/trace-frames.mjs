/*
===========================================================================

trace-frames.mjs - join game work to Chrome's main-frame intervals

Only a unique runtime callback enclosed by SendBeginMainFrameToCommit
belongs to that interval. Keep unmatched reports and unmatched callbacks
visible. A partial, fork or dropped frame is never a full presentation.
All times are relative to the replay mark. Trace units are microseconds.

===========================================================================
*/
const US_PER_MS = 1000;
const TOLERANCE_MS = .11;

/*
================
traceFrames
================
*/
export function traceFrames( events, epoch, probe, press ) {
	const start = events.find( event => event.name === "sro-replay-start" );
	if ( !start ) throw Error( "Missing replay mark" );
	const reports = events.filter( e =>
		e.pid === start.pid && e.id2?.local !== undefined &&
		(e.name === "PipelineReporter" || e.name === "SendBeginMainFrameToCommit" ||
			e.name === "SubmitCompositorFrameToPresentationCompositorFrame")
	)
		.sort( ( a, b ) => a.ts - b.ts );
	const open = new Map(),
		frames = [],
		callbacks = probe.stageRows.map( row => ({
			start: probe.timeOriginMs + row[3] - epoch,
			duration: row[0],
			id: row[4]
		}) );
	const used = new Set();
	let forks = 0, unmatched = 0, ambiguous = 0;
	for ( const e of reports ) {
		const id = e.id2.local, at = (e.ts - start.ts) / US_PER_MS;
		if ( e.name === "PipelineReporter" && e.ph === "b" ) {
			const reporter = e.args?.frame_reporter;
			open.set( id, { reporter, begin: at } );
			continue;
		}
		const frame = open.get( id );
		if ( !frame ) continue;
		if ( e.name === "SendBeginMainFrameToCommit" ) {
			if ( e.ph === "b" ) frame.sent = at;
			if ( e.ph === "e" ) frame.commit = at;
		} else if ( e.name === "SubmitCompositorFrameToPresentationCompositorFrame" ) {
			if ( e.ph === "b" ) frame.submit = at;
		} else if ( e.ph === "e" ) {
			open.delete( id );
			const { reporter, begin, sent, commit, submit } = frame;
			if ( !reporter?.has_main_animation || begin < 0 ) continue;
			if ( reporter.frame_type === "FORKED" ) {
				forks++;
				continue;
			}
			const match = matchFrame( callbacks, sent, commit );
			const unique = match && !used.has( match.id );
			if ( unique ) used.add( match.id );
			else if ( match === null ) unmatched++;
			else ambiguous++;
			frames.push( {
				begin,
				sent,
				commit,
				submit,
				end: at,
				state: reporter.state,
				sequence: reporter.frame_sequence,
				frameId: unique ? match.id : undefined,
				held: !!press && begin + epoch >= press.start && begin + epoch <= press.end
			} );
		}
	}
	return { epoch, frames, forks, unmatched, ambiguous, unlinked: callbacks.length - used.size };
}

/*
================
matchFrame

Seek by start timestamp. The callback must also finish by commit.
================
*/
function matchFrame( callbacks, sent, commit ) {
	if ( sent === undefined || commit === undefined ) return null;
	let lo = 0, hi = callbacks.length;
	while ( lo < hi ) {
		const mid = (lo + hi) >>> 1;
		if ( callbacks[mid].start < sent - TOLERANCE_MS ) lo = mid + 1;
		else hi = mid;
	}
	const row = callbacks[lo], last = commit + TOLERANCE_MS;
	if ( !row || row.start + row.duration > last ) return null;
	const next = callbacks[lo + 1];
	if ( next && next.start + next.duration <= last ) return undefined;
	return row;
}
