/*
===========================================================================

target-decal.test.mjs - anchor the target to its presented actor at a sector seam

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createSelection } = await import( "../../src/engine/runtime/runtime-selection.ts" );

test("a held monster and its target ring share the displayed side of a sector boundary", () => {
	const monster = { gid: 17, regionId: 0x664c, x: 13, y: 0, z: 829, heading: 0 };
	const body = { regionId: 0x664b, x: 1800, y: 20, z: 701 };
	const ground = { ...body, x: 1740, angle: 0 };
	let move = false, missing = false;
	const owner = createSelection( {
		gameplay: () => /** @type {any} */ ({
			selectionDecal: move ? { kind: "ground", pose: ground } : { kind: "target", gid: 17, slot: 1 }
		}),
		read: gid => /** @type {any} */ (missing ? undefined : monster),
		displayed: gid => gid === 17 ? body : undefined,
		roomHides: () => false,
		blindHeld: () => false,
		companionsBlind: () => false
	} );
	assert.deepEqual( owner.decal( "world" )?.pose, { ...body, angle: 0 } );
	missing = true;
	assert.equal( owner.decal( "world" ), null );
	move = true;
	assert.deepEqual( owner.decal( "world" )?.pose, ground );
});
