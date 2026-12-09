/*
===========================================================================

title.ts - the title and character-select lane

Owns sign-in, session restoration, the server list, the character roster,
character operations and the trips back to them from the world: the
identity a sign-in admits, the one title request in flight
(title-requests.ts) and the repeats of a request the server answered
"starting" (server-starting.ts) or a failed leave-for-character-select
(dock-retry.ts). The session (session.ts) owns the published state and
the world; this lane publishes through it and hands it a character to
enter when a restore resumes one.

===========================================================================
*/
import type {
	CharacterRecord,
	LoginCommand,
	ServerRecord,
	SessionCommand,
	SessionState
} from "@/engine/contracts/session";
import {
	MAX_STARTING_WAIT_MS,
	rosterStarting,
	STARTING_CODE,
	serverStarting
} from "@/engine/foundation/session/server-starting";
import { dockRetryDelayMs } from "@/engine/foundation/session/dock-retry";
import { type Completion, type CompletionKind, createTitleRequests, type HttpAnswer } from "./title-requests";
import { admission, baseUrl, rejection, resumeCharacterOf, type SessionIdentity, titleRefusal } from "./authentication";
import { type CharacterCommand, characterAnswer, characterRequest, isCharacterCommand } from "./character-operation";

// What a world departure asked for (departure.ts): leave for the login, or
// for character select.
const DEPART_TO_LOGIN = 1;
// The longest sign-in input the lane sends.
const MAX_LOGIN_ID_CHARS = 256;
const MAX_LOGIN_PASSWORD_CHARS = 1024;

/*
================
TitleHttp

The requests the lane sends (http.ts).
================
*/
export interface TitleHttp {
	restore( base: string, signal: AbortSignal ): Promise<HttpAnswer>;
	logout( base: string, signal: AbortSignal ): Promise<HttpAnswer>;
	returnToDock( base: string, signal: AbortSignal ): Promise<HttpAnswer>;
	character( base: string, token: string, route: string, body: unknown, signal: AbortSignal ): Promise<HttpAnswer>;
	login(
		base: string,
		body: { id: string; password: string; serverId: string; divisionId?: string; },
		signal: AbortSignal
	): Promise<HttpAnswer>;
	servers( base: string, signal: AbortSignal ): Promise<HttpAnswer>;
	roster( base: string, token: string, signal: AbortSignal ): Promise<HttpAnswer>;
}

/*
================
TitleDecoder

The list readers the answers go through (decode.ts).
================
*/
export interface TitleDecoder {
	servers( value: unknown ): readonly ServerRecord[];
	roster( value: unknown ): {
		readonly characters: readonly CharacterRecord[];
		readonly jobSuitHidesArmor: boolean;
		readonly moonlitThiefSuit: boolean;
	};
}

/*
================
TitleHost

The session's side: its published state, whether the title is the active
scope, the character this tab last entered, and the world.
================
*/
export interface TitleHost {
	state(): SessionState;
	publish( next: Omit<SessionState, "revision"> ): void;
	inTitle(): boolean;
	tabCharacter(): string | undefined;
	// A restore resumes name: the session enters the world with it.
	resume( name: string, identity: SessionIdentity ): void;
	// A new sign-in or sign-out ends whatever world was held.
	leaveWorld(): void;
}

/*
================
TitleCommand

The commands this lane answers.
================
*/
export type TitleCommand = Extract<
	SessionCommand,
	{
		kind:
			| "cancel-character-operation"
			| "check-name"
			| "create-character"
			| "delete-character"
			| "restore-character"
			| "servers"
			| "roster"
			| "login"
			| "logout";
	}
>;

type ListCommand = Extract<SessionCommand, { kind: "servers" | "roster"; }>;

/*
================
Title
================
*/
export interface Title {
	command( command: TitleCommand ): void;
	cancel(): void;
	identity(): SessionIdentity | null;
	crestPrefix(): number | undefined;
	browserBase(): string | undefined;
	repeatStarting( now: number ): void;
	depart( departure: 1 | 2 ): void;
	retryDock( now: number ): void;
	settle( now: number ): void;
	dispose(): void;
}

/*
================
isTitleCommand
================
*/
export function isTitleCommand( command: SessionCommand ): command is TitleCommand {
	return command.kind === "cancel-character-operation" || isCharacterCommand( command ) ||
		command.kind === "servers" || command.kind === "roster" || command.kind === "login" ||
		command.kind === "logout";
}

