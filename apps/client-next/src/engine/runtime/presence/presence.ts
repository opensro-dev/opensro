/*
===========================================================================

presence.ts - the page's minute presence report to the world session

Port-only, custom (owner 2026-12-11; foundation/gameplay/presence.ts
owns the tally and the wire form). Listens on the window for the input
the browser marks trusted, notes whether the tab stayed visible and
focused, and every PRESENCE_REPORT_MS hands the minute's counts to the
worker, which sends them only while the world is ready. Nothing but
counts leaves the page.

===========================================================================
*/

import { createPresenceTally, PRESENCE_REPORT_MS, type PresenceReport } from "@/engine/foundation/gameplay/presence";

// The input events that count as a person's: walking and fighting are
// clicks, the camera is the wheel and the keys.
const INPUT_EVENTS = [ "pointerdown", "keydown", "wheel" ] as const;

export interface PresencePorts {
	session( command: { kind: "presence"; report: PresenceReport; } ): void;
}

/*
================
createPresenceReporter
================
*/
export function createPresenceReporter( ports: PresencePorts ) {
	// A runtime with no page window (the headless runtime tests, a
	// worker) has no person to count: it reports nothing.
	if ( typeof window === "undefined" || typeof document === "undefined" ) return { dispose() {} };
	const tally = createPresenceTally();
	// Cleared by a hide or a blur, set again at the minute's start.
	let shown = pageShown();
	const onInput = ( event: Event ) => {
		if ( event.isTrusted ) tally.input();
	};
	const onMove = ( event: PointerEvent ) => {
		if ( event.isTrusted ) tally.move( event.clientX, event.clientY );
	};
	const onHidden = () => {
		shown = false;
	};
	for ( const kind of INPUT_EVENTS ) window.addEventListener( kind, onInput, { capture: true, passive: true } );
	window.addEventListener( "pointermove", onMove, { capture: true, passive: true } );
	window.addEventListener( "blur", onHidden );
	document.addEventListener( "visibilitychange", onHidden );
	// One timer re-armed each minute (no interval: the capability gate
	// owns none).
	let timer: ReturnType<typeof setTimeout>;
	const report = () => {
		const minute = tally.take( shown && pageShown(), navigator.webdriver === true );
		shown = pageShown();
		ports.session( { kind: "presence", report: minute } );
		timer = setTimeout( report, PRESENCE_REPORT_MS );
	};
	timer = setTimeout( report, PRESENCE_REPORT_MS );

	return {
		/*
		================
		dispose
		================
		*/
		dispose() {
			clearTimeout( timer );
			for ( const kind of INPUT_EVENTS ) window.removeEventListener( kind, onInput, { capture: true } );
			window.removeEventListener( "pointermove", onMove, { capture: true } );
			window.removeEventListener( "blur", onHidden );
			document.removeEventListener( "visibilitychange", onHidden );
		}
	};
}

/*
================
pageShown

Visible and focused; a page stub without hasFocus (the runtime tests')
counts as focused, as its visibility alone decides.
================
*/
function pageShown(): boolean {
	const focused = typeof document.hasFocus !== "function" || document.hasFocus();
	return document.visibilityState === "visible" && focused;
}
