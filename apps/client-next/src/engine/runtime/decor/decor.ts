/*
===========================================================================

decor.ts - owner of the decorations' sheets

Port-only, custom (contracts/decor.ts). Loads the book at the address the
server named, and its sheets when somebody in view wears them. Without an
address nothing here runs.

A sheet is large, so few are held: the interface's by their bytes, the weapons'
by their number. What nobody asked for lately makes room; if everything is in
use, the next one is not drawn. A failed load is tried again after a while.

The interface's sheets go to the renderer, which closes them. The weapons' are
borrowed by assembled characters that may outlive an entry here, so they are
only let go of, never closed.

===========================================================================
*/
import type { DecorBadge, DecorLight, DecorLights, DecorPanel, DecorPictures } from "@/engine/contracts/decor";
import type { UiTexture } from "@/engine/contracts/texture";
import { type BookLights, type BookPanel, type DecorBook, readDecorBook } from "@/engine/foundation/decor/decor-book";

const RETRY_MS = 60_000;
const LOAD_TIMEOUT_MS = 30_000;
// A third of the interface's texture memory (device/ui.ts).
const UI_BYTES = 24 << 20;
const PIXEL_BYTES = 4;
// Weapon sheets held together, and how long one stays that nobody asks for.
const MAX_LIGHTS = 8;
const LIGHT_IDLE_MS = 20_000;
// A UI texture's name; no asset path begins like it.
const TEXTURE_PREFIX = "decor:";
// The sheets are numbers as much as pictures: no colour management.
const DECODING: ImageBitmapOptions = { premultiplyAlpha: "none", colorSpaceConversion: "none" };

/*
================
DecorPorts

now and load are the browser's own unless a test gives others.
================
*/
export interface DecorPorts {
	readonly origin: string;
	readonly publish: ( id: string, image: UiTexture | null ) => void;
	readonly now?: () => number;
	readonly load?: {
		readonly book: ( url: string ) => Promise<unknown>;
		readonly image: ( url: string ) => Promise<ImageBitmap>;
	};
}

/*
================
UiSheet

bytes is 0 until the sheet is here; pass is the layout that last asked for it.
================
*/
interface UiSheet {
	bytes: number;
	pass: number;
	retryAt: number;
}

interface LightSheet {
	light?: DecorLight;
	askedAt: number;
	retryAt: number;
}

/*
================
browserLoad
================
*/
function browserLoad(): NonNullable<DecorPorts["load"]> {
	const get = ( url: string ) =>
		fetch( url, { credentials: "omit", signal: AbortSignal.timeout( LOAD_TIMEOUT_MS ) } ).then( response => {
			if ( !response.ok ) throw Error( `${url} answered ${response.status}` );
			return response;
		} );
	return {
		book: url => get( url ).then( response => response.json() ),
		image: url => get( url ).then( response => response.blob() ).then( blob => createImageBitmap( blob, DECODING ) )
	};
}

/*
================
misfit

How far a panel is from the size it is wanted in: 0 is that size.
================
*/
function misfit( panel: BookPanel, width: number, height: number ): number {
	const drawn = ( parts: readonly number[] ) => -parts.reduce( ( sum, part ) => sum + Math.min( 0, part ), 0 );
	const away = ( wanted: number, own: number ) => Math.abs( Math.log( Math.max( 1, wanted ) / own ) );
	return away( width, drawn( panel.x ) ) + away( height, drawn( panel.y ) );
}

