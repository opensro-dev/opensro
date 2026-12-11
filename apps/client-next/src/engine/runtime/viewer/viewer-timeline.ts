/*
===========================================================================

viewer-timeline.ts - where a viewer page's load time goes

Port-only, not native (docs/guides/VIEWER.md). The viewer marks each
stage of a load once, on the page's clock (milliseconds since the page
began): the entry script running, the device's texture features, the
renderer running, the catalogue knowing the subject, the look dressed,
its models resident, the camera framed, its glows drawing, the framing
fitted to the drawn picture, the first picture painted, and its PNG
ready (picture). With the
worker's download records (assets.ts snapshot) placed on the same clock,
the report says what the page waited on, and for how long.

Every page logs one summary line when its first picture shows; trace=1
in the query logs each mark as it happens and the slowest downloads. The
report also rides the viewer-ready message and window.__viewerTimeline,
so an embedding page or a probe reads it without a console.

===========================================================================
*/
import type { AssetRequestTiming } from "@/engine/contracts/assets";
import type { ViewerDownloads, ViewerLoadReport, ViewerMark, ViewerTimeline } from "@/engine/contracts/runtime";

// The stages a load passes, in the order they normally happen.
export const VIEWER_MARKS: readonly ViewerMark[] = [
	"entry",
	"features",
	"renderer",
	"catalogue",
	"dressed",
	"resident",
	"framed",
	"glowing",
	"fitted",
	"painted",
	"picture"
];
// The slowest downloads a traced report lists.
const SLOWEST_DOWNLOADS = 8;
// The query switch that logs every mark (viewer.html?...&trace=1).
const TRACE_PARAM = "trace";
const LOG_PREFIX = "[viewer]";
const BYTES_PER_MB = 1024 * 1024;

/*
================
ViewerClock

The page's clock and its origin (performance.now / timeOrigin): download
records carry epoch times, which the origin converts.
================
*/
export interface ViewerClock {
	now: () => number;
	origin: number;
	log: ( line: string ) => void;
}

/*
================
viewerTraceRequested
================
*/
export function viewerTraceRequested( search: string ): boolean {
	return new URLSearchParams( search ).get( TRACE_PARAM ) === "1";
}

/*
================
downloadsOf

The download records on the page's clock. Records without a start (an
older worker) still count their bytes.
================
*/
export function downloadsOf( requests: readonly AssetRequestTiming[], origin: number ): ViewerDownloads {
	let bytes = 0, firstStartMs: number | null = null, lastEndMs: number | null = null;
	const timed: ViewerDownloads["slowest"] = [];
	for ( const request of requests ) {
		bytes += request.bytes;
		if ( request.startedAtMs === undefined ) continue;
		const startMs = Math.round( request.startedAtMs - origin );
		firstStartMs = firstStartMs === null ? startMs : Math.min( firstStartMs, startMs );
		lastEndMs = Math.max( lastEndMs ?? 0, startMs + request.durationMs );
		timed.push( {
			path: request.path,
			startMs,
			ms: request.durationMs,
			firstByteMs: request.firstByteMs,
			bytes: request.bytes
		} );
	}
	timed.sort( ( a, b ) => b.ms - a.ms );
	return { count: requests.length, bytes, firstStartMs, lastEndMs, slowest: timed.slice( 0, SLOWEST_DOWNLOADS ) };
}

/*
================
summaryLine

One line for every page: each reached stage with its time, then the
downloads.
================
*/
export function summaryLine( report: ViewerLoadReport ): string {
	const stages = VIEWER_MARKS.filter( stage => report.marks[stage] !== undefined )
		.map( stage => `${stage} ${report.marks[stage]}` );
	const { downloads } = report;
	const span = downloads.firstStartMs === null ? "" : ` from ${downloads.firstStartMs} to ${downloads.lastEndMs}`;
	return `${LOG_PREFIX} ms: ${stages.join( ", " )}; ${downloads.count} downloads, ` +
		`${(downloads.bytes / BYTES_PER_MB).toFixed( 1 )} MB${span}`;
}

/*
================
createViewerTimeline
================
*/
export function createViewerTimeline( trace: boolean, clock: ViewerClock ): ViewerTimeline {
	const marks: Partial<Record<ViewerMark, number>> = {};
	let last = 0;
	return {
		mark( stage ) {
			if ( marks[stage] !== undefined ) return;
			const at = Math.round( clock.now() );
			marks[stage] = at;
			if ( trace ) clock.log( `${LOG_PREFIX} ${at} ms ${stage} (+${at - last})` );
			last = at;
		},
		has: stage => marks[stage] !== undefined,
		report( requests ) {
			const report = { marks: { ...marks }, downloads: downloadsOf( requests, clock.origin ) };
			clock.log( summaryLine( report ) );
			if ( !trace ) return report;
			for ( const slow of report.downloads.slowest ) {
				clock.log(
					`${LOG_PREFIX}   ${slow.path} at ${slow.startMs} ms: ${slow.ms} ms ` +
						`(first byte ${slow.firstByteMs} ms), ${slow.bytes} B`
				);
			}
			return report;
		}
	};
}
