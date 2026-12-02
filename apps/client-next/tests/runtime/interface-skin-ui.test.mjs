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
test("later assets are requested only after opting in", () => {
	const f = uiFixture();
	try {
		for ( let i = 0; i < 60; i++ ) f.ui.step( f.state, 1000 + i * 50 );
		assert.equal( f.requested.filter( path => roots.some( root => path.startsWith( root ) ) ).length, 0 );
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		for ( let i = 0; i < 60; i++ ) f.ui.step( f.state, 4000 + i * 50 );
		assert.ok( f.requested.some( path => path === "/assets/data/v1696-text/textuisystem.json" ) );
		assert.ok( f.requested.some( path => path === "/assets/data/res-ui-v1696/index.json" ) );
		assert.ok( f.requested.some( path => path === "/assets/cif/layouts-v1696/ginterface.json" ) );
		const count = f.requested.filter( path => roots.some( root => path.startsWith( root ) ) ).length;
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: false } }) );
		for ( let i = 0; i < 60; i++ ) f.ui.step( f.state, 7000 + i * 50 );
		assert.equal( f.requested.filter( path => roots.some( root => path.startsWith( root ) ) ).length, count );
	} finally {
		f.ui.dispose();
	}
});
