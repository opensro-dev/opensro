/*
===========================================================================

updates-client.mjs - the development tab's "update available" notice

Served by updates-plugin.mjs and loaded by the dev page, independent of the
game runtime so the notice survives a failed renderer. Only a page opened
with ?diagnostics polls: normal play keeps its loaded source snapshot
without development chrome. A restart or a change to a loaded source shows
a banner; a change to generated resources, or an error while a notice is
up, makes it a full overlay.

===========================================================================
*/

const DIAGNOSTICS_PARAM = "diagnostics";
const POLL_INTERVAL_MS = 4000;
const POLL_TIMEOUT_MS = 5000;
const ALWAYS_LOADED = [ "/src/bootstrap.ts", "/index.html", "/" ];
const SWALLOWED_EVENTS = [ "pointerdown", "pointerup", "mousedown", "mouseup", "keydown", "keyup" ];
const BUTTON_STYLE = "font:inherit;padding:7px 12px;border:1px solid #be9560;border-radius:6px;background:#fff3dc;" +
	"color:#251b10;cursor:pointer;pointer-events:auto";
const NOTICE_STYLE = "position:fixed;z-index:2147483647;font:13px/1.5 system-ui;color:#fff3dc;box-sizing:border-box;";
const OVERLAY_STYLE = "inset:0;background:#101014ed;display:grid;place-content:center;padding:24px;";
const BANNER_STYLE = "top:96px;left:50%;transform:translateX(-50%);width:max-content;max-width:calc(100vw - 24px);" +
	"background:#241e17f5;border:1px solid #be9560;border-radius:9px;padding:10px;box-shadow:0 4px 18px #0008;" +
	"pointer-events:none;";
const PANEL_STYLE = "max-width:640px;display:flex;align-items:center;gap:12px";
const TEXT_STYLE = "min-width:0;flex:1;overflow-wrap:anywhere";
const ACTIONS_STYLE = "display:flex;align-items:center;gap:8px;flex:none";

/*
================
pathname

A resource URL's path, or null when it does not parse.
================
*/
function pathname( value ) {
	try {
		return new URL( value, location.origin ).pathname;
	} catch {
		return null;
	}
}

/*
================
remember
================
*/
function remember( updates, entries ) {
	for ( const entry of entries ) updates.loaded.add( pathname( entry.name ) );
}

/*
================
isClosed
================
*/
function isClosed( updates ) {
	return updates.state.kind === "dismissed" || updates.state.kind === "disposed";
}

/*
================
clear
================
*/
function clear( updates ) {
	updates.node?.remove();
	updates.node = null;
}

/*
================
button
================
*/
function button( label, action ) {
	const node = document.createElement( "button" );
	node.type = "button";
	node.textContent = label;
	node.style.cssText = BUTTON_STYLE;
	node.addEventListener( "click", event => {
		event.stopPropagation();
		action();
	} );
	return node;
}

/*
================
noticeActions

The Reload and dismiss buttons.
================
*/
function noticeActions( updates ) {
	const actions = document.createElement( "div" );
	actions.style.cssText = ACTIONS_STYLE;
	const reload = button( "Reload", () => {
		reload.disabled = true;
		reload.textContent = "Reloading…";
		location.reload();
	} );
	reload.style.whiteSpace = "nowrap";
	reload.dataset.devUpdateReload = "";
	actions.append( reload );
	const close = button( "×", updates.dismiss );
	close.setAttribute( "aria-label", "Dismiss update for this page" );
	actions.append( close );
	return actions;
}

/*
================
noticeNode
================
*/
function noticeNode( updates, reason, urgent ) {
	const node = document.createElement( "section" );
	node.dataset.devUpdate = urgent ? "overlay" : "banner";
	node.setAttribute( "role", urgent ? "dialog" : "status" );
	node.setAttribute( "aria-label", "Development update" );
	node.style.cssText = NOTICE_STYLE + (urgent ? OVERLAY_STYLE : BANNER_STYLE);
	const panel = document.createElement( "div" );
	panel.style.cssText = PANEL_STYLE;
	const text = document.createElement( "span" );
	text.textContent = `${
		urgent ? "This dev tab is stale" : "Dev update available"
	}: ${reason}. Reload when you are ready.`;
	panel.append( text );
	text.style.cssText = TEXT_STYLE;
	panel.append( noticeActions( updates ) );
	node.append( panel );
	// Keep pointer and keyboard events on the development controls out of gameplay.
	for ( const event of SWALLOWED_EVENTS ) panel.addEventListener( event, e => e.stopPropagation() );
	return node;
}

