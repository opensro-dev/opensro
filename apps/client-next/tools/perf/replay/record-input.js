/*
===========================================================================

record-input.js - DevTools console recorder, part 2 of 2: the input

Paste into the DevTools console with the context set to "top" (the page),
after record-wire.js. Posts every mouse button, move and wheel, every key,
the window's size and pixel ratio, and every /api/ answer the page
fetches itself (guild crests) to the wire recorder on the
"sro-record" BroadcastChannel, stamped on the same clock
(performance.timeOrigin + now). When the page's runtime is bound
(globalThis.__playableRuntime: record.mjs binds it), the orbit camera
(yaw, pitch, distance) is posted too, once per drawn frame that changed
it: the player keeps the replayed camera on it. The camera, clicks and
windows replay from this input as they happened. Start it after login:
keys typed from here on (chat included) are in the file.

Listens in the capture phase and changes nothing; stop.js in the worker
tells it to remove its listeners.

===========================================================================
*/
(() => {
	if ( window.__sroInput ) return "already recording input";
	const channel = new BroadcastChannel( "sro-record" ), at = () => performance.timeOrigin + performance.now();
	const mods = e => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
	const pointer = e => ({ x: e.clientX, y: e.clientY, button: e.button, buttons: e.buttons, mods: mods( e ) });
	const key = e => ({
		key: e.key,
		code: e.code,
		keyCode: e.keyCode,
		mods: mods( e ),
		repeat: e.repeat,
		location: e.location
	});
	const fields = {
		mousemove: pointer,
		mousedown: pointer,
		mouseup: pointer,
		wheel: e => ({ ...pointer( e ), dx: e.deltaX, dy: e.deltaY, deltaMode: e.deltaMode }),
		keydown: key,
		keyup: key
	};
	const view = () =>
		channel.postMessage( {
			kind: "view",
			view: { t: at(), width: innerWidth, height: innerHeight, dpr: devicePixelRatio }
		} );
	const b64 = buffer => {
		const bytes = new Uint8Array( buffer );
		let text = "";
		for ( let i = 0; i < bytes.length; i += 0x8000 ) {
			text += String.fromCharCode.apply( null, bytes.subarray( i, i + 0x8000 ) );
		}
		return btoa( text );
	};
	const pageFetch = window.fetch;
	window.fetch = async ( input, init ) => {
		const url = String( input instanceof Request ? input.url : input ), t = at();
		const response = await pageFetch.call( window, input, init );
		if ( !new URL( url, location.href ).pathname.startsWith( "/api/" ) ) return response;
		response.clone().arrayBuffer().then( body =>
			channel.postMessage( {
				kind: "http",
				entry: {
					t,
					url: new URL( url, location.href ).href,
					method: init?.method ?? "GET",
					request: null,
					status: response.status,
					contentType: response.headers.get( "content-type" ),
					body: b64( body )
				}
			} ), () => {} );
		return response;
	};
	const listeners = Object.entries( fields ).map( ( [type, read] ) => {
		const listener = e => channel.postMessage( { kind: "input", event: { t: at(), type, ...read( e ) } } );
		window.addEventListener( type, listener, { capture: true, passive: true } );
		return [ type, listener ];
	} );
	window.addEventListener( "resize", view );
	// The camera witness, sampled once per drawn frame; a frame that left it
	// where it was posts nothing.
	let camera = null, cameraFrame = 0;
	const sampleCamera = () => {
		cameraFrame = requestAnimationFrame( sampleCamera );
		let now;
		try {
			now = globalThis.__playableRuntime?.camera?.();
		} catch {
			return;
		}
		if ( !now ) return;
		if ( camera && camera.yaw === now.yaw && camera.pitch === now.pitch && camera.distance === now.distance ) {
			return;
		}
		camera = { yaw: now.yaw, pitch: now.pitch, distance: now.distance };
		channel.postMessage( { kind: "camera", camera: { t: at(), ...camera } } );
	};
	sampleCamera();
	channel.onmessage = event => {
		if ( event.data?.kind !== "stop" ) return;
		cancelAnimationFrame( cameraFrame );
		for ( const [type, listener] of listeners ) window.removeEventListener( type, listener, { capture: true } );
		window.removeEventListener( "resize", view );
		window.fetch = pageFetch;
		channel.close();
		delete window.__sroInput;
	};
	view();
	window.__sroInput = true;
	return "input recording: switch back to sro-simulation, press Enter on your character, play, then paste stop.js there";
})();
