/*
===========================================================================

frame-bundle-state.test.mjs - retained bundles preserve effective draw state

The fake encoder records the state seen by each draw, not a source-text or
call-count-only approximation. Equal adjacent state can be omitted only when
every draw still sees the same resources and order, including new bundles.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createFrame } = await import( "../../src/engine/runtime/renderer/frame/frame.ts" );

/*
================
fixture
================
*/
function fixture() {
	const calls = { pipeline: 0, binding: 0, vertices: 0, indices: 0, bundles: 0 };
	let executed = [];
	const commands = /** @type {any} */ ({
		createBundleEncoder() {
			calls.bundles++;
			let pipeline, binding, vertices, indices;
			const tape = [];
			return {
				setPipeline( value ) {
					calls.pipeline++;
					pipeline = value;
				},
				setBindGroup( index, value ) {
					assert.equal( index, 0 );
					calls.binding++;
					binding = value;
				},
				setVertexBuffer( index, value ) {
					assert.equal( index, 0 );
					calls.vertices++;
					vertices = value;
				},
				setIndexBuffer( value, format ) {
					assert.equal( format, "uint32" );
					calls.indices++;
					indices = value;
				},
				drawIndexed( ...args ) {
					tape.push( [ pipeline, binding, vertices, indices, ...args ] );
				},
				drawIndexedIndirect( buffer, offset ) {
					tape.push( [ pipeline, binding, vertices, indices, buffer, offset ] );
				},
				draw( ...args ) {
					tape.push( [ pipeline, binding, ...args ] );
				},
				finish() {
					return tape;
				}
			};
		},
		createEncoder() {
			return {
				beginRenderPass() {
					return {
						executeBundles( bundles ) {
							for ( const bundle of bundles ) executed.push( ...bundle );
						},
						setBlendConstant() {},
						end() {}
					};
				},
				finish() {
					return {};
				}
			};
		},
		submit() {}
	});
	const frame = /** @type {any} */ (createFrame( commands ));
	return {
		calls,
		/*
		================
		draw
		================
		*/
		draw( world, ui = [], persistent = undefined ) {
			executed = [];
			const none = Array( 12 ).fill( undefined );
			frame.draw( {}, undefined, undefined, undefined, world, ui, ...none, persistent );
			return executed;
		},
		stats: () => frame.stats()
	};
}

test("geometry bundles omit repeated state while retaining every ordered draw and initializing each encoder", () => {
	const f = fixture(), pipeline = {}, binding = {}, vertices = {}, indices = {};
	const world = Array.from( { length: 70 }, ( _, index ) => ({
		pipeline,
		binding,
		vertices,
		indices,
		indexCount: index + 1,
		instanceCount: 1
	}) );
	const expected = () =>
		world.map( draw => [
			draw.pipeline,
			draw.binding,
			draw.vertices,
			draw.indices,
			draw.indexCount,
			draw.instanceCount,
			0,
			0,
			0
		] );
	assert.deepEqual( f.draw( world ), expected() );
	assert.equal( f.calls.bundles, 3 );
	assert.equal( f.calls.pipeline, 3 );
	assert.equal( f.calls.binding, 3 );
	assert.equal( f.calls.vertices, 3 );
	assert.equal( f.calls.indices, 3 );
	const before = { ...f.calls };
	assert.deepEqual( f.draw( world ), expected() );
	assert.deepEqual( f.calls, before, "unchanged frames replay retained bundles" );
	world[33] = { ...world[33], pipeline: {}, binding: {}, vertices: {}, indices: {} };
	assert.deepEqual( f.draw( world ), expected(), "changed state and its restoration stay ordered" );
	assert.ok( f.calls.pipeline > before.pipeline );
	assert.deepEqual( f.draw( world ), expected() );
});

test("retained runs survive prefix churn, shrinking tails and empty geometry without replaying stale draws", () => {
	const f = fixture(), state = { pipeline: {}, binding: {}, vertices: {}, indices: {} };
	const world = Array.from( { length: 83 }, ( _, i ) => ({ ...state, indexCount: i + 1, instanceCount: 1 }) );
	const check = rows => {
		const expected = rows.filter( row => row.indexCount && row.instanceCount ).map( row => row.indexCount );
		assert.deepEqual( f.draw( rows ).map( row => row[4] ), expected );
	};
	check( world );
	check( world.slice( 6 ) );
	world[36].instanceCount = 0;
	world[65].indexCount = 0;
	check( world );
	check( world.slice( 0, 33 ) );
	check( [] );
	check( world.slice( 1, 15 ) );
	check( world );
	const recorded = f.calls.bundles;
	check( world );
	assert.equal( f.calls.bundles, recorded );
});

