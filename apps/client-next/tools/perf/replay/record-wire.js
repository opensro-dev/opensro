/*
===========================================================================

record-wire.js - DevTools console recorder, part 1 of 2: the wire

Paste into the DevTools console with the context set to "sro-simulation"
(the game's worker), at character select, BEFORE record-input.js. Then
press Enter on the character and play; end with stop.js in this context.

Records, on one clock (performance.timeOrigin + now, epoch ms, shared
with the page's input recorder):
- every HTTP answer the worker fetches (the token mints, the world
  references) with its body;
- every WebSocket the game opens: each inbound frame's bytes and time,
  each outbound frame (the hello marks the stream's start);
- the page's input, window size, camera and its own API answers (guild
  crests), which record-input.js posts on the "sro-record"
  BroadcastChannel.

record.mjs installs this and record-input.js itself and saves the file:
the console route below is for a tab the tool did not open.

WebTransport is turned off for the recording so the game takes the
socket, which a page script can see. Of the requests the worker sends,
only the enter-world mint's body is kept (it names the character the
player enters as): the login's carries the password. The file holds the session's tokens
(log out afterwards) and everything the server sent (other players'
names and chat): it is for your own benchmarks, never a player upload.

The game silences console.log, so every script answers with its value.

===========================================================================
*/
(() => {
	if ( self.__sroRec ) return "already recording";
	// The one request whose body is recorded (player.mjs entryOf).
	const KEPT_REQUEST = "/auth/enterworld-token";
	const at = () => performance.timeOrigin + performance.now();
	const b64 = buffer => {
		const bytes = new Uint8Array( buffer );
		let text = "";
		for ( let i = 0; i < bytes.length; i += 0x8000 ) {
			text += String.fromCharCode.apply( null, bytes.subarray( i, i + 0x8000 ) );
		}
		return btoa( text );
	};
	const orig = { WebSocket: self.WebSocket, WebTransport: self.WebTransport, fetch: self.fetch };
	const rec = {
		version: 2,
		origin: location.origin,
		startedAt: new Date().toISOString(),
		userAgent: navigator.userAgent,
		http: [],
		sockets: [],
		input: [],
		views: [],
		cameras: []
	};
	const channel = new BroadcastChannel( "sro-record" );
	channel.onmessage = event => {
		const message = event.data;
		if ( message?.kind === "input" ) rec.input.push( message.event );
		if ( message?.kind === "view" ) rec.views.push( message.view );
		if ( message?.kind === "http" ) rec.http.push( message.entry );
		if ( message?.kind === "camera" ) rec.cameras.push( message.camera );
	};
	self.WebTransport = undefined;
	self.fetch = async ( input, init ) => {
		const request = input instanceof Request ? input : null;
		const url = String( request ? request.url : input );
		const kept = new URL( url, location.href ).pathname.endsWith( KEPT_REQUEST );
		const entry = {
			t: at(),
			url,
			method: init?.method ?? request?.method ?? "GET",
			request: kept && typeof init?.body === "string" ? init.body : null,
			status: 0,
			contentType: null,
			body: null
		};
		rec.http.push( entry );
		const response = await orig.fetch.call( self, input, init );
		entry.status = response.status;
		entry.contentType = response.headers.get( "content-type" );
		response.clone().arrayBuffer().then( body => entry.body = b64( body ), () => {} );
		return response;
	};
	self.WebSocket = class extends orig.WebSocket {
		constructor( url, protocols ) {
			super( url, protocols );
			const socket = this.__rec = { url: String( url ), opened: at(), in: [], out: [], closed: null };
			rec.sockets.push( socket );
			this.addEventListener(
				"message",
				e => socket.in.push(
					e.data instanceof ArrayBuffer ? [ at(), b64( e.data ) ] : [ at(), null, String( e.data ) ]
				)
			);
			this.addEventListener( "close", e => socket.closed = [ at(), e.code, e.reason ] );
		}
		send( data ) {
			const bytes = data instanceof ArrayBuffer ?
				data :
				data.buffer.slice( data.byteOffset, data.byteOffset + data.byteLength );
			this.__rec.out.push( [ at(), b64( bytes ) ] );
			super.send( data );
		}
	};
	self.__sroRec = { rec, orig, channel };
	return "wire recording: now switch the console context to top and paste record-input.js";
})();
