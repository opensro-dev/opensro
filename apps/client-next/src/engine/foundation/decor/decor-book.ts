/*
===========================================================================

decor-book.ts - reads the book of sheets and what a character wears

Port-only, custom (contracts/decor.ts, docs/features/SHARD_DECOR.md). Both are
JSON of the shard's own program. A sheet or a decoration that cannot be read is
left out, and the others stay: a picture is never worth a session.

===========================================================================
*/
import type { CharacterDecor, DecorBlade, DecorSheet, DecorWords, SheetLoop } from "@/engine/contracts/decor";

const MAX_TEXT = 32;
const MAX_NAME = 64;
const MAX_COLOR = 0xffffff;
const FIRST_PRINTED = 0x20;
const LAST_PRINTED = 0x7e;
const FULL_STRENGTH = 100;
const MAX_STRENGTH = 200;
// The UI shader's range: a gain and a double strength fill the alpha together.
export const MAX_GAIN = 2;
const MAX_FRAMES = 256;
const MAX_SECONDS = 600;
// A part, a size or a pad in UI units, and a light's sizes in its own.
const MAX_UNITS = 1024;
const MAX_LIGHT_UNITS = 4096;
const MAX_PARTS = 9;
const MAX_FILES = 32;
const MAX_PLUS = 255;

type Row = Readonly<Record<string, unknown>>;

/*
================
BookPanel

A panel and the file of its sheet.
================
*/
export interface BookPanel {
	readonly file: string;
	readonly loop: SheetLoop;
	readonly gain: number;
	readonly pad: number;
	readonly x: readonly number[];
	readonly y: readonly number[];
}
export interface BookBadge {
	readonly file: string;
	readonly loop: SheetLoop;
	readonly size: number;
}

/*
================
BookLights

The files of a light, the first for a weapon of plus, each next for one more.
================
*/
export interface BookLights {
	readonly plus: number;
	readonly loop: SheetLoop;
	readonly end: readonly string[];
	readonly middle: readonly string[];
}

/*
================
DecorBook

plates holds each sheet's sizes: it is drawn in the one nearest its place.
================
*/
export interface DecorBook {
	readonly plates: ReadonlyMap<string, readonly BookPanel[]>;
	readonly boards: ReadonlyMap<string, BookPanel>;
	readonly badges: ReadonlyMap<string, BookBadge>;
	readonly lights: ReadonlyMap<string, BookLights>;
	readonly blade?: DecorBlade;
}

function row( value: unknown ): Row {
	return value !== null && typeof value === "object" ? value as Row : {};
}

function within( value: unknown, low: number, high: number ): value is number {
	return typeof value === "number" && value >= low && value <= high;
}

/*
================
fileName

A plain name beside the book, never a way to another place.
================
*/
function fileName( value: unknown ): value is string {
	return typeof value === "string" && value.length <= MAX_NAME && /^[\w-]+\.(?:webp|png)$/.test( value );
}

/*
================
sheetLoop

Undefined unless all pictures of the sheet can be told; layers is how many runs
of frames it holds.
================
*/
function sheetLoop( value: Row, layers: number, tinted: boolean ): SheetLoop | undefined {
	const { frames, columns, seconds } = value;
	if (
		!within( frames, 1, MAX_FRAMES ) || !within( columns, 1, MAX_FRAMES ) || !within( seconds, 0, MAX_SECONDS ) ||
		seconds === 0 || !Number.isInteger( frames ) || !Number.isInteger( columns )
	) return undefined;
	return { columns, rows: Math.ceil( frames * layers / columns ), frames, seconds, tinted };
}

/*
================
parts

A line of parts of which at least one keeps its size and one stretches.
================
*/
function parts( value: unknown ): value is readonly number[] {
	return Array.isArray( value ) && value.length <= MAX_PARTS &&
		value.every( part => within( part, -MAX_UNITS, MAX_UNITS ) && part !== 0 ) &&
		value.some( part => part < 0 ) && value.some( part => part > 0 );
}

/*
================
panel

look says what all sizes of a sheet have in common.
================
*/
function panel( value: unknown, look: Row ): BookPanel | undefined {
	const own = row( value ), { file, x, y, pad = 0 } = own, { gain = 1 } = look;
	const loop = sheetLoop( own, 1, look.tinted === true );
	if (
		!loop || !fileName( file ) || !parts( x ) || !parts( y ) || !within( pad, 0, MAX_UNITS ) ||
		!within( gain, 0, MAX_GAIN )
	) return undefined;
	return { file, loop, gain, pad, x, y };
}

