/*
===========================================================================

world.ts - transport admission, reconnect and departure for one world session

The session owner: its phase and attempt, the order a step runs in, and
the failures that end an attempt. The rules and lifecycles it drives live
beside it:

- world-state.ts: the session's record, which this file owns.
- world-inbound.ts: where each inbound frame goes.
- mint-queue.ts: the outstanding admission mint.
- reference-load.ts: the references load a version 2 answer needs.
- entry-answer.ts: the EnterWorld result and its wrapper (#4421).
- link-watch.ts: the stall deadline over tickets, references and native
  synchronization (#1010), and the transport stall watch (#1418).
- retry-policy.ts: which failures retry and how soon.
- attempt-evidence.ts: what a failed attempt received (#2311).
- world-incident.ts: failure reasons and incident reports.
- world-endpoint.ts: the transport base and socket URL.

The presentation acknowledgement is a separate barrier: it gates commands,
never retries a successfully received world. A transient failure before the
world binds retries the admission inside the same grace a bound session
resumes in; only an exhausted grace rejects the entry.

===========================================================================
*/
import { reportProof } from "../report-proof";
import { encodePresence, PRESENCE_CONTROL, type PresenceReport } from "@/engine/foundation/gameplay/presence";
import type { CastMotionReport } from "@/engine/foundation/gameplay/cast-motion-end";
import { createNetwork, outOfMemoryFailure } from "@/engine/runtime/simulation/worker/network/network";
import { createWorldCore } from "./core";
import { createDeparture } from "./departure";
import { createAttemptEvidence } from "./attempt-evidence";
import { ADMISSION_TIMEOUT_MS, createEntryDeadline, createStallWatch } from "./link-watch";
import { type Completion, createMintQueue, type Mint, type MintKind } from "./mint-queue";
import { createReferenceLoad, type LoadWorldReferences } from "./reference-load";
import { isDefinitiveRefusal, retryDelay, shouldRetry, WORLD_TIMEOUT_ERROR } from "./retry-policy";
import { worldEndpoints } from "./world-endpoint";
import { createReplayTap } from "./replay-tap";
import { createWorldInbound } from "./world-inbound";
import { createWorldState, transition } from "./world-state";
import {
	createDegradationLedger,
	degradedIncident,
	failureIncident,
	GENERIC_FAILURE_MESSAGE,
	idleStepFailure,
	inboundAge,
	type IncidentScene,
	newIncidentId,
	STALL_FAILURE,
	stepFailure
} from "./world-incident";
import type { GameplayCommand } from "@/engine/contracts/gameplay";
import type { ClientIncident, NetworkFailure, WireFrame } from "@/engine/contracts/network";
import { GAME_READY_OPCODE, REPLAY_SNAPSHOT_REQUEST_OPCODE } from "@/engine/contracts/opcodes";

// The wait for the EnterWorld answer once the entry is presented. The
// answer is one multi-megabyte record: on the WebTransport path its
// chunks prove the link as they land, but on the socket a WebSocket
// message is atomic - no byte of the record is visible until it lands
// whole, and the server's loading pings queue behind it on the same
// ordered stream. A slow socket therefore shows total silence for the
// whole download, and the ten-second admission window tore healthy
// answers down mid-flight (#2867). The wait runs to the client's own
// silence bound instead: the transport no longer detaches a session
// that is loading its scene at its 60 s idle timeout (#4139), so a
// longer wait would buy something the server keeps - but a full
// window without one inbound byte is a dead link, not a slow one,
// and this wait is where it fails.
const ENTER_WORLD_ANSWER_TIMEOUT_MS = 60000;
const MAX_CHARACTER_NAME_LENGTH = 64;
// A Record press outside a ready world (replay-tap.ts).
const REPLAY_NOT_IN_WORLD = "Enter the world before recording a replay";
// The stall watch names this lane when the core names none.
const DEFAULT_STALL_LANE = "request";

/*
================
reentryKeepsChat

Whether an entry keeps the chat log of the entry before it (#3435): only
the same character on the same shard. Names are unique within a shard, not
across shards, and an entry that never reached the world leaves its log in
place for a later forgetting disconnect that skips its clear (hasWorld is
still false), so the name alone would hand that log to another account.
================
*/
export function reentryKeepsChat( previous: { character: string; division: string; }, name: string, shard: string ) {
	return previous.character === name && previous.division === shard;
}

