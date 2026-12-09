/*
===========================================================================

authentication.ts - what the Agent's title answers admit

Pure readers of the sign-in and session-restore answers: the identity a
login admits (its session token, shard, transport and crest prefix), the
refusal it names instead, and the endpoints the session accepts. They
throw on an answer that breaks the contract; the title owner (title.ts)
turns a throw into the failed state.

===========================================================================
*/
import type { SessionState } from "@/engine/contracts/session";

// The longest session token an answer may carry.
const MAX_SESSION_TOKEN_CHARS = 4096;
// The longest shard name an answer may carry.
const MAX_SHARD_NAME_CHARS = 4096;
// The native server id that prefixes guild crests (1..65535, a u16).
const MIN_NATIVE_SERVER_ID = 1;
const MAX_NATIVE_SERVER_ID = 65535;
// The native title refusal's argument is a u32.
const MAX_NATIVE_TITLE_ARGUMENT = 0xffffffff;
// The longest character name a restore may resume.
const MAX_CHARACTER_NAME_CHARS = 64;
// The only scene a sign-in may lead to.
const NEXT_SCENE = "character-select";
// The endpoint protocols a session may talk to.
const SESSION_PROTOCOLS = [ "http:", "https:" ];

/*
================
SessionIdentity

The session a sign-in admitted.
================
*/
export interface SessionIdentity {
	readonly apiBase: string;
	readonly token: string;
	readonly divisionId: string;
	readonly transportUrl: string;
	// The Agent advertised a route ("/shards/<id>", catalog.go
	// PublicTransportURL) rather than a transport host: the web edge
	// proxies it over HTTP, so the world session dials no WebTransport.
	readonly edgeRoute: boolean;
	readonly nativeServerName?: string;
}

/*
================
Admission

A sign-in's identity, and the crest prefix it named when it named one.
================
*/
export interface Admission {
	readonly identity: SessionIdentity;
	readonly crestPrefix: number | undefined;
}

/*
================
rejection

A refused session request's error: the request, the HTTP status and the
Agent's own reason. A bare "Session HTTP request rejected" sent a bench
on a hunt when the Agent refused the page's origin (2026-12-08).
================
*/
export function rejection( kind: string, value: { status: number; refusal?: string; } | undefined ): string {
	if ( !value ) return `Session HTTP request rejected: ${kind} has no answer`;
	const reason = value.refusal ? `: ${value.refusal}` : "";
	return `Session HTTP request rejected: ${kind} answered HTTP ${value.status}${reason}`;
}

/*
================
baseUrl

An Agent endpoint with no credentials, query or fragment, without its
trailing slash.
================
*/
export function baseUrl( value: string, base?: string ): string {
	const url = new URL( value, base );
	if ( !SESSION_PROTOCOLS.includes( url.protocol ) || url.username || url.password || url.search || url.hash ) {
		throw new Error( "Invalid session endpoint" );
	}
	return url.toString().replace( /\/$/, "" );
}

/*
================
isNativeTitleArgument
================
*/
function isNativeTitleArgument( value: unknown ): boolean {
	return typeof value === "number" && Number.isInteger( value ) && value >= 0 && value <= MAX_NATIVE_TITLE_ARGUMENT;
}

/*
================
titleRefusal

The failed state a refused sign-in names (its code, message and the
native title status), or null when the answer is no refusal.
================
*/
export function titleRefusal( value: Record<string, unknown> ): Omit<SessionState, "revision"> | null {
	if ( value.ok !== false || typeof value.code !== "string" || typeof value.message !== "string" ) return null;
	if ( value.nativeTitleArgument !== undefined && !isNativeTitleArgument( value.nativeTitleArgument ) ) {
		throw Error( "Invalid native title argument" );
	}
	if (
		(value.blockReason !== undefined && typeof value.blockReason !== "string") ||
		(value.blockEnd !== undefined && typeof value.blockEnd !== "string")
	) throw Error( "Invalid block detail" );
	const status = typeof value.nativeTitleStatus === "number" && Number.isInteger( value.nativeTitleStatus ) ?
		{
			nativeTitleStatus: value.nativeTitleStatus,
			nativeTitleArgument: value.nativeTitleArgument as number | undefined
		} :
		{};
	return {
		phase: "failed",
		code: value.code,
		error: value.message,
		...status,
		...(typeof value.blockReason === "string" ? { nativeTitleBlockReason: value.blockReason } : {}),
		...(typeof value.blockEnd === "string" ? { nativeTitleBlockEnd: value.blockEnd } : {})
	};
}

/*
================
isRoute

The admitted route: a token, the shard the request named, a transport
and character select next.
================
*/
function isRoute( value: Record<string, unknown>, expectedShard: string ): boolean {
	return typeof value.sessionToken === "string" && value.sessionToken.trim() !== "" &&
		value.sessionToken.length <= MAX_SESSION_TOKEN_CHARS && expectedShard !== "" &&
		value.divisionId === expectedShard && typeof value.transportUrl === "string" &&
		(value.transportRoute === undefined || typeof value.transportRoute === "boolean") &&
		value.nextScene === NEXT_SCENE;
}

/*
================
crestPrefixOf

The answer's native server id, or undefined when it names none.
================
*/
function crestPrefixOf( value: unknown ): number | undefined {
	if ( value === undefined ) return undefined;
	if (
		typeof value !== "number" || !Number.isInteger( value ) || value < MIN_NATIVE_SERVER_ID ||
		value > MAX_NATIVE_SERVER_ID
	) throw Error( "Invalid crest server prefix" );
	return value;
}

/*
================
admission

The identity an accepted sign-in or restore admits. The Agent advertises
an edge route ("/shards/<id>") or a public host; resolving it against the
API URL keeps routed transports on whatever origin served the client.
================
*/
export function admission( value: Record<string, unknown>, expectedShard: string, apiBase: string ): Admission {
	if ( !isRoute( value, expectedShard ) ) throw new Error( "Invalid authentication route" );
	const crestPrefix = crestPrefixOf( value.nativeServerId );
	if (
		value.nativeServerName !== undefined &&
		(typeof value.nativeServerName !== "string" || value.nativeServerName.length > MAX_SHARD_NAME_CHARS)
	) throw Error( "Invalid native shard name" );
	const identity: SessionIdentity = {
		nativeServerName: value.nativeServerName as string | undefined,
		apiBase,
		token: value.sessionToken as string,
		divisionId: expectedShard,
		transportUrl: baseUrl( value.transportUrl as string, apiBase ),
		// The Agent states the form (catalog.go TransportEdgeRoute); an
		// Agent that does not is a host, as before.
		edgeRoute: value.transportRoute === true
	};
	return { identity, crestPrefix };
}

/*
================
resumeCharacterOf

The character a session restore names to resume, when it names one.
================
*/
export function resumeCharacterOf( value: Record<string, unknown> ): string | undefined {
	const name = value.resumeCharacter;
	if ( typeof name !== "string" || name.length === 0 || name.length > MAX_CHARACTER_NAME_CHARS ) return undefined;
	return name;
}
