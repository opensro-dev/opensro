/*
===========================================================================

session.ts - the title and character-select session owner

Owns sign-in, session restoration, the server list, the character roster and
character operations, and hands a chosen character to the world session.
Every request goes through http.ts; publish() is the only state writer, and
request generations keep a replaced request from publishing. Once a server
answers that it speaks another release protocol, every published state
carries releaseOutdated so the page offers the newer release.

===========================================================================
*/
import { createWorldSession } from "./world/world";
import { createSessionDecoder } from "./decode/decode";
import { createSessionHttp } from "./http/http";
import type { SessionCommand, SessionOwner, SessionState } from "@/engine/contracts/session";
import { type ClientIncident, INCIDENT_MESSAGE_LENGTH, UNCAUGHT_ERROR_CODE } from "@/engine/contracts/network";
import { buildTag } from "@/engine/foundation/release/build-tag";
import {
	MAX_STARTING_WAIT_MS,
	rosterStarting,
	STARTING_CODE,
	serverStarting
} from "@/engine/foundation/session/server-starting";
import { dockRetryDelayMs } from "@/engine/foundation/session/dock-retry";

// How long a failure report may take; it never holds up the session ending.
const INCIDENT_TIMEOUT_MS = 5000;
// A bug report carries a clip on a player's uplink: generous, but a hung
// connection must still settle the send the window is waiting on (#4109).
const BUG_REPORT_TIMEOUT_MS = 300000;
const INCIDENT_QUEUE_LIMIT = 8;
// One client report per code per session owner, and at most this many codes:
// a repeating fault cannot flood the Agent (as DEGRADED_CODES_PER_SESSION).
const CLIENT_REPORT_CODES = 16;
const INCIDENT_MAX_ATTEMPTS = 4;
const INCIDENT_RETRY_MS = 6000;
// The build every incident from this worker carries (build-tag.ts), read once.
const INCIDENT_BUILD = buildTag( import.meta.url );
// The page reloads itself once the newer release is served (release-watch.ts
// releaseNotice), so the line names no click: during a publish the server
// switches first and a manual reload would only be refused again.
const RELEASE_OUTDATED_MESSAGE = "Silkroad Online is being updated. The game continues on its own in a moment.";
/*
================
rejection

A refused session request's error: the request, the HTTP status and the
Agent's own reason. A bare "Session HTTP request rejected" sent a bench
on a hunt when the Agent refused the page's origin (2026-12-08).
================
*/
function rejection( kind: string, value: { status: number; refusal?: string; } | undefined ): string {
	if ( !value ) return `Session HTTP request rejected: ${kind} has no answer`;
	const reason = value.refusal ? `: ${value.refusal}` : "";
	return `Session HTTP request rejected: ${kind} answered HTTP ${value.status}${reason}`;
}