test("translucent groups can swap depth repeatedly without rebuilding their stable interiors", () => {
	const f = fixture(), state = { pipeline: {}, binding: {}, vertices: {}, indices: {}, blended: true };
	const draws = Array.from( { length: 32 }, ( _, i ) => ({ ...state, indexCount: i + 1, instanceCount: 1 }) );
	const swap = [ ...draws.slice( 16 ), ...draws.slice( 0, 16 ) ];
	const check = rows => assert.deepEqual( f.draw( rows ).map( row => row[4] ), rows.map( row => row.indexCount ) );
	check( draws );
	check( swap );
	const recorded = f.calls.bundles;
	check( draws );
	check( swap );
	assert.equal( f.calls.bundles, recorded );
});

test("a new indirect argument offset or pipeline invalidates a walked run with the same draw and buffer", () => {
	const f = fixture(), indirect = {};
	const draw = {
		pipeline: {},
		binding: {},
		vertices: {},
		indices: {},
		indexCount: 3,
		instanceCount: 1,
		indirect,
		indirectOffset: 0
	};
	assert.equal( f.draw( [ draw ] )[0][5], 0 );
	draw.indirectOffset = 20;
	assert.equal( f.draw( [ draw ] )[0][5], 20 );
	draw.pipeline = {};
	assert.equal( f.draw( [ draw ] )[0][0], draw.pipeline );
	draw.instanceCount++;
	f.draw( [ draw ] );
	assert.equal( f.calls.bundles, 3, "the GPU still selects indirect counts" );
});

test("UI bundles initialize their own state and retain draw instance ranges", () => {
	const f = fixture(), pipeline = {}, binding = {};
	const ui = Array.from(
		{ length: 5 },
		( _, index ) => ({ pipeline, binding, count: index + 1, first: index * 10 })
	);
	assert.deepEqual( f.draw( [], ui ), ui.map( draw => [ pipeline, binding, 6, draw.count, 0, draw.first ] ) );
	assert.equal( f.calls.pipeline, 1 );
	assert.equal( f.calls.binding, 1 );
	const before = { ...f.calls };
	assert.deepEqual( f.draw( [], ui ), ui.map( draw => [ pipeline, binding, 6, draw.count, 0, draw.first ] ) );
	assert.deepEqual( f.calls, before );
});

test("label tails change independently of earlier labels and equivalent foreground commands", () => {
	const f = fixture(), pipeline = {}, binding = {};
	const labels = Array.from( { length: 49 }, ( _, first ) => ({
		layer: "world",
		pipeline,
		binding,
		first,
		count: 1
	}) );
	const hud = { pipeline, binding, first: 100, count: 1 };
	const check = ( rows, overlay ) => {
		const tape = f.draw( [], [ ...rows, overlay ] );
		assert.deepEqual( tape, [ ...rows, overlay ].map( d => [ d.pipeline, d.binding, 6, d.count, 0, d.first ] ) );
	};
	check( labels, hud );
	const recorded = f.calls.bundles;
	labels[48] = { ...labels[48], count: 2 };
	check( labels, { ...hud } );
	assert.equal( f.calls.bundles, recorded + 1 );
	check( labels.slice( 0, 47 ), hud );
	check( labels.slice( 0, 24 ), { ...hud, first: 80 } );
	check( [], hud );
	check( labels, hud );
});

test("static runs record once, replay in their places, and re-record only when watched draws change", () => {
	const f = fixture(), pipeline = {}, binding = {}, vertices = {}, indices = {}, args = {};
	const draw = ( name, indirect ) => ({
		name,
		pipeline,
		binding,
		vertices,
		indices,
		indexCount: 3,
		instanceCount: 1,
		...(indirect ? { indirect: args, indirectOffset: name.length * 20 } : {})
	});
	const walked = [ draw( "w0" ), draw( "w1" ), draw( "w2" ) ];
	const runs = [ [ draw( "s0", true ) ], [ draw( "s11", true ), draw( "s222", true ) ] ];
	const persistent = ( drawRevision, at = [ 1, 2 ] ) => /** @type {any} */ ({
		blocks: runs,
		at,
		revision: 1,
		drawRevision
	});
	const order = executed => executed.map( row => row[4] === args ? "s" + row[5] / 20 : row[4] );
	// Walked draws 0 | run 0 | walked 1 | run 1 | walked 2.
	assert.deepEqual( order( f.draw( walked, [], persistent( 0 ) ) ), [ 3, "s2", 3, "s3", "s4", 3 ] );
	const recorded = f.stats().persistentRecords;
	assert.equal( recorded, 2 );
	f.draw( walked, [], persistent( 0 ) );
	assert.equal( f.stats().persistentRecords, recorded, "an unchanged frame replays the runs" );
	// The walked list changes (a character's equipment, a cast): the runs hold.
	f.draw( [ walked[0], draw( "w9" ), walked[1], walked[2] ], [], persistent( 0, [ 1, 3 ] ) );
	assert.equal( f.stats().persistentRecords, recorded, "walked changes never re-record a run" );
	// A watched draw's binding changed (DeviceDraw.revision): every run re-records.
	f.draw( walked, [], persistent( 1 ) );
	assert.equal( f.stats().persistentRecords, recorded + 2 );
});
