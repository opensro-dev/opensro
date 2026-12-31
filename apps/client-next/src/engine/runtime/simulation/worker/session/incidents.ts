/*
===========================================================================

incidents.ts - the client's failure reports to the Agent

A bounded queue of incidents, sent one at a time with bounded retries,
each keeping the identity it was raised under. Reports never block
gameplay or the session's end. Before login there is no identity: the
report goes to the Agent the title listed servers from, with no bearer,
and the Agent keeps it as a pre-login report (client_incident.go).

The delivery of each reported id (pending, sent, failed) is kept for the
page, which shows it beside the failure; the session publishes it when a
send settles.

===========================================================================
*/
import { type SessionCommand, WEBGPU_MISSING_CODE } from "@/engine/contracts/session";
import { type ClientIncident, INCIDENT_MESSAGE_LENGTH, UNCAUGHT_ERROR_CODE } from "@/engine/contracts/network";
import { buildTag } from "@/engine/foundation/release/build-tag";

// How long a failure report may take; it never holds up the session ending.
const INCIDENT_TIMEOUT_MS = 5000;
const INCIDENT_QUEUE_LIMIT = 8;
// One client report per code per session owner, and at most this many codes:
// a repeating fault cannot flood the Agent (as DEGRADED_CODES_PER_SESSION).
const CLIENT_REPORT_CODES = 16;
const INCIDENT_MAX_ATTEMPTS = 4;
// The first retry's delay; each later one doubles it.
const INCIDENT_RETRY_MS = 6000;
const INCIDENT_RETRY_GROWTH = 2;
// The delivery marks kept for the page; the oldest goes first.
const INCIDENT_DELIVERIES_KEPT = 32;
// A client report's stack, cut to this many characters.
const INCIDENT_STACK_CHARS = 8192;
// The build every incident from this worker carries (build-tag.ts), read once.
const INCIDENT_BUILD = buildTag( import.meta.url );
// The client report whose incident joins the transport's session lines.
const WORLD_ENTRY_REJECTED_CODE = "world_entry_rejected";

/*
================
clientCategory

What a main-thread report counts as.
================
*/
function clientCategory( command: ClientReport ): "degraded" | "expected" | "software" {
	if ( command.incidentKind === "degraded" ) return "degraded";
	return command.code === WEBGPU_MISSING_CODE ? "expected" : "software";
}

/*
================
IncidentHttp

The one request the queue sends (http.ts incident).
================
*/
export interface IncidentHttp {
	incident(
		base: string,
		token: string | undefined,
		body: unknown,
		signal: AbortSignal
	): Promise<{ httpOk: boolean; body: unknown; }>;
}

/*
================
IncidentHost

Where a report goes (the session's identity, or the Agent the title
listed servers from), and who hears that a send settled.
================
*/
export interface IncidentHost {
	destination(): { readonly apiBase: string | undefined; readonly token: string | undefined; };
	settled( id: string | undefined ): void;
}

/*
================
ClientReportScene

What the session knew when a main-thread fault was reported.
================
*/
export interface ClientReportScene {
	readonly phase: string;
	readonly character: string | undefined;
	readonly transportSessionId: string | undefined;
	readonly closeReason: string | undefined;
}

/*
================
QueuedIncident
================
*/
interface QueuedIncident {
	readonly body: ClientIncident;
	readonly apiBase: string;
	readonly token: string | undefined;
	attempts: number;
	next: number;
}

type ClientReport = Extract<SessionCommand, { kind: "client-report"; }>;

/*
================
Incidents
================
*/
export interface Incidents {
	report( incident: ClientIncident ): void;
	client( command: ClientReport, scene: ClientReportScene ): void;
	flush(): void;
	drain(): Promise<void>;
	delivery( id: string | undefined ): "pending" | "sent" | "failed" | undefined;
	dispose(): void;
}

