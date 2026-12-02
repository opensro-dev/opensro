/*
===========================================================================

skeletonBoneLookup.test.mjs - a mesh bone binds to its skeleton as native does

The native skeleton lookup compares bone names with _stricmp and takes the
first bone in skeleton order, so an authored mesh whose bone differs from
the skeleton only in case ("Forearm" against "ForeArm") still binds.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { findBone } from "../../build/char/formats.mjs";

/*
================
skeleton

The shape parseBsk returns, reduced to the fields findBone reads.
================
*/
function skeleton( names ) {
	const bones = names.map( ( name, index ) => ({ index, name }) );
	return { bones, byName: new Map( bones.map( ( bone ) => [ bone.name, bone.index ] ) ) };
}

test("a bone name binds regardless of case", () => {
	const pegasus = skeleton( [ "Bip01", "Bip01 L ForeArm", "Bip01 R ForeArm" ] );
	assert.equal( findBone( pegasus, "Bip01 R Forearm" ), 2 );
	assert.equal( findBone( pegasus, "Bip01 L ForeArm" ), 1 );
	assert.equal( findBone( pegasus, "Bip01 R Hand" ), undefined );
});

test("names that differ only in case bind to the first in skeleton order", () => {
	assert.equal( findBone( skeleton( [ "Root", "bone01", "Bone01" ] ), "Bone01" ), 1 );
});
