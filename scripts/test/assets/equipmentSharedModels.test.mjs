/*
===========================================================================

equipmentSharedModels.test.mjs - one published equipment model per content

An item both races wear is converted once per body, and for most such
items the two conversions are the same bytes. sharedModelPaths decides
which path every catalog entry names then (buildEquipmentVisuals.mjs
publishItemSets publishes only that one). These fixtures pin the choice:
identical models share the lowest path, different ones keep their own,
and the answer does not depend on the order they were built.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";

import { sharedModelPaths } from "../../build/char/buildEquipmentVisuals.mjs";

const CH_MAN = "/assets/char/equipment/ch_m_00eff4693bb4d402a909.glb";
const EU_MAN = "/assets/char/equipment/eu_m_8d9b2e2ad690cd44c6f7.glb";
const CH_WOMAN = "/assets/char/equipment/ch_w_39247e67b788fdaf54f9.glb";
const EU_WOMAN = "/assets/char/equipment/eu_w_bb5c91e272518368c91b.glb";

test("an item both races wear with the same bytes is published under one path", () => {
	const shared = sharedModelPaths( [
		{ glb: EU_MAN, content: "man" },
		{ glb: CH_MAN, content: "man" },
		{ glb: EU_WOMAN, content: "woman" },
		{ glb: CH_WOMAN, content: "woman" }
	] );
	assert.equal( shared.get( EU_MAN ), CH_MAN );
	assert.equal( shared.get( CH_MAN ), CH_MAN );
	assert.equal( shared.get( EU_WOMAN ), CH_WOMAN );
	assert.equal( shared.get( CH_WOMAN ), CH_WOMAN );
});

test("models whose conversions differ keep their own files", () => {
	const shared = sharedModelPaths( [
		{ glb: CH_MAN, content: "china rig" },
		{ glb: EU_MAN, content: "europe rig" }
	] );
	assert.equal( shared.get( CH_MAN ), CH_MAN );
	assert.equal( shared.get( EU_MAN ), EU_MAN );
});

test("the shared path does not depend on build order", () => {
	const models = [
		{ glb: EU_MAN, content: "same" },
		{ glb: CH_WOMAN, content: "same" },
		{ glb: CH_MAN, content: "same" }
	];
	const forward = sharedModelPaths( models ), backward = sharedModelPaths( [ ...models ].reverse() );
	for ( const { glb } of models ) {
		assert.equal( forward.get( glb ), CH_MAN );
		assert.equal( backward.get( glb ), CH_MAN );
	}
});
