/*
===========================================================================

world-inbound.ts - where each inbound frame of a world session goes

The world session's dispatch (world.ts receive): the transport WELCOME
opens the entry, the EnterWorld answer binds the world (inline, or after
its references load: reference-load.ts), world controls and native frames
go to the world core once this transport is bound, and a native restart
or exit answer ends the world (departure.ts). A frame waiting on a
references load stays in the network owner's queue: receive answers false
and the drain stops.

It writes the session facts a frame settles into the session's record
(world-state.ts); the failure and departure that end an attempt are the
session's own (world.ts), reached through the parts it is given.

===========================================================================
*/
import type { NetworkFailure, WireFrame } from "@/engine/contracts/network";
import {
	ENTER_WORLD_RESULT_OPCODE,
	OBJECT_LIST_FINALIZE_OPCODE,
	PREDICTED_MOVE_RESULT_OPCODE,
	REPLAY_SNAPSHOT_OPCODE,
	RESET_CLIENT_ACK_OPCODE,
	RESET_CLIENT_OPCODE,
	RESET_REGION_OPCODE,
	TRANSPORT_CONTROL_MAX_OPCODE,
	TRANSPORT_PONG_OPCODE,
	TRANSPORT_WELCOME_OPCODE
} from "@/engine/contracts/opcodes";
import { WELCOME_RESUMED, WELCOME_RESUMED_OFFSET, WELCOME_TOKEN_OFFSET } from "@/engine/contracts/network";
import { isWorldControl } from "@/engine/foundation/gameplay/commerce-controls";
import type { createAttemptEvidence } from "./attempt-evidence";
import {
	constantsDigestOf,
	diagnosticSessionOf,
	type EnterWorldWrapper,
	parseEnterWorldResult,
	referencedBootstrap,
	withPublishedReferences,
	WRAPPER_INLINE,
	WRAPPER_REFERENCED
} from "./entry-answer";
import { ADMISSION_TIMEOUT_MS, type createEntryDeadline } from "./link-watch";
import type { MintKind } from "./mint-queue";
import type { createReferenceLoad } from "./reference-load";
import { bootstrapFailure, ENTRY_REFUSED_FAILURE, REFERENCE_FAILURE, RESUME_EXPIRED_FAILURE } from "./world-incident";
import { transition, type WorldState } from "./world-state";

// The wait for a referenced answer's references once the load starts.
const REFERENCE_TIMEOUT_MS = 30000;
const HEX_RADIX = 16;

/*
================
InboundParts

The session's record and the owners a frame reaches: the world core and
the departure watch (world.ts children, so named by their shape here),
the network owner's send, the references load, the entry deadline and the
attempt's evidence; the replay recorder's tap; and the session's own request,
failure and departure.
================
*/
export interface InboundParts {
	readonly state: WorldState;
	readonly core: {
		bootstrap( value: unknown, resumed?: boolean, receivedAtMs?: number ): void;
		receive( frame: WireFrame, now: number ): void;
	};
	readonly departure: { receive( frame: WireFrame, now: number ): 1 | 2 | 0 | null; };
	readonly referenceLoad: ReturnType<typeof createReferenceLoad>;
	readonly entryDeadline: ReturnType<typeof createEntryDeadline>;
	readonly attemptEvidence: ReturnType<typeof createAttemptEvidence>;
	readonly replay: {
		recording(): boolean;
		frame( frame: WireFrame ): void;
		begin( payload: Uint8Array, base: string ): void;
	};
	send( frame: WireFrame ): void;
	request( kind: MintKind ): void;
	failed( error: string, frame?: WireFrame, reason?: NetworkFailure ): void;
	departed( departed: 1 | 2 ): void;
}

