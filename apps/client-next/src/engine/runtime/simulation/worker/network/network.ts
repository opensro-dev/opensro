/*
===========================================================================

network.ts - the world transport and its inbound frame queue

One frame-queue owner over whichever link the session connected with: a
WebSocket (one message is one frame), or, behind the Experimental
WebTransport row (#1448), a WebTransport control stream carrying the
same frames u32-length-prefixed (the server envelope's stream form).
Callbacks admit packets, simulation ticks consume them in order.
Reconnection is explicit. Never retry commands here; an admission is
presented once per transport and never after a WELCOME (the server
consumes it at the WELCOME write, #1447), which is what lets a dead
WebTransport path hand its connect to the socket below. A frame its
consumer cannot apply ends the session, and the failure names that
frame so it can be reported (session.ts).

The rules it applies live beside it:

- links.ts: the socket and WebTransport links.
- wt-path.ts and stream-records.ts: where a WebTransport attempt dials,
  and the control stream's record form.
- stream-position.ts: the applied stream position and its acks (#1466).
- ping-probe.ts: the round trip the transport echo measures.
- net-journal.ts: the frame journals for bug and incident reports.
- transport-failure.ts: the failure reasons and the close-detail line.

===========================================================================
*/
import {
	createCodec,
	FALLBACK_CLOSED_EARLY,
	FALLBACK_NONE,
	FALLBACK_REFUSED,
	FALLBACK_TIMEOUT,
	FALLBACK_UNSUPPORTED,
	MAX_RESERVED_OPCODE
} from "./codec/codec";
import { type Link, socketLink, webTransportLink } from "./links";
import { createNetJournal } from "./net-journal";
import { createPingProbe } from "./ping-probe";
import { createRecordReader, inflateRecord, type RecordBatch } from "./stream-records";
import { createStreamPosition } from "./stream-position";
import {
	closedFailure,
	closeDetail,
	connectionFailed,
	outOfMemoryFailure,
	packetFailure,
	protocolFailure,
	serverGoodbye
} from "./transport-failure";
import { certHashes, establishWithin, isConnectDeadline, WT_CONNECT_DEADLINE_MS, wtEndpoint } from "./wt-path";
import {
	NET_JOURNAL_IN,
	NET_JOURNAL_OUT,
	TRANSPORT_CLOSED_ERROR,
	TRANSPORT_FAILED_ERROR
} from "@/engine/contracts/network";
import type { NetworkFailure, NetworkOwner, WireFrame } from "@/engine/contracts/network";
import {
	ENTER_WORLD_RESULT_OPCODE,
	TRANSPORT_BYE_OPCODE,
	TRANSPORT_HELLO_OPCODE,
	TRANSPORT_PING_OPCODE,
	TRANSPORT_PONG_OPCODE,
	TRANSPORT_WELCOME_OPCODE
} from "@/engine/contracts/opcodes";
export { type CloseFacts, closeDetail, isOutOfMemoryFailure, outOfMemoryFailure } from "./transport-failure";
// After the hello, a WebTransport path gets this long for the WELCOME
// before it counts as failed and the socket takes over instead: a QUIC
// path that stalls pre-WELCOME never silently holds a login.
const WT_WELCOME_DEADLINE_MS = 10000;
// The WebSocket normal-closure code: with a clean close it is the one
// goodbye the browser proves (GH #2148) - the peer closed politely and
// said so, as opposed to a drop the client only notices by silence.
const WS_NORMAL_CLOSE_CODE = 1000;
// The WebTransport application close code the server ends a session
// with (conn_wt.go CloseWithError(0, ...)): the QUIC link's polite
// goodbye, the WT counterpart of the socket's clean 1000 above. The
// session's closed promise resolves with it; an abrupt end rejects,
// and reports as WT_ABRUPT_CLOSE_CODE.
const WT_CLEAN_CLOSE_CODE = 0;
const WT_ABRUPT_CLOSE_CODE = -1;
const SOCKET_PROTOCOLS = [ "ws:", "wss:" ];
// The outbound bytes a link may hold queued before a send fails.
const OUTBOUND_BACKLOG_BYTES = 1 << 20;
// The inbox's bounds: frames waiting for the consumer, and their bytes.
const INBOX_FRAME_LIMIT = 4096;
const INBOX_BYTE_LIMIT = 16 << 20;
// A frame's u16 opcode, counted in the inbox's bytes.
const OPCODE_BYTES = 2;
// A transport PING or PONG payload is at most this large (envelope.go).
const MAX_PING_PAYLOAD = 64;
// A BYE carries its one reason byte.
const BYE_PAYLOAD_BYTES = 1;
const INVALID_RECORD_ERROR = "Error: Invalid inbound frame length";

