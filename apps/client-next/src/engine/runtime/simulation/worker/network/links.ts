/*
===========================================================================

links.ts - the two transports the network owner's frame queue rides

A Link is one connected transport under the frame queue (network.ts): a
WebSocket, where one message is one frame, or a WebTransport control
stream, where each frame is one length-prefixed record (stream-records.ts).
The network owner installs one at a time and owns its events.

===========================================================================
*/
import { frameRecord } from "./stream-records";

/*
================
Link

Sends take codec bytes (the control-stream link adds its length prefix);
state mirrors the socket's readyState closely enough for send()'s
drop-versus-throw rule: a closing link drops quietly, a connecting or
absent one throws.
================
*/
export interface Link {
	readonly state: "connecting" | "open" | "closing";
	send( bytes: Uint8Array ): void;
	buffered(): number;
	close(): void;
}

/*
================
WebTransportParts

An established session's control stream. broken: a write the stream
refused, which is a broken link, not an ending still to classify.
================
*/
export interface WebTransportParts {
	readonly session: WebTransport;
	readonly writer: WritableStreamDefaultWriter<Uint8Array>;
	readonly reader: ReadableStreamDefaultReader<Uint8Array>;
	readonly broken: () => void;
}

/*
================
socketState
================
*/
function socketState( socket: WebSocket ): Link["state"] {
	if ( socket.readyState === WebSocket.OPEN ) return "open";
	if ( socket.readyState === WebSocket.CONNECTING ) return "connecting";
	return "closing";
}

/*
================
socketLink

Closing detaches every handler first: a closed link reports nothing more.
================
*/
export function socketLink( socket: WebSocket ): Link {
	return {
		get state() {
			return socketState( socket );
		},
		send: bytes => socket.send( bytes ),
		buffered: () => socket.bufferedAmount,
		close() {
			socket.onopen =
				socket.onmessage =
				socket.onerror =
				socket.onclose =
					null;
			socket.close();
		}
	};
}

/*
================
webTransportLink

Datagrams stay unused: reliable parity first. buffered counts the bytes
written and not yet accepted by the stream.
================
*/
export function webTransportLink( parts: WebTransportParts ): Link {
	const { session, writer, reader } = parts;
	let bufferedBytes = 0, closing = false;
	return {
		get state() {
			return closing ? "closing" : "open";
		},
		buffered: () => bufferedBytes,
		send( bytes ) {
			const framed = frameRecord( bytes );
			bufferedBytes += framed.byteLength;
			writer.write( framed ).then(
				() => {
					bufferedBytes -= framed.byteLength;
				},
				() => {
					bufferedBytes -= framed.byteLength;
					parts.broken();
				}
			);
		},
		close() {
			closing = true;
			void reader.cancel().catch( () => {} );
			void writer.close().catch( () => {} );
			session.close();
		}
	};
}