/*
================
createWorldInbound
================
*/
export function createWorldInbound( parts: InboundParts ) {
	const state = parts.state, core = parts.core, departure = parts.departure;
	const referenceLoad = parts.referenceLoad, entryDeadline = parts.entryDeadline;
	const attemptEvidence = parts.attemptEvidence, replay = parts.replay;

	/*
	================
	noteProgress

	A frame on the socket or a chunk of the reference body proves the link is
	still delivering: the entry deadline slides by its window (link-watch.ts).
	================
	*/
	function noteProgress() {
		entryDeadline.progress( state.now );
	}
	/*
	================
	bindWorld

	Apply a complete bootstrap: the world is bound on this transport, and the
	native synchronization runs on the admission window.
	================
	*/
	function bindWorld( bootstrap: unknown, receivedAtMs: number ) {
		core.bootstrap( bootstrap, state.resumedTransport, receivedAtMs );
		state.heldConstants = constantsDigestOf( bootstrap ) ?? "";
		state.boundThisTransport = true;
		state.hasWorld = true;
		state.ready = false;
		entryDeadline.arm( state.now, ADMISSION_TIMEOUT_MS );
	}
	/*
	================
	receiveEnterWorld
	================
	*/
	function receiveEnterWorld( frame: WireFrame ) {
		if ( state.phase !== "entering-world" ) {
			throw new Error( "Unexpected EnterWorld result" );
		}
		const result = parseEnterWorldResult( frame.payload );
		if ( result.refused ) {
			// The native error code rides to the character screen (S2).
			attemptEvidence.noteNativeError( result.nativeErrorCode );
			parts.failed( `EnterWorld rejected: ${result.nativeErrorCode}`, undefined, ENTRY_REFUSED_FAILURE );
			return false;
		}
		const wrapper = result.wrapper;
		state.diagnosticSession = diagnosticSessionOf( wrapper ) ?? state.diagnosticSession;
		// The answer names the constants digest it travels under (#4421).
		// What this worker held before the answer decides whether a
		// references load can be skipped.
		const previousHeldConstants = state.heldConstants;
		// Until the full bind succeeds, a retry must request all tables.
		// The network can drop while the references file is still loading.
		state.heldConstants = "";
		if ( wrapper.v === WRAPPER_REFERENCED ) {
			receiveReferencedAnswer( wrapper, previousHeldConstants );
			return;
		}
		if ( wrapper.v !== WRAPPER_INLINE ) {
			throw new Error( "Unsupported EnterWorld blob version", { cause: "unsupported_feature" } );
		}
		state.huntingGuide = undefined;
		bindWorld( wrapper.bootstrap, state.now );
	}
	/*
	================
	receiveReferencedAnswer

	A digest-held answer binds on the tables already published (#4421);
	any other loads its references first.
	================
	*/
	function receiveReferencedAnswer( wrapper: EnterWorldWrapper, previousHeldConstants: string ) {
		const bootstrap = referencedBootstrap( wrapper );
		const held = referenceLoad.held( bootstrap, previousHeldConstants );
		if ( held ) {
			state.huntingGuide = held.huntingGuide;
			bindWorld( withPublishedReferences( bootstrap, held.tables, true ), state.now );
			return;
		}
		entryDeadline.arm( state.now, REFERENCE_TIMEOUT_MS );
		referenceLoad.start( {
			bootstrap,
			value: wrapper.references,
			base: state.transport,
			receivedAtMs: state.now,
			progress: noteProgress
		} );
	}
	/*
	================
	takeReferences

	Bind a loaded answer, or fail on a load that failed.
	================
	*/
	function takeReferences() {
		const outcome = referenceLoad.take();
		if ( !outcome ) return;
		if ( outcome.kind === "failed" ) {
			parts.failed( outcome.error, undefined, REFERENCE_FAILURE );
			return;
		}
		try {
			bindWorld( outcome.bootstrap, outcome.receivedAtMs );
			state.huntingGuide = outcome.huntingGuide;
		} catch ( error ) {
			parts.failed( String( error ), undefined, bootstrapFailure( error ) );
		}
	}
	/*
	================
	receive

	One inbound frame, by opcode range. false stops the drain: no later frame
	of the batch reaches an ended session.
	================
	*/
	function receive( frame: WireFrame ) {
		// Keep native brackets in the network owner's bounded FIFO until the
		// matching reference resource has passed integrity and schema ingress.
		// A queued head frame is re-presented on every step, so it must not
		// note progress: reference bytes alone prove the link during a load.
		if ( referenceLoad.busy() ) return false;
		noteProgress();
		// The replay recorder copies each frame once, as it is taken; off, this
		// is the only cost it adds (replay-tap.ts).
		// Table speech is ephemeral. Keep it out of recordings and world snapshots.
		if ( frame.opcode === 0x3fea ) {
			if ( state.phase === "world" && frame.payload.length === 1029 ) {
				globalThis.postMessage( { kind: "table-voice", audio: frame.payload } );
			}
			return true;
		}
		if ( replay.recording() ) replay.frame( frame );
		if ( frame.opcode === TRANSPORT_WELCOME_OPCODE ) return receiveWelcome( frame );
		if ( frame.opcode === ENTER_WORLD_RESULT_OPCODE ) return receiveEnterWorld( frame );
		if ( frame.opcode === PREDICTED_MOVE_RESULT_OPCODE ) return receivePredictedMove( frame );
		if ( isWorldControl( frame.opcode ) ) return receiveWorldControl( frame );
		if ( frame.opcode <= TRANSPORT_CONTROL_MAX_OPCODE ) return receiveTransportControl( frame );
		return receiveNative( frame );
	}
	/*
	================
	receiveWelcome

	The network owner has already checked the exact v2 WELCOME layout.
	================
	*/
	function receiveWelcome( frame: WireFrame ) {
		const resumed = frame.payload[WELCOME_RESUMED_OFFSET] === WELCOME_RESUMED;
		if ( state.hasWorld && !resumed ) {
			// The server's resume grace ended before this client came back.
			parts.failed( "Server could not resume the previous world session", undefined, RESUME_EXPIRED_FAILURE );
			return false;
		}
		state.resumedTransport = resumed && state.hasWorld;
		state.welcomedTransport = true;
		state.resume = frame.payload.slice( WELCOME_TOKEN_OFFSET );
		transition( state, "entering-world" );
		parts.request( "enterworld" );
		return undefined;
	}
	/*
	================
	receivePredictedMove
	================
	*/
	function receivePredictedMove( frame: WireFrame ) {
		if ( state.boundThisTransport ) core.receive( frame, state.now );
	}
	/*
	================
	receiveWorldControl

	A resumed transport replays the frames the old one lost, which can precede
	its EnterWorld result (a purchase's item reference delta). Native packets
	are admitted there too; the world they apply to is the one the resume
	keeps.
	================
	*/
	function receiveWorldControl( frame: WireFrame ) {
		if ( !state.boundThisTransport && !state.resumedTransport ) {
			throw Error( "World control packet before EnterWorld" );
		}
		core.receive( frame, state.now );
	}
	/*
	================
	receiveTransportControl
	================
	*/
	function receiveTransportControl( frame: WireFrame ) {
		if ( frame.opcode === TRANSPORT_PONG_OPCODE ) return;
		if ( frame.opcode === REPLAY_SNAPSHOT_OPCODE ) return replay.begin( frame.payload, state.transport );
		throw new Error( `Unsupported transport control ${frame.opcode}`, { cause: "unsupported_feature" } );
	}
	/*
	================
	receiveNative
	================
	*/
	function receiveNative( frame: WireFrame ) {
		if ( !state.boundThisTransport && !state.resumedTransport ) {
			throw new Error( `Native packet 0x${frame.opcode.toString( HEX_RADIX )} before EnterWorld` );
		}
		const departed = departure.receive( frame, state.now );
		if ( departed !== null ) {
			if ( departed ) parts.departed( departed );
			return;
		}
		core.receive( frame, state.now );
		// The complete object bracket ends network admission. Presentation
		// can take longer (cold assets, a background tab, or a slow GPU). Its
		// acknowledgement still gates world commands, but must not reconnect
		// a healthy socket and enqueue another complete bootstrap.
		if ( frame.opcode === OBJECT_LIST_FINALIZE_OPCODE && state.boundThisTransport ) entryDeadline.clear();
		if ( frame.opcode === RESET_CLIENT_OPCODE ) {
			parts.send( { opcode: RESET_CLIENT_ACK_OPCODE, payload: new Uint8Array() } );
		}
		if ( frame.opcode === RESET_CLIENT_OPCODE || frame.opcode === RESET_REGION_OPCODE ) {
			state.ready = false;
			transition( state, "entering-world" );
			entryDeadline.arm( state.now, ADMISSION_TIMEOUT_MS );
		}
	}

	return { receive, takeReferences, noteProgress };
}