/*
================
createTitle
================
*/
export function createTitle( http: TitleHttp, decoder: TitleDecoder, host: TitleHost ): Title {
	const requests = createTitleRequests();
	let identity: SessionIdentity | null = null, crestPrefix: number | undefined;
	let browserBase: string | undefined, restoreAttempted = false, logoutPending = false;
	let resumeCharacter: string | undefined;
	// A title request answered PROCESS_STARTING is repeated (server-starting.ts):
	// the command to repeat, when, and since when the server has been starting.
	let lastTitleCommand: TitleCommand | undefined;
	let startingRetry: { dueMs: number; command: TitleCommand; } | null = null;
	let startingSince: number | undefined, repeatingStart = false;
	// A failed leave-for-character-select is repeated (dock-retry.ts): when,
	// against which Agent, and how many repeats have run (ops #329).
	let dockRetry: { dueMs: number; base: string; } | null = null, dockAttempt = 0;

	/*
	================
	cancel

	Every pending title request and repeat is dropped.
	================
	*/
	function cancel() {
		requests.cancel();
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
	reset

	A new sign-in or sign-out: the lane forgets the session it held.
	================
	*/
	function reset() {
		cancel();
		resumeCharacter = undefined;
		host.leaveWorld();
		identity = null;
	}

	/*
	================
	command
	================
	*/
	function command( command: TitleCommand ) {
		if ( command.kind === "cancel-character-operation" ) return cancelOperation();
		if ( isCharacterCommand( command ) ) return character( command );
		if ( command.kind === "servers" || command.kind === "roster" ) return list( command );
		if ( command.kind === "logout" && logoutPending ) return;
		const selectedServer = command.kind === "login" ?
			host.state().servers?.find( s => s.id === command.serverId ) :
			undefined;
		reset();
		if ( command.kind === "login" ) lastTitleCommand = command;
		crestPrefix = selectedServer?.nativeServerId;
		if ( command.kind === "logout" ) return logout();
		login( command );
	}

	/*
	================
	cancelOperation
	================
	*/
	function cancelOperation() {
		const state = host.state();
		if ( !host.inTitle() || state.characterOperation?.status !== "pending" ) return;
		cancel();
		host.publish( { ...state, characterOperation: undefined } );
	}

	/*
	================
	character

	One roster operation, while the title is authenticated and no other is
	pending.
	================
	*/
	function character( command: CharacterCommand ) {
		const state = host.state();
		if ( !host.inTitle() || !identity ) {
			return host.publish( { ...state, error: "Character operation requires authenticated title" } );
		}
		if ( state.characterOperation?.status === "pending" ) {
			return host.publish( { ...state, error: "Character operation pending" } );
		}
		if ( !Number.isSafeInteger( command.operationId ) || command.operationId < 1 ) {
			return host.publish( { ...state, error: "Invalid character operation identity" } );
		}
		cancel();
		const signal = requests.open(), current = requests.current();
		const request = characterRequest( command, identity.divisionId );
		host.publish( { ...state, error: undefined, characterOperation: request.operation } );
		const answer = http.character( identity.apiBase, identity.token, request.route, request.body, signal );
		requests.land( current, answer, {
			expectedShard: identity.divisionId,
			kind: "character-operation",
			apiBase: identity.apiBase,
			operation: request.operation,
			action: request.action,
			expectedCharacter: request.body.characterName
		}, String );
	}

	/*
	================
	listBase

	The Agent a list request goes to, or null when the command names an
	invalid one.
	================
	*/
	function listBase( command: ListCommand ): string | null {
		if ( command.kind !== "servers" ) return identity!.apiBase;
		try {
			return baseUrl( command.apiBase );
		} catch {
			return null;
		}
	}

	/*
	================
	list

	The server list (or, the first time, the session restore before it) or
	the roster. A roster is repeated like the server list while the shard
	starts.
	================
	*/
	function list( command: ListCommand ) {
		const state = host.state();
		if ( !host.inTitle() ) {
			return host.publish( { ...state, error: "Leave the world session before requesting title data" } );
		}
		if ( command.kind === "roster" && !identity ) {
			return host.publish( { phase: "failed", error: "Authentication required" } );
		}
		if ( command.kind === "servers" && identity ) {
			return host.publish( { phase: "failed", error: "Log out before selecting another server" } );
		}
		cancel();
		lastTitleCommand = command;
		const base = listBase( command );
		if ( base === null ) return host.publish( { phase: "failed", error: "Invalid session request" } );
		const signal = requests.open(), current = requests.current(), kind = command.kind;
		host.publish( {
			phase: kind === "servers" ? "listing-servers" : "loading-roster",
			...(identity ? { divisionId: identity.divisionId } : {})
		} );
		browserBase = base;
		if ( kind === "servers" && !restoreAttempted ) {
			restoreAttempted = true;
			return restore( base, signal, current );
		}
		const answer = kind === "servers" ? http.servers( base, signal ) : http.roster( base, identity!.token, signal );
		requests.land(
			current,
			answer,
			{ expectedShard: identity?.divisionId ?? "", kind, apiBase: base },
			() => "Session request failed"
		);
	}

	/*
	================
	restore

	The first server list asks for the browser's session first: a session
	still open lands as a restore, and none lists the servers.
	================
	*/
	function restore( base: string, signal: AbortSignal, current: number ) {
		http.restore( base, signal ).then( value => restored( value, base, signal, current ) ).catch( () => {
			requests.settle( {
				generation: current,
				error: "Session restoration failed",
				expectedShard: "",
				kind: "servers",
				apiBase: base
			} );
		} );
	}

	/*
	================
	restored
	================
	*/
	function restored( value: HttpAnswer, base: string, signal: AbortSignal, current: number ) {
		if ( !requests.live( current ) ) return;
		const body = value.body as { ok?: boolean; divisionId?: unknown; } | null;
		if ( value.httpOk && body?.ok === true ) {
			const expectedShard = typeof body.divisionId === "string" ? body.divisionId : "";
			return requests.settle( { generation: current, value, expectedShard, kind: "restore", apiBase: base } );
		}
		return http.servers( base, signal ).then( listed => {
			requests.settle( {
				generation: current,
				value: listed,
				expectedShard: "",
				kind: "servers",
				apiBase: base
			} );
		} );
	}

	/*
	================
	logout
	================
	*/
	function logout() {
		restoreAttempted = true;
		if ( !browserBase ) return host.publish( { phase: "signed-out" } );
		const signal = requests.open();
		logoutPending = true;
		const current = requests.current(), base = browserBase;
		host.publish( { phase: "authenticating" } );
		requests.land(
			current,
			http.logout( base, signal ),
			{ expectedShard: "", kind: "logout", apiBase: base },
			() => "Sign out failed; please retry"
		);
	}

	/*
	================
	isLoginInput
	================
	*/
	function isLoginInput( command: LoginCommand ): boolean {
		return !!command.id && !!command.password && !!command.serverId &&
			command.id.length <= MAX_LOGIN_ID_CHARS && command.password.length <= MAX_LOGIN_PASSWORD_CHARS;
	}

	/*
	================
	login
	================
	*/
	function login( command: LoginCommand ) {
		let base: string;
		try {
			base = baseUrl( command.apiBase );
		} catch {
			return host.publish( { phase: "failed", error: "Invalid login request" } );
		}
		browserBase = base;
		restoreAttempted = true;
		if ( !isLoginInput( command ) ) return host.publish( { phase: "failed", error: "Invalid login request" } );
		const current = requests.current(), signal = requests.open();
		host.publish( { phase: "authenticating" } );
		const body = {
			id: command.id,
			password: command.password,
			serverId: command.serverId,
			...(command.divisionId ? { divisionId: command.divisionId } : {})
		};
		requests.land(
			current,
			http.login( base, body, signal ),
			{ expectedShard: command.serverId, kind: "login", apiBase: base },
			() => "Authentication request failed"
		);
	}

	/*
	================
	navigate

	A departure's request (logout, or leaving for character select) lands
	as the next tick's completion, unless a newer title request superseded
	it.
	================
	*/
	function navigate( request: Promise<HttpAnswer>, kind: CompletionKind, base: string, current: number ) {
		requests.land(
			current,
			request,
			{ kind, expectedShard: "", apiBase: base },
			() => "Session navigation failed"
		);
	}

	/*
	================
	depart

	The world confirmed a departure: to the login (the session ends) or to
	character select (the roster is saved, then refreshed).
	================
	*/
	function depart( departure: 1 | 2 ) {
		if ( !identity ) return;
		cancel();
		resumeCharacter = undefined;
		const base = identity.apiBase, current = requests.current(), signal = requests.open();
		if ( departure === DEPART_TO_LOGIN ) {
			identity = null;
			logoutPending = true;
			host.publish( { phase: "authenticating" } );
			return navigate( http.logout( base, signal ), "logout", base, current );
		}
		host.publish( {
			...host.state(),
			phase: "character-select",
			character: undefined,
			restoringWorld: false,
			entityCount: 0,
			error: undefined
		} );
		dockAttempt = 0;
		navigate( http.returnToDock( base, signal ), "return-to-dock", base, current );
	}

	/*
	================
	retryDock
	================
	*/
	function retryDock( now: number ) {
		if ( !dockRetry || now < dockRetry.dueMs || !host.inTitle() || !identity ) return;
		const base = dockRetry.base, current = requests.current();
		dockRetry = null;
		navigate( http.returnToDock( base, requests.open() ), "return-to-dock", base, current );
	}

	/*
	================
	repeatStarting

	The request the server answered "starting", again once its Retry-After
	passed.
	================
	*/
	function repeatStarting( now: number ) {
		if ( !startingRetry || now < startingRetry.dueMs || !host.inTitle() ) return;
		const repeat = startingRetry.command;
		startingRetry = null;
		repeatingStart = true;
		try {
			command( repeat );
		} finally {
			repeatingStart = false;
		}
	}

	/*
	================
	settle

	The landed answer of the current request, while the title is the
	active scope.
	================
	*/
	function settle( now: number ) {
		const result = requests.take();
		if ( !result || !host.inTitle() || result.generation !== requests.current() ) return;
		try {
			answer( result, now );
		} catch ( error ) {
			failed( result, error );
		}
	}

	/*
	================
	answer
	================
	*/
	function answer( result: Completion, now: number ) {
		if ( answerStarting( result, now ) ) return;
		forgetStartingRetry();
		if ( result.kind === "return-to-dock" ) return answerDock( result, now );
		if ( result.kind === "logout" ) return answerLogout( result );
		if ( result.kind === "character-operation" ) return answerCharacter( result );
		if ( result.error ) throw new Error( result.error );
		if ( result.kind !== "login" && result.kind !== "restore" ) return answerList( result );
		answerSignIn( result );
	}

	/*
	================
	failed

	An answer that broke its contract: the operation, or the lane, fails.
	================
	*/
	function failed( result: Completion, error: unknown ) {
		if ( result.kind === "character-operation" ) {
			const state = host.state();
			const operation = { ...result.operation!, status: "failed" as const, error: String( error ) };
			return host.publish( { ...state, characterOperation: operation } );
		}
		if ( result.kind === "login" ) identity = null;
		host.publish( { phase: "failed", error: String( error ) } );
	}

	/*
	================
	startingOf

	The server-starting answer a refused list or sign-in carries.
	================
	*/
	function startingOf( result: Completion ) {
		if ( !result.value || result.value.httpOk ) return null;
		if ( result.kind === "servers" || result.kind === "login" ) return serverStarting( result.value.body );
		if ( result.kind === "roster" ) return rosterStarting( result.value );
		return null;
	}

	/*
	================
	answerStarting

	The server is still starting: keep the waiting state and repeat the
	request after its Retry-After, up to the cap. True when it answered so.
	================
	*/
	function answerStarting( result: Completion, now: number ): boolean {
		const starting = startingOf( result );
		if ( !starting || !lastTitleCommand ) return false;
		startingSince ??= now;
		if ( now - startingSince < MAX_STARTING_WAIT_MS ) {
			startingRetry = { dueMs: now + starting.retryMs, command: lastTitleCommand };
			return true;
		}
		forgetStartingRetry();
		host.publish( { phase: "failed", code: STARTING_CODE, error: starting.message } );
		return true;
	}

	/*
	================
	answerDock

	Character select was saved (the roster is refreshed), or the leave is
	repeated, or it failed for good.
	================
	*/
	function answerDock( result: Completion, now: number ) {
		const failedLeave = !!result.error || !result.value?.httpOk;
		const delay = failedLeave ?
			dockRetryDelayMs( result.value ? { status: result.value.status } : {}, dockAttempt ) :
			null;
		if ( delay !== null ) {
			dockAttempt++;
			dockRetry = { dueMs: now + delay, base: result.apiBase };
			return;
		}
		if ( failedLeave || (result.value!.body as { ok?: boolean; })?.ok !== true ) {
			return host.publish( { ...host.state(), error: "Could not save character-select navigation" } );
		}
		refreshRoster();
	}

	/*
	================
	refreshRoster

	Refresh equipment and levels after play through the authoritative
	roster reader. A starting shard's answer repeats it (rosterStarting).
	================
	*/
	function refreshRoster() {
		const signal = requests.open(), current = requests.current(), held = identity!;
		lastTitleCommand = { kind: "roster" };
		requests.land(
			current,
			http.roster( held.apiBase, held.token, signal ),
			{ kind: "roster", expectedShard: held.divisionId, apiBase: held.apiBase },
			() => "Roster refresh failed"
		);
	}

	/*
	================
	answerLogout
	================
	*/
	function answerLogout( result: Completion ) {
		logoutPending = false;
		if ( result.error || !result.value?.httpOk || (result.value.body as { ok?: boolean; })?.ok !== true ) {
			return host.publish( { phase: "failed", error: result.error ?? "Sign out failed; please retry" } );
		}
		host.publish( { phase: "signed-out" } );
	}

	/*
	================
	answerCharacter
	================
	*/
	function answerCharacter( result: Completion ) {
		const state = host.state();
		const outcome = characterAnswer( state.characters, result, decoder );
		if ( outcome.ok ) {
			return host.publish( {
				...state,
				characters: outcome.characters,
				characterOperation: { ...result.operation!, status: "succeeded" }
			} );
		}
		host.publish( {
			...state,
			characterOperation: {
				...result.operation!,
				status: "failed",
				nativeErrorCode: outcome.nativeErrorCode,
				error: result.error ?? "Character request rejected"
			}
		} );
	}

	/*
	================
	answerList
	================
	*/
	function answerList( result: Completion ) {
		if ( !result.value?.httpOk ) throw new Error( rejection( result.kind, result.value ) );
		if ( result.kind === "servers" ) {
			return host.publish( { phase: "signed-out", servers: decoder.servers( result.value.body ) } );
		}
		answerRoster( result.value.body );
	}

	/*
	================
	answerRoster

	Character select, and the restored character entered when it is this
	tab's own: the remembered character may name another tab's entry in the
	same browser (#5496).
	================
	*/
	function answerRoster( body: unknown ) {
		const roster = decoder.roster( body ), characters = roster.characters;
		const resume = characters.find( row => row.name === resumeCharacter && !row.deletePending );
		resumeCharacter = undefined;
		host.publish( {
			phase: "character-select",
			crestPrefix,
			divisionId: identity!.divisionId,
			characters,
			jobSuitHidesArmor: roster.jobSuitHidesArmor,
			moonlitThiefSuit: roster.moonlitThiefSuit
		} );
		if ( !resume || resume.name !== host.tabCharacter() ) return;
		cancel();
		host.resume( resume.name, identity! );
	}

	/*
	================
	answerSignIn

	A sign-in or restore: the refusal it names, or the identity it admits
	and character select (or, for a restore naming a character, its
	roster first).
	================
	*/
	function answerSignIn( result: Completion ) {
		const body = result.value?.body;
		if ( !result.value || !body || typeof body !== "object" ) throw new Error( "Invalid authentication response" );
		const value = body as Record<string, unknown>;
		const refusal = titleRefusal( value );
		if ( refusal ) return host.publish( refusal );
		if ( !result.value.httpOk || value.ok !== true ) throw new Error( "Invalid authentication response" );
		const admitted = admission( value, result.expectedShard, result.apiBase );
		if ( admitted.crestPrefix !== undefined ) crestPrefix = admitted.crestPrefix;
		identity = admitted.identity;
		const resume = result.kind === "restore" ? resumeCharacterOf( value ) : undefined;
		if ( !resume ) {
			return host.publish( { phase: "character-select", crestPrefix, divisionId: identity.divisionId } );
		}
		restoreRoster( resume, result );
	}

	/*
	================
	restoreRoster

	A restore names a character: its roster loads first. A starting shard's
	answer repeats this restore (rosterStarting).
	================
	*/
	function restoreRoster( resume: string, result: Completion ) {
		const held = identity!;
		resumeCharacter = resume;
		const signal = requests.open(), current = requests.current();
		host.publish( { phase: "loading-roster", divisionId: held.divisionId } );
		lastTitleCommand = { kind: "roster" };
		requests.land(
			current,
			http.roster( held.apiBase, held.token, signal ),
			{ kind: "roster", expectedShard: result.expectedShard, apiBase: result.apiBase },
			() => "Character restoration failed"
		);
	}

	return {
		command,
		cancel,
		identity: () => identity,
		crestPrefix: () => crestPrefix,
		browserBase: () => browserBase,
		repeatStarting,
		depart,
		retryDock,
		settle,
		dispose() {
			cancel();
			identity = null;
			requests.dispose();
		}
	};
}
