/*
===========================================================================

runtime-incidents.ts - the runtime's failures filed as client incidents

A standing runtime error from a resource family behind the loading screen
is filed once, under a code that names its cause (#2337, #2559), where
fatal_asset_failed once filed everything with constant fields:

- A network burst or an offline browser arms an asset_offline that only
  fetch failures still arriving a full OFFLINE_REPORT_GAP_MS later file
  (#2869). A drop the retry owners recover inside their backoff files
  nothing, and a failure arriving more than a full gap after the previous
  one buries the arm, so a later blink starts a fresh streak instead of
  filing the old streak's report.
- A thrown error files runtime_exception with its stack.
- A runtime that ends on a thrown error (the page's "Runtime failed")
  files runtime_failed with its stack.
- The asset worker's death stays fatal_asset_failed: it actually stops the
  session.
- Everything else files asset_failed with the retry owner's real facts;
  fields it does not know are dropped, not filled in.

A stream's terminal asset failure and a failed renderer file their own
asset incidents through the same owner.

===========================================================================
*/
import { type SessionCommand, WEBGPU_MISSING_CODE } from "@/engine/contracts/session";
import { isWebGpuMissing } from "@/engine/foundation/rendering/device-recovery";

// One asset_offline per outage window; the window's other fetch failures
// are the same outage, never asset failures (#2559).
const OFFLINE_REPORT_GAP_MS = 5000;
// A burst is this many fetch failures inside this window, from at least
// this many sources: the network, not one asset.
const FETCH_BURST_WINDOW_MS = 1000;
const FETCH_BURST_FAILURES = 3;
const FETCH_BURST_SOURCES = 2;
// The error text a failed fetch carries in Chrome, Firefox and Safari.
const FETCH_FAILURE = /failed to fetch|networkerror|load failed/i;
// The source the asset worker's death is reported under.
const ASSETS_SOURCE = "Assets";
// The adapter description's placeholder for a field the browser withheld.
const UNKNOWN_FIELD = "-";
// The incident a runtime that ended on a thrown error files (crash).
const RUNTIME_FAILED_CODE = "runtime_failed";
const RENDERER_FAILED_CODE = "renderer_failed";

type ClientReport = Extract<SessionCommand, { kind: "client-report"; }>;

/*
================
IncidentFacts

What one owner knows about its standing failure beyond the error text:
the asset behind it, its retry facts, and the stack when the failure was
a thrown error.
================
*/
export type IncidentFacts = {
	reported?: boolean;
	message: string;
	path?: string | null;
	attempts?: number;
	transient?: boolean;
	stack?: string;
};

/*
================
AssetFailure

A terminal asset failure: the asset it was loading (none when the failure
named none), whether retrying could have helped, and how many automatic
retries the failure sequence used.
================
*/
export type AssetFailure = {
	error: string;
	path?: string;
	transient: boolean;
	attempts: number;
	stack?: string;
};

/*
================
RendererFacts

The failed renderer's error and the adapter facts the incident names.
================
*/
export type RendererFacts = {
	error(): string | null | undefined;
	errorStack(): string | null | undefined;
	adapterFacts():
		| {
			vendor?: string;
			architecture?: string;
			features: readonly string[];
			degradedPipelines?: readonly string[];
		}
		| null
		| undefined;
};

/*
================
IncidentPorts

file sends the report through the session owner. facts reads the owner
behind a source; owners injected by tests may keep none. renderer reads
the failed renderer.
================
*/
export type IncidentPorts = {
	file( report: ClientReport ): void;
	facts( source: string ): IncidentFacts | null | undefined;
	renderer: RendererFacts;
};

/*
================
adapterDescription
================
*/
function adapterDescription( facts: ReturnType<RendererFacts["adapterFacts"]> ): string {
	if ( !facts ) return "unknown";
	const degraded = facts.degradedPipelines?.length ? ` degraded=${facts.degradedPipelines.join( "+" )}` : "";
	return `${facts.vendor ?? UNKNOWN_FIELD}/${facts.architecture ?? UNKNOWN_FIELD} features=${
		facts.features.join( "+" )
	}${degraded}`;
}

