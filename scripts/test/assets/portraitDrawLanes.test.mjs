/*
===========================================================================

portraitDrawLanes.test.mjs - the portrait pages fit the free memory

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import {
	KEPT_FREE_MB,
	MAX_DRAW_LANES,
	PAGE_MEMORY_MB,
	portraitDrawLanes
} from "../../build/char/portraitDrawLanes.mjs";

test("a machine with memory to spare draws on every page that pays", () => {
	assert.equal( portraitDrawLanes( KEPT_FREE_MB + MAX_DRAW_LANES * PAGE_MEMORY_MB ), MAX_DRAW_LANES );
	assert.equal( portraitDrawLanes( 64 * 1024 ), MAX_DRAW_LANES );
});

test("the pages leave the kept memory free", () => {
	assert.equal( portraitDrawLanes( KEPT_FREE_MB + 2 * PAGE_MEMORY_MB ), 2 );
	assert.equal( portraitDrawLanes( KEPT_FREE_MB + 3 * PAGE_MEMORY_MB - 1 ), 2 );
});

test("one page always draws", () => {
	assert.equal( portraitDrawLanes( 0 ), 1 );
});
