/*
===========================================================================
v1696-resources.test.mjs - later HUD admission and fallback
===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createV1696Resources, V1696_HUD_LAYOUTS } = await import(
	"../../src/engine/runtime/ui/hud/v1696-resources.ts"
);
const { nativeWindowSections } = await import( "../../src/engine/foundation/ui/native-window-sections.ts" );
test("requests are opt-in, index-driven, and cancel on disposal", () => {
	const requests = [], pending = new Map(), cancelled = [], admitted = [];
	const assets = /** @type {any} */ ({
		available: () => 100,
		request: url => {
			requests.push( new URL( url ).pathname );
			return requests.length;
		},
		take: id => {
			const result = pending.get( id );
			pending.delete( id );
			return result;
		},
		cancel: id => cancelled.push( id )
	});
	const resUi = { name: "minimap" };
	const layouts = /** @type {any} */ ({
		request: ( set, name, images ) => admitted.push( [ set, name, images ] ),
		take: ( set, name ) => name === "minimap" ? resUi : null
	});
	const owner = createV1696Resources( assets, "https://example.test", layouts );
	owner.step( false );
	assert.equal( requests.length, 0 );
	owner.step( true );
	assert.equal( requests.length, V1696_HUD_LAYOUTS.length + 2 );
	assert.equal( owner.hud(), null );
	const bytes = value => ({ kind: "bytes", buffer: new TextEncoder().encode( JSON.stringify( value ) ) });
	pending.set( 1, bytes( { KEY: "English", BAD: 7 } ) );
	pending.set( 2, bytes( { layouts: [ "minimap" ], shared: [ "interface/minimap/mm_alpha" ] } ) );
	for ( let id = 3; id <= requests.length; id++ ) pending.set( id, { kind: "error" } );
	const sections = (nativeWindowSections( "ginterface" ) ?? []).map( name => ({ name, nodes: [] }) );
	pending.set( 3, bytes( { controlsByName: {}, sections } ) );
	owner.step( false );
	assert.deepEqual( admitted.map( ( [set, name] ) => [ set, name ] ), [ [ "res-ui-v1696", "minimap" ] ] );
	// The index's shared stems ride with the request (#5148).
	assert.equal( admitted[0][2].root, "/assets/images/v1696/" );
	assert.deepEqual( [ ...admitted[0][2].shared ], [ "interface/minimap/mm_alpha" ] );
	assert.equal( owner.text( "KEY" ), "English" );
	assert.equal( owner.text( "BAD" ), null );
	assert.deepEqual( owner.hud()?.layouts.ginterface, {} );
	assert.equal( owner.hud()?.layouts.ifplayerminiinfo, undefined );
	assert.equal( owner.hud()?.resUi.minimap, resUi );
	const cached = owner.hud();
	owner.step( false );
	assert.equal( owner.hud(), cached );
	const other = createV1696Resources( assets, "https://example.test", layouts );
	other.step( true );
	other.dispose();
	assert.equal( cancelled.length, V1696_HUD_LAYOUTS.length + 2 );
});