/*
================
createIncidents
================
*/
export function createIncidents( http: IncidentHttp, host: IncidentHost ): Incidents {
	const queue: QueuedIncident[] = [];
	const deliveries = new Map<string, "pending" | "sent" | "failed">();
	const clientReports = new Set<string>();
	// closing: the session is ending (drain) and takes no new report.
	let sending = false, disposed = false, closing = false;
	// The send in flight, settled; drain waits on it.
	let inFlight: Promise<void> = Promise.resolve();

	/*
	================
	report

	Bounded retries retain the reporting identity. Reports never block
	gameplay. An ending session takes none: what its close raises is the
	close, not a failure.
	================
	*/
	function report( incident: ClientIncident ) {
		const { apiBase, token } = host.destination();
		if ( closing || !apiBase || queue.length >= INCIDENT_QUEUE_LIMIT ) return;
		queue.push( { body: { ...incident, build: INCIDENT_BUILD }, apiBase, token, attempts: 0, next: 0 } );
		if ( incident.id ) deliveries.set( incident.id, "pending" );
		flush();
	}

	/*
	================
	clientKey

	The dedupe key of a client report. The uncaught code is the journal's
	fault port: it hands over the first throw of each distinct failure
	(journal.ts recordError, bounded there), so those dedupe by the failure
	itself - message and top frame - or a storm's second signature never
	files (#3684).
	================
	*/
	function clientKey( command: ClientReport ): string {
		if ( command.code !== UNCAUGHT_ERROR_CODE ) return command.code;
		return command.code + "\n" + command.message + "\n" + (command.stack?.split( "\n" )[0] ?? "");
	}

	/*
	================
	client

	A main-thread fault (client-report) as an incident: degraded reports
	file apart from failures; a refused entry files as a software failure
	with the stage it happened in. Each code reports once - except asset
	failures, which file once per terminal episode: the stream owners hand
	each out exactly once (#2337), so a code dedupe would eat a later
	episode whole.
	================
	*/
	function client( command: ClientReport, scene: ClientReportScene ) {
		if ( command.incidentKind !== "asset" ) {
			const key = clientKey( command );
			if ( clientReports.has( key ) || clientReports.size >= CLIENT_REPORT_CODES ) return;
			clientReports.add( key );
		}
		report( {
			id: crypto.randomUUID().replaceAll( "-", "" ),
			category: clientCategory( command ),
			code: command.code,
			kind: command.incidentKind,
			message: command.message.slice( 0, INCIDENT_MESSAGE_LENGTH ),
			...(command.stack ? { stack: command.stack.slice( 0, INCIDENT_STACK_CHARS ) } : {}),
			phase: scene.phase,
			...(scene.character ? { character: scene.character } : {}),
			...(command.code === WORLD_ENTRY_REJECTED_CODE ? entryRejection( command, scene ) : {})
		} );
	}

	/*
	================
	entryRejection

	A refused entry joins itself to the transport's session lines by id,
	says why the transport ended and whether the tab was hidden during the
	attempt (#2558).
	================
	*/
	function entryRejection( command: ClientReport, scene: ClientReportScene ) {
		return {
			...(scene.transportSessionId ? { transportSession: scene.transportSessionId } : {}),
			...(scene.closeReason ? { closeReason: scene.closeReason } : {}),
			...(command.tabHiddenMs !== undefined ? { tabHiddenMs: command.tabHiddenMs } : {})
		};
	}

	/*
	================
	flush

	Sends the queue's head when it is due and nothing is in flight.
	================
	*/
	function flush() {
		const head = queue[0];
		if ( disposed || sending || !head || head.next > performance.now() ) return;
		sending = true;
		head.attempts++;
		inFlight = http.incident( head.apiBase, head.token, head.body, AbortSignal.timeout( INCIDENT_TIMEOUT_MS ) )
			.then(
				result => {
					const receipt = result.body as { ok?: boolean; id?: string; };
					return result.httpOk && receipt?.ok === true && receipt.id === head.body.id;
				},
				() => false
			).then( delivered => settle( head, delivered ) );
	}

	/*
	================
	settle

	A send ended: the head leaves the queue when it was delivered or out of
	attempts, and waits out its backoff otherwise.
	================
	*/
	function settle( head: QueuedIncident, delivered: boolean ) {
		sending = false;
		if ( disposed ) return;
		if ( delivered || head.attempts >= INCIDENT_MAX_ATTEMPTS ) {
			queue.shift();
			if ( head.body.id ) deliveries.set( head.body.id, delivered ? "sent" : "failed" );
			if ( deliveries.size > INCIDENT_DELIVERIES_KEPT ) deliveries.delete( deliveries.keys().next().value! );
		} else head.next = performance.now() + INCIDENT_RETRY_MS * INCIDENT_RETRY_GROWTH ** (head.attempts - 1);
		host.settled( head.body.id );
	}

	/*
	================
	drain

	The session is ending (session.ts stop): nothing new is taken, and
	every queued report gets one last attempt, in order, without its
	backoff. A runtime that failed files its own incident just before it
	ends; terminating the worker at once lost it (thread
	1582812394223042640). Each send is bounded by INCIDENT_TIMEOUT_MS.
	================
	*/
	function drain(): Promise<void> {
		closing = true;
		return inFlight.then( sendLast );
	}

	/*
	================
	sendLast

	The queue's head goes now, on its last attempt, and the rest follow it.
	================
	*/
	function sendLast(): Promise<void> {
		const head = queue[0];
		if ( disposed || !head ) return Promise.resolve();
		head.next = 0;
		head.attempts = Math.max( head.attempts, INCIDENT_MAX_ATTEMPTS - 1 );
		flush();
		return inFlight.then( sendLast );
	}

	return {
		report,
		client,
		flush,
		drain,
		delivery: id => id === undefined ? undefined : deliveries.get( id ),
		dispose() {
			disposed = true;
		}
	};
}
