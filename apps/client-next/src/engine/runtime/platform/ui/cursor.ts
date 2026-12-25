/*
===========================================================================

cursor.ts - the retail mouse cursor, presented by the browser

Retail 0xA15AF0 uses SetCursor. Give the browser the extracted cursor and
hotspot; it owns pointer presentation independently of game frames outside
editor interaction. Admit the image when a press on an editor begins (its
pointerdown), before the click can focus it and before Windows can hide
the native pointer. Keep that owner through focused editing/selection;
never hand off on keys. A pointer only passing over an editor keeps the
browser's cursor: the image follows pointer events a frame behind it, and
on hover that lag is all a player gets (owner 2026-11-20, the renewal
mall's search bar). The cursor files
are browser-loaded PNGs decoded from the native DIBs
(scripts/core/extract_client_cursors.py): every browser draws a PNG cursor, and
Safari drew no .cur at all (BUG-068). CCursorManager_SetVisible (A15A70)
owns whether any cursor stands at all - SetCursor(handle) or SetCursor(NULL);
the /ms console command (690C40 case 0x1E) is its only caller.

Retail loads every cursor resource when the cursor manager starts, so a
glyph change is immediate. A CSS cursor URL is fetched only the first time
a rule names it, and until it arrives the browser draws the fallback
system arrow: hovering a teleport gate showed the arrow, then the gate
cursor. So every world cursor is fetched and decoded at creation, the
decoded images are held for the page's life (keeping them in the
browser's memory cache), and a rule never names a cursor whose image is
not ready: the glyph already shown stays until it is.

===========================================================================
*/
import { cursorAssetUrl } from "@/engine/foundation/assets/native-assets";
import { cursorPreloadUrls, presentableCursor } from "@/engine/foundation/ui/cursor-preload";
import type { WorldCursor } from "@/engine/foundation/ui/world-cursor";

const DEFAULT_CURSOR: WorldCursor = 0x95;
// SetCursor(NULL): no pointer anywhere, the editing caret included.
const CURSOR_HIDDEN_RULE = "html,html *{cursor:none!important}";
const EDITABLE_INPUT_TYPES = [
	"text",
	"search",
	"url",
	"tel",
	"email",
	"password",
	"number",
	"date",
	"datetime-local",
	"month",
	"time",
	"week"
];

/*
================
hotspotOf

The hotspot extracted with each retail cursor resource.
================
*/
function hotspotOf( value: WorldCursor ): string {
	if ( value === 0x96 ) return "11 10";
	if ( value === 0x98 ) return "2 26";
	if ( value === 0x99 ) return "9 6";
	if ( value === 0x9a ) return "9 4";
	if ( value === 0xa6 ) return "0 0";
	if ( value === 0xa1 ) return "0 0";
	if ( value === 0xa3 ) return "15 15";
	return "2 1";
}

/*
================
cursorCss

The plain cursor for a frame, whose page has an address of its own.
================
*/
function cursorCss(): string {
	const url = new URL( cursorAssetUrl( DEFAULT_CURSOR ), document.baseURI ).href;
	return `url("${url}") ${hotspotOf( DEFAULT_CURSOR )},auto`;
}

/*
================
cursorRule
================
*/
function cursorRule( value: WorldCursor ): string {
	return `html,html *{cursor:url("${cursorAssetUrl( value )}") ${hotspotOf( value )},auto!important}` +
		`html[data-sro-cursor-mode="editing"],html[data-sro-cursor-mode="editing"] *{cursor:none!important}`;
}

// The decoded cursor images, held for the page's life: a held image
// keeps its resource in the memory cache the CSS cursor rule reads.
const heldCursorImages: HTMLImageElement[] = [];

/*
================
editable
================
*/
function editable( target: EventTarget | null ): boolean {
	if ( target instanceof HTMLInputElement ) return !target.disabled && EDITABLE_INPUT_TYPES.includes( target.type );
	if ( target instanceof HTMLTextAreaElement ) return !target.disabled;
	return target instanceof HTMLElement && target.isContentEditable;
}

