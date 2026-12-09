/*
===========================================================================

character-operation.ts - the character select's requests and answers

Pure: the request each roster operation sends (name check, create,
delete, restore) and the roster an accepted answer leaves. The action
codes are the native character-request actions the Agent answers with
(the roster list is action 2); nativeResult 1 is the native success.

===========================================================================
*/
import type { CharacterOperationResult, CharacterRecord, SessionCommand } from "@/engine/contracts/session";

// The native character-request actions.
const ACTION_CREATE = 1;
const ACTION_LIST = 2;
const ACTION_DELETE = 3;
const ACTION_CHECK_NAME = 4;
const ACTION_RESTORE = 5;
// The native result of an accepted request.
const NATIVE_RESULT_OK = 1;
// Each action's Agent route; delete and restore share theirs.
const ROUTE_CHECK_NAME = "/character/name-overlap";
const ROUTE_CREATE = "/character/create";
const ROUTE_DELETE_ACTION = "/character/delete-action";

/*
================
CharacterCommand
================
*/
export type CharacterCommand = Extract<
	SessionCommand,
	{ kind: "check-name" | "create-character" | "delete-character" | "restore-character"; }
>;

/*
================
CharacterRequest

What one operation sends, and the operation the page waits on.
================
*/
export interface CharacterRequest {
	readonly operation: CharacterOperationResult;
	readonly action: number;
	readonly route: string;
	readonly body: { readonly characterName?: string; readonly [key: string]: unknown; };
}

/*
================
CharacterAnswer

An answer's outcome: the roster it leaves, or why it failed.
================
*/
export type CharacterAnswer =
	| { readonly ok: true; readonly characters: readonly CharacterRecord[] | undefined; }
	| { readonly ok: false; readonly nativeErrorCode: number | undefined; };

/*
================
RosterDecoder

The roster reader the answer goes through (decode.ts roster).
================
*/
export interface RosterDecoder {
	roster( value: unknown ): { readonly characters: readonly CharacterRecord[]; };
}

/*
================
isCharacterCommand
================
*/
export function isCharacterCommand( command: SessionCommand ): command is CharacterCommand {
	return command.kind === "check-name" || command.kind === "create-character" ||
		command.kind === "delete-character" || command.kind === "restore-character";
}

/*
================
actionOf
================
*/
function actionOf( command: CharacterCommand ): number {
	if ( command.kind === "check-name" ) return ACTION_CHECK_NAME;
	if ( command.kind === "create-character" ) return ACTION_CREATE;
	if ( command.kind === "delete-character" ) return ACTION_DELETE;
	return ACTION_RESTORE;
}

/*
================
routeOf
================
*/
function routeOf( action: number ): string {
	if ( action === ACTION_CHECK_NAME ) return ROUTE_CHECK_NAME;
	if ( action === ACTION_CREATE ) return ROUTE_CREATE;
	return ROUTE_DELETE_ACTION;
}

/*
================
characterRequest

The request command sends on divisionId's roster. Delete and restore
name their action; the name check and creation are their own routes.
================
*/
export function characterRequest( command: CharacterCommand, divisionId: string ): CharacterRequest {
	const action = actionOf( command );
	const operation = { operationId: command.operationId, kind: command.kind, status: "pending" as const };
	if ( command.kind === "create-character" ) {
		return { operation, action, route: routeOf( action ), body: { ...command.draft, divisionId } };
	}
	const named = action === ACTION_DELETE || action === ACTION_RESTORE ? { action } : {};
	return {
		operation,
		action,
		route: routeOf( action ),
		body: { characterName: command.characterName, divisionId, ...named }
	};
}

/*
================
isAccepted
================
*/
function isAccepted( body: { action?: number; nativeResult?: number; } | undefined, action: number | undefined ) {
	return !!body && body.action === action && body.nativeResult === NATIVE_RESULT_OK;
}

/*
================
characterAnswer

The roster an accepted answer leaves: a name check changes nothing; a
creation appends its new row; any other operation replaces the row it
named. An answer naming another character or an unknown row throws.
================
*/
export function characterAnswer(
	characters: readonly CharacterRecord[] | undefined,
	result: {
		error?: string;
		value?: { httpOk: boolean; body: unknown; };
		action?: number;
		expectedCharacter?: string;
	},
	decoder: RosterDecoder
): CharacterAnswer {
	const body = result.value?.body as {
		action?: number;
		nativeResult?: number;
		nativeErrorCode?: number;
		character?: unknown;
		characterRosterContractVersion?: number;
	} | undefined;
	if ( result.error || !result.value?.httpOk || !isAccepted( body, result.action ) ) {
		return { ok: false, nativeErrorCode: body?.nativeErrorCode };
	}
	if ( result.action === ACTION_CHECK_NAME ) return { ok: true, characters };
	const [character] = decoder.roster( {
		action: ACTION_LIST,
		nativeResult: NATIVE_RESULT_OK,
		characterRosterContractVersion: body!.characterRosterContractVersion,
		characters: [ body!.character ]
	} ).characters;
	const index = (characters ?? []).findIndex( c => c.id === character!.id );
	if ( character!.name !== result.expectedCharacter ) {
		throw Error( "Character operation returned a different character" );
	}
	if ( result.action === ACTION_CREATE && index >= 0 ) throw Error( "Creation returned an existing roster identity" );
	if ( result.action !== ACTION_CREATE && (index < 0 || characters![index]!.name !== result.expectedCharacter) ) {
		throw Error( "Character operation returned an unknown roster identity" );
	}
	if ( index < 0 ) return { ok: true, characters: [ ...(characters ?? []), character! ] };
	return { ok: true, characters: characters!.map( ( row, i ) => i === index ? character! : row ) };
}
