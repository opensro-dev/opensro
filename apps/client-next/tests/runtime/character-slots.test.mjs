/*
===========================================================================

character-slots.test.mjs - the presented actors as persistent slots

createCharacterSlots (character-slots.ts) keeps one slot per live gid and
names only the slots whose record or clock changed (#6049 S3). These pin
the contract the renderer's ingest trusts (contracts/character.ts
CharacterSlots): born slots are dirty, a held line is clean, a freed index
is reused only on a later frame, and order is publication order.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createCharacterSlots } = await import(
	sourceFileUrl( "src/engine/runtime/characters/character-slots.ts" ).href
);
const { SLOT_BORN, SLOT_RECORD, SLOT_CLOCK } = await import(
	sourceFileUrl( "src/engine/contracts/character.ts" ).href
);
const { lineTime } = await import( sourceFileUrl( "src/engine/foundation/animation/actor-clock.ts" ).href );

const actor = gid => Object.freeze( { gid, model: "m" } );

/*
================
ingest

What the renderer does after reading a publication: clear the bits.
================
*/
function ingest( publication ) {
	const dirty = [ ...publication.dirty ];
	for ( const index of dirty ) publication.slots[index].changed = 0;
	return dirty;
}

test("the first publication bears every actor, the next unchanged one is clean", () => {
	const book = createCharacterSlots(), a = actor( 1 ), b = actor( 2 );
	const first = book.publish( [ a, b ], undefined, 1 );
	assert.deepEqual( [ ...first.dirty ], [ 0, 1 ] );
	assert.equal( first.slots[0].changed, SLOT_BORN | SLOT_RECORD | SLOT_CLOCK );
	assert.deepEqual( [ ...first.order ], [ 0, 1 ] );
	const order = first.order;
	ingest( first );
	const second = book.publish( [ a, b ], undefined, 2 );
	assert.deepEqual( [ ...second.dirty ], [] );
	assert.equal( second.order, order, "the same order array while the order holds" );
});

test("a new record and a moved unlined time are dirty; a held line is clean", () => {
	const book = createCharacterSlots(),
		a = actor( 1 ),
		line = { at: 1, time: 0, rate: 1, weight: 1, weightRate: 0, end: 1e308 };
	const entry = s => ({ time: lineTime( line, s ), clock: line });
	ingest( book.publish( [ a ], new Map( [ [ a, entry( 1 ) ] ] ), 1 ) );
	assert.deepEqual( [ ...book.publish( [ a ], new Map( [ [ a, entry( 1.5 ) ] ] ), 1.5 ).dirty ], [] );
	const off = book.publish( [ a ], new Map( [ [ a, { time: 0.75, clock: line } ] ] ), 2 );
	assert.equal( off.slots[0].changed, SLOT_CLOCK, "a time the line does not give is a clock change" );
	ingest( off );
	ingest( book.publish( [ a ], new Map( [ [ a, { time: 1 } ] ] ), 2.1 ) );
	assert.equal( book.publish( [ a ], new Map( [ [ a, { time: 1.1 } ] ] ), 2.2 ).slots[0].changed, SLOT_CLOCK );
	const moved = actor( 1 );
	assert.equal( book.publish( [ moved ], undefined, 2.3 ).slots[0].changed & SLOT_RECORD, SLOT_RECORD );
});

test("a freed index is reused only on a later frame, and order follows publication", () => {
	const book = createCharacterSlots(), a = actor( 1 ), b = actor( 2 ), c = actor( 3 );
	ingest( book.publish( [ a, b ], undefined, 1 ) );
	const gone = book.publish( [ b, c ], undefined, 2 );
	assert.deepEqual( [ ...gone.freed ], [ 0 ] );
	assert.equal( gone.slots[0], undefined );
	assert.deepEqual( [ ...gone.order ], [ 1, 2 ], "c is born at the end, not into the index a left this frame" );
	ingest( gone );
	const d = actor( 4 ), later = book.publish( [ d, b, c ], undefined, 3 );
	assert.deepEqual( [ ...later.order ], [ 0, 1, 2 ], "the hole is reused the frame after" );
	assert.equal( later.slots[0].changed & SLOT_BORN, SLOT_BORN );
});

test("a slot left uningested stays dirty, and a gid published twice throws", () => {
	const book = createCharacterSlots(), a = actor( 1 );
	book.publish( [ a ], undefined, 1 );
	assert.deepEqual( [ ...book.publish( [ a ], undefined, 2 ).dirty ], [ 0 ] );
	assert.throws( () => book.publish( [ a, actor( 1 ) ], undefined, 3 ), /identity violation/ );
});
