/*
===========================================================================

distinctTeleports.test.mjs - no two sources may share a teleport id or link

The Bandit fortress brought gates under ids the server's tomb overlay
already used. The server then refused to start and the client showed no
interface; the bake has to stop first and name the row.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { requireDistinctTeleports } from "../../build/data/buildTeleportDataAsset.mjs";

const GATES = [ { id: 142, codeName: "GATE_BD_FORT_GATE1" }, { id: 144, codeName: "GATE_BJ_FORT_GATE1" } ];
const LINKS = [ { sourceId: 142, destinationId: 144 }, { sourceId: 144, destinationId: 142 } ];

test("distinct gates and both directions of a link pass", () => {
	requireDistinctTeleports( GATES, LINKS );
});

test("a second source's gate on a taken id stops the bake and names both", () => {
	const tomb = { id: 142, codeName: "GATE_JINSI_06_CENTER" };
	assert.throws(
		() => requireDistinctTeleports( [ ...GATES, tomb ], LINKS ),
		/142.*GATE_BD_FORT_GATE1.*GATE_JINSI_06_CENTER/
	);
});

test("a link listed twice stops the bake", () => {
	assert.throws( () => requireDistinctTeleports( GATES, [ ...LINKS, LINKS[1] ] ), /144 -> 142.*GATE_BJ_FORT_GATE1/ );
});
