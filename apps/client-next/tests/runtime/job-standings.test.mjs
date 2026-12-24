/*
===========================================================================

job-standings.test.mjs - the job guild standings window's text and pager

The window is port-only: its lines ride UIIT_PORT_JOB_STANDINGS_* keys
(job-standings-copy.ts) and the drawer names the key, never the sentence.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const { drawJobStandings } = await import( sourceFileUrl( "src/engine/runtime/ui/hud/job-standings.ts" ).href );
const { jobStandingsCopy } = await import(
	sourceFileUrl( "src/engine/foundation/ui/job-standings-copy.ts" ).href
);

/*
================
harness

A frame and the window's paint primitives, recording what the drawer
draws.
================
*/
function harness() {
	/** @type {any[]} */
	const quads = [];
	/** @type {any[]} */
	const buttons = [];
	/** @type {string[]} */
	const boxes = [];
	/** @type {{ w: number, h: number, white: number[], quads: any[], text: { quads: ( value: string, r: any ) => any[] } }} */
	const frame = {
		w: 1280,
		h: 720,
		white: [ 1, 1, 1, 1 ],
		quads: [],
		text: { quads: ( value, r ) => [ { value, r } ] }
	};
	const draw = {
		beginWindow: () => [ 0, 0, 0, 0 ],
		endWindow: () => {},
		windowOrigin: () => [ 0, 0 ],
		windowBox: ( _, spec ) => boxes.push( spec.title ),
		closeButton: () => {},
		rect: () => {},
		image: () => {},
		button: ( _, spec ) => buttons.push( spec )
	};
	const run = ( rank, page, own, total, copy ) => {
		frame.quads.length = 0;
		buttons.length = 0;
		boxes.length = 0;
		drawJobStandings( frame, "job-rank", draw, rank, page, own, total, copy );
		return { shown: frame.quads.map( quad => quad.value ), buttons, boxes };
	};
	return { run };
}

const RANK = { job: 1, kind: 1, page: 0 };
const EMPTY = { title: "", slots: [], pages: 1 };

test("the standings window's lines ride port keys", () => {
	const { run } = harness();
	const copy = key => `{${key}}`;
	const { shown, buttons, boxes } = run( RANK, EMPTY, null, 0, copy );
	assert.ok( shown.includes( "{UIIT_PORT_JOB_STANDINGS_RANK}" ) );
	assert.ok( shown.includes( "{UIIT_PORT_JOB_STANDINGS_PAGE}" ) );
	assert.ok( boxes[0].includes( "UIIT_PORT_JOB_STANDINGS_TITLE_WEEKLY" ), "the title is a key's text" );
	assert.deepEqual( buttons.map( button => button.value ), [
		"{UIIT_PORT_JOB_STANDINGS_PREVIOUS}",
		"{UIIT_PORT_JOB_STANDINGS_NEXT}"
	] );
});

test("the standings window's keys say the same words without a copy", () => {
	const { run } = harness();
	const { shown, buttons, boxes } = run( RANK, EMPTY, null, 2 );
	assert.ok( shown.includes( "Rank" ) );
	assert.ok( shown.includes( "Page 1 / 1" ) );
	assert.ok( shown.includes( "2 entries" ) );
	assert.ok( boxes[0].startsWith( "Trader" ), "the title names the job" );
	assert.equal( buttons[0].value, "Previous" );
	assert.equal( buttons[1].value, "Next" );
	assert.equal( jobStandingsCopy( "UIIT_MSG_UNKNOWN" ), "" );
});
