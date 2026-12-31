/*
===========================================================================

world-state.ts - one world session's state record

The facts a world session keeps between steps: its phase, the character
and shard it enters, the transport it holds, the attempt and retry clock,
and what the host reads back (status, ping, departure). world.ts owns the
record and its lifecycle; world-inbound.ts writes the facts an inbound
frame settles (the bound transport, the held constants, the world being
admitted). Nothing else holds it.

===========================================================================
*/
import type { HuntingGuideSource } from "@/engine/contracts/hunting-guide";

/*
================
Phase
================
*/
export type Phase = "disconnected" | "connecting" | "entering-world" | "world" | "reconnecting";

/*
================
WorldState
================
*/
export interface WorldState {
	// The step clock: the newest fixed step or command time, never rewound.
	now: number;
	phase: Phase;
	// Bumped on every change the host must republish (status()).
	revision: number;
	disposed: boolean;
	// The current attempt's failure, settled at the end of the step.
	failure: string | null;
	// True while failure is a refusal no retry can change: the retry rule
	// never retries it.
	failureDefinitive: boolean;
	diagnosticSession: string;
	disconnectMessage: string;
	incidentID: string;
	pingMs: number | null;
	completedDeparture: 1 | 2 | 0;
	character: string;
	division: string;
	transport: string;
	endpoint: string;
	resume: Uint8Array | undefined;
	// The advertised transport was an edge route (session.ts): no WebTransport.
	edgeRoute: boolean;
	boundThisTransport: boolean;
	resumedTransport: boolean;
	// The WELCOME arrived on this transport (retry-policy.ts ticketRetries).
	welcomedTransport: boolean;
	entryAttempt: boolean;
	// The session-constants digest the current world build holds (#4421):
	// stated on the next EnterWorld so the answer can omit the constant
	// sections. Cleared when a fresh character entry begins.
	heldConstants: string;
	lastError: string | undefined;
	huntingGuide: HuntingGuideSource | undefined;
	// The inbound frame and byte count the last activity check saw.
	inboundSeen: number;
	retryAt: number;
	attempt: number;
	reconnectSince: number;
	hasWorld: boolean;
	ready: boolean;
}

/*
================
createWorldState

A session that has entered nothing.
================
*/
export function createWorldState(): WorldState {
	return {
		now: 0,
		phase: "disconnected",
		revision: 0,
		disposed: false,
		failure: null,
		failureDefinitive: false,
		diagnosticSession: "",
		disconnectMessage: "",
		incidentID: "",
		pingMs: null,
		completedDeparture: 0,
		character: "",
		division: "",
		transport: "",
		endpoint: "",
		resume: undefined,
		edgeRoute: false,
		boundThisTransport: false,
		resumedTransport: false,
		welcomedTransport: false,
		entryAttempt: false,
		heldConstants: "",
		lastError: undefined,
		huntingGuide: undefined,
		inboundSeen: 0,
		retryAt: 0,
		attempt: 0,
		reconnectSince: 0,
		hasWorld: false,
		ready: false
	};
}

/*
================
transition
================
*/
export function transition( state: WorldState, next: Phase ) {
	state.phase = next;
	state.revision++;
}