/*
================
createCursor
================
*/
export function createCursor() {
	const lifetime = new AbortController(),
		style = document.createElement( "style" ),
		typing = document.createElement( "img" );
	style.textContent = cursorRule( DEFAULT_CURSOR );
	typing.alt = "";
	typing.setAttribute( "aria-hidden", "true" );
	typing.dataset.typingCursor = "";
	typing.hidden = true;
	typing.style.cssText =
		"position:fixed;left:0;top:0;pointer-events:none;z-index:2147483647;image-rendering:pixelated;will-change:transform";
	let point: readonly [number, number] | null = null;
	let worldCursor: WorldCursor = DEFAULT_CURSOR, shownCursor: WorldCursor = DEFAULT_CURSOR, mouseButtons = 0;
	// The world cursors whose images are decoded (preloadCursors).
	const ready = new Set<WorldCursor>();
	// The cursor manager's +0x20 byte, standing from construction.
	let visible = true;

	/*
	================
	world
	================
	*/
	function world() {
		const wanted = worldCursor === 0x99 && (mouseButtons & 1) ? 0x9a : worldCursor;
		const value = presentableCursor( wanted, shownCursor, ready );
		if ( value === shownCursor ) return;
		shownCursor = value;
		document.documentElement.dataset.sroWorldCursor = value.toString( 16 );
		style.textContent = visible ? cursorRule( value ) : CURSOR_HIDDEN_RULE;
	}

	/*
	================
	present

	hit is the element under the pointer when the caller already knows it
	(a pointer event's own hit test); otherwise the current point is
	hit-tested here. elementFromPoint forces a synchronous layout, so it must
	not run on every pointer move.
	================
	*/
	function present( target: EventTarget | null = document.activeElement, hit?: Element | null ) {
		// Focus is not the start of an editor gesture: the press precedes it.
		// While the primary button is down, hit-test the current point rather
		// than retaining a potentially removed UI element or trusting
		// event.target while an element owns pointer capture. A pointer that
		// only passes over an editor is not a gesture and needs no hit test.
		const pressing = (mouseButtons & 1) !== 0;
		const hovered = !pressing ?
			null :
			hit !== undefined ?
			hit :
			point ?
			document.elementFromPoint( point[0], point[1] ) :
			null;
		const editing = visible && !!point && !document.hidden && typing.complete && typing.naturalWidth > 0 &&
			(editable( target ) || editable( hovered ));
		if ( editing ) {
			const transform = `translate(${point![0] - 2}px, ${point![1] - 1}px)`;
			if ( typing.style.transform !== transform ) typing.style.transform = transform;
		}
		if ( typing.hidden === editing ) typing.hidden = !editing;
		if ( editing ) {
			if ( document.documentElement.dataset.sroCursorMode !== "editing" ) {
				document.documentElement.dataset.sroCursorMode = "editing";
			}
		} else if ( document.documentElement.dataset.sroCursorMode ) {
			delete document.documentElement.dataset.sroCursorMode;
		}
	}

	/*
	================
	leave
	================
	*/
	function leave() {
		point = null;
		mouseButtons = 0;
		world();
		present();
	}

	/*
	================
	pointer
	================
	*/
	function pointer( event: PointerEvent ) {
		if ( event.pointerType !== "mouse" ) {
			if ( event.type === "pointerdown" ) leave();
			return;
		}
		point = [ event.clientX, event.clientY ];
		mouseButtons = event.buttons;
		world();
		// An uncaptured event's target is the browser's own hit at this point.
		// While an element holds capture (the camera drag on the canvas, a
		// dragged control) no editor under the pointer can take the gesture, so
		// none is hovered.
		const target = event.target instanceof Element ? event.target : null;
		present( document.activeElement, target && !target.hasPointerCapture( event.pointerId ) ? target : null );
	}

	typing.addEventListener( "load", () => present(), { signal: lifetime.signal } );
	typing.addEventListener( "error", () => present(), { signal: lifetime.signal } );
	window.addEventListener( "pointerover", pointer, { signal: lifetime.signal, capture: true } );
	window.addEventListener( "pointermove", pointer, { signal: lifetime.signal, capture: true } );
	window.addEventListener( "pointerdown", pointer, { signal: lifetime.signal, capture: true } );
	window.addEventListener( "pointerup", pointer, { signal: lifetime.signal, capture: true } );
	window.addEventListener( "focusin", event => present( event.target ), { signal: lifetime.signal } );
	window.addEventListener( "focusout", event => present( event.relatedTarget ), { signal: lifetime.signal } );
	window.addEventListener( "pointercancel", leave, { signal: lifetime.signal } );
	window.addEventListener( "blur", leave, { signal: lifetime.signal } );
	document.documentElement.addEventListener( "pointerleave", leave, { signal: lifetime.signal } );
	document.addEventListener( "visibilitychange", () => {
		if ( document.hidden ) leave();
	}, { signal: lifetime.signal } );
	document.head.append( style );
	document.body.append( typing );
	typing.src = cursorAssetUrl( DEFAULT_CURSOR );
	// The default glyph's rule stands from the start (the browser fetches
	// it with the page); the others wait for their images.
	ready.add( DEFAULT_CURSOR );
	for ( const [value, url] of cursorPreloadUrls() ) {
		const image = new Image();
		heldCursorImages.push( image );
		image.src = url;
		// A cursor whose image failed still has to stand when asked for:
		// the rule names it, the browser retries and draws its fallback
		// meanwhile, as before this preload.
		const admit = () => {
			if ( lifetime.signal.aborted ) return;
			ready.add( value );
			world();
		};
		image.decode().then( admit, admit );
	}
	return {
		world( value: WorldCursor ) {
			worldCursor = value;
			world();
		},
		/*
		================
		setVisible

		A15A70: an unchanged value does nothing; otherwise the stored byte
		flips and the cursor comes back as the current glyph or goes away.
		================
		*/
		setVisible( value: boolean ) {
			if ( value === visible ) return;
			visible = value;
			style.textContent = visible ? cursorRule( shownCursor ) : CURSOR_HIDDEN_RULE;
			present();
		},
		css: cursorCss,
		dispose() {
			lifetime.abort();
			typing.remove();
			style.remove();
			delete document.documentElement.dataset.sroCursorMode;
			delete document.documentElement.dataset.sroWorldCursor;
		}
	};
}