/*
================
createIncidents
================
*/
export function createIncidents( ports: IncidentPorts ) {
	// Fetch-shaped failures of the last burst window, and when the last
	// asset_offline was filed: one incident per burst.
	const fetchFailures: { at: number; source: string; }[] = [];
	let offlineReportedAt = -Infinity;
	// When the current fetch-failure streak armed its offline report and
	// when its latest failure arrived (#2869).
	let offlineArmedAt: number | undefined;
	let lastFetchFailureAt = -Infinity;

	/*
	================
	factsFor

	The facts of the failure the poll just surfaced. Facts count only when
	they describe that failure (same message): an owner can hold an older
	failure beside the one now standing.
	================
	*/
	function factsFor( source: string, error: string ): IncidentFacts | undefined {
		const facts = ports.facts( source );
		return facts && facts.message === error ? facts : undefined;
	}

	/*
	================
	burst

	Records one fetch failure: true when the window now holds a burst.
	================
	*/
	function burst( now: number, source: string ): boolean {
		fetchFailures.push( { at: now, source } );
		while ( fetchFailures.length && now - fetchFailures[0]!.at > FETCH_BURST_WINDOW_MS ) fetchFailures.shift();
		return fetchFailures.length >= FETCH_BURST_FAILURES &&
			new Set( fetchFailures.map( failure => failure.source ) ).size >= FETCH_BURST_SOURCES;
	}

	/*
	================
	armOffline

	Arms on the burst that opens a streak; files once the streak has stood
	a full gap and none was filed inside the last one.
	================
	*/
	function armOffline( now: number, message: string ) {
		if ( offlineArmedAt === undefined ) offlineArmedAt = now;
		if ( now - offlineArmedAt < OFFLINE_REPORT_GAP_MS || now - offlineReportedAt < OFFLINE_REPORT_GAP_MS ) return;
		offlineReportedAt = now;
		offlineArmedAt = undefined;
		ports.file( { kind: "client-report", incidentKind: "asset", code: "asset_offline", message } );
	}

	/*
	================
	fetchFailure

	One fetch-shaped failure: true when it belongs to an outage (an offline
	browser or a burst), which only the offline report may file.
	================
	*/
	function fetchFailure( source: string, message: string ): boolean {
		const now = performance.now();
		// A failure arriving more than a full gap after the previous one
		// buries any arm an earlier streak left: nothing runs during the
		// silence to bury it, so the next failure does.
		if ( now - lastFetchFailureAt > OFFLINE_REPORT_GAP_MS ) offlineArmedAt = undefined;
		lastFetchFailureAt = now;
		const outage = burst( now, source ) || globalThis.navigator?.onLine === false;
		if ( outage ) armOffline( now, message );
		return outage;
	}

	/*
	================
	runtime

	Files one standing runtime error of source.
	================
	*/
	function runtime( source: string, error: string, message: string ) {
		const facts = factsFor( source, error ), fetchShaped = FETCH_FAILURE.test( error );
		// The frontend watchdog already filed this exact error with the stalled owner.
		if ( facts?.reported ) return;
		if ( fetchShaped && fetchFailure( source, message ) ) return;
		if ( !fetchShaped && facts?.stack ) {
			ports.file( {
				kind: "client-report",
				incidentKind: "runtime",
				code: "runtime_exception",
				message,
				stack: facts.stack
			} );
			return;
		}
		if ( source === ASSETS_SOURCE ) {
			ports.file( {
				kind: "client-report",
				incidentKind: "asset",
				code: "fatal_asset_failed",
				message: `error=${message}`
			} );
			return;
		}
		const transient = facts?.transient !== undefined ? ` transient=${facts.transient}` : "";
		const attempts = facts?.attempts !== undefined ? ` attempts=${facts.attempts}` : "";
		ports.file( {
			kind: "client-report",
			incidentKind: "asset",
			code: "asset_failed",
			message: `asset=${facts?.path ?? UNKNOWN_FIELD}${transient}${attempts} error=${message}`
		} );
	}

	/*
	================
	asset

	Files one terminal asset failure (#2337); the session adds its phase.
	================
	*/
	function asset( code: string, failure: AssetFailure | undefined ) {
		if ( !failure ) return;
		ports.file( {
			kind: "client-report",
			incidentKind: "asset",
			code,
			message: `asset=${
				failure.path ?? UNKNOWN_FIELD
			} transient=${failure.transient} attempts=${failure.attempts} error=${failure.error}`,
			...(failure.stack ? { stack: failure.stack } : {})
		} );
	}

	/*
	================
	renderer

	#2337: the on-screen renderer error is cut off, so the full error text
	and the adapter facts are filed as an incident. A computer without WebGPU
	files under its own code: nothing in the client can cure it.
	================
	*/
	function renderer() {
		const facts = ports.renderer, stack = facts.errorStack();
		asset( isWebGpuMissing( facts.error() ) ? WEBGPU_MISSING_CODE : RENDERER_FAILED_CODE, {
			error: `${facts.error() ?? "renderer failed"} | adapter: ${adapterDescription( facts.adapterFacts() )}`,
			transient: false,
			attempts: 0,
			...(stack ? { stack } : {})
		} );
	}

	/*
	================
	crash

	The runtime ended on a thrown error (runtime-frame.ts): the text the
	page shows, with the error's stack. These left the Agent nothing
	(thread 1582812394223042640, "Assembly body is not admitted").
	================
	*/
	function crash( message: string, error: unknown ) {
		const stack = error instanceof Error ? error.stack : undefined;
		ports.file( {
			kind: "client-report",
			incidentKind: "runtime",
			code: RUNTIME_FAILED_CODE,
			message,
			...(stack ? { stack } : {})
		} );
	}

	return { runtime, asset, renderer, crash };
}