/*
================
createDecorPictures
================
*/
export function createDecorPictures( ports: DecorPorts ): DecorPictures & { dispose(): void; } {
	const now = ports.now ?? (() => performance.now()), load = ports.load ?? browserLoad();
	const sheets = new Map<string, UiSheet>(), lights = new Map<string, LightSheet>();
	const families = new Map<string, DecorLights>();
	let address = "", base = "", book: DecorBook | null = null, bookRetryAt = 0, loading = false;
	// Rises with every new address: what an older one still loads is dropped.
	let generation = 0, revision = 0, told = 0, pass = 0, disposed = false;

	/*
	================
	clear
	================
	*/
	function clear() {
		for ( const [file, sheet] of sheets ) if ( sheet.bytes ) ports.publish( TEXTURE_PREFIX + file, null );
		sheets.clear();
		lights.clear();
		families.clear();
		book = null;
		loading = false;
		generation++;
		revision++;
	}

	/*
	================
	loadBook
	================
	*/
	function loadBook() {
		const own = generation;
		loading = true;
		load.book( base ).then( value => {
			if ( own !== generation ) return;
			book = readDecorBook( value );
			loading = false;
			revision++;
		} ).catch( error => {
			if ( own !== generation ) return;
			loading = false;
			bookRetryAt = now() + RETRY_MS;
			console.warn( "[decor]", error );
		} );
	}

	/*
	================
	makeRoom

	Whether the interface may hold so many bytes more. Sheets the last layout
	did not ask for go first, the oldest before the others.
	================
	*/
	function makeRoom( bytes: number ): boolean {
		let held = [ ...sheets.values() ].reduce( ( sum, sheet ) => sum + sheet.bytes, 0 );
		const idle = [ ...sheets ].filter( ( [, sheet] ) => sheet.bytes && sheet.pass < pass );
		idle.sort( ( [, a], [, b] ) => a.pass - b.pass );
		for ( const [file, sheet] of idle ) {
			if ( held + bytes <= UI_BYTES ) break;
			ports.publish( TEXTURE_PREFIX + file, null );
			sheets.delete( file );
			held -= sheet.bytes;
		}
		return held + bytes <= UI_BYTES;
	}

	/*
	================
	admit
	================
	*/
	function admit( file: string, sheet: UiSheet, image: ImageBitmap ) {
		const bytes = image.width * image.height * PIXEL_BYTES;
		if ( !makeRoom( bytes ) ) {
			image.close();
			sheet.retryAt = now() + RETRY_MS;
			return;
		}
		sheet.bytes = bytes;
		ports.publish( TEXTURE_PREFIX + file, image );
		revision++;
	}

	/*
	================
	uiSheet

	Whether a sheet of the interface can be drawn; asking loads it.
	================
	*/
	function uiSheet( file: string ): boolean {
		const sheet = sheets.get( file ) ?? { bytes: 0, pass, retryAt: 0 };
		sheets.set( file, sheet );
		sheet.pass = pass;
		if ( sheet.bytes || now() < sheet.retryAt ) return sheet.bytes > 0;
		const own = generation;
		sheet.retryAt = Infinity;
		load.image( new URL( file, base ).href ).then( image => {
			if ( own === generation ) admit( file, sheet, image );
			else image.close();
		} ).catch( error => {
			sheet.retryAt = now() + RETRY_MS;
			console.warn( "[decor]", error );
		} );
		return false;
	}

	/*
	================
	family

	The lights of one name. A new object whenever one of its sheets arrives, so
	that whoever compares it dresses its character again.
	================
	*/
	function family( name: string ): DecorLights {
		revision++;
		const made = { key: `${name}@${revision}`, at: ( plus: number ) => lightAt( name, plus ) };
		families.set( name, made );
		return made;
	}

	/*
	================
	lightRoom
	================
	*/
	function lightRoom(): boolean {
		for ( const [key, entry] of lights ) {
			if ( lights.size < MAX_LIGHTS ) break;
			if ( now() - entry.askedAt > LIGHT_IDLE_MS ) lights.delete( key );
		}
		return lights.size < MAX_LIGHTS;
	}

	/*
	================
	lightAt

	The light of a weapon of plus: the last file serves every higher one.
	================
	*/
	function lightAt( name: string, plus: number ): DecorLight | undefined {
		const row = book?.lights.get( name ), blade = book?.blade;
		if ( !row || !blade || plus < row.plus ) return undefined;
		const step = Math.min( Math.floor( plus ) - row.plus, row.end.length - 1 ), key = `${name}:${step}`;
		const entry = lights.get( key ) ?? (lightRoom() ? { askedAt: 0, retryAt: 0 } as LightSheet : undefined);
		if ( !entry ) return undefined;
		lights.set( key, entry );
		entry.askedAt = now();
		if ( entry.light || now() < entry.retryAt ) return entry.light;
		loadLight( name, row, step, entry );
		return undefined;
	}

	/*
	================
	loadLight
	================
	*/
	function loadLight( name: string, row: BookLights, step: number, entry: LightSheet ) {
		const own = generation, blade = book!.blade!;
		const image = ( file: string ) => load.image( new URL( file, base ).href );
		entry.retryAt = Infinity;
		Promise.all( [ image( row.end[step]! ), image( row.middle[step]! ) ] ).then( ( [end, middle] ) => {
			if ( own !== generation ) return;
			entry.light = { end, middle, loop: row.loop, blade };
			family( name );
		} ).catch( error => {
			entry.retryAt = now() + RETRY_MS;
			console.warn( "[decor]", error );
		} );
	}

	/*
	================
	panelOf
	================
	*/
	function panelOf( { file, ...panel }: BookPanel ): DecorPanel {
		return { ...panel, texture: TEXTURE_PREFIX + file };
	}

	return {
		/*
		================
		open

		Asked every step: another address drops everything the last one gave. Says
		whether the pictures changed since it was last asked.
		================
		*/
		open( next: string ): boolean {
			if ( disposed ) return false;
			if ( next !== address ) {
				clear();
				address = next;
				bookRetryAt = 0;
				base = next ? new URL( next, ports.origin ).href : "";
			}
			if ( base && !book && !loading && now() >= bookRetryAt ) loadBook();
			const changed = revision !== told;
			told = revision;
			return changed;
		},
		layout() {
			pass++;
		},
		/*
		================
		plate

		The size nearest the wanted one; until it is here, any other that is.
		================
		*/
		plate( name: string, width: number, height: number ): DecorPanel | undefined {
			const sizes = [ ...(book?.plates.get( name ) ?? []) ];
			sizes.sort( ( a, b ) => misfit( a, width, height ) - misfit( b, width, height ) );
			const nearest = sizes[0];
			if ( !nearest ) return undefined;
			if ( uiSheet( nearest.file ) ) return panelOf( nearest );
			const held = sizes.find( size => sheets.get( size.file )?.bytes );
			return held && uiSheet( held.file ) ? panelOf( held ) : undefined;
		},
		/*
		================
		board
		================
		*/
		board( name: string ): DecorPanel | undefined {
			const known = book?.boards.get( name );
			return known && uiSheet( known.file ) ? panelOf( known ) : undefined;
		},
		/*
		================
		badge
		================
		*/
		badge( name: string ): DecorBadge | undefined {
			const known = book?.badges.get( name );
			if ( !known || !uiSheet( known.file ) ) return undefined;
			return { texture: TEXTURE_PREFIX + known.file, loop: known.loop, size: known.size };
		},
		/*
		================
		lights
		================
		*/
		lights( name: string ): DecorLights | undefined {
			if ( !book?.lights.has( name ) ) return undefined;
			return families.get( name ) ?? family( name );
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			if ( disposed ) return;
			clear();
			disposed = true;
		}
	};
}
