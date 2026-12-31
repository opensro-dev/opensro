/*
===========================================================================

bug-report-filing.ts - the in-game bug report's send (#4109)

The reporter files through the session: the parts ride the bug-report
command. The worker sends the login token and, in the world, a single-use
proof bound to that login and the attached transport for reports after expiry. The login cookie is only the browser's copy of that
session, erasable by another tab and expired with it, so a player still
in the world was told to log in. The answer (the Agent's own ok or
refusal code) goes back by operation for the reporter.

Without an identity the reporter hears NO_SESSION and falls back to its
cookie fetch, which is also the title screens' lane. One report at a
time; the report window locks its own send meanwhile.

===========================================================================
*/
import type { BugReportResult, SessionCommand } from "@/engine/contracts/session";

// A bug report carries a clip on a player's uplink: generous, but a hung
// connection must still settle the send the window is waiting on (#4109).
const BUG_REPORT_TIMEOUT_MS = 300000;
// The form's part names for the attachments the Agent reads.
const DIAGNOSTICS_FIELD = "diagnostics";
const CLIP_FIELD = "clip";
// The attachments' file names.
const DIAGNOSTICS_FILE = "diagnostics.zip";
const CLIP_FILE = "replay.mp4";
const SCREENSHOT_FILE = "screenshot.jpg";
// The refusals this side answers without a send.
const NO_SESSION = "NO_SESSION";
const BUSY = "BUSY";
const DELIVERY_FAILED = "DELIVERY_FAILED";

type BugReportCommand = Extract<SessionCommand, { kind: "bug-report"; }>;

/*
================
BugReportHttp

The one request the filing sends (http.ts report).
================
*/
export interface BugReportHttp {
	report(
		base: string,
		token: string,
		form: FormData,
		signal: AbortSignal,
		proof?: string
	): Promise<{ httpOk: boolean; body: unknown; }>;
}

/*
================
FilingIdentity

The session a report is filed under.
================
*/
export interface FilingIdentity {
	readonly apiBase: string;
	readonly token: string;
}

/*
================
BugReportFiling
================
*/
export interface BugReportFiling {
	file(
		command: BugReportCommand,
		identity: FilingIdentity | null,
		answer: ( result: BugReportResult ) => void
	): void;
}

/*
================
reportForm

The report's parts as the Agent's multipart form.
================
*/
function reportForm( command: BugReportCommand ): FormData {
	const form = new FormData();
	form.append( "description", command.description );
	form.append( "meta", command.meta );
	if ( command.diagnostics ) form.append( DIAGNOSTICS_FIELD, command.diagnostics, DIAGNOSTICS_FILE );
	if ( command.media && command.mediaField ) {
		form.append(
			command.mediaField,
			command.media,
			command.mediaField === CLIP_FIELD ? CLIP_FILE : SCREENSHOT_FILE
		);
	}
	return form;
}

/*
================
reportAnswer

The Agent's answer as the reporter's result.
================
*/
function reportAnswer( operationId: number, result: { httpOk: boolean; body: unknown; } ): BugReportResult {
	const body = result.body as { ok?: boolean; code?: string; retryAfter?: number; } | null;
	return {
		operationId,
		ok: result.httpOk && body?.ok === true,
		...(typeof body?.code === "string" ? { code: body.code } : {}),
		...(typeof body?.retryAfter === "number" ? { retryAfter: body.retryAfter } : {})
	};
}

/*
================
createBugReportFiling
================
*/
export function createBugReportFiling(
	http: BugReportHttp,
	proof?: ( token: string ) => Promise<string | undefined> | undefined
): BugReportFiling {
	let sending = false;

	/*
	================
	file
	================
	*/
	function file(
		command: BugReportCommand,
		identity: FilingIdentity | null,
		answer: ( result: BugReportResult ) => void
	) {
		const operationId = command.operationId;
		if ( !identity ) return answer( { operationId, ok: false, code: NO_SESSION } );
		if ( sending ) return answer( { operationId, ok: false, code: BUSY } );
		sending = true;
		const signal = AbortSignal.timeout( BUG_REPORT_TIMEOUT_MS );
		const send = ( value?: string ) =>
			http.report( identity.apiBase, identity.token, reportForm( command ), signal, value );
		const pending = proof?.( identity.token );
		(pending ? pending.then( send ) : send()).then(
			result => answer( reportAnswer( operationId, result ) ),
			() => answer( { operationId, ok: false, code: DELIVERY_FAILED } )
		).finally( () => {
			sending = false;
		} );
	}

	return { file };
}
