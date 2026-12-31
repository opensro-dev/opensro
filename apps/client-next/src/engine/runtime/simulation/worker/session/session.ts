/*
===========================================================================

session.ts - the session owner: the title lane and the world, one state

Owns the published session state and which lane is active: the title lane
(title.ts: sign-in, restoration, the server list, the roster, character
operations) or the world session (world/world.ts). It routes each page
command to its lane, steps both in a fixed order, and files the client's
incidents (incidents.ts) and bug reports (bug-report-filing.ts) under the
session the title lane admitted. publish() is the only state writer. Once
a server answers that it speaks another release protocol, every published
state carries releaseOutdated so the page offers the newer release.

===========================================================================
*/
import { MINT_GATEWAY_CODE, SHARD_STARTING_ERROR } from "@/engine/contracts/network";
import { createWorldSession } from "./world/world";
import { createSessionDecoder } from "./decode/decode";
import { createSessionHttp } from "./http/http";
import type { BugReportResult, SessionCommand, SessionOwner, SessionState } from "@/engine/contracts/session";
import { createIncidents } from "./incidents";
import { createBugReportFiling } from "./bug-report-filing";
import { createTitle, isTitleCommand } from "./title";
import type { SessionIdentity } from "./authentication";

// The page reloads itself once the newer release is served (release-watch.ts
// releaseNotice), so the line names no click: during a publish the server
// switches first and a manual reload would only be refused again.
const RELEASE_OUTDATED_MESSAGE = "Silkroad Online is being updated. The game continues on its own in a moment.";
// The longest token a world mint may answer with.
const MAX_MINT_TOKEN_CHARS = 512;
// The Agent's answer to a session it no longer knows.
const HTTP_UNAUTHORIZED = 401;
// handleShardRequest returns this plain refusal while the directory or
// the shard's control endpoint is unavailable during a restart.
const SHARD_PROXY_STATUSES = [ 502, 503, 504 ];
const SHARD_PROXY_REFUSAL = "shard unavailable";
// The longest character name the page's tab mark may carry.
const MAX_TAB_CHARACTER_CHARS = 64;
// What a world departure asks for (departure.ts): the login, or character select.
const DEPART_TO_LOGIN = 1;
const DEPART_TO_DOCK = 2;

type WorldCommand = Extract<
	SessionCommand,
	{ kind: "enter-world" | "disconnect" | "restart" | "exit" | "reconnect" | "world-ready"; }
>;
type PreferenceCommand = Extract<
	SessionCommand,
	{ kind: "chat-blocks" | "chat-history" | "tab-character" | "game-options" | "experimental-gameplay"; }
>;

/*
================
isWorldCommand
================
*/
function isWorldCommand( command: SessionCommand ): command is WorldCommand {
	return command.kind === "enter-world" || command.kind === "disconnect" || command.kind === "restart" ||
		command.kind === "exit" || command.kind === "reconnect" || command.kind === "world-ready";
}

/*
================
tabCharacterOf

The tab's character mark, when it is a plausible name.
================
*/
function tabCharacterOf( name: unknown ): string | undefined {
	if ( typeof name !== "string" || name.length === 0 || name.length > MAX_TAB_CHARACTER_CHARS ) return undefined;
	return name;
}

/*
================
mintedToken

A mint's token, or the error its refusal names. Port-only, not native (the
original has no self-explaining maintenance refusal): a structured
refusal - the Agent answered with a code - rides out as the error message,
so the world hop can tell an answered refusal from a failure that never
got an answer. It shows the maintenance text for MAINTENANCE, and the
retry rule ends on the codes in DEFINITIVE_REFUSALS (retry-policy.ts); a
plain proxy outage uses the bounded entry retry. Coded gate decisions
always take precedence.
================
*/
function mintedToken( result: { httpOk: boolean; status: number; body: unknown; refusal?: string; } ): string {
	if ( result.status === HTTP_UNAUTHORIZED ) throw new Error( "Authentication required" );
	const value = result.body as { ok?: boolean; token?: string; code?: string; };
	if (
		result.httpOk && value?.ok === true && typeof value.token === "string" && value.token &&
		value.token.length <= MAX_MINT_TOKEN_CHARS
	) return value.token;
	if ( typeof value?.code === "string" && value.code ) throw new Error( value.code );
	if ( SHARD_PROXY_STATUSES.includes( result.status ) && result.refusal === SHARD_PROXY_REFUSAL ) {
		throw new Error( SHARD_STARTING_ERROR );
	}
	if ( SHARD_PROXY_STATUSES.includes( result.status ) ) throw new Error( MINT_GATEWAY_CODE );
	throw new Error( "Admission rejected" );
}