function badge( value: unknown ): BookBadge | undefined {
	const own = row( value ), { file, size } = own, loop = sheetLoop( own, 1, false );
	return loop && fileName( file ) && within( size, 1, MAX_UNITS ) ? { file, loop, size } : undefined;
}

function lights( value: unknown ): BookLights | undefined {
	const own = row( value ), { plus, end, middle } = own, loop = sheetLoop( own, 2, false );
	const files = ( list: unknown ): list is readonly string[] =>
		Array.isArray( list ) && list.length > 0 && list.length <= MAX_FILES && list.every( fileName );
	if ( !loop || !within( plus, 0, MAX_PLUS ) || !files( end ) || !files( middle ) || end.length !== middle.length ) {
		return undefined;
	}
	return { plus, loop, end, middle };
}

function blade( value: unknown ): DecorBlade | undefined {
	const { length, edge, guard, tip, side } = row( value );
	const size = ( units: unknown ): units is number => within( units, 1, MAX_LIGHT_UNITS );
	if ( !size( length ) || !size( edge ) || !size( guard ) || !size( tip ) || !size( side ) || edge >= side ) {
		return undefined;
	}
	return { length, edge, guard, tip, side };
}

/*
================
section

The readable entries of one part of the book.
================
*/
function section<T>( value: unknown, read: ( entry: unknown ) => T | undefined ): ReadonlyMap<string, T> {
	return new Map(
		Object.entries( row( value ) ).flatMap( ( [name, entry] ) => {
			const known = read( entry );
			return known ? [ [ name, known ] as const ] : [];
		} )
	);
}

/*
================
readDecorBook
================
*/
export function readDecorBook( value: unknown ): DecorBook {
	const { plate, words, side, weapon, blade: drawn } = row( value );
	const sizes = ( entry: unknown ) => {
		const look = row( entry ), list = Array.isArray( look.sizes ) ? look.sizes : [];
		const known = list.flatMap( size => panel( size, look ) ?? [] );
		return known.length ? known : undefined;
	};
	return {
		plates: section( plate, sizes ),
		boards: section( words, entry => panel( entry, row( entry ) ) ),
		badges: section( side, badge ),
		lights: section( weapon, lights ),
		blade: blade( drawn )
	};
}

/*
================
decorWords

Printed ASCII, as the game's own names are.
================
*/
function decorWords( value: unknown ): DecorWords | undefined {
	const { text, color, end } = row( value );
	if ( typeof text !== "string" || !text || text.length > MAX_TEXT || !within( color, 0, MAX_COLOR ) ) {
		return undefined;
	}
	const printed = [ ...text ].every( letter => within( letter.charCodeAt( 0 ), FIRST_PRINTED, LAST_PRINTED ) );
	if ( !printed ) return undefined;
	return { text, color, ...(within( end, 0, MAX_COLOR ) ? { end } : {}) };
}

function decorSheet( value: unknown ): DecorSheet | undefined {
	const { sheet, tint = MAX_COLOR, strength = FULL_STRENGTH } = row( value );
	if ( typeof sheet !== "string" || !sheet || sheet.length > MAX_NAME ) return undefined;
	if ( !within( tint, 0, MAX_COLOR ) || !within( strength, 0, MAX_STRENGTH ) ) return undefined;
	return { sheet, tint, strength };
}

/*
================
readCharacterDecor
================
*/
export function readCharacterDecor( name: string, json: string ): CharacterDecor {
	let value: Row = {};
	try {
		value = row( JSON.parse( json ) );
	} catch {
		// Not JSON: the character wears nothing.
	}
	const lead = decorWords( value.lead ), tag = decorWords( value.tag );
	const plate = decorSheet( value.plate ), badgeSheet = decorSheet( value.badge );
	const board = decorSheet( value.board ), weapon = decorSheet( value.weapon );
	return {
		name,
		...(lead ? { lead } : {}),
		...(tag ? { tag } : {}),
		...(plate ? { plate } : {}),
		...(badgeSheet ? { badge: badgeSheet } : {}),
		...(board ? { board } : {}),
		...(weapon ? { weapon } : {})
	};
}
