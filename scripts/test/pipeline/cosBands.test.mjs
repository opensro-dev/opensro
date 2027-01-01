/*
===========================================================================

cosBands.test.mjs - which companions get a model and a HUD row

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { shownCosBand } from "../../build/shared/cosBands.mjs";

const BANDS = 32;

test("the six native bands and the two siege engines are shown, nothing else", () => {
	const bands = Array.from( { length: BANDS }, ( _, band ) => band );
	assert.deepEqual( bands.filter( shownCosBand ), [ 1, 2, 3, 4, 5, 6, 10, 11 ] );
});
