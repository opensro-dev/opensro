/*
===========================================================================

decor.ts - decorations a shard's own program gives a character

Port-only, custom (server SRO_DECOR_URL, off by default;
docs/features/SHARD_DECOR.md). The server tells every client what the online
characters wear, and where the pictures are. This repository holds no such
picture: the client plays whatever sheets the book at that address describes.

===========================================================================
*/

/*
================
DecorWords

Words in a colour, 0xRRGGBB. With an end colour they run from one to the other.
================
*/
export interface DecorWords {
	readonly text: string;
	readonly color: number;
	readonly end?: number;
}

/*
================
DecorSheet

A sheet of the book by its name, the colour a tinted one takes, and its
strength in percent.
================
*/
export interface DecorSheet {
	readonly sheet: string;
	readonly tint: number;
	readonly strength: number;
}

/*
================
CharacterDecor

What one character wears; anything missing is not worn. lead stands before the
name and tag before a chat line's sender. plate plays around the name, badge
beside it, board behind what the character says and weapon along its weapon.
================
*/
export interface CharacterDecor {
	readonly name: string;
	readonly lead?: DecorWords;
	readonly tag?: DecorWords;
	readonly plate?: DecorSheet;
	readonly badge?: DecorSheet;
	readonly board?: DecorSheet;
	readonly weapon?: DecorSheet;
}

export interface DecorRoster {
	/** The address of the book of sheets; empty is none. */
	readonly book: string;
	readonly worn: readonly CharacterDecor[];
}

/*
================
SheetLoop

How a sheet plays: equal pictures row by row, all of them within seconds. A
tinted one holds shares instead of colours: red of white, green of the wearer's
colour, blue of that colour with its channels turned once.
================
*/
export interface SheetLoop {
	readonly columns: number;
	readonly rows: number;
	readonly frames: number;
	readonly seconds: number;
	readonly tinted: boolean;
}

/*
================
DecorPanel

A sheet drawn in parts, in UI units along x and y: a negative part stretches,
the others keep their size. gain multiplies the picture's stored alpha, and pad
is how far a board reaches past the words' own strip.
================
*/
export interface DecorPanel {
	readonly texture: string;
	readonly loop: SheetLoop;
	readonly gain: number;
	readonly pad: number;
	readonly x: readonly number[];
	readonly y: readonly number[];
}

export interface DecorBadge {
	readonly texture: string;
	readonly loop: SheetLoop;
	readonly size: number;
}

/*
================
DecorBlade

The weapon the light sheets were drawn around, in their own units: its length
and half its width, how far the picture reaches past its lower end, its tip and
its sides.
================
*/
export interface DecorBlade {
	readonly length: number;
	readonly edge: number;
	readonly guard: number;
	readonly tip: number;
	readonly side: number;
}

/*
================
DecorLight

The light of one weapon: a sheet for one held at its end and one for a weapon
held near its middle. Each has the pictures behind the metal first, then as
many over it.
================
*/
export interface DecorLight {
	readonly end: ImageBitmap;
	readonly middle: ImageBitmap;
	readonly loop: SheetLoop;
	readonly blade: DecorBlade;
}

/*
================
DecorLights

A light by its weapon's plus; undefined until its sheets are here, and below
the first plus that has one. key differs whenever an answer may.
================
*/
export interface DecorLights {
	readonly key: string;
	at( plus: number ): DecorLight | undefined;
}

/*
================
DecorPictures

The sheets as their owner hands them out (runtime/decor). Asking loads.
================
*/
export interface DecorPictures {
	/** Whether what can be drawn changed since the last call. */
	open( book: string ): boolean;
	/** A layout of the whole interface begins: what it does not ask for may go. */
	layout(): void;
	plate( sheet: string, width: number, height: number ): DecorPanel | undefined;
	board( sheet: string ): DecorPanel | undefined;
	badge( sheet: string ): DecorBadge | undefined;
	lights( sheet: string ): DecorLights | undefined;
}
