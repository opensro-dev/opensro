// Port-only, custom. Table speech has its own output so it never enters game recordings.
export function createTableVoice(
	seatNow: () => number,
	editing: () => boolean,
	name: ( gid: number ) => string | undefined,
	send: ( seat: number, audio: Uint8Array ) => void
) {
	const panel = document.createElement( "div" );
	panel.id = "table-voice";
	panel.style.cssText =
		"position:fixed;top:7%;left:50%;transform:translateX(-50%);z-index:10;display:flex;align-items:center;gap:6px;background:linear-gradient(#412c1bf5,#170f0bf5);border:1px solid #aa874e;box-shadow:0 2px 6px #0009,inset 0 0 0 2px #1c120c;padding:5px 8px;color:#ffe5a7;font:14px Georgia,serif;user-select:none";
	const status = document.createElement( "span" );
	status.setAttribute( "aria-live", "polite" );
	const talk = document.createElement( "button" ), mute = document.createElement( "button" );
	for ( const button of [ talk, mute ] ) {
		button.style.cssText =
			"font:inherit;color:#fff4d0;border:1px solid #b3985c;background:#52391f;padding:4px 9px;cursor:pointer;touch-action:none";
	}
	talk.title = "Hold V or press and hold here. Only your table can hear you.";
	panel.append( status, talk, mute );
	const life = new AbortController(), options = { signal: life.signal, capture: true };
	let seat = -1, held = "", generation = 0, muted = false, error = "";
	let stream: MediaStream | undefined, input: AudioWorkletNode | undefined;
	let context: AudioContext | undefined, loaded: Promise<void> | undefined;
	const speakers = new Map<number, number>();
	function output() {
		context ??= new AudioContext( { sampleRate: 16000, latencyHint: "interactive" } );
		if ( context.state === "suspended" ) void context.resume().catch( () => {} );
		return context;
	}
	function stop() {
		generation++;
		held = "";
		if ( input ) {
			input.port.onmessage = null;
			input.disconnect();
			input.port.close();
			input = undefined;
		}
		stream?.getTracks().forEach( t => t.stop() );
		stream = undefined;
	}
	function close() {
		stop();
		speakers.clear();
		if ( context ) void context.close();
		context = undefined;
		loaded = undefined;
	}
	function label( node: HTMLElement, text: string ) {
		if ( node.textContent !== text ) node.textContent = text;
	}
	function update() {
		const next = seatNow();
		if ( next !== seat ) {
			close();
			seat = next;
			error = "";
			if ( seat < 0 ) panel.remove();
			else {
				document.body.append( panel );
				if ( !muted && window.AudioContext ) output();
			}
		}
		if ( seat < 0 ) return;
		if ( held && (document.hidden || editing() && held === "key" || document.querySelector( "dialog[open]" )) ) {
			stop();
		}
		const active: string[] = [];
		for ( const [id, end] of speakers ) {
			if ( end + .25 < (context?.currentTime ?? 0) ) speakers.delete( id );
			else active.push( name( id ) || "Guest" );
		}
		const title = seat >= 22 ? "Banquet · 8 seats" : "Table voice";
		label( status, error || (active.length ? active.join( ", " ) + " speaking" : title) );
		label( talk, stream ? "Speaking…" : held ? "Allow microphone…" : "Hold V to talk" );
		talk.style.background = stream ? "#24643f" : "#52391f";
		talk.disabled = muted;
		talk.hidden = muted;
		label( mute, muted ? "Enable voice" : "Mute table" );
	}
	async function start( source: string ) {
		if ( held || seat < 0 || muted || seatNow() !== seat || document.hidden ) return;
		held = source;
		error = "";
		const token = ++generation;
		try {
			if ( !navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode ) throw Error( "unsupported" );
			const ctx = output();
			loaded ??= ctx.audioWorklet.addModule( new URL( "./voice-capture.js", import.meta.url ) );
			await loaded;
			if ( token !== generation ) return;
			const mic = await navigator.mediaDevices.getUserMedia( {
				audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }
			} );
			if ( token !== generation || seatNow() !== seat ) {
				mic.getTracks().forEach( t => t.stop() );
				if ( token === generation ) stop();
				return;
			}
			stream = mic;
			mic.getAudioTracks()[0]?.addEventListener( "ended", () => {
				if ( token === generation ) stop();
			} );
			input = new AudioWorkletNode( ctx, "table-mic", { numberOfOutputs: 0 } );
			input.port.onmessage = ( { data } ) => {
				if ( token === generation && seat === seatNow() && !document.hidden ) send( seat, data );
			};
			ctx.createMediaStreamSource( mic ).connect( input );
		} catch ( e ) {
			if ( token !== generation ) return;
			stop();
			loaded = undefined;
			error = e instanceof Error && e.message === "unsupported" ?
				"Use HTTPS or localhost" :
				e instanceof DOMException && e.name === "NotAllowedError" ?
				"Mic blocked · allow in browser" :
				"Mic unavailable";
		}
		update();
	}
	mute.onclick = () => {
		muted = !muted;
		close();
		error = "";
		if ( !muted ) output();
		update();
	};
	talk.onpointerdown = e => {
		if ( e.button !== 0 || !e.isPrimary ) return;
		e.preventDefault();
		talk.setPointerCapture( e.pointerId );
		void start( "pointer" );
	};
	talk.onpointerup = talk.onpointercancel = talk.onlostpointercapture = () => {
		if ( held === "pointer" ) stop();
	};
	talk.oncontextmenu = e => e.preventDefault();
	window.addEventListener( "keydown", e => {
		if (
			seat < 0 || muted || e.code !== "KeyV" || e.isComposing || e.ctrlKey || e.metaKey || e.altKey ||
			editing() || document.querySelector( "dialog[open]" ) ||
			(e.target instanceof Element && e.target.closest( "input,textarea,[contenteditable=true]" ))
		) return;
		e.preventDefault();
		e.stopImmediatePropagation();
		if ( !e.repeat ) void start( "key" );
	}, options );
	window.addEventListener( "keyup", e => {
		if ( e.code === "KeyV" && held === "key" ) {
			stop();
			e.stopImmediatePropagation();
		}
	}, options );
	window.addEventListener( "blur", stop, options );
	window.addEventListener( "pagehide", stop, options );
	document.addEventListener( "visibilitychange", stop, options );
	const timer = window.setInterval( update, 100 );
	return {
		receive( audio: Uint8Array ): void {
			const ctx = context;
			if (
				!ctx || muted || seat < 0 || seatNow() !== seat || audio.length !== 1029 ||
				audio[4] !== Math.min( 11, seat >> 1 )
			) return;
			const gid = new DataView( audio.buffer, audio.byteOffset ).getUint32( 0, true );
			const now = ctx.currentTime, at = speakers.get( gid ) ?? 0;
			if ( ctx.state !== "running" || at > now + .4 ) return;
			const buffer = ctx.createBuffer( 1, 1024, 16000 ), channel = buffer.getChannelData( 0 );
			for ( let i = 0; i < 1024; i++ ) {
				const sample = audio[i + 5]! - 128;
				channel[i] = Math.sign( sample ) * (256 ** (Math.abs( sample ) / 127) - 1) / 255;
			}
			const source = ctx.createBufferSource();
			source.buffer = buffer;
			source.connect( ctx.destination );
			const when = at > now ? at : now + .095;
			source.start( when );
			speakers.set( gid, when + buffer.duration );
		},
		dispose() {
			window.clearInterval( timer );
			life.abort();
			close();
			panel.remove();
		}
	};
}
