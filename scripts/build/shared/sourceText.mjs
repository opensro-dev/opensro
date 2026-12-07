/*
===========================================================================

sourceText.mjs - a source file's text, read once while it is unchanged

The code stamps (codeStamp.mjs, scriptReach.mjs) read every module of a
closure, and the variant runner asks for one closure a step: the same
shared modules were read and parsed again for each of r205's 46 steps.
A long-lived process (codeStampWorker.mjs) keeps each file's text, and
what was derived from it, for as long as its size and modification time
(to the nanosecond) are unchanged; a file that moved is read again. A
one-shot process gains the same within its single call.

===========================================================================
*/
import { readFile, stat } from "node:fs/promises";

const texts = new Map();
const derived = new Map();
export const sourceCounts = { reads: 0, hits: 0 };

/*
================
sourceText

The file's text as UTF-8, from memory while its stat is unchanged.
================
*/
export async function sourceText( file ) {
	const info = await stat( file, { bigint: true } );
	const key = `${info.size}:${info.mtimeNs}`;
	const known = texts.get( file );
	if ( known !== undefined && known.key === key ) {
		sourceCounts.hits += 1;
		return known.text;
	}
	const text = await readFile( file, "utf8" );
	sourceCounts.reads += 1;
	texts.set( file, { key, text } );
	return text;
}

/*
================
derivedFrom

What make() derives from a file's text (a parse, a match list), kept
beside the text it came from: computed again only when the text was
read again. kind names the derivation, so two of them never collide.
================
*/
export async function derivedFrom( kind, file, make ) {
	const text = await sourceText( file );
	const slot = `${kind}\0${file}`;
	const known = derived.get( slot );
	if ( known !== undefined && known.text === text ) return known.value;
	const value = make( text );
	derived.set( slot, { text, value } );
	return value;
}
