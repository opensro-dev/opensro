/*
===========================================================================

cifSpriteResources.test.mjs - authored sprite attachment

Missing images retain their authored path for the native null-handle rule.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { attachCifSpriteResources } from "../../build/shared/cifSpriteResources.mjs";

/*
================
Sprite attachment keeps missing resources as authored null handles.
================
*/
test("attaches described sprites and leaves missing sprites alone", async () => {
	const layout = { sections: [ { nodes: [ { ddj: { sourcePath: "a.ddj" } }, { ddj: { sourcePath: "b.ddj" } } ] } ] };
	const resource = { sourcePath: "a.ddj", publicPath: "/a.png", width: 2, height: 3 };
	await attachCifSpriteResources( layout, [ "a.ddj", "b.ddj" ], async path => path === "a.ddj" ? resource : null );
	assert.deepEqual( layout.resourcesByDdjPath, { "a.ddj": resource } );
	assert.deepEqual( layout.sections[0].nodes[0].ddj, resource );
	assert.notStrictEqual( layout.sections[0].nodes[0].ddj, resource );
	assert.deepEqual( layout.sections[0].nodes[1].ddj, { sourcePath: "b.ddj" } );
});
