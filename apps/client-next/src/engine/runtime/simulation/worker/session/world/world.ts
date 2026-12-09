/*
===========================================================================

world.ts - transport admission, reconnect and departure for one world session

The session owner: its phase and attempt, the order a step runs in, and
where each inbound frame goes. The rules and lifecycles it drives live
beside it:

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
import { isWorldControl } from "@/engine/foundation/gameplay/commerce-controls";
import { createNetwork, outOfMemoryFailure } from "@/engine/runtime/simulation/worker/network/network";
import { createWorldCore } from "./core";
import { createDeparture } from "./departure";
import { createAttemptEvidence } from "./attempt-evidence";
import { createEntryDeadline, createStallWatch } from "./link-watch";
import { type Completion, createMintQueue, type Mint, type MintKind } from "./mint-queue";
import { createReferenceLoad, type LoadWorldReferences } from "./reference-load";
import { isDefinitiveRefusal, retryDelay, shouldRetry, WORLD_TIMEOUT_ERROR } from "./retry-policy";
import { worldEndpoints } from "./world-endpoint";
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
import {
	bootstrapFailure,
	createDegradationLedger,
	degradedIncident,
	ENTRY_REFUSED_FAILURE,
	failureIncident,
	GENERIC_FAILURE_MESSAGE,
	idleStepFailure,
	inboundAge,
	type IncidentScene,
	newIncidentId,
	REFERENCE_FAILURE,
	RESUME_EXPIRED_FAILURE,
	STALL_FAILURE,
	stepFailure
} from "./world-incident";
import type { GameplayCommand } from "@/engine/contracts/gameplay";
import type { HuntingGuideSource } from "@/engine/contracts/hunting-guide";
import {
	type ClientIncident,
	type NetworkFailure,
	type WireFrame,
	WELCOME_RESUMED,
	WELCOME_RESUMED_OFFSET,
	WELCOME_TOKEN_OFFSET
} from "@/engine/contracts/network";
import {
	ENTER_WORLD_RESULT_OPCODE,
	GAME_READY_OPCODE,
	OBJECT_LIST_FINALIZE_OPCODE,
	PREDICTED_MOVE_RESULT_OPCODE,
	RESET_CLIENT_ACK_OPCODE,
	RESET_CLIENT_OPCODE,
	RESET_REGION_OPCODE,
	TRANSPORT_CONTROL_MAX_OPCODE,
	TRANSPORT_PONG_OPCODE,
	TRANSPORT_WELCOME_OPCODE
} from "@/engine/contracts/opcodes";
const ADMISSION_TIMEOUT_MS = 10000;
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
const REFERENCE_TIMEOUT_MS = 30000;
const MAX_CHARACTER_NAME_LENGTH = 64;
const HEX_RADIX = 16;
// The stall watch names this lane when the core names none.
const DEFAULT_STALL_LANE = "request";

/*
================
Phase
================
*/
type Phase = "disconnected" | "connecting" | "entering-world" | "world" | "reconnecting";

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
	let failure: string | null = null, disposed = false;
	// True while failure is a refusal no retry can change: the retry rule
	// never retries it.
	let failureDefinitive = false;
	let diagnosticSession = "", disconnectMessage = "", incidentID = "";
	const mints = createMintQueue( mint );
	const referenceLoad = createReferenceLoad( loadWorldReferences );
	const degradations = createDegradationLedger();
	const attemptEvidence = createAttemptEvidence();
	const entryDeadline = createEntryDeadline();
	const stallWatch = createStallWatch();
	const network = createNetwork( onNetworkFailure );
	let pingMs: number | null = null;
	const core = createWorldCore( network.send );
	const departure = createDeparture( network.send, core.notice );
	let completedDeparture: 1 | 2 | 0 = 0;
	let phase: Phase = "disconnected";
	let character = "", division = "", transport = "", endpoint = "", resume: Uint8Array | undefined;
	// The advertised transport was an edge route (session.ts): no WebTransport.
	let edgeRoute = false;
	let boundThisTransport = false, resumedTransport = false, entryAttempt = false;
	// The session-constants digest the current world build holds (#4421):
	// stated on the next EnterWorld so the answer can omit the constant
	// sections. Cleared when a fresh character entry begins.
	let heldConstants = "";
	let lastError: string | undefined;
	let huntingGuide: HuntingGuideSource | undefined;
	let now = 0, inboundSeen = 0, retryAt = 0, attempt = 0, reconnectSince = 0;
	let hasWorld = false, ready = false, revision = 0;

	/*
	================
	incidentScene
	================
	*/
	function incidentScene(): IncidentScene {
		return {
			session: diagnosticSession || undefined,
			phase,
			character,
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
			if ( !degradations.admit( diagnosticSession, degradation.code ) ) continue;
			reportIncident( degradedIncident( degradation, incidentScene() ) );
		}
	}
	/*
	================
	onNetworkFailure
	================
	*/
	function onNetworkFailure( error: string, frame?: WireFrame, reason?: NetworkFailure ) {
		failure = error;
		attemptEvidence.noteReason( reason );
		disconnectMessage = reason?.message ?? GENERIC_FAILURE_MESSAGE;
		if ( reason?.category === "expected" ) {
			incidentID = "";
			return;
		}
		incidentID = newIncidentId();
		reportIncident( failureIncident( {
			id: incidentID,
			error,
			frame,
			reason,
			transportSession: network.transportSessionId(),
			scene: incidentScene()
		} ) );
	}
	/*
	================
	transition
	================
	*/
	function transition( next: Phase ) {
		phase = next;
		revision++;
	}
	/*
	================
	noteProgress

	A frame on the socket or a chunk of the reference body proves the link is
	still delivering: the entry deadline slides by its window (link-watch.ts).
	================
	*/
	function noteProgress() {
		entryDeadline.progress( now );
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
		const stalled = stallWatch.step( now, since, network.receivedAt() );
		if ( !stalled || since === undefined ) return;
		onNetworkFailure(
			`Transport stalled: the ${lane} lane waited ${Math.round( now - since )} ms with no frame arriving; ${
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
		entryDeadline.arm( now, ADMISSION_TIMEOUT_MS );
		mints.request( kind, character );
	}
	/*
	================
	connect
	================
	*/
	function connect() {
		cancel();
		boundThisTransport = false;
		resumedTransport = false;
		failure = null;
		failureDefinitive = false;
		disconnectMessage = "";
		incidentID = "";
		lastError = undefined;
		// Every attempt - fresh entry, resume, retry - passes through
		// here, so this baseline is the attempt's alone (#2311 item 4).
		attemptEvidence.begin( network.receivedBytes(), network.received() );
		transition( hasWorld ? "reconnecting" : "connecting" );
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
			failure = result.error;
			failureDefinitive = isDefinitiveRefusal( result.code );
			attemptEvidence.noteRefusal( result.code );
			return;
		}
		try {
			openGrant( result );
		} catch ( error ) {
			failure = String( error );
		}
	}
	/*
	================
	openGrant
	================
	*/
	function openGrant( result: Completion ) {
		if ( result.kind === "transport" ) {
			network.connect( endpoint, result.token!, resume, edgeRoute );
			entryDeadline.arm( now, ADMISSION_TIMEOUT_MS );
			return;
		}
		network.enterWorld( division, character, result.token!, heldConstants );
		// The answer's flight is invisible on the socket
		// (ENTER_WORLD_ANSWER_TIMEOUT_MS): it gets the server's idle bound,
		// not the admission window.
		entryDeadline.arm( now, ENTER_WORLD_ANSWER_TIMEOUT_MS );
	}
	/*
	================
	bindWorld

	Apply a complete bootstrap: the world is bound on this transport, and the
	native synchronization runs on the admission window.
	================
	*/
	function bindWorld( bootstrap: unknown, receivedAtMs: number ) {
		core.bootstrap( bootstrap, resumedTransport, receivedAtMs );
		boundThisTransport = true;
		hasWorld = true;
		ready = false;
		entryDeadline.arm( now, ADMISSION_TIMEOUT_MS );
	}
	/*
	================
	receiveEnterWorld
	================
	*/
	function receiveEnterWorld( frame: WireFrame ) {
		if ( phase !== "entering-world" ) {
			throw new Error( "Unexpected EnterWorld result" );
		}
		const result = parseEnterWorldResult( frame.payload );
		if ( result.refused ) {
			// The native error code rides to the character screen (S2).
			attemptEvidence.noteNativeError( result.nativeErrorCode );
			onNetworkFailure( `EnterWorld rejected: ${result.nativeErrorCode}`, undefined, ENTRY_REFUSED_FAILURE );
			return false;
		}
		const wrapper = result.wrapper;
		diagnosticSession = diagnosticSessionOf( wrapper ) ?? diagnosticSession;
		// The answer names the constants digest it travels under (#4421).
		// What this worker held before the answer decides whether a
		// references load can be skipped.
		const previousHeldConstants = heldConstants;
		heldConstants = constantsDigestOf( wrapper ) ?? heldConstants;
		if ( wrapper.v === WRAPPER_REFERENCED ) {
			receiveReferencedAnswer( wrapper, previousHeldConstants );
			return;
		}
		if ( wrapper.v !== WRAPPER_INLINE ) {
			throw new Error( "Unsupported EnterWorld blob version", { cause: "unsupported_feature" } );
		}
		huntingGuide = undefined;
		bindWorld( wrapper.bootstrap, now );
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
			huntingGuide = held.huntingGuide;
			bindWorld( withPublishedReferences( bootstrap, held.tables, true ), now );
			return;
		}
		entryDeadline.arm( now, REFERENCE_TIMEOUT_MS );
		referenceLoad.start( {
			bootstrap,
			value: wrapper.references,
			base: transport,
			receivedAtMs: now,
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
			onNetworkFailure( outcome.error, undefined, REFERENCE_FAILURE );
			return;
		}
		try {
			bindWorld( outcome.bootstrap, outcome.receivedAtMs );
			huntingGuide = outcome.huntingGuide;
		} catch ( error ) {
			onNetworkFailure( String( error ), undefined, bootstrapFailure( error ) );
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
		if ( hasWorld && !resumed ) {
			// The server's resume grace ended before this client came back.
			onNetworkFailure( "Server could not resume the previous world session", undefined, RESUME_EXPIRED_FAILURE );
			return false;
		}
		resumedTransport = resumed && hasWorld;
		resume = frame.payload.slice( WELCOME_TOKEN_OFFSET );
		transition( "entering-world" );
		request( "enterworld" );
		return undefined;
	}
	/*
	================
	receivePredictedMove
	================
	*/
	function receivePredictedMove( frame: WireFrame ) {
		if ( boundThisTransport ) core.receive( frame, now );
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
		if ( !boundThisTransport && !resumedTransport ) throw Error( "World control packet before EnterWorld" );
		core.receive( frame, now );
	}
	/*
	================
	receiveTransportControl
	================
	*/
	function receiveTransportControl( frame: WireFrame ) {
		if ( frame.opcode === TRANSPORT_PONG_OPCODE ) return;
		throw new Error( `Unsupported transport control ${frame.opcode}`, { cause: "unsupported_feature" } );
	}
	/*
	================
	receiveNative
	================
	*/
	function receiveNative( frame: WireFrame ) {
		if ( !boundThisTransport && !resumedTransport ) {
			throw new Error( `Native packet 0x${frame.opcode.toString( HEX_RADIX )} before EnterWorld` );
		}
		const departed = departure.receive( frame, now );
		if ( departed !== null ) {
			if ( departed ) completeDeparture( departed );
			return;
		}
		core.receive( frame, now );
		// The complete object bracket ends network admission. Presentation
		// can take longer (cold assets, a background tab, or a slow GPU). Its
		// acknowledgement still gates world commands, but must not reconnect
		// a healthy socket and enqueue another complete bootstrap.
		if ( frame.opcode === OBJECT_LIST_FINALIZE_OPCODE && boundThisTransport ) entryDeadline.clear();
		if ( frame.opcode === RESET_CLIENT_OPCODE ) {
			network.send( { opcode: RESET_CLIENT_ACK_OPCODE, payload: new Uint8Array() } );
		}
		if ( frame.opcode === RESET_CLIENT_OPCODE || frame.opcode === RESET_REGION_OPCODE ) {
			ready = false;
			transition( "entering-world" );
			entryDeadline.arm( now, ADMISSION_TIMEOUT_MS );
		}
	}
	/*
	================
	completeDeparture

	The server confirmed a restart or exit: the world ends here.
	================
	*/
	function completeDeparture( departed: 1 | 2 ) {
		completedDeparture = departed;
		cancel();
		core.clear();
		hasWorld = false;
		ready = false;
		resume = undefined;
		entryDeadline.clear();
		retryAt = 0;
		failure = null;
		failureDefinitive = false;
		transition( "disconnected" );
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
		if ( activity === inboundSeen ) return;
		inboundSeen = activity;
		noteProgress();
	}
	/*
	================
	notePing
	================
	*/
	function notePing() {
		const nextPing = !failure && phase === "world" ? network.pingMs() : null;
		if ( nextPing === pingMs ) return;
		pingMs = nextPing;
		revision++;
	}
	/*
	================
	stepLive
	================
	*/
	function stepLive() {
		try {
			departure.step( now );
			core.step( now );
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
			core.step( now, false );
		} catch ( error ) {
			if ( !failure ) {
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
		transition( "world" );
		entryAttempt = false;
		entryDeadline.clear();
		attempt = 0;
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
		attemptEvidence.file( phase, network.receivedBytes(), network.received() );
		cancel();
		entryDeadline.clear();
		const retry = shouldRetry( {
			error,
			closeCode: attemptEvidence.closeCode(),
			definitive: failureDefinitive,
			hasWorld,
			resumable: resume !== undefined,
			entryAttempt,
			attempt,
			now,
			reconnectSince
		} );
		if ( retry ) {
			scheduleRetry();
		} else {
			retryAt = 0;
			entryAttempt = false;
			transition( "disconnected" );
		}
		failure = null;
		failureDefinitive = false;
		lastError = error;
	}
	/*
	================
	scheduleRetry
	================
	*/
	function scheduleRetry() {
		if ( attempt === 0 ) reconnectSince = now;
		retryAt = now + retryDelay( attempt );
		attempt++;
		transition( "reconnecting" );
	}

	return {
		/*
		================
		enter
		================
		*/
		enter( name: string, shard: string, base: string, viaEdgeRoute = false ) {
			if ( disposed || !name || name.length > MAX_CHARACTER_NAME_LENGTH ) {
				throw new Error( "Invalid character selection" );
			}
			cancel();
			departure.reset();
			completedDeparture = 0;
			// Only the same character entering the same shard again keeps the
			// log it was away from (#3435). character and division still name
			// the previous entry here; they are replaced below.
			core.clear( reentryKeepsChat( { character, division }, name, shard ) );
			// A fresh entry takes its constants from the answer (#4421);
			// only re-entries inside this world build state the digest.
			heldConstants = "";
			referenceLoad.forget();
			hasWorld = false;
			resume = undefined;
			entryAttempt = true;
			attempt = 0;
			ready = false;
			character = name;
			division = shard;
			edgeRoute = viaEdgeRoute;
			({ transport, endpoint } = worldEndpoints( base ));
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
			if ( phase !== "world" || !ready ) throw Error( "World gameplay is not ready" );
			departure.request( type );
		},
		/*
		================
		takeDeparture
		================
		*/
		takeDeparture() {
			const value = completedDeparture;
			completedDeparture = 0;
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
		command( command: GameplayCommand, at = now, inputSeq?: number ) {
			// Record the input as taken before any gate below can drop it
			// (#1441a): a click refused while loading or reconnecting is still
			// an input the main thread must not replay.
			if ( inputSeq !== undefined ) core.noteInput( inputSeq );
			if ( phase !== "world" || (!ready && command.kind !== "navigation") ) {
				throw new Error( "World gameplay is not ready" );
			}
			// The countdown belongs to this session; a ground click cancels it
			// (CGInterface_MoveToWorldPoint sends 0x731F while +0x39C is set).
			const admitted = command.kind === "ground-move" && departure.pending() ?
				{ ...command, departing: true } :
				command;
			// Commands arrive between fixed steps. Reusing the previous tick
			// starts a turn behind the pose already drawn on the frame clock.
			now = Math.max( now, at );
			core.command( admitted, now );
		},
		/*
		================
		ready
		================
		*/
		ready( travelRevision = core.readyRevision() ) {
			if ( travelRevision !== core.readyRevision() ) return;
			if ( phase !== "world" ) {
				throw new Error( "World is not bound" );
			}
			if ( ready ) return;
			network.send( { opcode: GAME_READY_OPCODE, payload: new Uint8Array() } );
			ready = true;
			core.travelReady();
		},
		/*
		================
		reconnect
		================
		*/
		reconnect() {
			if ( disposed || !hasWorld || !resume ) {
				throw new Error( "No resumable world" );
			}
			attempt = 0;
			retryAt = 0;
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
			completedDeparture = 0;
			entryAttempt = false;
			if ( forget ) {
				diagnosticSession = "";
				disconnectMessage = "";
				incidentID = "";
				if ( hasWorld ) core.clear( true );
				hasWorld = false;
				resume = undefined;
			}
			entryDeadline.clear();
			retryAt = 0;
			failure = null;
			failureDefinitive = false;
			transition( "disconnected" );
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
			now = Math.max( now, time );
			if ( disposed ) return;
			if ( retryAt && now >= retryAt ) {
				retryAt = 0;
				connect();
			}
			takeCompletion();
			takeReferences();
			if ( !failure ) network.drain( receive );
			noteActivity();
			notePing();
			// The world advances only once the scene is ready (0x3012 sent). On
			// the loading screen the native loop is frozen, so nothing automatic
			// (an auto-potion, a skill queue, a pet order) can send a request
			// the server, still loading the scene, would discard unanswered.
			const live = phase === "world" && ready && !failure;
			if ( live ) stepStall();
			if ( live && !failure ) stepLive();
			reportDegradations();
			if ( !live || failure ) stepIdle();
			if ( phase === "entering-world" && boundThisTransport && core.synchronized() ) settleEntry();
			if ( entryDeadline.expired( now ) ) failure = WORLD_TIMEOUT_ERROR;
			if ( failure ) settleFailure( failure );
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
		status
		================
		*/
		status() {
			return {
				phase,
				ready,
				admitted: hasWorld,
				revision,
				error: lastError,
				entryFailure: attemptEvidence.evidence(),
				transportSessionId: network.transportSessionId(),
				disconnectMessage,
				incidentID,
				character,
				entities: core.count(),
				pingMs,
				huntingGuide: hasWorld ? huntingGuide : undefined,
				attempt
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
			if ( disposed ) return;
			disposed = true;
			cancel();
			network.dispose();
			core.dispose();
		}
	};
}
