/*
===========================================================================

stop.js - DevTools console recorder: stop and hand over the file

Paste into the "sro-simulation" context. Stops the input recorder, puts
the game's own WebSocket, WebTransport and fetch back (the open socket
keeps running), and answers with the counts and a blob: link. Open the
link and save the file as <name>.sroreplay.json; play it with
tools/perf/replay/player.mjs.

===========================================================================
*/
(() => {
	const r = self.__sroRec;
	if ( !r ) return "not recording";
	r.channel.postMessage( { kind: "stop" } );
	r.channel.close();
	Object.assign( self, r.orig );
	delete self.__sroRec;
	r.rec.stoppedAt = new Date().toISOString();
	const blob = new Blob( [ JSON.stringify( r.rec ) ], { type: "application/octet-stream" } );
	const frames = r.rec.sockets.reduce( ( n, s ) => n + s.in.length, 0 );
	self.__sroLink = URL.createObjectURL( blob );
	return [
		`${frames} frames, ${r.rec.input.length} input events, ${r.rec.views.length} window sizes, ${
			(blob.size / 1e6).toFixed( 1 )
		} MB`,
		self.__sroLink
	];
})();