/*
================
createSession
================
*/
export function createSession(): SessionOwner {
	const decoder = createSessionDecoder();
	const http = createSessionHttp();
	let state: SessionState = Object.freeze( { phase: "signed-out", revision: 0 } ), dirty = false;
	let disposed = false, worldRevision = 0, restoringWorld = false;
	// Only the active lifecycle may publish session state. Request generations
	// protect replacement within title; this scope protects transitions out of it.
	let scope: "title" | "world" = "title";
	// The character this tab last entered (the page's sessionStorage mark,
	// offered as a command): a restore resumes only it, so a second tab
	// sharing the browser's remembered character is offered character
	// select instead (#5496).
	let tabCharacter: string | undefined;
	// The character an entry attempt named, kept past the bounce back to
	// character select that clears the name from the published state: the
	// incident filed for that bounce (world_entry_rejected) must still say
	// who was entering (#1855). Cleared when an entry succeeds, and on reset.
	let entryCharacter: string | undefined;
	// The last filed bug report's answer, which publishWorld carries like
	// the incidents' delivery marks (#4109).
	let bugReportResult: BugReportResult | undefined;
	const incidents = createIncidents( http, {
		destination: () => ({
			apiBase: title.identity()?.apiBase ?? title.browserBase(),
			token: title.identity()?.token
		}),
		settled: incidentSettled
	} );
	const world = createWorldSession( mintWorldToken, http.references, incidents.report );
	const filing = createBugReportFiling( http, world.reportProof );
	const title = createTitle( http, decoder, {
		state: () => state,
		publish,
		inTitle: () => scope === "title",
		tabCharacter: () => tabCharacter,
		resume,
		leaveWorld
	} );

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
		const identity = title.identity();
		if ( !identity ) throw new Error( "Authentication required" );
		return http.mint( identity.apiBase, identity.token, kind, character, identity.divisionId, signal ).then(
			mintedToken
		);
	}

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
			nativeServerName: title.identity()?.nativeServerName,
			...(outdated ? { releaseOutdated: true, error: RELEASE_OUTDATED_MESSAGE } : {}),
			revision: state.revision + 1
		} );
		dirty = true;
	}

	/*
	================
	incidentSettled

	An incident's send settled: its delivery mark reaches the page.
	================
	*/
	function incidentSettled( id: string | undefined ) {
		if ( scope === "world" ) return publishWorld();
		if ( state.incidentID === id ) publish( { ...state, incidentDelivery: incidents.delivery( id ) } );
	}

	/*
	================
	publishWorld

	The world's status as the session state, or - when the world ended
	before it ever admitted this entry - character select with its error.
	================
	*/
	function publishWorld() {
		if ( scope !== "world" ) return;
		const value = world.status(), identity = title.identity();
		worldRevision = value.revision;
		if ( value.phase === "disconnected" && !value.admitted && identity ) return bounceToTitle( value );
		if ( value.phase === "world" ) entryCharacter = undefined;
		publish( {
			restoringWorld,
			crestPrefix: title.crestPrefix(),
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
			incidentDelivery: incidents.delivery( value.incidentID ),
			bugReportResult,
			divisionId: identity?.divisionId,
			characters: state.characters
		} );
	}

	/*
	================
	bounceToTitle

	An entry the world never admitted ends back at character select.
	================
	*/
	function bounceToTitle( value: ReturnType<typeof world.status> ) {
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
			incidentDelivery: incidents.delivery( value.incidentID )
		} );
	}

	/*
	================
	enterWorld
	================
	*/
	function enterWorld( character: string, identity: SessionIdentity ) {
		entryCharacter = character;
		world.enter( character, identity.divisionId, identity.transportUrl, identity.edgeRoute );
		scope = "world";
	}

	/*
	================
	resume

	The title lane's restore resumes this tab's character.
	================
	*/
	function resume( name: string, identity: SessionIdentity ) {
		enterWorld( name, identity );
		restoringWorld = true;
		publishWorld();
	}

	/*
	================
	leaveWorld

	A new sign-in or sign-out ends whatever world was held.
	================
	*/
	function leaveWorld() {
		entryCharacter = undefined;
		restoringWorld = false;
		scope = "title";
		world.disconnect( true );
		worldRevision = world.status().revision;
	}

	/*
	================
	worldCommand

	A restart, exit, reconnect or world-ready that finds no world session
	(queued ahead of enter-world, or right after a failed entry) is
	dropped, not answered: the "No active world session" it used to
	publish replaced the real entry error (7 entry incidents). A
	successful entry is followed by a fresh world-ready on the next travel
	revision, so nothing waits on the dropped one.
	================
	*/
	function worldCommand( command: WorldCommand ) {
		try {
			applyWorldCommand( command );
			publishWorld();
		} catch ( error ) {
			publish( { ...state, error: String( error ) } );
		}
	}

	/*
	================
	applyWorldCommand
	================
	*/
	function applyWorldCommand( command: WorldCommand ) {
		if ( command.kind === "enter-world" ) {
			const identity = title.identity();
			if ( !identity ) throw new Error( "Authentication required" );
			tabCharacter = command.character;
			enterWorld( command.character, identity );
			title.cancel();
			return;
		}
		// Legal at any scope: it also cancels a half-open entry attempt, and
		// it cannot fail.
		if ( command.kind === "disconnect" ) return world.disconnect();
		if ( scope !== "world" ) return;
		if ( command.kind === "restart" ) return world.depart( DEPART_TO_DOCK );
		if ( command.kind === "exit" ) return world.depart( DEPART_TO_LOGIN );
		if ( command.kind === "reconnect" ) return world.reconnect();
		world.ready( command.travelRevision );
	}

	/*
	================
	preference

	The page's settings the world session keeps.
	================
	*/
	function preference( command: PreferenceCommand ) {
		if ( command.kind === "chat-blocks" ) return world.chatBlocks( command.value );
		if ( command.kind === "chat-history" ) return world.chatHistory( command.name, command.lines );
		if ( command.kind === "tab-character" ) {
			tabCharacter = tabCharacterOf( command.name );
			return;
		}
		if ( command.kind === "game-options" ) return world.options( command.value );
		world.experimental( command.value );
	}

	/*
	================
	gameplay
	================
	*/
	function gameplay( command: Extract<SessionCommand, { kind: "gameplay"; }>, now: number | undefined ) {
		try {
			world.command( command.command, now, command.inputSeq );
		} catch ( error ) {
			publish( { ...state, error: String( error ) } );
		}
	}

	/*
	================
	fileBugReport

	The in-game reporter files under the session's own token; the answer is
	published by operation for the reporter.
	================
	*/
	function fileBugReport( command: Extract<SessionCommand, { kind: "bug-report"; }> ) {
		filing.file( command, title.identity(), result => {
			bugReportResult = result;
			if ( scope === "world" ) publishWorld();
			else publish( { ...state, bugReportResult: result } );
		} );
	}

	/*
	================
	takeDeparture

	The world confirmed a departure: the title lane takes the session back.
	================
	*/
	function takeDeparture() {
		const departure = world.takeDeparture();
		if ( !departure || !title.identity() ) return;
		scope = "title";
		restoringWorld = false;
		title.depart( departure );
	}

	const session: SessionOwner = {
		isWorldReady: () => world.status().phase === "world" && world.status().ready,
		/*
		================
		command
		================
		*/
		command( command, now ) {
			if ( disposed ) throw new Error( "Session disposed" );
			if ( isTitleCommand( command ) ) return title.command( command );
			if ( isWorldCommand( command ) ) return worldCommand( command );
			if ( command.kind === "gameplay" ) return gameplay( command, now );
			if ( command.kind === "bug-report" ) return fileBugReport( command );
			if ( command.kind === "replay-record" ) return world.record();
			if ( command.kind === "replay-stop" ) return world.stopRecording();
			if ( command.kind === "presence" ) return world.presence( command.report );
			if ( command.kind === "cast-motion" ) return world.motion( command.reports );
			if ( command.kind !== "client-report" ) return preference( command );
			incidents.client( command, {
				phase: state.phase,
				character: state.character || entryCharacter,
				transportSessionId: state.transportSessionId,
				closeReason: state.entryFailure?.closeReason
			} );
		},
		/*
		================
		step

		The world first, then the incident queue, the title lane's repeats, a
		departure, the world's status and the title lane's landed answer.
		================
		*/
		step( now = performance.now() ) {
			if ( disposed ) return null;
			world.step( now );
			incidents.flush();
			title.repeatStarting( now );
			takeDeparture();
			title.retryDock( now );
			if ( scope === "world" && world.status().revision !== worldRevision ) publishWorld();
			title.settle( now );
			if ( !dirty ) return null;
			dirty = false;
			return state;
		},
		takeWorld: () => world.take(),
		takeNetJournal: () => world.takeNetJournal(),
		takeReplay: () => world.takeReplay(),
		ackWorld: sequence => world.ack( sequence ),
		/*
		================
		dispose

		Ends the session at once (the worker's own failure): queued reports
		are dropped with it.
		================
		*/
		dispose() {
			if ( disposed ) return;
			// A report the world files while it closes is queued, never sent.
			incidents.dispose();
			close();
		},
		/*
		================
		stop

		The page ended the runtime (simulation.ts): the reports filed before
		the end still go, one attempt each, and the ones the closing world
		raises are refused (incidents.ts drain closes the queue first).
		================
		*/
		stop() {
			if ( disposed ) return Promise.resolve();
			const drained = incidents.drain();
			close();
			return drained.then( () => incidents.dispose() );
		}
	};

	/*
	================
	close

	Teardown has no presentation consumer. Do not enqueue a logout reset
	into a possibly full journal and mask the original failure.
	================
	*/
	function close() {
		disposed = true;
		title.dispose();
		scope = "title";
		world.dispose();
		dirty = false;
	}
	return session;
}
