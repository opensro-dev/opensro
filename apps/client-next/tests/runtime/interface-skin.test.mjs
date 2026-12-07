/*
===========================================================================
interface-skin.test.mjs - later interface option and live owner
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { OFF } from "../helpers/experimental-off.mjs";
const { experimentalOptions, previewInterfaceOption, V1696_INTERFACE_ROW_VISIBLE } = await import(
	"../../src/engine/foundation/ui/experimental-options.ts"
);
const { experimentalTabs } = await import( "../../src/engine/runtime/ui/hud/experimental-hud.ts" );
const { experimentalRows } = await import( "../../src/engine/foundation/ui/experimental-tabs.ts" );
const { createInterfaceSkin } = await import( "../../src/engine/runtime/ui/hud/interface-skin.ts" );

test("the later skin is opt-in and its row is listed", () => {
	assert.equal( OFF.v1696Interface, false );
	assert.equal( experimentalOptions( {} ).v1696Interface, false );
	assert.equal( experimentalOptions( { v1696Interface: true } ).v1696Interface, true );
	assert.equal( experimentalOptions( { v1696Interface: "true" } ).v1696Interface, false );
	for (
		const [query, expected]
			of /** @type {[string, boolean | null][]} */ ([ [ "?v1696ui=1", true ], [ "?v1696ui=0", false ], [
				"",
				null
			], [
				"?v1696ui=yes",
				null
			], [ "?x=1&v1696ui=1", true ] ])
	) assert.equal( previewInterfaceOption( query ), expected );
	assert.equal( V1696_INTERFACE_ROW_VISIBLE, true );
	assert.equal(
		experimentalTabs( null, true, false ).flatMap( experimentalRows ).filter( row => row.key === "v1696Interface" )
			.length,
		0
	);
	assert.equal(
		experimentalTabs( null, true ).find( tab => tab.title === "Interface" )?.sections.find( section =>
			section.title === "Windows"
		)?.rows.filter( row => row.key === "v1696Interface" ).length,
		1
	);
	/** @type {any} */ let saved = OFF;
	let calls = 0;
	/** @type {string | null} */ let line = "Later";
	const skin = createInterfaceSkin( {
		experimental: { state: () => ({ saved }) },
		resources: {
			text: () => {
				calls++;
				return line;
			}
		}
	} );
	assert.equal( skin.v1696(), false );
	assert.equal( skin.text( "K", "fallback" ), "fallback" );
	assert.equal( calls, 0 );
	assert.equal( skin.revision(), 0 );
	saved = { ...OFF, v1696Interface: true };
	assert.equal( skin.v1696(), true );
	assert.equal( skin.preview(), false );
	assert.equal( skin.revision(), 1 );
	assert.equal( skin.revision(), 1 );
	assert.equal( skin.text( "K", "fallback" ), "Later" );
	line = null;
	assert.equal( skin.text( "K", "fallback" ), "fallback" );
	saved = OFF;
	assert.equal( skin.revision(), 2 );
});
