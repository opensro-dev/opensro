/*
===========================================================================

in-page.mjs - the replay's code that runs inside the page and the game worker

Both functions are handed to Playwright (addInitScript, evaluate), which
serializes their text: they see only their arguments, never this module,
so the seeded Math.random each installs is written out in each, and their
numbers stay inline. bootState runs in the page before the client;
workerStandIn runs in the game worker before its first socket.

===========================================================================
*/
/*
================
bootState

Runs in the page before the client: the tab's character mark and the
bench's video options, a seeded Math.random, and every drawn frame's
time on the shared epoch clock.
================
*/
export function bootState( { seed, character, tabKey, videoKey, video } ) {
	sessionStorage.setItem( tabKey, character );
	localStorage.setItem( videoKey, JSON.stringify( video ) );
	let state = seed >>> 0;
	Math.random = () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = Math.imul( state ^ (state >>> 15), 1 | state );
		t ^= t + Math.imul( t ^ (t >>> 7), 61 | t );
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const frames = globalThis.__replayFrames = [];
	const tick = () => {
		frames.push( performance.timeOrigin + performance.now() );
		requestAnimationFrame( tick );
	};
	requestAnimationFrame( tick );
}

/*
================
workerStandIn

Runs in the game worker: seeds Math.random as the page does, turns
WebTransport off and puts the stand-in socket in place. The stream starts
at the client's first send (its hello) and frames are handed over when
their offset is due; the client's sends go nowhere.
================
*/
export function workerStandIn( { frames, seed } ) {
	let state = seed >>> 0;
	Math.random = () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = Math.imul( state ^ (state >>> 15), 1 | state );
		t ^= t + Math.imul( t ^ (t >>> 7), 61 | t );
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const decode = text => Uint8Array.from( atob( text ), c => c.charCodeAt( 0 ) ).buffer;
	const stream = frames.map( ( [at, data] ) => [ at, decode( data ) ] );
	const replay = self.__replay = {
		t0: null,
		delivered: 0,
		total: stream.length,
		done: null,
		late: 0,
		sockets: 0,
		at: 0
	};
	// Each frame's lateness, by index: the player reads it after the world opens.
	const lateness = self.__replayLate = new Float32Array( stream.length );
	const now = () => performance.timeOrigin + performance.now();
	class ReplaySocket {
		static CONNECTING = 0;
		static OPEN = 1;
		static CLOSING = 2;
		static CLOSED = 3;
		constructor( url ) {
			this.url = String( url );
			this.readyState = 0;
			this.binaryType = "blob";
			this.bufferedAmount = 0;
			replay.sockets++;
			setTimeout( () => {
				this.readyState = 1;
				this.onopen?.( { type: "open" } );
			} );
		}
		send() {
			if ( replay.t0 !== null ) return;
			replay.t0 = now();
			this.pump();
		}
		pump() {
			if ( this.readyState !== 1 ) return;
			const elapsed = now() - replay.t0;
			while ( replay.delivered < stream.length && stream[replay.delivered][0] <= elapsed ) {
				const [at, data] = stream[replay.delivered++];
				replay.late = Math.max( replay.late, elapsed - at );
				lateness[replay.delivered - 1] = elapsed - at;
				replay.at = at;
				this.onmessage?.( { data: data.slice( 0 ) } );
			}
			if ( replay.delivered === stream.length ) return void (replay.done = now());
			setTimeout( () => this.pump(), Math.max( 0, stream[replay.delivered][0] - elapsed ) );
		}
		close() {
			this.readyState = 3;
		}
		addEventListener() {}
		removeEventListener() {}
	}
	self.WebSocket = ReplaySocket;
	self.WebTransport = undefined;
}
