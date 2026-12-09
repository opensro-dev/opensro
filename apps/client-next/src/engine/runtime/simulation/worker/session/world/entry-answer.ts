/*
===========================================================================

entry-answer.ts - the EnterWorld result: its layout, wrapper and references

Reads the transport's EnterWorld result (0x0007) into a refusal or a
wrapped bootstrap, and decides how the bootstrap meets its references: a
version 2 answer names a references file the world session loads, unless
it is digest-held (#4421) and the tables this worker already published
stand. The world session (world.ts) owns the phase, the load and the bind.

===========================================================================
*/
import type { HuntingGuideSource } from "@/engine/contracts/hunting-guide";
import { viewOf } from "@/engine/foundation/binary/byte-view";
import {
	ENTER_WORLD_RESULT_ACCEPTED,
	ENTER_WORLD_RESULT_ERROR_OFFSET,
	ENTER_WORLD_RESULT_HEADER_BYTES,
	ENTER_WORLD_RESULT_LENGTH_OFFSET
} from "@/engine/contracts/network";
// The wrapper versions: 1 carries every table inline, 2 names a
// references file the bootstrap is completed from.
export const WRAPPER_INLINE = 1;
export const WRAPPER_REFERENCED = 2;
// The diagnostic session id the bootstrap names: "<32 hex>:<counter>".
const DIAGNOSTIC_SESSION_PATTERN = /^[a-f0-9]{32}:[0-9]{1,20}$/;

/*
================
PublishedReferences

The reference tables a references load published.
================
*/
export type PublishedReferences = {
	refSkillSnapshot: unknown[];
	refItemSnapshot: unknown[];
	refObjSnapshot: unknown[];
};

/*
================
LoadedReferences

What the session's references loader answers: the tables and the
hunting guide atlas.
================
*/
export type LoadedReferences = PublishedReferences & { huntingGuide?: HuntingGuideSource; };

/*
================
EnterWorldWrapper
================
*/
export interface EnterWorldWrapper {
	readonly v?: number;
	readonly bootstrap?: unknown;
	readonly references?: unknown;
}

/*
================
EnterWorldResult

A refused entry carries its native error code (0x11: the account already
has a character in the world), which the character screen shows instead of
the generic message (S2).
================
*/
export type EnterWorldResult =
	| { readonly refused: true; readonly nativeErrorCode: number; }
	| { readonly refused: false; readonly wrapper: EnterWorldWrapper; };

/*
================
parseEnterWorldResult

[u8 ok][u32 LE nativeErrorCode][u32 LE blobLen][blob]: the blob is the
wrapper's UTF-8 JSON.
================
*/
export function parseEnterWorldResult( payload: Uint8Array ): EnterWorldResult {
	if ( payload.length < ENTER_WORLD_RESULT_HEADER_BYTES ) {
		throw new Error( "Truncated EnterWorld result" );
	}
	const view = viewOf( payload ), length = view.getUint32( ENTER_WORLD_RESULT_LENGTH_OFFSET, true );
	if ( payload[0] !== ENTER_WORLD_RESULT_ACCEPTED ) {
		return { refused: true, nativeErrorCode: view.getUint32( ENTER_WORLD_RESULT_ERROR_OFFSET, true ) };
	}
	if ( payload.length !== ENTER_WORLD_RESULT_HEADER_BYTES + length ) {
		throw new Error( "Truncated EnterWorld result" );
	}
	const blob = payload.subarray( ENTER_WORLD_RESULT_HEADER_BYTES );
	const wrapper = JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( blob ) ) as EnterWorldWrapper;
	return { refused: false, wrapper };
}

/*
================
diagnosticSessionOf

The bootstrap's diagnostic session id, when it names a well-formed one.
================
*/
export function diagnosticSessionOf( wrapper: EnterWorldWrapper ): string | undefined {
	const key = (wrapper.bootstrap as { diagnosticSessionId?: unknown; } | undefined)?.diagnosticSessionId;
	return typeof key === "string" && DIAGNOSTIC_SESSION_PATTERN.test( key ) ? key : undefined;
}

/*
================
constantsDigestOf

The session-constants digest the answer travels under (#4421).
================
*/
export function constantsDigestOf( wrapper: EnterWorldWrapper ): string | undefined {
	const digest = (wrapper.bootstrap as { sessionConstants?: unknown; } | undefined)?.sessionConstants;
	return typeof digest === "string" ? digest : undefined;
}

/*
================
referencedBootstrap

A version 2 answer's bootstrap: a plain object that leaves its skill
table to the references file.
================
*/
export function referencedBootstrap( wrapper: EnterWorldWrapper ): object {
	const bootstrap = wrapper.bootstrap;
	if (
		!bootstrap || typeof bootstrap !== "object" || Array.isArray( bootstrap ) || "refSkillSnapshot" in bootstrap
	) {
		throw Error( "Invalid reference bootstrap" );
	}
	return bootstrap;
}

/*
================
isDigestHeld

A digest-held answer needs no references load (#4421): it names the
digest this worker already held before the answer and nulls the constant
object snapshot, so the installed tables stand and the answer applies like
a version 1 one.
================
*/
export function isDigestHeld( bootstrap: object, previousHeldConstants: string ): boolean {
	const answer = bootstrap as { refObjSnapshot?: unknown; sessionConstants?: unknown; };
	if ( typeof answer.sessionConstants !== "string" || answer.sessionConstants === "" ) return false;
	if ( answer.sessionConstants !== previousHeldConstants ) return false;
	return answer.refObjSnapshot === null || answer.refObjSnapshot === undefined;
}

/*
================
withPublishedReferences

The answer the world applies: the published reference tables, with the
login's own item and object rows after them (the server skips published
ids, so the two are disjoint). A digest-held answer (#4421) keeps its
nulled refObjSnapshot, which tells the world its installed object table
stands; every other table still has to arrive, because each gameplay
owner rebuilds its skills, item kinds and stacks from the answer. The
held path once applied the bare answer, so a re-entry with a buff threw
"Missing entry skill reference authority" and the inventory lost every
published item kind until a reload.
================
*/
export function withPublishedReferences( bootstrap: object, tables: PublishedReferences, held: boolean ) {
	const own = bootstrap as { refItemSnapshot?: unknown[]; refObjSnapshot?: unknown[] | null; };
	return {
		...bootstrap,
		...tables,
		refItemSnapshot: [ ...tables.refItemSnapshot, ...(own.refItemSnapshot ?? []) ],
		refObjSnapshot: held ? own.refObjSnapshot : [ ...tables.refObjSnapshot, ...(own.refObjSnapshot ?? []) ]
	};
}
