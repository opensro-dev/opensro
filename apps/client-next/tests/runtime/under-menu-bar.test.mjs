/*
===========================================================================

under-menu-bar.test.mjs - v1.696 underbar arithmetic and routes

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { expPercent, expSegments, extPageSlot, MENU_ROWS } = await import(
	"../../src/engine/foundation/ui/under-menu-bar.ts"
);
const { hotbarSlot } = await import( "../../src/engine/foundation/gameplay/quickslots.ts" );

test("experience readout and segmented fills", () => {
	assert.equal( expPercent( 0, 0 ), 0 );
	assert.equal( expPercent( 45, 1000 ), 4.5 );
	assert.equal( expPercent( 1000, 1000 ), 99.99 );
	for ( const [percent, full, segment] of [ [ 0, 0, 0 ], [ 4.5, 0, 45 ], [ 45.67, 4, 56 ], [ 99.99, 9, 99 ] ] ) {
		const result = expSegments( percent );
		assert.equal( result.full, full );
		assert.equal( result.segmentPercent, segment );
		assert.deepEqual(
			result.fills,
			Array.from( { length: 10 }, ( _, i ) => Math.max( 0, Math.min( 1, percent / 10 - i ) ) )
		);
	}
});

test("quickslot pages and menu routes", () => {
	assert.deepEqual( [
		extPageSlot( 1, 0, 0 ),
		extPageSlot( 1, 3, 9 ),
		extPageSlot( 2, 0, 0 ),
		extPageSlot( 2, 3, 9 )
	], [ 41, 80, 81, 120 ] );
	assert.deepEqual( [ hotbarSlot( 0, 0 ), hotbarSlot( 0, 1 ), hotbarSlot( 3, 10 ) ], [ 0, 1, 40 ] );
	assert.deepEqual( MENU_ROWS.map( row => row.id ), [
		83,
		93,
		96,
		99,
		102,
		105,
		108,
		111,
		114,
		115,
		104,
		127,
		117,
		123,
		126
	] );
	assert.equal( MENU_ROWS.find( row => row.id === 83 )?.target, "toggle-window:Party" );
	assert.equal( MENU_ROWS.find( row => row.id === 115 )?.target, "toggle-window:Craft recipes" );
	assert.equal( MENU_ROWS.find( row => row.id === 127 )?.target, "open-window:Title" );
});