/*
================
show

An urgent notice is never downgraded, and the same notice is not redrawn.
================
*/
function show( updates, reason, urgent = false ) {
	const state = updates.state;
	if ( isClosed( updates ) ) return;
	if ( state.kind === "notice" && state.urgent && !urgent ) return;
	if ( state.kind === "notice" && state.reason === reason && state.urgent === urgent ) return;
	updates.state = { kind: "notice", reason, urgent };
	clear( updates );
	updates.node = noticeNode( updates, reason, urgent );
	(document.body ?? document.documentElement).append( updates.node );
}

/*
================
isStatus

The endpoint's answer, shape-checked before it is believed.
================
*/
function isStatus( value ) {
	if ( !value || typeof value.sessionId !== "string" || typeof value.resources !== "string" ) return false;
	return Number.isSafeInteger( value.generation ) && value.generation >= 0;
}

/*
================
touchesLoaded

Whether a change names a source this page loaded. A server that does not
list its changes, or lists one that does not parse, counts as relevant.
================
*/
function touchesLoaded( updates, changed ) {
	if ( !Array.isArray( changed ) ) return true;
	return changed.some( file =>
		typeof file !== "string" || pathname( file ) === null || updates.loaded.has( pathname( file ) )
	);
}

/*
================
judge

What one status says about this tab.
================
*/
function judge( updates, value ) {
	if ( value.sessionId !== updates.boot.sessionId ) {
		show( updates, "the dev server restarted", updates.first );
		return;
	}
	if ( value.resources !== updates.boot.resources ) {
		show( updates, "generated resources changed", true );
		return;
	}
	if ( value.generation <= updates.acked ) return;
	if ( touchesLoaded( updates, value.changed ) ) show( updates, "loaded source changed", updates.first );
	else updates.acked = value.generation;
}

/*
================
fetchStatus

The endpoint's answer, or undefined for a failed request.
================
*/
async function fetchStatus( updates, signal ) {
	const response = await fetch( `${updates.endpoint}?since=${updates.acked}`, { cache: "no-store", signal } );
	return response.ok ? response.json() : undefined;
}

/*
================
poll

One request in flight at a time. Offline or restarting is not proof of
staleness, so a failed request says nothing.
================
*/
async function poll( updates ) {
	if ( updates.flight || isClosed( updates ) ) return;
	const controller = new AbortController();
	updates.flight = controller;
	const deadline = setTimeout( () => controller.abort(), POLL_TIMEOUT_MS );
	try {
		const value = await fetchStatus( updates, controller.signal );
		if ( value === undefined || controller.signal.aborted || isClosed( updates ) || !isStatus( value ) ) return;
		judge( updates, value );
		updates.first = false;
	} catch {
		// Offline/restarting is not proof of staleness.
	} finally {
		clearTimeout( deadline );
		if ( updates.flight === controller ) updates.flight = null;
	}
}

/*
================
listen

Add or remove every page listener the notice keeps.
================
*/
function listen( updates, method ) {
	document[method]( "visibilitychange", updates.focus );
	window[method]( "focus", updates.focus );
	window[method]( "error", updates.error );
	window[method]( "unhandledrejection", updates.error );
	window[method]( "pagehide", updates.dispose );
}

/*
================
dispose
================
*/
function dispose( updates ) {
	if ( updates.state.kind !== "dismissed" ) updates.state = { kind: "disposed" };
	clearInterval( updates.timer );
	updates.flight?.abort();
	updates.observer.disconnect();
	clear( updates );
	listen( updates, "removeEventListener" );
}

/*
================
installDevUpdates

Returns the disposer.
================
*/
export function installDevUpdates( boot, endpoint ) {
	if ( !new URLSearchParams( location.search ).has( DIAGNOSTICS_PARAM ) ) return () => {};
	const updates = {
		boot,
		endpoint,
		state: { kind: "current" },
		acked: boot.generation,
		first: true,
		flight: null,
		timer: null,
		node: null,
		observer: null,
		loaded: new Set( ALWAYS_LOADED )
	};
	updates.dispose = () => dispose( updates );
	updates.dismiss = () => {
		updates.state = { kind: "dismissed" };
		dispose( updates );
	};
	updates.focus = () => {
		if ( document.visibilityState === "visible" ) void poll( updates );
	};
	updates.error = () => {
		if ( updates.state.kind === "notice" ) show( updates, updates.state.reason, true );
	};
	remember( updates, performance.getEntriesByType( "resource" ) );
	updates.observer = new PerformanceObserver( list => remember( updates, list.getEntries() ) );
	updates.observer.observe( { type: "resource", buffered: true } );
	listen( updates, "addEventListener" );
	updates.timer = setInterval( () => void poll( updates ), POLL_INTERVAL_MS );
	void poll( updates );
	return updates.dispose;
}