/*
================
createSession
================
*/
export function createSession(): SessionOwner {
	const decoder = createSessionDecoder();
	const http = createSessionHttp();
	let crestPrefix: number | undefined;
	let restoreAttempted = false, browserBase: string | undefined, logoutPending = false;
	let resumeCharacter: string | undefined, restoringWorld = false;
	// The character this tab last entered (the page's sessionStorage
	// mark, offered as a command): a restore resumes only it, so a
	// second tab sharing the browser's remembered character is
	// offered character select instead (#5496).
	let tabCharacter: string | undefined;
	// The character an entry attempt named, kept past the bounce back to
	// character select that clears the name from the published state: the
	// incident filed for that bounce (world_entry_rejected) must still say
	// who was entering (#1855). Cleared when an entry succeeds, and on reset.
	let entryCharacter: string | undefined;
	// A title request answered PROCESS_STARTING is repeated (server-starting.ts):
	// the command to repeat, when, and since when the server has been starting.
	let lastTitleCommand: Parameters<SessionOwner["command"]>[0] | undefined;
	let startingRetry: { dueMs: number; command: Parameters<SessionOwner["command"]>[0]; } | null = null;
	let startingSince: number | undefined, repeatingStart = false;
	// A failed leave-for-character-select is repeated (dock-retry.ts): when,
	// against which Agent, and how many repeats have run (ops #329).
	let dockRetry: { dueMs: number; base: string; } | null = null, dockAttempt = 0;
	let generation = 0, disposed = false, controller: AbortController | null = null;
	let state: SessionState = Object.freeze( { phase: "signed-out", revision: 0 } ), dirty = false;
	let identity: {
		apiBase: string;
		token: string;
		divisionId: string;
		transportUrl: string;
		// The Agent advertised a route ("/shards/<id>", catalog.go
		// PublicTransportURL) rather than a transport host: the web edge
		// proxies it over HTTP, so the world session dials no WebTransport.
		edgeRoute: boolean;
		nativeServerName?: string;
	} | null = null;
	let completion: {
		generation: number;
		value?: {
			httpOk: boolean;
			status: number;
			body: unknown;
			refusal?: string;
		};
		error?: string;
		expectedShard: string;
		kind: "login" | "restore" | "logout" | "return-to-dock" | "servers" | "roster" | "character-operation";
		operation?: import("@/engine/contracts/session").CharacterOperationResult;
		action?: number;
		expectedCharacter?: string;
		apiBase: string;
	} | null = null;
	/*
================
mintWorldToken
================
	*/
	function mintWorldToken(
		kind: "transport" | "enterworld",
		character: string,
		signal: AbortSignal
	): Promise<string> {
		if ( !identity ) throw new Error( "Authentication required" );
		return http.mint( identity.apiBase, identity.token, kind, character, identity.divisionId, signal ).then(
			result => {
				if ( result.status === 401 ) throw new Error( "Authentication required" );
				const value = result.body as { ok?: boolean; token?: string; code?: string; };
				if (
					!result.httpOk || value?.ok !== true || typeof value.token !== "string" || !value.token ||
					value.token.length > 512
				) {
					// Port-only, not native (the original has no self-explaining
					// maintenance refusal): a structured refusal - the Agent
					// answered with a code - rides out as the error message, so
					// the world hop can tell an answered refusal from a failure
					// that never got an answer. It shows the maintenance text
					// for MAINTENANCE, and the retry rule ends on the codes in
					// DEFINITIVE_REFUSALS (world.ts); a refusal with no code
					// keeps the generic error and its old path.
					throw new Error(
						typeof value?.code === "string" && value.code ? value.code : "Admission rejected"
					);
				}
				return value.token;
			}
		);
	}
	const incidentQueue: Array<
		{ body: ClientIncident; apiBase: string; token: string | undefined; attempts: number; next: number; }
	> = [];
	let incidentSending = false;
	const incidentDelivery = new Map<string, "pending" | "sent" | "failed">();
	/*
================
reportIncident

Bounded retries retain the reporting identity. Reports never block gameplay.
Before login there is no identity: the report goes to the Agent the title
listed servers from, with no bearer, and the Agent keeps it as a pre-login
report (client_incident.go) instead of it being lost.
================
	*/
	function reportIncident( incident: ClientIncident ) {
		const apiBase = identity?.apiBase ?? browserBase;
		if ( !apiBase ) return;
		if ( incidentQueue.length >= INCIDENT_QUEUE_LIMIT ) return;
		incidentQueue.push( {
			body: { ...incident, build: INCIDENT_BUILD },
			apiBase,
			token: identity?.token,
			attempts: 0,
			next: 0
		} );
		if ( incident.id ) incidentDelivery.set( incident.id, "pending" );
		flushIncidents();
	}
	const clientReports = new Set<string>();
	/*
================
reportClient

A main-thread fault (client-report) as an incident: degraded reports file
apart from failures; a refused entry files as a software failure with the
stage it happened in. Each code reports once - except asset failures,
which file once per terminal episode: the stream owners hand each out
exactly once (#2337), so a code dedupe would eat a later episode whole.
The uncaught code is the journal's fault port instead: it hands
over the first throw of each distinct failure (journal.ts recordError,
bounded there), so those dedupe by the failure itself - message and top
frame - or a storm's second signature never files (#3684).
================
	*/
	function reportClient( command: Extract<SessionCommand, { kind: "client-report"; }> ) {
		if ( command.incidentKind !== "asset" ) {
			const uncaught = command.code === UNCAUGHT_ERROR_CODE;
			const key = uncaught ?
				command.code + "\n" + command.message + "\n" + (command.stack?.split( "\n" )[0] ?? "") :
				command.code;
			if ( clientReports.has( key ) || clientReports.size >= CLIENT_REPORT_CODES ) return;
			clientReports.add( key );
		}
		reportIncident( {
			id: crypto.randomUUID().replaceAll( "-", "" ),
			category: command.incidentKind === "degraded" ? "degraded" : "software",
			code: command.code,
			kind: command.incidentKind,
			message: command.message.slice( 0, INCIDENT_MESSAGE_LENGTH ),
			...(command.stack ? { stack: command.stack.slice( 0, 8192 ) } : {}),
			phase: state.phase,
			...(state.character ? { character: state.character } : entryCharacter ? { character: entryCharacter } : {}),
			// A refused entry joins itself to the transport's session
			// lines by id, says why the transport ended and whether the
			// tab was hidden during the attempt (#2558).
			...(command.code === "world_entry_rejected" ?
				{
					...(state.transportSessionId ? { transportSession: state.transportSessionId } : {}),
					...(state.entryFailure?.closeReason ? { closeReason: state.entryFailure.closeReason } : {}),
					...(command.tabHiddenMs !== undefined ? { tabHiddenMs: command.tabHiddenMs } : {})
				} :
				{})
		} );
	}
	/*
================
flushIncidents
================
	*/
	function flushIncidents() {
		const report = incidentQueue[0];
		if ( disposed || incidentSending || !report || report.next > performance.now() ) return;
		incidentSending = true;
		report.attempts++;
		http.incident( report.apiBase, report.token, report.body, AbortSignal.timeout( INCIDENT_TIMEOUT_MS ) ).then(
			result => {
				const receipt = result.body as { ok?: boolean; id?: string; };
				return result.httpOk && receipt?.ok === true && receipt.id === report.body.id;
			},
			() => false
		).then( delivered => {
			incidentSending = false;
			if ( disposed ) return;
			if ( delivered || report.attempts >= INCIDENT_MAX_ATTEMPTS ) {
				incidentQueue.shift();
				if ( report.body.id ) incidentDelivery.set( report.body.id, delivered ? "sent" : "failed" );
				if ( incidentDelivery.size > 32 ) incidentDelivery.delete( incidentDelivery.keys().next().value! );
			} else report.next = performance.now() + INCIDENT_RETRY_MS * 2 ** (report.attempts - 1);
			if ( scope === "world" ) publishWorld();
			else if ( state.incidentID === report.body.id ) {
				publish( { ...state, incidentDelivery: incidentDelivery.get( report.body.id! ) } );
			}
		} );
	}
	// One bug report in flight (#4109) and its last answer, which
	// publishWorld carries like the incidents' delivery marks.
	let bugReportSending = false;
	let bugReportResult: import("@/engine/contracts/session").BugReportResult | undefined;
	/*
================
fileBugReport

The in-game reporter files through this owner (#4109): the parts ride
the bug-report command, and this posts them with the session token the
game session was admitted with - the login cookie is only the browser's
copy of that session, erasable by another tab and expired with it, so a
player still in the world was told to log in. The answer (the Agent's
own ok or refusal code) is published by operation for the reporter.
Without an identity the reporter hears NO_SESSION and falls back to its
cookie fetch, which is also the title screens' lane. One report at a
time; the report window locks its own send meanwhile.
================
	*/
	function fileBugReport( command: Extract<SessionCommand, { kind: "bug-report"; }> ) {
		const answer = ( result: import("@/engine/contracts/session").BugReportResult ) => {
			bugReportResult = result;
			if ( scope === "world" ) publishWorld();
			else publish( { ...state, bugReportResult: result } );
		};
		if ( !identity ) {
			answer( { operationId: command.operationId, ok: false, code: "NO_SESSION" } );
			return;
		}
		if ( bugReportSending ) {
			answer( { operationId: command.operationId, ok: false, code: "BUSY" } );
			return;
		}
		bugReportSending = true;
		const form = new FormData();
		form.append( "description", command.description );
		form.append( "meta", command.meta );
		if ( command.diagnostics ) form.append( "diagnostics", command.diagnostics, "diagnostics.zip" );
		if ( command.media && command.mediaField ) {
			form.append(
				command.mediaField,
				command.media,
				command.mediaField === "clip" ? "replay.mp4" : "screenshot.jpg"
			);
		}
		http.report( identity.apiBase, identity.token, form, AbortSignal.timeout( BUG_REPORT_TIMEOUT_MS ) ).then(
			result => {
				const body = result.body as { ok?: boolean; code?: string; retryAfter?: number; } | null;
				answer( {
					operationId: command.operationId,
					ok: result.httpOk && body?.ok === true,
					...(typeof body?.code === "string" ? { code: body.code } : {}),
					...(typeof body?.retryAfter === "number" ? { retryAfter: body.retryAfter } : {})
				} );
			},
			() => answer( { operationId: command.operationId, ok: false, code: "DELIVERY_FAILED" } )
		).finally( () => {
			bugReportSending = false;
		} );
	}
	const world = createWorldSession( mintWorldToken, http.references, reportIncident );
	let worldRevision = 0;
	// Only the active lifecycle may publish session state. Request generations
	// protect replacement within title; this scope protects transitions out of it.
	let scope: "title" | "world" = "title";
	/*
================
publish

The one state writer. Once a server has answered that it speaks another
release protocol, every state says so and names the remedy.
================
	*/
	function publish( next: Omit<SessionState, "revision"> ) {
		const outdated = http.releaseOutdated();
		state = Object.freeze( {
			...next,
			nativeServerName: identity?.nativeServerName,
			...(outdated ? { releaseOutdated: true, error: RELEASE_OUTDATED_MESSAGE } : {}),
			revision: state.revision + 1
		} );
		dirty = true;
	}
	/*
================
cancelTitleRequest
================
	*/
	function cancelTitleRequest() {
		generation++;
		controller?.abort();
		controller = null;
		completion = null;
		logoutPending = false;
		dockRetry = null;
		forgetStartingRetry();
	}
	/*
================
forgetStartingRetry

The repeat of a request answered "starting" holds the player's login
command, password included; it lives only until that request settles.
The wait's start survives the repeat itself, so the cap still applies.
================
	*/
	function forgetStartingRetry() {
		lastTitleCommand = undefined;
		startingRetry = null;
		if ( !repeatingStart ) startingSince = undefined;
	}
	/*
================
settleNavigation

A departure's request (logout, or leaving for character select) lands
as the next tick's completion, unless a newer title request superseded it.
================
	*/
	function settleNavigation(
		request: Promise<{ httpOk: boolean; status: number; body: unknown; }>,
		kind: "logout" | "return-to-dock",
		base: string,
		current: number
	) {
		request.then( value => {
			if ( !disposed && generation === current ) {
				completion = { generation: current, value, kind, expectedShard: "", apiBase: base };
			}
		}, () => {
			if ( !disposed && generation === current ) {
				completion = {
					generation: current,
					error: "Session navigation failed",
					kind,
					expectedShard: "",
					apiBase: base
				};
			}
		} );
	}
	/*
================
publishWorld
================
	*/
	function publishWorld() {
		if ( scope !== "world" ) return;
		const value = world.status();
		worldRevision = value.revision;
		if ( value.phase === "disconnected" && !value.admitted && identity ) {
			scope = "title";
			restoringWorld = false;
			publish( {
				...state,
				phase: "character-select",
				restoringWorld: false,
				character: undefined,
				error: value.error,
				entryFailure: value.entryFailure,
				transportSessionId: value.transportSessionId,
				disconnectMessage: value.disconnectMessage,
				incidentID: value.incidentID,
				incidentDelivery: incidentDelivery.get( value.incidentID )
			} );
			return;
		}
		if ( value.phase === "world" ) entryCharacter = undefined;
		publish( {
			restoringWorld,
			crestPrefix,
			marksBase: identity?.apiBase,
			huntingGuide: value.huntingGuide,
			phase: value.phase,
			character: value.character,
			entityCount: value.entities,
			pingMs: value.pingMs,
			error: value.error,
			entryFailure: value.entryFailure,
			transportSessionId: value.transportSessionId,
			disconnectMessage: value.disconnectMessage,
			incidentID: value.incidentID,
			incidentDelivery: incidentDelivery.get( value.incidentID ),
			bugReportResult,
			divisionId: identity?.divisionId,
			characters: state.characters
		} );
	}
	/*
================
reset
================
	*/
	function reset() {
		cancelTitleRequest();
		resumeCharacter = undefined;
		entryCharacter = undefined;
		restoringWorld = false;
		scope = "title";
		world.disconnect( true );
		worldRevision = world.status().revision;
		identity = null;
	}
	/*
================
baseUrl
================
	*/
	function baseUrl( value: string, base?: string ) {
		const url = new URL( value, base );
		if (
			![ "http:", "https:" ].includes( url.protocol ) || url.username || url.password || url.search || url.hash
		) {
			throw new Error( "Invalid session endpoint" );
		}
		return url.toString().replace( /\/$/, "" );
	}
	const session: SessionOwner = {
		isWorldReady: () => world.status().phase === "world" && world.status().ready,
		/*
		================
		command
		================
		*/
		command( command, now ) {
			if ( disposed ) {
				throw new Error( "Session disposed" );
			}
			if ( command.kind === "chat-blocks" ) {
				world.chatBlocks( command.value );
				return;
			}
			if ( command.kind === "chat-history" ) {
				world.chatHistory( command.name, command.lines );
				return;
			}
			if ( command.kind === "tab-character" ) {
				tabCharacter = typeof command.name === "string" && command.name.length > 0 &&
						command.name.length <= 64 ?
					command.name :
					undefined;
				return;
			}
			if ( command.kind === "game-options" ) {
				world.options( command.value );
				return;
			}
			if ( command.kind === "experimental-gameplay" ) {
				world.experimental( command.value );
				return;
			}
			if ( command.kind === "cancel-character-operation" ) {
				if ( scope === "title" && state.characterOperation?.status === "pending" ) {
					cancelTitleRequest();
					publish( { ...state, characterOperation: undefined } );
				}
				return;
			}
			if (
				command.kind === "check-name" || command.kind === "create-character" ||
				command.kind === "delete-character" || command.kind === "restore-character"
			) {
				if ( scope !== "title" || !identity ) {
					publish( { ...state, error: "Character operation requires authenticated title" } );
					return;
				}
				if ( state.characterOperation?.status === "pending" ) {
					publish( { ...state, error: "Character operation pending" } );
					return;
				}
				if ( !Number.isSafeInteger( command.operationId ) || command.operationId < 1 ) {
					publish( { ...state, error: "Invalid character operation identity" } );
					return;
				}
				cancelTitleRequest();
				controller = new AbortController();
				const current = generation;
				const operation = { operationId: command.operationId, kind: command.kind, status: "pending" as const };
				const action = command.kind === "check-name" ?
					4 :
					command.kind === "create-character" ?
					1 :
					command.kind === "delete-character" ?
					3 :
					5;
				const route = action === 4 ?
					"/character/name-overlap" :
					action === 1 ?
					"/character/create" :
					"/character/delete-action";
				const body = command.kind === "create-character" ?
					{ ...command.draft, divisionId: identity.divisionId } :
					{
						characterName: command.characterName,
						divisionId: identity.divisionId,
						...(action === 3 || action === 5 ? { action } : {})
					};
				publish( { ...state, error: undefined, characterOperation: operation } );
				http.character( identity.apiBase, identity.token, route, body, controller.signal ).then( value => {
					if ( !disposed && current === generation ) {
						completion = {
							generation: current,
							value,
							expectedShard: identity?.divisionId ?? "",
							kind: "character-operation",
							apiBase: identity?.apiBase ?? "",
							operation,
							action,
							expectedCharacter: body.characterName
						};
					}
				}, error => {
					if ( !disposed && current === generation ) {
						completion = {
							generation: current,
							error: String( error ),
							expectedShard: "",
							kind: "character-operation",
							apiBase: "",
							operation,
							action
						};
					}
				} );
				return;
			}
			if (
				command.kind === "enter-world" || command.kind === "disconnect" || command.kind === "restart" ||
				command.kind === "exit" || command.kind === "reconnect" || command.kind === "world-ready"
			) {
				try {
					if ( command.kind === "enter-world" ) {
						if ( !identity ) throw new Error( "Authentication required" );
						entryCharacter = command.character;
						tabCharacter = command.character;
						world.enter(
							command.character,
							identity.divisionId,
							identity.transportUrl,
							identity.edgeRoute
						);
						cancelTitleRequest();
						scope = "world";
					} else if ( command.kind === "disconnect" ) {
						// Legal at any scope: it also cancels a half-open
						// entry attempt, and it cannot fail.
						world.disconnect();
					} else if ( scope === "world" ) {
						if ( command.kind === "restart" || command.kind === "exit" ) {
							world.depart( command.kind === "restart" ? 2 : 1 );
						} else if ( command.kind === "reconnect" ) world.reconnect();
						else world.ready( command.travelRevision );
					}
					// A restart, exit, reconnect or world-ready that finds no
					// world session (queued ahead of enter-world, or right
					// after a failed entry) is dropped, not answered: the
					// "No active world session" it used to publish replaced
					// the real entry error (7 entry incidents). A successful
					// entry is followed by a fresh world-ready on the next
					// travel revision, so nothing waits on the dropped one.
					publishWorld();
				} catch ( error ) {
					publish( { ...state, error: String( error ) } );
				}
				return;
			}
			if ( command.kind === "client-report" ) {
				reportClient( command );
				return;
			}
			if ( command.kind === "bug-report" ) {
				fileBugReport( command );
				return;
			}
			if ( command.kind === "gameplay" ) {
				try {
					world.command( command.command, now, command.inputSeq );
				} catch ( error ) {
					publish( { ...state, error: String( error ) } );
				}
				return;
			}
			if ( command.kind === "servers" || command.kind === "roster" ) {
				if ( scope !== "title" ) {
					publish( { ...state, error: "Leave the world session before requesting title data" } );
					return;
				}
				if ( command.kind === "roster" && !identity ) {
					publish( { phase: "failed", error: "Authentication required" } );
					return;
				}
				if ( command.kind === "servers" && identity ) {
					publish( { phase: "failed", error: "Log out before selecting another server" } );
					return;
				}
				cancelTitleRequest();
				// A roster is repeated like the server list while the shard starts.
				if ( command.kind === "servers" || command.kind === "roster" ) lastTitleCommand = command;
				controller = new AbortController();
				const current = generation, kind = command.kind;
				try {
					const base = kind === "servers" ?
						baseUrl(
							(command as {
								apiBase: string;
							}).apiBase
						) :
						identity!.apiBase;
					publish( {
						phase: kind === "servers" ? "listing-servers" : "loading-roster",
						...(identity ? { divisionId: identity.divisionId } : {})
					} );
					browserBase = base;
					if ( kind === "servers" && !restoreAttempted ) {
						restoreAttempted = true;
						const signal = controller.signal;
						http.restore( base, signal ).then( value => {
							if ( disposed || current !== generation ) return;
							const body = value.body as { ok?: boolean; divisionId?: unknown; } | null;
							if ( value.httpOk && body?.ok === true ) {
								completion = {
									generation: current,
									value,
									expectedShard: typeof body.divisionId === "string" ? body.divisionId : "",
									kind: "restore",
									apiBase: base
								};
								return;
							}
							return http.servers( base, signal ).then( listed => {
								if ( !disposed && current === generation ) {
									completion = {
										generation: current,
										value: listed,
										expectedShard: "",
										kind: "servers",
										apiBase: base
									};
								}
							} );
						} ).catch( () => {
							if ( !disposed && current === generation ) {
								completion = {
									generation: current,
									error: "Session restoration failed",
									expectedShard: "",
									kind: "servers",
									apiBase: base
								};
							}
						} );
						return;
					}
					const operation = kind === "servers" ?
						http.servers( base, controller.signal ) :
						http.roster( base, identity!.token, controller.signal );
					operation.then( value => {
						if ( !disposed && current === generation ) {
							completion = {
								generation: current,
								value,
								expectedShard: identity?.divisionId ?? "",
								kind,
								apiBase: base
							};
						}
					}, () => {
						if ( !disposed && current === generation ) {
							completion = {
								generation: current,
								error: "Session request failed",
								expectedShard: "",
								kind,
								apiBase: base
							};
						}
					} );
				} catch {
					controller.abort();
					controller = null;
					publish( { phase: "failed", error: "Invalid session request" } );
				}
				return;
			}
			if ( command.kind === "logout" && logoutPending ) return;
			const selectedServer = command.kind === "login" ?
				state.servers?.find( s => s.id === command.serverId ) :
				undefined;
			reset();
			if ( command.kind === "login" ) lastTitleCommand = command;
			crestPrefix = selectedServer?.nativeServerId;
			if ( command.kind === "logout" ) {
				restoreAttempted = true;
				if ( !browserBase ) {
					publish( { phase: "signed-out" } );
					return;
				}
				controller = new AbortController();
				logoutPending = true;
				const current = generation, base = browserBase;
				publish( { phase: "authenticating" } );
				http.logout( base, controller.signal ).then( value => {
					if ( !disposed && current === generation ) {
						completion = { generation: current, value, expectedShard: "", kind: "logout", apiBase: base };
					}
				}, () => {
					if ( !disposed && current === generation ) {
						completion = {
							generation: current,
							error: "Sign out failed; please retry",
							expectedShard: "",
							kind: "logout",
							apiBase: base
						};
					}
				} );
				return;
			}
			try {
				const base = baseUrl( command.apiBase );
				browserBase = base;
				restoreAttempted = true;
				if (
					!command.id || !command.password || !command.serverId || command.id.length > 256 ||
					command.password.length > 1024
				) {
					throw new Error( "Invalid login input" );
				}
				const current = generation;
				controller = new AbortController();
				publish( { phase: "authenticating" } );
				http.login( base, {
					id: command.id,
					password: command.password,
					serverId: command.serverId,
					...(command.divisionId ? { divisionId: command.divisionId } : {})
				}, controller.signal ).then( value => {
					if ( !disposed && current === generation ) {
						completion = {
							generation: current,
							value,
							expectedShard: command.serverId,
							kind: "login",
							apiBase: base
						};
					}
				}, () => {
					if ( !disposed && current === generation ) {
						completion = {
							generation: current,
							error: "Authentication request failed",
							expectedShard: command.serverId,
							kind: "login",
							apiBase: base
						};
					}
				} );
			} catch {
				publish( { phase: "failed", error: "Invalid login request" } );
			}
		},
		step( now = performance.now() ) {
			if ( disposed ) {
				return null;
			}
			world.step( now );
			flushIncidents();
			if ( startingRetry && now >= startingRetry.dueMs && scope === "title" ) {
				const repeat = startingRetry.command;
				startingRetry = null;
				repeatingStart = true;
				try {
					session.command( repeat, now );
				} finally {
					repeatingStart = false;
				}
			}
			const departure = world.takeDeparture();
			if ( departure && identity ) {
				cancelTitleRequest();
				scope = "title";
				restoringWorld = false;
				resumeCharacter = undefined;
				const base = identity.apiBase, current = generation;
				controller = new AbortController();
				if ( departure === 1 ) {
					identity = null;
					logoutPending = true;
					publish( { phase: "authenticating" } );
				} else {publish( {
						...state,
						phase: "character-select",
						character: undefined,
						restoringWorld: false,
						entityCount: 0,
						error: undefined
					} );}
				if ( departure === 1 ) {
					settleNavigation( http.logout( base, controller.signal ), "logout", base, current );
				} else {
					dockAttempt = 0;
					settleNavigation( http.returnToDock( base, controller.signal ), "return-to-dock", base, current );
				}
			}
			if ( dockRetry && now >= dockRetry.dueMs && scope === "title" && identity ) {
				const base = dockRetry.base, current = generation;
				dockRetry = null;
				controller = new AbortController();
				settleNavigation( http.returnToDock( base, controller.signal ), "return-to-dock", base, current );
			}
			const worldState = world.status();
			if ( scope === "world" && worldState.revision !== worldRevision ) publishWorld();
			if ( completion ) {
				const result = completion;
				completion = null;
				controller = null;
				if ( scope === "title" && result.generation === generation ) {
					try {
						// The server is still starting: keep the waiting state and
						// repeat the request after its Retry-After, up to the cap.
						const starting = result.value && !result.value.httpOk ?
							(result.kind === "servers" || result.kind === "login" ?
								serverStarting( result.value.body ) :
								result.kind === "roster" ?
								rosterStarting( result.value ) :
								null) :
							null;
						if ( starting && lastTitleCommand ) {
							startingSince ??= now;
							if ( now - startingSince < MAX_STARTING_WAIT_MS ) {
								startingRetry = { dueMs: now + starting.retryMs, command: lastTitleCommand };
								const waiting = dirty ? state : null;
								dirty = false;
								return waiting;
							}
							forgetStartingRetry();
							publish( { phase: "failed", code: STARTING_CODE, error: starting.message } );
							dirty = false;
							return state;
						}
						forgetStartingRetry();
						if ( result.kind === "return-to-dock" ) {
							const delay = result.error || !result.value?.httpOk ?
								dockRetryDelayMs( result.value ? { status: result.value.status } : {}, dockAttempt ) :
								null;
							if ( delay !== null ) {
								dockAttempt++;
								dockRetry = { dueMs: now + delay, base: result.apiBase };
							} else if (
								result.error || !result.value?.httpOk ||
								(result.value.body as { ok?: boolean; })?.ok !== true
							) publish( { ...state, error: "Could not save character-select navigation" } );
							else {
								// Refresh equipment/levels after play through the authoritative roster reader.
								controller = new AbortController();
								const current = generation;
								// A starting shard's answer repeats this refresh (rosterStarting).
								lastTitleCommand = { kind: "roster" };
								http.roster( identity!.apiBase, identity!.token, controller.signal ).then( value => {
									if ( !disposed && generation === current ) {
										completion = {
											generation: current,
											value,
											kind: "roster",
											expectedShard: identity!.divisionId,
											apiBase: identity!.apiBase
										};
									}
								}, () => {
									if ( !disposed && generation === current ) {
										completion = {
											generation: current,
											error: "Roster refresh failed",
											kind: "roster",
											expectedShard: "",
											apiBase: ""
										};
									}
								} );
							}
							const resultState = dirty ? state : null;
							dirty = false;
							return resultState;
						}
						if ( result.kind === "logout" ) {
							logoutPending = false;
							if (
								result.error || !result.value?.httpOk ||
								(result.value.body as { ok?: boolean; })?.ok !== true
							) publish( { phase: "failed", error: result.error ?? "Sign out failed; please retry" } );
							else publish( { phase: "signed-out" } );
							dirty = false;
							return state;
						}
						if ( result.kind === "character-operation" ) {
							const body = result.value?.body as {
								action?: number;
								nativeResult?: number;
								nativeErrorCode?: number;
								character?: unknown;
								characterRosterContractVersion?: number;
							} | undefined;
							if (
								result.error || !result.value?.httpOk || !body || body.action !== result.action ||
								body.nativeResult !== 1
							) {
								publish( {
									...state,
									characterOperation: {
										...result.operation!,
										status: "failed",
										nativeErrorCode: body?.nativeErrorCode,
										error: result.error ?? "Character request rejected"
									}
								} );
							} else {
								let characters = state.characters;
								if ( result.action !== 4 ) {
									const [character] = decoder.roster( {
										action: 2,
										nativeResult: 1,
										characterRosterContractVersion: body.characterRosterContractVersion,
										characters: [ body.character ]
									} ).characters;
									const index = (characters ?? []).findIndex( c => c.id === character!.id );
									if ( character!.name !== result.expectedCharacter ) {
										throw Error( "Character operation returned a different character" );
									}
									if ( result.action === 1 && index >= 0 ) {
										throw Error( "Creation returned an existing roster identity" );
									}
									if (
										result.action !== 1 &&
										(index < 0 || characters![index]!.name !== result.expectedCharacter)
									) throw Error( "Character operation returned an unknown roster identity" );
									characters = index < 0 ?
										[ ...(characters ?? []), character! ] :
										characters!.map( ( row, i ) => i === index ? character! : row );
								}
								publish( {
									...state,
									characters,
									characterOperation: { ...result.operation!, status: "succeeded" }
								} );
							}
							dirty = false;
							return state;
						}
						if ( result.error ) {
							throw new Error( result.error );
						}
						if ( result.kind !== "login" && result.kind !== "restore" ) {
							if ( !result.value?.httpOk ) {
								throw new Error( rejection( result.kind, result.value ) );
							}
							if ( result.kind === "servers" ) {
								publish( { phase: "signed-out", servers: decoder.servers( result.value.body ) } );
							} else {
								const roster = decoder.roster( result.value.body ),
									characters = roster.characters,
									resume = characters.find( row =>
										row.name === resumeCharacter && !row.deletePending
									);
								resumeCharacter = undefined;
								publish( {
									phase: "character-select",
									crestPrefix,
									divisionId: identity!.divisionId,
									characters,
									jobSuitHidesArmor: roster.jobSuitHidesArmor,
									moonlitThiefSuit: roster.moonlitThiefSuit
								} );
								// Only this tab's own entry resumes: the
								// remembered character may name another
								// tab's entry in the same browser (#5496).
								if ( resume && resume.name === tabCharacter ) {
									entryCharacter = resume.name;
									world.enter(
										resume.name,
										identity!.divisionId,
										identity!.transportUrl,
										identity!.edgeRoute
									);
									cancelTitleRequest();
									scope = "world";
									restoringWorld = true;
									publishWorld();
								}
							}
							dirty = false;
							return state;
						}
						if ( !result.value || !result.value.body || typeof result.value.body !== "object" ) {
							throw new Error( "Invalid authentication response" );
						}
						const value = result.value.body as Record<string, unknown>;
						if (
							value.ok === false && typeof value.code === "string" && typeof value.message === "string"
						) {
							if (
								value.nativeTitleArgument !== undefined &&
								(typeof value.nativeTitleArgument !== "number" ||
									!Number.isInteger( value.nativeTitleArgument ) || value.nativeTitleArgument < 0 ||
									value.nativeTitleArgument > 0xffffffff)
							) throw Error( "Invalid native title argument" );
							if (
								(value.blockReason !== undefined && typeof value.blockReason !== "string") ||
								(value.blockEnd !== undefined && typeof value.blockEnd !== "string")
							) throw Error( "Invalid block detail" );
							publish( {
								phase: "failed",
								code: value.code,
								error: value.message,
								...(typeof value.nativeTitleStatus === "number" &&
										Number.isInteger( value.nativeTitleStatus ) ?
									{
										nativeTitleStatus: value.nativeTitleStatus,
										nativeTitleArgument: value.nativeTitleArgument as number | undefined
									} :
									{}),
								...(typeof value.blockReason === "string" ?
									{ nativeTitleBlockReason: value.blockReason } :
									{}),
								...(typeof value.blockEnd === "string" ? { nativeTitleBlockEnd: value.blockEnd } : {})
							} );
							if ( !dirty ) {
								return null;
							}
							dirty = false;
							return state;
						}
						if ( !result.value.httpOk || value.ok !== true ) {
							throw new Error( "Invalid authentication response" );
						}
						if (
							typeof value.sessionToken !== "string" || !value.sessionToken.trim() ||
							value.sessionToken.length > 4096 || !result.expectedShard ||
							value.divisionId !== result.expectedShard || typeof value.transportUrl !== "string" ||
							(value.transportRoute !== undefined && typeof value.transportRoute !== "boolean") ||
							value.nextScene !== "character-select"
						) {
							throw new Error( "Invalid authentication route" );
						}
						if ( value.nativeServerId !== undefined ) {
							if (
								typeof value.nativeServerId !== "number" || !Number.isInteger( value.nativeServerId ) ||
								value.nativeServerId < 1 || value.nativeServerId > 65535
							) throw Error( "Invalid crest server prefix" );
							crestPrefix = value.nativeServerId;
						}
						// Agent advertises an edge route ("/shards/<id>") or a public host; resolving it
						// against the API URL keeps routed transports on whatever origin served the client.
						if (
							value.nativeServerName !== undefined &&
							(typeof value.nativeServerName !== "string" || value.nativeServerName.length > 4096)
						) throw Error( "Invalid native shard name" );
						identity = {
							nativeServerName: value.nativeServerName as string | undefined,
							apiBase: result.apiBase,
							token: value.sessionToken,
							divisionId: result.expectedShard,
							transportUrl: baseUrl( value.transportUrl, result.apiBase ),
							// The Agent states the form (catalog.go TransportEdgeRoute);
							// an Agent that does not is a host, as before.
							edgeRoute: value.transportRoute === true
						};
						if (
							result.kind === "restore" && typeof value.resumeCharacter === "string" &&
							value.resumeCharacter.length > 0 && value.resumeCharacter.length <= 64
						) {
							resumeCharacter = value.resumeCharacter;
							controller = new AbortController();
							const current = generation;
							publish( { phase: "loading-roster", divisionId: identity.divisionId } );
							// A starting shard's answer repeats this restore (rosterStarting).
							lastTitleCommand = { kind: "roster" };
							http.roster( identity.apiBase, identity.token, controller.signal ).then( value => {
								if ( !disposed && current === generation ) {
									completion = {
										generation: current,
										value,
										kind: "roster",
										expectedShard: result.expectedShard,
										apiBase: result.apiBase
									};
								}
							}, () => {
								if ( !disposed && current === generation ) {
									completion = {
										generation: current,
										error: "Character restoration failed",
										kind: "roster",
										expectedShard: result.expectedShard,
										apiBase: result.apiBase
									};
								}
							} );
						} else publish( { phase: "character-select", crestPrefix, divisionId: identity.divisionId } );
					} catch ( error ) {
						if ( result.kind === "character-operation" ) {
							publish( {
								...state,
								characterOperation: { ...result.operation!, status: "failed", error: String( error ) }
							} );
							dirty = false;
							return state;
						}
						if ( result.kind === "login" ) identity = null;
						publish( { phase: "failed", error: String( error ) } );
					}
				}
			}
			if ( !dirty ) {
				return null;
			}
			dirty = false;
			return state;
		},
		takeWorld: () => world.take(),
		takeNetJournal: () => world.takeNetJournal(),
		ackWorld: sequence => world.ack( sequence ),
		dispose() {
			if ( !disposed ) {
				disposed = true;
				// Teardown has no presentation consumer. Do not enqueue a logout
				// reset into a possibly full journal and mask the original failure.
				cancelTitleRequest();
				identity = null;
				scope = "title";
				world.dispose();
				dirty = false;
			}
		}
	};
	return session;
}
