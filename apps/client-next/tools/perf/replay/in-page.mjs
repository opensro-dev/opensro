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
	globalThis.__replayRendered = [];
	globalThis.__replayHidden = false;
	// Longest completed press, measured when the page receives the events.
	// Keep entry state: a press during the Ready overlay cannot turn the camera.
	const down = new Map();
	document.addEventListener( "mousedown", event => {
		down.set( event.button, {
			start: performance.timeOrigin + performance.now(),
			shown: !!globalThis.__playableRuntime?.worldShown?.()
		} );
	}, true );
	document.addEventListener( "mouseup", event => {
		const held = down.get( event.button );
		down.delete( event.button );
		if ( !held ) return;
		const end = performance.timeOrigin + performance.now(), previous = globalThis.__replayPress;
		if ( !previous || end - held.start > previous.end - previous.start ) {
			globalThis.__replayPress = { ...held, end, button: event.button };
		}
	}, true );
	document.addEventListener( "visibilitychange", () => {
		if ( document.hidden ) globalThis.__replayHidden = true;
	} );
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
WebTransport off and puts the stand-in socket in place. Frames are handed
over when their offset is due; the client's sends go nowhere, but name
where the stream starts.

Without an opening (versions 1 and 2) the stream starts at the client's
first send, its hello. With one (version 3, recording.mjs) the hello
gets opening.welcome, the client's ENTER_WORLD (0x0006) gets the
snapshot's entry, its GAME_READY (0x3012) the game-ready answers and the
scene (opening.ready), as a fresh entry receives them; the stream starts
when the player calls __replayStart, once the interface shows the
world (RuntimeControl.worldShown), so the recording's first frame meets a
world that, as the recorded one at the press, is already open.

Either way a predicted-move answer (0x000A) waits for the client's
request (0x0009): the recorded click is replayed as input, and the
client refuses an answer to a move it has not asked for. One the
replayed click never asks for (it landed elsewhere) is dropped after a
second and counted, so the clip goes on.
================
*/
export function workerStandIn( { frames, opening, seed } ) {
	let state = seed >>> 0;
	Math.random = () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = Math.imul( state ^ (state >>> 15), 1 | state );
		t ^= t + Math.imul( t ^ (t >>> 7), 61 | t );
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const decode = text => Uint8Array.from( atob( text ), c => c.charCodeAt( 0 ) ).buffer;
	const stream = frames.map( ( [at, data] ) => [ at, decode( data ) ] );
	const welcome = opening && decode( opening.welcome );
	const entry = opening?.entry.map( decode ) ?? [], ready = opening?.ready.map( decode ) ?? [];
	const opcodes = stream.map( ( [, data] ) => new DataView( data ).getUint16( 0, true ) );
	const opcodeOf = data => {
		const bytes = ArrayBuffer.isView( data ) ?
			new Uint8Array( data.buffer, data.byteOffset, data.byteLength ) :
			new Uint8Array( data );
		return bytes[0] | (bytes[1] << 8);
	};
	const replay = self.__replay = {
		hello: null,
		t0: null,
		asked: 0,
		answered: 0,
		heldSince: null,
		dropping: false,
		dropped: 0,
		delivered: 0,
		total: stream.length,
		done: null,
		late: 0,
		sockets: 0,
		at: 0
	};
	// Each frame's lateness, by index: the player reads it after the world opens.
	const lateness = self.__replayLate = new Float32Array( stream.length );
	// The socket that asked to enter; the player starts its stream.
	let world = null;
	self.__replayStart = () => world?.start();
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
		send( data ) {
			replay.hello ??= now();
			const opcode = opcodeOf( data );
			if ( opcode === 0x0009 ) replay.asked++;
			if ( opcode === 0x0009 && replay.t0 !== null ) this.pump();
			if ( !opening ) return this.start();
			if ( opcode === 0x0001 ) return this.hand( [ welcome ] );
			if ( opcode === 0x0006 ) return this.enter();
			if ( opcode === 0x3012 ) this.hand( ready );
		}
		// The entry, to the socket the stream will then run on.
		enter() {
			world = this;
			this.hand( entry );
		}
		// The opening's frames, after the send that asked for them returns.
		hand( messages ) {
			setTimeout( () => {
				for ( const message of messages ) this.onmessage?.( { data: message.slice( 0 ) } );
			} );
		}
		start() {
			if ( replay.t0 !== null ) return;
			replay.t0 = now();
			this.pump();
		}
		pump() {
			if ( this.readyState !== 1 ) return;
			clearTimeout( this.timer );
			const elapsed = now() - replay.t0;
			while ( replay.delivered < stream.length && stream[replay.delivered][0] <= elapsed ) {
				if ( this.held() ) return void (this.timer = setTimeout( () => this.pump(), 50 ));
				this.deliver( elapsed );
			}
			if ( replay.delivered === stream.length ) return void (replay.done = now());
			this.timer = setTimeout( () => this.pump(), Math.max( 0, stream[replay.delivered][0] - elapsed ) );
		}
		// The next frame is a predicted-move answer the client has not asked
		// for yet: wait, up to a second, then let it be dropped.
		held() {
			if ( opcodes[replay.delivered] !== 0x000a || replay.answered < replay.asked ) return false;
			replay.heldSince ??= now();
			if ( now() - replay.heldSince < 1000 ) return true;
			replay.dropping = true;
			return false;
		}
		deliver( elapsed ) {
			const index = replay.delivered++, [at, data] = stream[index];
			replay.late = Math.max( replay.late, elapsed - at );
			lateness[index] = elapsed - at;
			replay.at = at;
			replay.heldSince = null;
			if ( opcodes[index] === 0x000a ) replay.answered++;
			if ( !replay.dropping ) return void this.onmessage?.( { data: data.slice( 0 ) } );
			replay.dropping = false;
			replay.dropped++;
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