/*
================
windowOwner

An owner whose asset requests stay pending until the test settles them.
================
*/
function windowOwner() {
	const pending = new Map();
	/** @type {[string, any][]} */
	const admitted = [];
	let next = 0;
	const assets = /** @type {any} */ ({
		available: () => 100,
		request: () => ++next,
		take: id => {
			const result = pending.get( id );
			pending.delete( id );
			return result;
		},
		cancel: () => {}
	});
	const layouts = /** @type {any} */ ({
		request: ( set, name, images ) => admitted.push( [ name, images ] ),
		take: () => null
	});
	return { owner: createV1696Resources( assets, "https://example.test", layouts ), pending, admitted };
}
test("on-demand .2dt windows wait for the index and carry its shared stems", () => {
	const { owner, pending, admitted } = windowOwner();
	owner.step( true );
	assert.equal( owner.images(), null );
	assert.equal( owner.resUiWindow( "ui_return" ), null );
	assert.deepEqual( admitted, [] );
	const index = { layouts: [], shared: [ "interface/ifcommon/com_bt" ] };
	pending.set( 2, { kind: "bytes", buffer: new TextEncoder().encode( JSON.stringify( index ) ) } );
	owner.step( true );
	owner.resUiWindow( "ui_return" );
	assert.equal( admitted.length, 1 );
	assert.equal( admitted[0][0], "ui_return" );
	const roots = owner.images();
	assert.ok( roots );
	assert.equal( admitted[0][1], roots );
	assert.deepEqual( [ ...roots.shared ], [ "interface/ifcommon/com_bt" ] );
});
test("a failed index leaves on-demand windows on the v1.696 root alone", () => {
	const { owner, pending, admitted } = windowOwner();
	owner.step( true );
	pending.set( 2, { kind: "error" } );
	owner.step( true );
	owner.resUiWindow( "stallnetwork" );
	assert.equal( admitted.length, 1 );
	assert.equal( admitted[0][1].root, "/assets/images/v1696/" );
	assert.equal( admitted[0][1].shared.size, 0 );
});
test("disposal is terminal and idempotent", () => {
	const calls = { available: 0, request: 0, take: 0, cancel: 0, resTake: 0 };
	const assets = /** @type {any} */ ({
		available: () => {
			calls.available++;
			return 1;
		},
		request: () => ++calls.request,
		take: () => {
			calls.take++;
			return null;
		},
		cancel: () => {
			calls.cancel++;
		}
	});
	const layouts = /** @type {any} */ ({
		request: () => {},
		take: () => {
			calls.resTake++;
			return null;
		}
	});
	const owner = createV1696Resources( assets, "https://example.test", layouts );
	owner.step( true );
	owner.dispose();
	assert.equal( calls.cancel, V1696_HUD_LAYOUTS.length + 2 );
	const before = { ...calls };
	owner.dispose();
	assert.equal( owner.step( true ), false );
	assert.equal( owner.step( false ), false );
	assert.deepEqual( calls, before );
});

test("later windows are demanded only while enabled and do not delay HUD publication", () => {
	const requests = [], pending = new Map(), admitted = [];
	const bytes = value => ({ kind: "bytes", buffer: new TextEncoder().encode( JSON.stringify( value ) ) });
	const assets = /** @type {any} */ ({
		available: () => 100,
		request: url => {
			requests.push( new URL( url ).pathname );
			return requests.length;
		},
		take: id => {
			const value = pending.get( id );
			pending.delete( id );
			return value;
		},
		cancel: () => {}
	});
	const layouts = /** @type {any} */ ({ request: ( set, name ) => admitted.push( [ set, name ] ), take: () => null });
	const owner = createV1696Resources( assets, "https://example.test", layouts );
	assert.equal( owner.window( "ifcosinfo" ), null );
	assert.equal( owner.resUiWindow( "stallnetwork" ), null );
	owner.step( true );
	assert.equal( requests.length, V1696_HUD_LAYOUTS.length + 2 );
	assert.equal( owner.window( "ifcosinfo" ), null );
	owner.resUiWindow( "stallnetwork" );
	owner.step( true );
	assert.equal( requests.at( -1 ), "/assets/cif/layouts-v1696/ifcosinfo.json" );
	// A .2dt window waits for the index's image roots (#5275).
	assert.deepEqual( admitted, [] );
	const windowId = requests.length;
	pending.set( 1, bytes( {} ) );
	pending.set( 2, bytes( { layouts: [] } ) );
	for ( let id = 3; id < windowId; id++ ) pending.set( id, { kind: "error" } );
	owner.step( true );
	assert.ok( owner.hud() );
	owner.resUiWindow( "stallnetwork" );
	assert.deepEqual( admitted, [ [ "res-ui-v1696", "stallnetwork" ] ] );
	assert.equal( owner.window( "ifcosinfo" ), null );
	const sections = (nativeWindowSections( "ifcosinfo" ) ?? []).map( name => ({ name, nodes: [] }) );
	pending.set( windowId, bytes( { controlsByName: {}, sections } ) );
	owner.step( true );
	assert.deepEqual( owner.window( "ifcosinfo" ), {} );
	owner.step( false );
	assert.equal( owner.window( "ifcosinfo" ), null );
	assert.equal( owner.resUiWindow( "stallnetwork" ), null );
	assert.equal( requests.length, windowId );
	assert.equal( admitted.length, 1 );
});
