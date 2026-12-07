/*
===========================================================================

achievements.test.mjs - the Achievements window's shown progress

Port-only, not native (#4962): the shard tracks no achievements yet, so
the window lists the one progress fact the live snapshot carries (the
character's level) and says so; these tests pin exactly that contract.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const { achievementsView } = await import(
	sourceFileUrl( "src/engine/runtime/ui/hud/achievements-view.ts" ).href
);

// The window's text lines, in draw order.
function lines( level ) {
	return achievementsView( { origin: [ 0, 0 ], tile: "", level } )
		.filter( op => op.kind === "text" )
		.map( op => op.value );
}

test("the level the snapshot carries is the progress listed", () => {
	const texts = lines( 42 );
	assert.ok( texts.includes( "Progress the game tracks" ) );
	assert.ok( texts.includes( "Level 42" ) );
});

test("without a world snapshot the window says it has no level", () => {
	assert.ok( lines( null ).includes( "Level: not in the world yet." ) );
});

test("the window documents that achievement grants are not tracked yet", () => {
	const texts = lines( 42 );
	assert.ok( texts.some( text => text.startsWith( "Achievement grants are not tracked yet" ) ) );
});
