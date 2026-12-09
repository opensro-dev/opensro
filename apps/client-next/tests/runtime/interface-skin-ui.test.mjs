/*
===========================================================================
interface-skin-ui.test.mjs - later interface requests are opt-in
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
const roots = [ "/assets/data/v1696-text/", "/assets/data/res-ui-v1696/", "/assets/cif/layouts-v1696/" ];
// The native quest window and its HUD tracker are read from the v1.696 set,
// the one every build produces (#6043), whatever the interface option says.
const NATIVE_WINDOW_LAYOUTS = [
	"/assets/data/res-ui-v1696/questlist.json",
	"/assets/data/res-ui-v1696/questminilist.json"
];

/*
================
laterRequests

The requests that belong to the later interface alone.
================
*/
function laterRequests( requested ) {
	return requested.filter( path =>
		roots.some( root => path.startsWith( root ) ) && !NATIVE_WINDOW_LAYOUTS.includes( path )
	);
}
test("later assets are requested only after opting in", () => {
	const f = uiFixture();
	try {
		for ( let i = 0; i < 60; i++ ) f.ui.step( f.state, 1000 + i * 50 );
		assert.equal( laterRequests( f.requested ).length, 0 );
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		for ( let i = 0; i < 60; i++ ) f.ui.step( f.state, 4000 + i * 50 );
		assert.ok( f.requested.some( path => path === "/assets/data/v1696-text/textuisystem.json" ) );
		assert.ok( f.requested.some( path => path === "/assets/data/res-ui-v1696/index.json" ) );
		assert.ok( f.requested.some( path => path === "/assets/cif/layouts-v1696/ginterface.json" ) );
		const count = laterRequests( f.requested ).length;
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: false } }) );
		for ( let i = 0; i < 60; i++ ) f.ui.step( f.state, 7000 + i * 50 );
		assert.equal( laterRequests( f.requested ).length, count );
	} finally {
		f.ui.dispose();
	}
});