/*
================
ConnectAttempt

The connect in flight: endpoint and hello for the socket fallback, and
whether that fallback already ran. It runs at most once (wtPathFailed), so
an admission is never presented a third time.
================
*/
interface ConnectAttempt {
	readonly endpoint: URL;
	readonly hello: WireFrame;
	fellBack: boolean;
}

/*
================
createNetwork
================
*/
export function createNetwork(
	onFailure: ( error: string, frame?: WireFrame, reason?: NetworkFailure ) => void
): NetworkOwner {
	const codec = createCodec();
	const journal = createNetJournal();
	const ping = createPingProbe();
	const stream = createStreamPosition();
	let link: Link | null = null, epoch = 0, disposed = false, welcomed = false;
	// Experimental WebTransport (#1448): try QUIC before the socket.
	// wtFailed is the session's memory of a dead QUIC path: after any
	// WebTransport failure, connects go straight to the socket.
	let wtEnabled = false, wtFailed = false;
	// Why the fastest path failed (the codec's FALLBACK_ reasons).
	// Remembered with wtFailed for the session; each socket takeover
	// copies it into transportFallback so the report names the attempt.
	let wtFailReason = FALLBACK_NONE;
	// The entry the current link presented (enterWorld) and whether its
	// answer came back on the same link. A WebTransport link that ends
	// with an entry still unanswered - the session died on its own, or
	// the world session's stall deadline tore it down - has indicted
	// the QUIC path exactly as a pre-WELCOME death does (#2632): the
	// retry must ride the socket, not present the next admission to
	// the same stalled path until the character-select fallback.
	let entryPresented = false, entryAnswered = false;
	// The current link is the WebTransport one; set where each link is
	// installed, cleared with the entry state in disconnect.
	let linkIsWebTransport = false;
	let attempt: ConnectAttempt | null = null;
	let welcomeTimer: ReturnType<typeof setTimeout> | null = null;
	// The inbox's bytes (INBOX_BYTE_LIMIT).
	let bytes = 0;
	// Frames received on any link (received()); pings and pongs included.
	let receivedFrames = 0;
	// Frames sent on any link (sent()).
	let sentFrames = 0;
	// Inbound bytes received on any link (receivedBytes()), counted as
	// they arrive: a frame still being reassembled moves this long
	// before receivedFrames can.
	let receivedByteCount = 0;
	// Why this connect is not on the fastest transport (#1449), reported
	// once after each WELCOME (codec.transportReport). The
	// WebTransport-first connect path sets it before the socket takes
	// over, so the reason names that failed attempt.
	let transportFallback = FALLBACK_NONE;
	const inbox: WireFrame[] = [];
	// The end a link reported while admitted frames still wait: drain
	// fails with it once the inbox is empty.
	let ended: string | null = null;
	let endReason: NetworkFailure | undefined;
	// The server's session id from the latest WELCOME (transportSessionId()).
	// It survives the link's end on purpose: the failure it ends in is
	// reported after disconnect() ran, and names this session so the
	// incident joins the transport's log lines (#2558). The next
	// WELCOME replaces it; a resume keeps the same server session.
	let transportSession: string | undefined;
	// The current link's open and last-inbound times (performance.now());
	// receivedAt is the one last-inbound stamp (receivedAt(), #1474).
	let openedAt = -Infinity, receivedAt = -Infinity;

	/*
	================
	disconnect
	================
	*/
	function disconnect() {
		// An unanswered entry ends the WebTransport path's credit for
		// the session (see entryPresented): whatever tore the link
		// down, the next connect goes straight to the socket.
		if ( linkIsWebTransport && welcomed && entryPresented && !entryAnswered ) {
			wtFailed = true;
			if ( !wtFailReason ) wtFailReason = FALLBACK_CLOSED_EARLY;
		}
		entryPresented = false;
		entryAnswered = false;
		linkIsWebTransport = false;
		epoch++;
		welcomed = false;
		ping.reset();
		bytes = 0;
		inbox.length = 0;
		ended = null;
		endReason = undefined;
		attempt = null;
		clearWelcomeDeadline();
		stream.resetAcks();
		const previous = link;
		link = null;
		previous?.close();
	}
	/*
	================
	clearWelcomeDeadline
	================
	*/
	function clearWelcomeDeadline() {
		if ( welcomeTimer === null ) return;
		clearTimeout( welcomeTimer );
		welcomeTimer = null;
	}
	/*
	================
	acknowledge

	Tells the server how far the stream has been applied, when
	stream-position.ts says an ack is due.
	================
	*/
	function acknowledge() {
		if ( !welcomed || !link || link.state !== "open" ) return;
		const position = stream.ackDue( performance.now() );
		if ( position !== null ) send( codec.streamAck( position ) );
	}
	/*
	================
	fail

	frame is the frame being applied when the failure happened, if any.
	================
	*/
	function fail( message: string, frame?: WireFrame, reason?: NetworkFailure ) {
		disconnect();
		onFailure( message, frame, reason ?? protocolFailure( frame ) );
	}
	/*
	================
	end
	================
	*/
	function end( message: string, reason: NetworkFailure ) {
		// A completion packet and link close can arrive before the same tick.
		// Preserve admitted FIFO entries until their consumer has seen them.
		ended = message;
		endReason = reason;
		const previous = link;
		link = null;
		previous?.close();
	}
	/*
	================
	send
	================
	*/
	function send( frame: WireFrame ) {
		// end() keeps admitted frames for their consumer after the link
		// is gone, and a closing link takes no more bytes: a reply one of
		// them raises (the 0x36DD transfer answer, a storage follow-up)
		// belongs to the dead session. It is dropped, never thrown back
		// into the application that is finishing the session, so the end
		// reason drain() reports stays the server's own.
		if ( ended || link?.state === "closing" ) return;
		if ( !link || link.state !== "open" ) {
			throw new Error( "Transport is not open" );
		}
		const encoded = codec.encode( frame );
		if ( link.buffered() + encoded.byteLength > OUTBOUND_BACKLOG_BYTES ) {
			throw new Error( "Transport outbound backlog exceeded" );
		}
		link.send( encoded );
		sentFrames++;
		journal.note( NET_JOURNAL_OUT, frame.opcode, encoded.byteLength );
	}
	/*
	================
	silenceFacts

	The close facts every link reports alike: its silence, its age and the
	browser's online flag.
	================
	*/
	function silenceFacts( now: number ) {
		return {
			sinceLastFrameMs: Number.isFinite( receivedAt ) ? now - receivedAt : null,
			openForMs: Number.isFinite( openedAt ) ? now - openedAt : null,
			online: globalThis.navigator?.onLine ?? true
		};
	}
	/*
	================
	receiveBytes

	One inbound frame's bytes, from a socket message or one stream record:
	the single dispatch both links feed. A decode-side failure with no frame
	to blame keeps the transport default, unless the engine refused an
	allocation on the way in - that is memory, not protocol.
	================
	*/
	function receiveBytes( data: Uint8Array ) {
		try {
			receiveFrame( data );
		} catch ( error ) {
			fail( String( error ), undefined, outOfMemoryFailure( error ) ?? undefined );
		}
	}
	/*
	================
	receiveFrame

	The server goodbye, the WELCOME gate, ping answers, then the bounded
	inbox.
	================
	*/
	function receiveFrame( data: Uint8Array ) {
		receivedAt = performance.now();
		const frame = codec.decode( data );
		receivedFrames++;
		if ( frame.opcode === ENTER_WORLD_RESULT_OPCODE ) entryAnswered = true;
		journal.note( NET_JOURNAL_IN, frame.opcode, data.byteLength );
		if ( frame.opcode === TRANSPORT_BYE_OPCODE ) {
			receiveGoodbye( frame );
			return;
		}
		if ( !welcomed ) {
			receiveWelcome( frame );
		} else if ( frame.opcode === TRANSPORT_HELLO_OPCODE || frame.opcode === TRANSPORT_WELCOME_OPCODE ) {
			throw new Error( "Unexpected transport handshake" );
		}
		if ( frame.opcode === TRANSPORT_PING_OPCODE ) {
			if ( frame.payload.length > MAX_PING_PAYLOAD ) throw new Error( "Oversized transport ping" );
			send( { opcode: TRANSPORT_PONG_OPCODE, payload: frame.payload } );
			return;
		}
		if ( frame.opcode === TRANSPORT_PONG_OPCODE ) {
			if ( frame.payload.length > MAX_PING_PAYLOAD ) throw new Error( "Oversized transport pong" );
			ping.answer( frame.payload );
			return;
		}
		admit( frame, data.byteLength );
	}
	/*
	================
	receiveGoodbye
	================
	*/
	function receiveGoodbye( frame: WireFrame ) {
		if ( frame.payload.length !== BYE_PAYLOAD_BYTES ) throw new Error( "Invalid transport goodbye" );
		const goodbye = serverGoodbye( frame.payload[0]! );
		end( goodbye.error, goodbye.failure );
	}
	/*
	================
	receiveWelcome

	The first frame on a link must be the WELCOME. A fresh session restarts
	the stream position; a resumed one keeps it. The WELCOME itself still
	reaches the inbox (the world session reads its resume token).
	================
	*/
	function receiveWelcome( frame: WireFrame ) {
		if ( frame.opcode !== TRANSPORT_WELCOME_OPCODE ) {
			throw new Error( "Expected transport welcome" );
		}
		const welcome = codec.welcome( frame.payload );
		if ( !welcome.resumed ) stream.restart();
		transportSession = welcome.sessionId.toString();
		welcomed = true;
		clearWelcomeDeadline();
		send( codec.transportReport( transportFallback ) );
	}
	/*
	================
	admit
	================
	*/
	function admit( frame: WireFrame, size: number ) {
		if ( inbox.length >= INBOX_FRAME_LIMIT || bytes + size > INBOX_BYTE_LIMIT ) {
			throw new Error( "Transport inbound backlog exceeded" );
		}
		inbox.push( frame );
		bytes += size;
	}
	/*
	================
	connectSocket

	The WebSocket link: one message is one frame. An error event is always
	followed by a close event (WebSocket close steps), which alone carries
	the code: the failure reports at the close.
	================
	*/
	function connectSocket( endpoint: URL, hello: WireFrame, generation: number ) {
		const socket = new WebSocket( endpoint );
		socket.binaryType = "arraybuffer";
		const mine = socketLink( socket );
		link = mine;
		linkIsWebTransport = false;
		const active = () => !disposed && generation === epoch && link === mine;
		let errored = false;
		openedAt = receivedAt = -Infinity;
		socket.onopen = () => {
			if ( active() ) socketOpened( hello );
		};
		socket.onmessage = event => {
			if ( active() ) socketMessage( event.data );
		};
		socket.onerror = () => {
			if ( active() ) errored = true;
		};
		socket.onclose = event => {
			if ( active() ) socketClosed( endpoint, event, errored );
		};
	}
	/*
	================
	socketOpened
	================
	*/
	function socketOpened( hello: WireFrame ) {
		openedAt = performance.now();
		try {
			send( hello );
		} catch ( error ) {
			fail( String( error ) );
		}
	}
	/*
	================
	socketMessage
	================
	*/
	function socketMessage( data: unknown ) {
		if ( !(data instanceof ArrayBuffer) ) {
			fail( String( new Error( "Non-binary transport frame" ) ) );
			return;
		}
		receivedByteCount += data.byteLength;
		receiveBytes( new Uint8Array( data ) );
	}
	/*
	================
	socketClosed

	An errored socket failed; any other close ended the link, a clean 1000
	as a goodbye (closedFailure).
	================
	*/
	function socketClosed( endpoint: URL, event: CloseEvent, errored: boolean ) {
		const detail = closeDetail( {
			transport: "WebSocket",
			endpoint: endpoint.origin + endpoint.pathname,
			code: event.code,
			reason: event.reason,
			wasClean: event.wasClean,
			errored,
			...silenceFacts( performance.now() )
		} );
		if ( errored ) {
			fail( TRANSPORT_FAILED_ERROR, undefined, connectionFailed( detail ) );
			return;
		}
		const goodbye = event.wasClean && event.code === WS_NORMAL_CLOSE_CODE;
		end( TRANSPORT_CLOSED_ERROR, closedFailure( goodbye, detail ) );
	}
	/*
	================
	armWelcomeDeadline

	A WebTransport path that handshakes but stalls before the WELCOME has
	failed: end it inside this window through wtClosed, which hands the
	connect to the socket, instead of silently holding the login.
	================
	*/
	function armWelcomeDeadline( generation: number, mine: Link ) {
		clearWelcomeDeadline();
		welcomeTimer = setTimeout( () => {
			welcomeTimer = null;
			// A stall is a timeout, not a close.
			wtFailReason = FALLBACK_TIMEOUT;
			wtClosed( generation, mine );
		}, WT_WELCOME_DEADLINE_MS );
	}
	/*
	================
	wtClosed

	The WebTransport session or its control stream ended. After the WELCOME
	the link simply closed, as a socket would (wtEnded). Before it the path
	itself failed (wtPathFailed).
	================
	*/
	function wtClosed( generation: number, mine: Link, closeCode?: number, closeReason?: string ) {
		if ( disposed || generation !== epoch || link !== mine ) return;
		if ( welcomed ) {
			wtEnded( closeCode, closeReason );
			return;
		}
		wtPathFailed( generation, mine );
	}
	/*
	================
	wtEnded

	Only the session's closed settlement knows how the link ended; a stream
	or write trigger that beats it here waits for that call (the promise
	always settles, and its handler calls back in with the code). A
	resolved code 0 is the server's polite close - a goodbye, not a loss,
	exactly as the socket's clean 1000. A rejection arrives as -1 and stays
	unknown, as does any other code. The end reports with the socket's one
	fact line: the WT close was the one incident class that named no cause,
	so a silent drop and a server close filed alike (GH #2148).
	================
	*/
	function wtEnded( closeCode: number | undefined, closeReason: string | undefined ) {
		if ( closeCode === undefined ) return;
		const detail = closeDetail( {
			transport: "WebTransport",
			code: closeCode,
			reason: closeReason ?? "",
			// A settled close is the peer's close capsule, clean whatever
			// its code; only the rejection is an abrupt end.
			wasClean: closeCode !== WT_ABRUPT_CLOSE_CODE,
			errored: closeCode === WT_ABRUPT_CLOSE_CODE,
			...silenceFacts( performance.now() )
		} );
		end( TRANSPORT_CLOSED_ERROR, closedFailure( closeCode === WT_CLEAN_CLOSE_CODE, detail ) );
	}
	/*
	================
	wtPathFailed

	The path failed before the WELCOME: it is remembered for the session,
	and the socket takes the connect over with the same admission - the
	server consumes a ticket at the WELCOME write (#1447), so an attempt
	that died before it leaves the ticket presentable. The fallback runs
	once: if the socket also dies before the WELCOME (a ticket the server
	did consume under a WELCOME the client never saw is refused), the
	socket's own failure paths report it and the session's retry mints a
	fresh admission; the ticket is never presented a third time.
	================
	*/
	function wtPathFailed( generation: number, mine: Link ) {
		wtFailed = true;
		// Anything that ends the session this early closed early, unless
		// the welcome deadline already named it a timeout.
		if ( !wtFailReason ) wtFailReason = FALLBACK_CLOSED_EARLY;
		const current = attempt;
		if ( !current || current.fellBack ) {
			fail( TRANSPORT_FAILED_ERROR, undefined, connectionFailed() );
			return;
		}
		current.fellBack = true;
		clearWelcomeDeadline();
		transportFallback = wtFailReason;
		link = null;
		mine.close();
		connectSocket( current.endpoint, current.hello, generation );
	}
	/*
	================
	wtPump

	Read the control stream: reassemble its records across chunks and feed
	each frame's bytes to the one dispatch. Bytes prove the link is
	delivering while a record is still being reassembled: the 0x0007 answer
	is one ~1 MB record, invisible to receivedFrames until its last byte
	lands (#2311). A malformed stream fails like a bad socket frame; a
	stream that ends or errors reports through wtClosed.
	================
	*/
	async function wtPump( reader: ReadableStreamDefaultReader<Uint8Array>, generation: number, mine: Link ) {
		const current = () => !disposed && generation === epoch && link === mine;
		let invalid = false;
		try {
			invalid = await readRecords( reader, current );
		} catch {
			// A read that fails ends the stream: wtClosed reports it below.
		}
		if ( !current() ) return;
		if ( invalid ) fail( INVALID_RECORD_ERROR );
		else wtClosed( generation, mine );
	}
	/*
	================
	readRecords

	Read until the stream ends (false) or turns out malformed (true).
	================
	*/
	async function readRecords( reader: ReadableStreamDefaultReader<Uint8Array>, current: () => boolean ) {
		const records = createRecordReader();
		for ( ;; ) {
			const { done, value } = await reader.read();
			if ( done ) return false;
			if ( !value?.byteLength ) continue;
			if ( current() ) receivedByteCount += value.byteLength;
			if ( !await deliverRecords( records.push( value ), current ) ) return true;
		}
	}
	/*
	================
	deliverRecords

	One chunk's records, in order: a compressed record is inflated before
	the next is looked at. False when the stream turned out malformed.
	================
	*/
	async function deliverRecords( batch: RecordBatch, current: () => boolean ): Promise<boolean> {
		for ( const record of batch.records ) {
			const frame = record.compressed ? await inflateRecord( record ) : record.bytes;
			if ( !frame ) return false;
			if ( current() ) receiveBytes( frame );
		}
		return !batch.invalid;
	}
	/*
	================
	connectWebTransport

	One WebTransport attempt on the control stream. True when the link is
	live with the hello sent. False when the path failed before the hello
	went out - the admission never left the client, so the caller falls back
	to the socket with it untouched. A failure after the hello hands the
	connect to the socket through wtClosed; either way, a failed path is
	remembered for the session.
	================
	*/
	async function connectWebTransport( endpoint: URL, hello: WireFrame, generation: number ): Promise<boolean> {
		const active = () => !disposed && generation === epoch;
		let transport: WebTransport | undefined;
		try {
			const hashes = await certHashes( endpoint );
			if ( !active() ) return false;
			const url = wtEndpoint( endpoint );
			if ( !url ) {
				// This route cannot be mapped onto a WT endpoint: the
				// client cannot attempt QUIC here.
				wtFailReason = FALLBACK_UNSUPPORTED;
				return false;
			}
			transport = new WebTransport( url, hashes ? { serverCertificateHashes: hashes } : undefined );
			const session = transport;
			const bidi = await establishWithin( session, WT_CONNECT_DEADLINE_MS );
			if ( !active() ) {
				session.close();
				return false;
			}
			installWebTransport( session, bidi, hello, generation );
			return true;
		} catch ( error ) {
			transport?.close();
			if ( active() ) wtRefused( error );
			return false;
		}
	}
	/*
	================
	wtRefused

	The establish deadline is a timeout; any other refusal of the session or
	stream is refused.
	================
	*/
	function wtRefused( error: unknown ) {
		wtFailed = true;
		wtFailReason = isConnectDeadline( error ) ? FALLBACK_TIMEOUT : FALLBACK_REFUSED;
	}
	/*
	================
	installWebTransport

	The established session becomes the link: its closed settlement, its
	pump, the hello and the WELCOME deadline.
	================
	*/
	function installWebTransport(
		session: WebTransport,
		bidi: WebTransportBidirectionalStream,
		hello: WireFrame,
		generation: number
	) {
		const writer = bidi.writable.getWriter(), reader = bidi.readable.getReader();
		const mine: Link = webTransportLink( {
			session,
			writer,
			reader,
			broken: () => wtClosed( generation, mine, WT_ABRUPT_CLOSE_CODE )
		} );
		link = mine;
		linkIsWebTransport = true;
		// The one open stamp (see openedAt): the socket resets it per
		// attempt, and a WT close guards on this link being current,
		// so a stale stamp is never read (GH #2148).
		openedAt = performance.now();
		session.closed.then(
			// The close reason: the spec and browsers name it closeReason,
			// the pinned DOM types name it reason - take either (GH #2148).
			info =>
				wtClosed(
					generation,
					mine,
					info.closeCode,
					(info as { closeReason?: string; }).closeReason ?? info.reason
				),
			() => wtClosed( generation, mine, WT_ABRUPT_CLOSE_CODE )
		);
		void wtPump( reader, generation, mine );
		send( hello );
		armWelcomeDeadline( generation, mine );
	}
	/*
	================
	tryWebTransport

	The attempt failed before the hello went out: the admission is
	untouched, so the socket takes it over.
	================
	*/
	function tryWebTransport( endpoint: URL, hello: WireFrame, generation: number ) {
		void connectWebTransport( endpoint, hello, generation ).then( linked => {
			if ( linked || disposed || generation !== epoch || link ) return;
			transportFallback = wtFailReason;
			connectSocket( endpoint, hello, generation );
		} );
	}
	/*
	================
	socketFallbackReason

	Why a connect goes straight to the socket with WebTransport enabled. An
	edge route (catalog.go PublicTransportURL) is proxied by the web edge
	over HTTP: a QUIC dial there can only reset (the local stack's Vite, a
	LAN HTTPS edge), so it reads like any route the client cannot map. A
	session that already knows the QUIC path is dead here names the
	remembered failure. A browser without WebTransport cannot attempt it.
	================
	*/
	function socketFallbackReason( edgeRoute: boolean ): number {
		if ( !wtEnabled ) return FALLBACK_NONE;
		if ( edgeRoute ) return FALLBACK_UNSUPPORTED;
		if ( wtFailed ) return wtFailReason;
		return FALLBACK_UNSUPPORTED;
	}
	/*
	================
	applyFrame

	true: applied; false: the consumer stopped the drain; null: it threw,
	and the session failed naming the frame.
	================
	*/
	function applyFrame( consume: ( frame: WireFrame ) => boolean | void, frame: WireFrame ): boolean | null {
		try {
			return consume( frame ) !== false;
		} catch ( error ) {
			fail( `Packet application failed: ${String( error )}`, frame, packetFailure( error ) );
			return null;
		}
	}
	/*
	================
	consumeInbox

	Apply the frames queued before this drain, in order. False when the
	drain must stop here: the consumer failed, or the link changed under it.
	================
	*/
	function consumeInbox( consume: ( frame: WireFrame ) => boolean | void, generation: number ): boolean {
		const count = inbox.length;
		let consumed = 0;
		for ( let index = 0; index < count; index++ ) {
			const frame = inbox[index]!;
			const applied = applyFrame( consume, frame );
			if ( applied === null ) return false;
			if ( !applied ) break;
			consumed++;
			if ( frame.opcode > MAX_RESERVED_OPCODE ) stream.count( frame.payload.byteLength );
			if ( epoch !== generation ) return false;
		}
		inbox.splice( 0, consumed );
		bytes = inbox.reduce( ( total, frame ) => total + frame.payload.byteLength + OPCODE_BYTES, 0 );
		if ( !inbox.length && ended ) fail( ended, undefined, endReason );
		return true;
	}

	return {
		disconnect,
		/*
		================
		received

		Every frame received so far, transport pings and pongs included: the
		world session's stall detector reads a live link from its change.
		================
		*/
		received() {
			return receivedFrames;
		},
		/*
		================
		sent
		================
		*/
		sent() {
			return sentFrames;
		},
		/*
		================
		receivedBytes

		Every inbound byte so far, counted as it arrives: a record still
		being reassembled (the ~1 MB 0x0007 answer) moves this long
		before received() can, so the stall detector reads a link that
		is still streaming as alive (#2311).
		================
		*/
		receivedBytes() {
			return receivedByteCount;
		},
		/*
		================
		receivedAt

		The last-inbound time on the event clock, stamped as a frame arrives
		(#1474): the close detail and the world session's stall detector both
		read this one stamp.
		================
		*/
		receivedAt() {
			return receivedAt;
		},
		/*
		================
		transportSessionId

		The server's session id from the latest WELCOME (#2558), kept
		past the link's end so a failure report can name the session
		the transport's log lines carry.
		================
		*/
		transportSessionId() {
			return transportSession;
		},
		/*
		================
		pingMs

		The measured round trip (ping-probe.ts), sending the next probe when
		one is due.
		================
		*/
		pingMs() {
			if ( !link || !welcomed || link.state !== "open" ) return null;
			const now = performance.now();
			const probe = ping.due( now, link.buffered() );
			if ( probe ) send( { opcode: TRANSPORT_PING_OPCODE, payload: probe } );
			return ping.sample( now );
		},
		/*
		================
		enterWorld
		================
		*/
		enterWorld( division, character, token, sessionConstants ) {
			if ( !welcomed ) throw new Error( "Transport handshake incomplete" );
			send( codec.enterWorld( division, character, token, sessionConstants ) );
			entryPresented = true;
		},
		/*
		================
		webTransport
		================
		*/
		webTransport( enabled: boolean ) {
			wtEnabled = enabled;
		},
		/*
		================
		connect

		Without a resume token the server starts a fresh stream: the old
		session's id dies with its stream, so a failure before this connect's
		WELCOME cannot name it (#2558).
		================
		*/
		connect( url, admission, resume, edgeRoute = false ) {
			if ( disposed ) {
				throw new Error( "Transport disposed" );
			}
			const endpoint = new URL( url );
			if ( !SOCKET_PROTOCOLS.includes( endpoint.protocol ) ) {
				throw new Error( "Invalid transport URL" );
			}
			if ( !resume?.length ) {
				stream.restart();
				transportSession = undefined;
			}
			const hello = codec.hello( admission, resume, stream.position() );
			disconnect();
			attempt = { endpoint, hello, fellBack: false };
			const generation = epoch;
			transportFallback = FALLBACK_NONE;
			if ( wtEnabled && !edgeRoute && !wtFailed && typeof WebTransport !== "undefined" ) {
				tryWebTransport( endpoint, hello, generation );
				return;
			}
			transportFallback = socketFallbackReason( edgeRoute );
			connectSocket( endpoint, hello, generation );
		},
		/*
		================
		send
		================
		*/
		send( frame ) {
			if ( !welcomed ) {
				throw new Error( "Transport handshake incomplete" );
			}
			send( frame );
		},
		/*
		================
		recentJournal

		The incident ring (net-journal.ts).
		================
		*/
		recentJournal() {
			return journal.recent();
		},
		/*
		================
		takeJournal

		The frames journaled since the last take, or null when there are none.
		================
		*/
		takeJournal() {
			return journal.take();
		},
		/*
		================
		drain

		Apply the inbox, then acknowledge the stream outside the consume
		failure path: a full outbound buffer is a transport failure, not a
		packet the game could not apply.
		================
		*/
		drain( consume ) {
			const generation = epoch;
			if ( !consumeInbox( consume, generation ) ) return;
			try {
				if ( epoch === generation ) acknowledge();
			} catch ( error ) {
				fail( String( error ) );
			}
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			if ( disposed ) return;
			disposed = true;
			disconnect();
		}
	};
}