/*
================
createWorldSession
================
*/
export function createWorldSession(
	mint: Mint,
	loadWorldReferences: LoadWorldReferences,
	reportIncident: ( incident: ClientIncident ) => void
) {
	const state = createWorldState();
	const mints = createMintQueue( mint );
	const referenceLoad = createReferenceLoad( loadWorldReferences );
	const degradations = createDegradationLedger();
	const attemptEvidence = createAttemptEvidence();
	const entryDeadline = createEntryDeadline();
	const stallWatch = createStallWatch();
	const network = createNetwork( onNetworkFailure );
	const core = createWorldCore( network.send );
	const departure = createDeparture( network.send, core.notice );
	const replay = createReplayTap();
	const inbound = createWorldInbound( {
		state,
		core,
		departure,
		referenceLoad,
		entryDeadline,
		attemptEvidence,
		replay,
		send: frame => network.send( frame ),
		request: kind => request( kind ),
		failed: ( error, frame, reason ) => onNetworkFailure( error, frame, reason ),
		departed: departed => completeDeparture( departed )
	} );

	/*
	================
	incidentScene
	================
	*/
	function incidentScene(): IncidentScene {
		return {
			session: state.diagnosticSession || undefined,
			phase: state.phase,
			character: state.character,
			region: core.region(),
			journal: network.recentJournal()
		};
	}
	/*
	================
	reportDegradations

	The owners' skipped cosmetic steps as non-fatal "degraded" reports, each
	code once per diagnostic session (createDegradationLedger).
	================
	*/
	function reportDegradations() {
		for ( const degradation of core.takeDegradations() ) {
			if ( !degradations.admit( state.diagnosticSession, degradation.code ) ) continue;
			reportIncident( degradedIncident( degradation, incidentScene() ) );
		}
	}
	/*
	================
	onNetworkFailure
	================
	*/
	function onNetworkFailure( error: string, frame?: WireFrame, reason?: NetworkFailure ) {
		state.failure = error;
		attemptEvidence.noteReason( reason );
		state.disconnectMessage = reason?.message ?? GENERIC_FAILURE_MESSAGE;
		if ( reason?.category === "expected" ) {
			state.incidentID = "";
			return;
		}
		state.incidentID = newIncidentId();
		reportIncident( failureIncident( {
			id: state.incidentID,
			error,
			frame,
			reason,
			transportSession: network.transportSessionId(),
			scene: incidentScene()
		} ) );
	}
	/*
	================
	stepStall

	A request has waited with nothing at all arriving since it left: the link
	stalled. Resume now (the lost-answer path), naming the link and the lane
	that waited: one lane stuck while the world streams is not a silent link,
	and the incident must say which lane it was (#2148).
	================
	*/
	function stepStall() {
		const since = core.outstandingSince();
		const lane = core.outstandingLane() ?? DEFAULT_STALL_LANE;
		// Always stepped: an answered request resets the watch.
		const stalled = stallWatch.step( state.now, since, network.receivedAt() );
		if ( !stalled || since === undefined ) return;
		onNetworkFailure(
			`Transport stalled: the ${lane} lane waited ${Math.round( state.now - since )} ms with no frame arriving; ${
				inboundAge( network.receivedAt() )
			}`,
			undefined,
			STALL_FAILURE
		);
	}
	// Cancelling transport work does not revoke the admitted world snapshot.
	// Only logout/fresh admission may clear equipment, identity and HUD data.
	/*
	================
	cancel
	================
	*/
	function cancel() {
		replay.end();
		mints.cancel();
		referenceLoad.cancel();
		network.disconnect();
	}
	/*
	================
	request
	================
	*/
	function request( kind: MintKind ) {
		entryDeadline.arm( state.now, ADMISSION_TIMEOUT_MS );
		mints.request( kind, state.character );
	}
	/*
	================
	connect
	================
	*/
	function connect() {
		cancel();
		state.boundThisTransport = false;
		state.resumedTransport = false;
		state.welcomedTransport = false;
		state.failure = null;
		state.failureDefinitive = false;
		state.disconnectMessage = "";
		state.incidentID = "";
		state.lastError = undefined;
		// Every attempt - fresh entry, resume, retry - passes through
		// here, so this baseline is the attempt's alone (#2311 item 4).
		attemptEvidence.begin( network.receivedBytes(), network.received() );
		transition( state, state.hasWorld ? "reconnecting" : "connecting" );
		request( "transport" );
	}
	/*
	================
	takeCompletion

	Consume a finished mint: a refusal becomes the failure; a token opens the
	transport or presents the entry.
	================
	*/
	function takeCompletion() {
		const result = mints.take();
		if ( !result ) return;
		if ( result.error ) {
			state.failure = result.error;
			state.failureDefinitive = isDefinitiveRefusal( result.code );
			attemptEvidence.noteRefusal( result.code );
			return;
		}
		try {
			openGrant( result );
		} catch ( error ) {
			state.failure = String( error );
		}
	}
	/*
	================
	openGrant
	================
	*/
	function openGrant( result: Completion ) {
		if ( result.kind === "transport" ) {
			network.connect( state.endpoint, result.token!, state.resume, state.edgeRoute );
			entryDeadline.arm( state.now, ADMISSION_TIMEOUT_MS );
			return;
		}
		network.enterWorld( state.division, state.character, result.token!, state.heldConstants );
		// The answer's flight is invisible on the socket
		// (ENTER_WORLD_ANSWER_TIMEOUT_MS): it gets the server's idle bound,
		// not the admission window.
		entryDeadline.arm( state.now, ENTER_WORLD_ANSWER_TIMEOUT_MS );
	}
	/*
	================
	completeDeparture

	The server confirmed a restart or exit: the world ends here.
	================
	*/
	function completeDeparture( departed: 1 | 2 ) {
		state.completedDeparture = departed;
		cancel();
		core.clear();
		state.hasWorld = false;
		state.ready = false;
		state.resume = undefined;
		entryDeadline.clear();
		state.retryAt = 0;
		state.failure = null;
		state.failureDefinitive = false;
		transition( state, "disconnected" );
	}
	/*
	================
	noteActivity

	Transport liveness is progress too. A loading scene is silent by design
	(the server is building its entry), so the server pings it on the
	keepalive's loading cadence and the network owner answers without
	surfacing a frame: the only sign here is the inbound count moving. A wire
	that still answers is not stalled, and its pings slide the window - up to
	the arm's ceiling, past which the entry is wedged, not slow, and fails the
	attempt (#1417, #1471). The bytes count too: the EnterWorld answer is one
	~1 MB record (0x0007) that yields no frame until its last byte lands, so a
	link still streaming it must slide the window exactly as a finished frame
	does (#2311).
	================
	*/
	function noteActivity() {
		const activity = network.received() + network.receivedBytes();
		if ( activity === state.inboundSeen ) return;
		state.inboundSeen = activity;
		inbound.noteProgress();
	}
	/*
	================
	notePing
	================
	*/
	function notePing() {
		const nextPing = !state.failure && state.phase === "world" ? network.pingMs() : null;
		if ( nextPing === state.pingMs ) return;
		state.pingMs = nextPing;
		state.revision++;
	}
	/*
	================
	stepLive
	================
	*/
	function stepLive() {
		try {
			departure.step( state.now );
			core.step( state.now, true, network.sent() );
		} catch ( error ) {
			const failed = stepFailure( error, inboundAge( network.receivedAt() ), outOfMemoryFailure( error ) );
			onNetworkFailure( failed.message, undefined, failed.reason );
		}
	}
	/*
	================
	stepIdle
	================
	*/
	function stepIdle() {
		try {
			core.step( state.now, false );
		} catch ( error ) {
			if ( !state.failure ) {
				onNetworkFailure( String( error ), undefined, idleStepFailure( error, outOfMemoryFailure( error ) ) );
			}
		}
	}
	/*
	================
	settleEntry

	The bound world finished its native synchronization.
	================
	*/
	function settleEntry() {
		transition( state, "world" );
		state.entryAttempt = false;
		entryDeadline.clear();
		state.attempt = 0;
		attemptEvidence.settle();
	}
	/*
	================
	settleFailure

	File the failed attempt's evidence, then retry (retry-policy.ts) or end
	at character select.
	================
	*/
	function settleFailure( error: string ) {
		attemptEvidence.file( state.phase, network.receivedBytes(), network.received() );
		cancel();
		entryDeadline.clear();
		const retry = shouldRetry( {
			error,
			closeCode: attemptEvidence.closeCode(),
			definitive: state.failureDefinitive,
			hasWorld: state.hasWorld,
			resumable: state.resume !== undefined,
			entryAttempt: state.entryAttempt,
			welcomed: state.welcomedTransport,
			attempt: state.attempt,
			now: state.now,
			reconnectSince: state.reconnectSince
		} );
		if ( retry ) {
			scheduleRetry();
		} else {
			state.retryAt = 0;
			state.entryAttempt = false;
			transition( state, "disconnected" );
		}
		state.failure = null;
		state.failureDefinitive = false;
		state.lastError = error;
	}
	/*
	================
	scheduleRetry
	================
	*/
	function scheduleRetry() {
		if ( state.attempt === 0 ) state.reconnectSince = state.now;
		state.retryAt = state.now + retryDelay( state.attempt );
		state.attempt++;
		transition( state, "reconnecting" );
	}

	let reportSequence = 0;
	return {
		reportProof( token: string ) {
			const session = network.transportSessionId();
			if ( !state.hasWorld || !state.resume || !session ) return undefined;
			return reportProof( state.resume, session, ++reportSequence, token ).catch( () => undefined );
		},
		/*
		================
		enter
		================
		*/
		enter( name: string, shard: string, base: string, viaEdgeRoute = false ) {
			if ( state.disposed || !name || name.length > MAX_CHARACTER_NAME_LENGTH ) {
				throw new Error( "Invalid character selection" );
			}
			cancel();
			departure.reset();
			state.completedDeparture = 0;
			// Only the same character entering the same shard again keeps the
			// log it was away from (#3435). character and division still name
			// the previous entry here; they are replaced below.
			core.clear( reentryKeepsChat( { character: state.character, division: state.division }, name, shard ) );
			// A fresh entry takes its constants from the answer (#4421);
			// only re-entries inside this world build state the digest.
			state.heldConstants = "";
			referenceLoad.forget();
			state.hasWorld = false;
			state.resume = undefined;
			state.entryAttempt = true;
			state.attempt = 0;
			state.ready = false;
			state.character = name;
			state.division = shard;
			state.edgeRoute = viaEdgeRoute;
			({ transport: state.transport, endpoint: state.endpoint } = worldEndpoints( base ));
			connect();
		},
		chatBlocks: core.chatBlocks,
		chatHistory: core.chatHistory,
		/*
		================
		depart
		================
		*/
		depart( type: 1 | 2 ) {
			if ( state.phase !== "world" || !state.ready ) throw Error( "World gameplay is not ready" );
			departure.request( type );
		},
		/*
		================
		takeDeparture
		================
		*/
		takeDeparture() {
			const value = state.completedDeparture;
			state.completedDeparture = 0;
			return value;
		},
		options: core.options,
		/*
		================
		experimental
		================
		*/
		experimental( value: import("@/engine/foundation/ui/experimental-options").ExperimentalGameplay ) {
			network.webTransport( value.webTransport );
			core.experimental( value );
		},
		/*
		================
		command
		================
		*/
		command( command: GameplayCommand, at = state.now, inputSeq?: number ) {
			// Record the input as taken before any gate below can drop it
			// (#1441a): a click refused while loading or reconnecting is still
			// an input the main thread must not replay.
			if ( inputSeq !== undefined ) core.noteInput( inputSeq );
			if ( state.phase !== "world" || (!state.ready && command.kind !== "navigation") ) {
				throw new Error( "World gameplay is not ready" );
			}
			// The countdown belongs to this session; a ground click cancels it
			// (CGInterface_MoveToWorldPoint sends 0x731F while +0x39C is set).
			const admitted = command.kind === "ground-move" && departure.pending() ?
				{ ...command, departing: true } :
				command;
			// Commands arrive between fixed steps. Reusing the previous tick
			// starts a turn behind the pose already drawn on the frame clock.
			state.now = Math.max( state.now, at );
			core.command( admitted, state.now );
		},
		/*
		================
		ready
		================
		*/
		ready( travelRevision = core.readyRevision() ) {
			if ( travelRevision !== core.readyRevision() ) return;
			if ( state.phase !== "world" ) {
				throw new Error( "World is not bound" );
			}
			if ( state.ready ) return;
			network.send( { opcode: GAME_READY_OPCODE, payload: new Uint8Array() } );
			state.ready = true;
			core.travelReady( state.now );
		},
		/*
		================
		reconnect
		================
		*/
		reconnect() {
			if ( state.disposed || !state.hasWorld || !state.resume ) {
				throw new Error( "No resumable world" );
			}
			state.attempt = 0;
			state.retryAt = 0;
			connect();
		},
		/*
		================
		disconnect

		A forgetting disconnect (a fresh sign-in, session reset) retires the
		whole world, but the conversation is the next entry's to judge: it
		keeps the log only for the same character on the same shard (#3435),
		and a sign-in after a lost session re-enters that character through
		roster restore, so clearing here would empty the chat before the
		re-entry could keep it (#4513).
		================
		*/
		disconnect( forget = false ) {
			cancel();
			departure.reset();
			state.completedDeparture = 0;
			state.entryAttempt = false;
			if ( forget ) {
				state.diagnosticSession = "";
				state.disconnectMessage = "";
				state.incidentID = "";
				if ( state.hasWorld ) core.clear( true );
				state.hasWorld = false;
				state.resume = undefined;
			}
			entryDeadline.clear();
			state.retryAt = 0;
			state.failure = null;
			state.failureDefinitive = false;
			transition( state, "disconnected" );
		},
		/*
		================
		step

		One fixed step, in order: a due retry, a finished mint, a loaded
		answer, the inbound drain, liveness, the world itself (live only once
		the scene is ready), then the deadline and the failure it may leave.
		================
		*/
		step( time: number ) {
			// A command may already have advanced this clock while an overdue
			// fixed tick was queued. Catch-up must never rewind that command.
			state.now = Math.max( state.now, time );
			if ( state.disposed ) return;
			if ( state.retryAt && state.now >= state.retryAt ) {
				state.retryAt = 0;
				connect();
			}
			takeCompletion();
			inbound.takeReferences();
			if ( !state.failure ) network.drain( inbound.receive );
			replay.step();
			noteActivity();
			notePing();
			// The world advances only once the scene is ready (0x3012 sent). On
			// the loading screen the native loop is frozen, so nothing automatic
			// (an auto-potion, a skill queue, a pet order) can send a request
			// the server, still loading the scene, would discard unanswered.
			const live = state.phase === "world" && state.ready && !state.failure;
			if ( live ) stepStall();
			if ( live && !state.failure ) stepLive();
			reportDegradations();
			if ( !live || state.failure ) stepIdle();
			if ( state.phase === "entering-world" && state.boundThisTransport && core.synchronized() ) settleEntry();
			if ( entryDeadline.expired( state.now ) ) state.failure = WORLD_TIMEOUT_ERROR;
			if ( state.failure ) settleFailure( state.failure );
		},
		/*
		================
		takeNetJournal

		The network owner's frame journal since the last take (network.ts).
		================
		*/
		takeNetJournal() {
			return network.takeJournal();
		},
		/*
		================
		record

		A Record press (port-only, custom, #6049): asks the server for its
		replay snapshot, which starts the recording (replay-tap.ts). Only a
		ready world can be recorded.
		================
		*/
		record() {
			if ( state.phase !== "world" || !state.ready ) return replay.refuse( REPLAY_NOT_IN_WORLD );
			if ( replay.request( state.character ) ) {
				network.send( { opcode: REPLAY_SNAPSHOT_REQUEST_OPCODE, payload: new Uint8Array() } );
			}
		},
		stopRecording: () => replay.stop(),
		/*
		================
		presence

		The page's minute presence report (port-only, custom): sent only
		from a ready world; one before or between worlds is dropped.
		================
		*/
		presence( report: PresenceReport ) {
			if ( state.phase !== "world" || !state.ready ) return;
			network.send( { opcode: PRESENCE_CONTROL, payload: encodePresence( report ) } );
		},
		/*
		================
		motion

		The presentation's clip facts about server casts (cast-motion-end.ts);
		one before or between worlds is dropped.
		================
		*/
		motion( reports: readonly CastMotionReport[] ) {
			if ( state.phase !== "world" || !state.ready ) return;
			core.command( { kind: "cast-motion", reports }, state.now );
		},
		takeReplay: () => replay.take(),
		/*
		================
		status
		================
		*/
		status() {
			return {
				phase: state.phase,
				ready: state.ready,
				admitted: state.hasWorld,
				revision: state.revision,
				error: state.lastError,
				entryFailure: attemptEvidence.evidence(),
				transportSessionId: network.transportSessionId(),
				disconnectMessage: state.disconnectMessage,
				incidentID: state.incidentID,
				character: state.character,
				entities: core.count(),
				pingMs: state.pingMs,
				huntingGuide: state.hasWorld ? state.huntingGuide : undefined,
				attempt: state.attempt
			};
		},
		/*
		================
		take
		================
		*/
		take: () => core.take(),
		/*
		================
		ack
		================
		*/
		ack: ( sequence: number ) => core.ack( sequence ),
		/*
		================
		dispose
		================
		*/
		dispose() {
			if ( state.disposed ) return;
			state.disposed = true;
			cancel();
			network.dispose();
			core.dispose();
		}
	};
}
