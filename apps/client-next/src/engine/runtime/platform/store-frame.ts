/*
===========================================================================

store-frame.ts - a shard's own store page, in a frame over the game

Port-only, custom (SRO_STORE_PAGE, off by default; contracts/store-page.ts).
The frame is transparent and covers the window: the page draws what it likes,
and through a hole it leaves one sees the canvas, where the game draws the
mannequin. The page is loaded at the first F10 and kept. Until it answers, the
keys stay with the game, so F10 and Escape close a page that never comes.

===========================================================================
*/
import type { StorePageAction, StorePageMessage, StorePageState, StorePageView } from "@/engine/contracts/store-page";
import type { UiTexture } from "@/engine/contracts/texture";
import type { UiRect } from "@/engine/contracts/ui";
import { decodeNativeTextureLevel } from "@/engine/foundation/assets/native-texture";
import { storePageAction } from "@/engine/foundation/ui/store-page";

const TITLE = "Store";
const WAITING = "Opening the store\u2026 Press F10 to close.";
// Above the canvas and its controls, under the notices.
const LAYER = 1010;
const COVER = `position:fixed;inset:0;z-index:${LAYER};width:100%;height:100%;border:0;background:transparent`;
const NOTE = `position:fixed;left:50%;top:50%;z-index:${LAYER};transform:translate(-50%,-50%);color:#f5f5f7;` +
	"font:15px/1.4 system-ui,sans-serif;pointer-events:none";

/*
================
StoreFrameDeps

toUi turns CSS pixels into the UI's own. focusGame gives the keys back.
cursor is the game's pointer as a CSS value.
================
*/
export interface StoreFrameDeps {
	readonly send: ( action: StorePageAction ) => void;
	readonly toUi: ( rect: UiRect ) => UiRect;
	readonly focusGame: () => void;
	readonly cursor: () => string;
	readonly signal: AbortSignal;
}

/*
================
plainImage

An icon as something a message can carry.
================
*/
function plainImage( image: UiTexture ): ImageData | ImageBitmap {
	if ( image instanceof ImageBitmap || image instanceof ImageData ) return image;
	return new ImageData( new Uint8ClampedArray( decodeNativeTextureLevel( image, 0 ) ), image.width, image.height );
}

/*
================
changedFields
================
*/
function changedFields( last: StorePageState | undefined, next: StorePageState ): Partial<StorePageState> | null {
	const rows = Object.entries( next ).filter( ( [key, value] ) =>
		!last || last[key as keyof StorePageState] !== value
	);
	return rows.length ? Object.fromEntries( rows ) : null;
}

/*
================
createStoreFrame
================
*/
export function createStoreFrame( deps: StoreFrameDeps ) {
	const { signal } = deps;
	const note = document.createElement( "div" );
	note.style.cssText = NOTE;
	note.textContent = WAITING;
	note.hidden = true;
	document.body.append( note );
	let frame: HTMLIFrameElement | null = null, address = "", origin = "", ready = false;
	let view: StorePageView | undefined, told: StorePageState | undefined;
	let wanted: readonly string[] = [], iconRevision = -1;
	const sent = new Set<string>();

	/*
	================
	post

	Only the page the shard named hears it, not one its frame moved on to.
	================
	*/
	function post( message: StorePageMessage ) {
		frame?.contentWindow?.postMessage( message, origin );
	}

	/*
	================
	load
	================
	*/
	function load( url: string ) {
		frame?.remove();
		frame = document.createElement( "iframe" );
		frame.title = TITLE;
		frame.style.cssText = COVER;
		frame.allow = "clipboard-write";
		frame.src = url;
		address = url;
		origin = new URL( url, location.href ).origin;
		ready = false;
		document.body.append( frame );
	}

	/*
	================
	tellPictures

	Each icon once: the page keeps what it got.
	================
	*/
	function tellPictures( now: StorePageView ) {
		if ( now.iconRevision === iconRevision ) return;
		iconRevision = now.iconRevision;
		const fresh = wanted.filter( path => now.icons.has( path ) && !sent.has( path ) );
		if ( !fresh.length ) return;
		for ( const path of fresh ) sent.add( path );
		post( {
			kind: "pictures",
			pictures: fresh.map( path => ({ path, image: plainImage( now.icons.get( path )! ) }) )
		} );
	}

	/*
	================
	tell
	================
	*/
	function tell() {
		if ( !view || !ready ) return;
		if ( !told ) {
			post( { kind: "open", cursor: deps.cursor() } );
			frame!.focus( { preventScroll: true } );
		}
		const changed = changedFields( told, view.state );
		told = view.state;
		if ( changed ) post( { kind: "state", changed } );
		tellPictures( view );
	}

	/*
	================
	show

	A page that has not answered stays unseen: it may be the browser's own
	error page.
	================
	*/
	function show( open: boolean ) {
		if ( frame ) {
			frame.hidden = !open;
			frame.style.visibility = ready ? "visible" : "hidden";
		}
		note.hidden = !open || ready;
	}

	/*
	================
	close
	================
	*/
	function close() {
		const held = document.activeElement === frame;
		if ( told ) post( { kind: "close" } );
		told = undefined;
		show( false );
		if ( held ) deps.focusGame();
	}

	/*
	================
	receive
	================
	*/
	function receive( action: StorePageAction ) {
		if ( action.kind === "ready" ) {
			ready = true;
			told = undefined;
			sent.clear();
			iconRevision = -1;
			show( !!view );
			return tell();
		}
		if ( !view ) return;
		if ( action.kind === "pictures" ) {
			wanted = action.paths;
			iconRevision = -1;
		}
		if ( action.kind === "stage" && action.rect ) {
			return deps.send( { kind: "stage", rect: deps.toUi( action.rect ) } );
		}
		deps.send( action );
	}

	window.addEventListener( "message", event => {
		if ( !frame || event.source !== frame.contentWindow || event.origin !== origin ) return;
		const action = storePageAction( event.data );
		if ( action ) receive( action );
	}, { signal } );

	return {
		/*
		================
		present

		The open store, or undefined for none.
		================
		*/
		present( next: StorePageView | undefined ) {
			if ( next === view ) return;
			const last = view;
			view = next;
			if ( !next ) return close();
			// A page that never answered gets another chance at the next F10.
			if ( next.url !== address || !last && !ready ) load( next.url );
			if ( !last ) show( true );
			tell();
		}
	};
}
