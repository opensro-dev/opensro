/*
===========================================================================

character-capacity.test.mjs - tests for characters.ts

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { geometryFake } from "../helpers/geometry-commands.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createCharacters, BATCH_IDLE_SECONDS } = await import(
	sourceFileUrl( "src/engine/runtime/renderer/characters/characters.ts" ).href
);
const { CHARACTER_ASSEMBLIES, CHARACTER_MODELS, CHARACTER_RESIDENT_BYTES, characterBytes } = await import(
	sourceFileUrl( "src/engine/foundation/animation/character-budget.ts" ).href
);
const I = () => Float32Array.of( 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 );
const model = {
	nodes: [ { name: "root", parent: -1, translation: [ 0, 0, 0 ], rotation: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] } ],
	images: [],
	clips: [ {
		name: "move",
		duration: 1,
		channels: [ {
			node: 0,
			path: "translation",
			interpolation: "LINEAR",
			times: Float32Array.of( 0, 1 ),
			values: Float32Array.of( 0, 0, 0, 1, 2, 3 )
		} ]
	} ],
	primitives: [ {
		name: "body",
		node: 0,
		image: -1,
		joints: [ 0 ],
		inverseBind: I(),
		geometry: {
			positions: Float32Array.of( -1, -1, 0, 1, -1, 0, 0, 1, 0 ),
			indices: Uint32Array.of( 0, 1, 2 ),
			transform: I()
		}
	} ]
};
/*
================
fixture
================
*/
function fixture() {
	let uploads = 0, releases = 0;
	const gpu = geometryFake( {
		upload( g ) {
			uploads++;
			return {
				count: g.instances.length / 16,
				instanceCount: g.instances.length / 16,
				indexCount: g.indices.length,
				instances: g.instances.slice(),
				bones: g.bones.slice()
			};
		},
		updateInstances( d, m ) {
			d.count = m.length / 16;
			d.instanceCount = d.count;
			d.instances = m.slice();
			return d;
		},
		updateBones( d, b ) {
			d.bones = b.slice();
		},
		release() {
			releases++;
		}
	} );
	const owner = createCharacters();
	owner.model( "m", model, [] );
	return { owner, gpu, stats: () => ({ uploads, releases }) };
}
const actors = ( ids, t ) =>
	ids.map( gid => ({
		gid,
		model: "m",
		clip: "move",
		time: (t + gid / 100) % 1,
		loop: true,
		scale: 1,
		pose: { regionId: 257, x: gid, y: 0, z: 10, yaw: 0 }
	}) );
const visible = d => ({
	count: d.count,
	instances: d.instances.slice( 0, d.count * 16 ),
	bones: d.bones.slice( 0, d.count * 16 )
});
/*
================
byActor

A draw's rows, each its instance and its one-joint palette, in actor (x)
order: an opaque batch's row order is not drawn (stable slots).
================
*/
const byActor = d => ({
	count: d.count,
	rows: Array.from( { length: d.count }, ( _, i ) => ({
		instance: Array.from( d.instances.slice( i * 16, i * 16 + 16 ) ),
		bones: Array.from( d.bones.slice( i * 16, i * 16 + 16 ) )
	}) ).sort( ( a, b ) => a.instance[12] - b.instance[12] )
});

test("the CPU evaluation total keeps the work of evaluators that retired", () => {
	const f = fixture();
	try {
		f.owner.actors( actors( [ 1, 2, 3 ], .25 ) );
		f.owner.prepare( f.gpu, {}, 257 );
		const crowd = f.owner.stats();
		assert.ok( crowd.liveOwnedCpuEvaluations > 0, "the fixture evaluates on the CPU" );
		assert.equal( crowd.cpuEvaluations, crowd.liveOwnedCpuEvaluations );
		// Two peers leave: their evaluators retire, the live sum falls, the total does not.
		f.owner.actors( actors( [ 1 ], .5 ) );
		f.owner.prepare( f.gpu, {}, 257 );
		const alone = f.owner.stats();
		assert.ok( alone.liveOwnedCpuEvaluations < crowd.liveOwnedCpuEvaluations );
		assert.ok( alone.cpuEvaluations > crowd.cpuEvaluations, "the remaining peer's new evaluation adds on top" );
		// The peer changes model: its old evaluator is replaced, its work kept.
		f.owner.model( "m2", model, [] );
		f.owner.actors( actors( [ 1 ], .75 ).map( actor => ({ ...actor, model: "m2" }) ) );
		f.owner.prepare( f.gpu, {}, 257 );
		const replaced = f.owner.stats();
		assert.ok( replaced.cpuEvaluations > alone.cpuEvaluations );
		assert.ok(
			replaced.liveOwnedCpuEvaluations < replaced.cpuEvaluations,
			"the replaced evaluator's work is retired"
		);
		// Disposal clears every evaluator; the total still holds all of it.
		f.owner.dispose( f.gpu, null );
		const disposed = f.owner.stats();
		assert.equal( disposed.liveOwnedCpuEvaluations, 0 );
		assert.equal( disposed.cpuEvaluations, replaced.cpuEvaluations );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});

test("the culling census measures how far admitted spheres sit outside the view", () => {
	const f = fixture();
	// Column-major orthographic view: clip x = sx * (x - cx), y = y / 100,
	// z = z / 100, so the frustum is cx - 1/sx <= x <= cx + 1/sx.
	const ortho = ( sx, cx ) => {
		const m = new Float32Array( 16 );
		m[0] = sx;
		m[5] = .01;
		m[10] = .01;
		m[12] = -sx * cx;
		m[15] = 1;
		return m;
	};
	try {
		assert.equal( f.owner.stats( true ).cullSlack, undefined, "no census before a main frame" );
		f.owner.actors( actors( [ 1 ], .25 ) );
		f.owner.prepare( f.gpu, {}, 257, ortho( .01, 0 ) );
		const inside = f.owner.stats( true ).cullSlack;
		assert.equal( inside.admitted, 1 );
		assert.equal( inside.bodies, 1 );
		assert.equal( inside.centreInside, 1 );
		assert.deepEqual( inside.outsideShares, [ 0, 0, 0, 0 ] );
		const radius = inside.meanRadius;
		assert.ok( radius > 0 );
		// The right plane at x = 1 - 0.6 radius: the centre (x = 1) is 0.6 of a
		// radius outside it, so the sphere is still admitted.
		const sx = .01, cx = 1 - radius * .6 - 1 / sx;
		f.owner.prepare( f.gpu, {}, 257, ortho( sx, cx ) );
		const straddling = f.owner.stats( true ).cullSlack;
		assert.equal( straddling.admitted, 1 );
		assert.equal( straddling.centreInside, 0 );
		assert.deepEqual( straddling.outsideShares, [ 0, 0, 1, 0 ] );
		assert.equal( f.owner.stats().cullSlack, undefined, "ordinary stats skip the census" );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});

test("the ordinary census never evaluates poses; only the posed census reads palettes", () => {
	const f = fixture();
	// The shared fixture is unskinned, which the posed census counts as unknown
	// (visible). A skinned copy, every vertex fully on joint 0, exercises palettes.
	const skinned = {
		...model,
		primitives: model.primitives.map( primitive => ({
			...primitive,
			geometry: {
				...primitive.geometry,
				joints: Uint16Array.of( 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 ),
				weights: Float32Array.of( 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0 )
			}
		}) )
	};
	f.owner.model( "s", skinned, [] );
	const view = ( sx, cx ) => new Float32Array( [ sx, 0, 0, 0, 0, .01, 0, 0, 0, 0, .01, 0, -sx * cx, 0, 0, 1 ] );
	// GPU bone preparation takes every palette, so prepare leaves poses deferred.
	f.gpu.prepareGpuBones = () => true;
	try {
		f.owner.actors( [ ...actors( [ 1 ], .25 ), { ...actors( [ 2 ], .25 )[0], model: "s" } ] );
		f.owner.prepare( f.gpu, {}, 257, view( .01, 0 ) );
		const deferred = f.owner.stats().cpuEvaluations;
		const ordinary = f.owner.stats( true ).cullSlack;
		assert.equal( ordinary.posedHidden, undefined, "posed fields only on the posed census" );
		assert.equal( f.owner.stats().cpuEvaluations, deferred, "stats(true) stays non-evaluating" );
		const inside = f.owner.stats( true, true ).cullSlack;
		assert.ok( f.owner.stats().cpuEvaluations > deferred, "only the posed census materializes poses" );
		assert.equal( inside.posedUnknown, 1, "the unskinned body is unknown, counted visible" );
		assert.equal( inside.posedHidden, 0, "the skinned body is in view" );
		// Right plane at x = 1: the skinned body's feet sphere at x = 2 still
		// reaches it, but its posed triangle (x 1.27..3.27) lies wholly beyond.
		f.owner.prepare( f.gpu, {}, 257, view( 1, 0 ) );
		const beyond = f.owner.stats( true, true ).cullSlack;
		assert.equal( beyond.posedHidden, 1, "admitted by the sphere, hidden once posed" );
		assert.equal( beyond.posedUnknown, 1 );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});

test("the culling census averages the active radius over lone bodies, not mounted riders", () => {
	const f = fixture();
	try {
		f.owner.actors( actors( [ 1 ], .25 ) );
		f.owner.prepare( f.gpu, {}, 257, new Float32Array( [ .01, 0, 0, 0, 0, .01, 0, 0, 0, 0, .01, 0, 0, 0, 0, 1 ] ) );
		const alone = f.owner.stats( true ).cullSlack;
		// A rider mounted on gid 1: a body (no attachment) whose chain is not lone.
		const rows = actors( [ 1, 2 ], .25 );
		rows[1] = { ...rows[1], mountedOn: 1 };
		f.owner.actors( rows );
		f.owner.prepare( f.gpu, {}, 257, new Float32Array( [ .01, 0, 0, 0, 0, .01, 0, 0, 0, 0, .01, 0, 0, 0, 0, 1 ] ) );
		const mounted = f.owner.stats( true ).cullSlack;
		assert.equal( mounted.bodies, 2 );
		assert.equal( mounted.meanActiveRadius, alone.meanActiveRadius, "the rider does not dilute the lone average" );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});

test("pose eligibility diagnostics are copied, deduplicate sharing and never evaluate poses", () => {
	const f = fixture();
	try {
		const rows = actors( [ 1, 2, 3 ], .25 );
		rows[1].time = rows[0].time;
		rows[2].bodyVolume = { index: 3, female: false };
		f.owner.actors( rows );
		f.owner.prepare( f.gpu, {}, 257 );
		const before = f.owner.stats();
		assert.equal( before.poseEligibility, undefined );
		const snapshot = f.owner.stats( true );
		assert.deepEqual( snapshot.poseEligibility, {
			actors: 3,
			unique: 2,
			gpuSamples: 2,
			linearSamples: 2,
			sharedPaletteSamples: 0,
			clothSamples: 0,
			gpuPaletteSamples: 0,
			// Body volume rides the GPU sample, so no pose is refused; the
			// unskinned model keeps both unique poses off the GPU palette.
			cpuSampleReasons: {},
			cpuModels: [ { model: "m", actors: 2, reason: "unskinned primitive" } ]
		} );
		snapshot.poseEligibility.gpuSamples = 999;
		assert.equal( f.owner.stats( true ).poseEligibility.gpuSamples, 2 );
		assert.equal( f.owner.stats().liveOwnedCpuEvaluations, before.liveOwnedCpuEvaluations );
		assert.equal( f.owner.stats().poseEvaluations, before.poseEvaluations );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});

test("GPU palette census distinguishes model eligibility from device availability", () => {
	const f = fixture();
	try {
		f.owner.model( "skinned", {
			...model,
			primitives: model.primitives.map( primitive => ({
				...primitive,
				geometry: {
					...primitive.geometry,
					joints: new Uint32Array( 12 ),
					weights: Float32Array.of( 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0 )
				}
			}) )
		}, [] );
		const rows = actors( [ 1, 2 ], .25 );
		rows[1].model = "skinned";
		f.owner.actors( rows );
		f.owner.prepare( f.gpu, {}, 257 );
		assert.deepEqual( f.owner.stats( true ).poseEligibility, {
			actors: 2,
			unique: 2,
			gpuSamples: 2,
			linearSamples: 2,
			sharedPaletteSamples: 1,
			clothSamples: 0,
			gpuPaletteSamples: 1,
			cpuSampleReasons: {},
			cpuModels: [ { model: "m", actors: 1, reason: "unskinned primitive" } ]
		} );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});

test("batch census follows actual emitted groups on fresh and retained frames", () => {
	const f = fixture(), samples = [], counters = {}, rows = actors( [ 1, 2, 3 ], .25 );
	rows[0].opacity = .5;
	f.owner.profile( {
		renderBegin() {},
		renderMark() {},
		characterBegin() {},
		characterMark() {},
		characterCount( name, count = 1 ) {
			counters[name] = count;
		},
		characterBatch( variant, count, draws ) {
			samples.push( { variant, count, draws } );
		}
	} );
	try {
		f.owner.actors( rows );
		for ( let frame = 0; frame < 2; frame++ ) {
			samples.length = 0;
			const output = f.owner.prepare( f.gpu, {}, 257 );
			assert.deepEqual( samples, [
				{ variant: "\0fade", count: 1, draws: 1 },
				{ variant: "", count: 2, draws: 1 }
			] );
			assert.equal( samples.reduce( ( sum, row ) => sum + row.draws, 0 ), output.length );
			assert.equal( counters["character-candidates"], 3 );
			assert.equal( counters["character-visible-candidates"], 3 );
			assert.equal( counters["character-needed-poses"], 3 );
			assert.equal( counters["character-particle-needed-poses"], 0 );
		}
		f.owner.actors( [] );
		samples.length = 0;
		f.owner.prepare( f.gpu, {}, 257 );
		assert.deepEqual( samples, [] );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});

/*
================
Batch variants on retained snapshots

Compare a reused renderer with a fresh owner after optional fields disappear
and after the same gid switches models. Snapshot identity cannot imply a key hit.
================
*/
test("retained actor batches follow model and material variant changes", () => {
	const f = fixture(), rows = actors( [ 1, 2 ], .25 );
	f.owner.model( "other", model, [] );
	try {
		for ( let phase = 0; phase < 12; phase++ ) {
			rows[0].model = phase % 4 === 1 ? "other" : "m";
			rows[0].opacity = phase % 4 === 2 ? .5 : undefined;
			rows[0].materialTint = phase % 4 === 3 ? [ .25, .5, 1 ] : undefined;
			f.owner.actors( rows );
			const actual = f.owner.prepare( f.gpu, {}, 257 );
			const oracle = fixture();
			try {
				oracle.owner.model( "other", model, [] );
				oracle.owner.actors( rows );
				assert.deepEqual( actual.map( byActor ), oracle.owner.prepare( oracle.gpu, {}, 257 ).map( byActor ) );
			} finally {
				oracle.owner.dispose( oracle.gpu, null );
			}
			if ( phase === 5 ) f.owner.invalidate();
		}
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});

test("sharing a pose does not discard an actors reusable evaluation storage", () => {
	const f = fixture();
	let creations = 0;
	try {
		for ( let frame = 0; frame < 40; frame++ ) {
			const rows = actors( [ 1, 2 ], frame / 100 );
			if ( frame % 2 ) rows[1].time = rows[0].time;
			f.owner.actors( rows );
			const actual = f.owner.prepare( f.gpu, {}, 257 );
			creations += f.owner.stats().poseCreations;
			const oracle = fixture();
			try {
				oracle.owner.actors( rows );
				assert.deepEqual( actual.map( visible ), oracle.owner.prepare( oracle.gpu, {}, 257 ).map( visible ) );
			} finally {
				oracle.owner.dispose( oracle.gpu, null );
			}
		}
		assert.equal(
			creations,
			2,
			"two resident actors should not repeatedly recreate storage when exact poses merge and split"
		);
		f.owner.actors( [] );
		f.owner.prepare( f.gpu, {}, 257 );
		f.owner.actors( actors( [ 1, 2 ], .8 ) );
		f.owner.prepare( f.gpu, {}, 257 );
		assert.equal(
			f.owner.stats().poseCreations,
			0,
			"retired actors' evaluators park charged (batch-plan retainedBytes) and check back out"
		);
		assert.equal( f.owner.stats().poseReuses, 2, "both returning actors reuse the parked evaluators" );
		f.owner.invalidate();
		f.owner.prepare( f.gpu, {}, 257 );
		assert.equal( f.owner.stats().poseCreations, 0, "device recovery preserves live CPU poses" );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});
test("the owned model count follows admission, eviction and disposal", () => {
	const { gpu } = fixture(), owner = createCharacters();
	const admit = ( from, to ) => {
		for ( let i = from; i < to; i++ ) owner.model( "m" + i, model, [] );
	};
	try {
		admit( 0, CHARACTER_MODELS );
		assert.throws( () => owner.model( "extra", model, [] ), /residency exceeds budget/ );
		// Evict all but one; the freed count admits a full budget again.
		owner.retain( [ "m0" ] );
		owner.actors( [] );
		owner.prepare( gpu, {}, 257 );
		admit( CHARACTER_MODELS, 2 * CHARACTER_MODELS - 1 );
		// A full budget of retained models still refuses one more.
		owner.retain( [
			"m0",
			...Array.from( { length: CHARACTER_MODELS - 1 }, ( _, i ) => "m" + (CHARACTER_MODELS + i) )
		] );
		assert.throws( () => owner.model( "extra", model, [] ), /residency exceeds budget/ );
	} finally {
		owner.dispose( gpu, null );
	}
});
/*
================
publishAssemblyFrame

Hidden presentation still publishes actors and retention; only GPU preparation stops.
================
*/
function publishAssemblyFrame( owner, ids ) {
	owner.actors( ids.map( ( id, index ) => ({ ...actors( [ index + 1 ], 0 )[0], model: id }) ) );
	owner.retain( [ "m", ...ids ] );
}

test("assembly pressure keeps newly decoded bodies until their first presentation", () => {
	const f = fixture();
	try {
		for ( let i = 0; i < CHARACTER_ASSEMBLIES; i++ ) {
			const id = "history" + i;
			f.owner.assembly( id, "m", [] );
			publishAssemblyFrame( f.owner, [ id ] );
		}
		// A new body lands before an unrelated effect makes room for its assembly.
		f.owner.model( "fresh", model, [] );
		f.owner.model( "fresh-part", model, [] );
		f.owner.assembly( "other", "m", [] );
		f.owner.assembly( "outfit", "fresh", [ { model: "fresh-part", parts: [ "body" ], covers: [] } ] );
		publishAssemblyFrame( f.owner, [ "outfit" ] );
		assert.ok( f.owner.prepare( f.gpu, {}, 257 ).length );
		publishAssemblyFrame( f.owner, [] );
		f.owner.prepare( f.gpu, {}, 257 );
		assert.equal( f.owner.hasModel( "fresh" ), false );
		assert.equal( f.owner.hasModel( "fresh-part" ), false );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});

for ( const reuseCached of [ false, true ] ) {
	test(`assembly budget relief preserves ${reuseCached ? "a cached" : "a new"} request before actor publication`, () => {
		const f = fixture();
		try {
			// Leave one slot for the first new request, or fill the budget before a cache hit.
			const history = CHARACTER_ASSEMBLIES - (reuseCached ? 0 : 1);
			for ( let i = 0; i < history; i++ ) {
				const id = "history" + i;
				f.owner.assembly( id, "m", [] );
				publishAssemblyFrame( f.owner, [ id ] );
			}
			const first = reuseCached ? "history0" : "first";
			f.owner.assembly( first, "m", [] );
			f.owner.assembly( "second", "m", [] );
			publishAssemblyFrame( f.owner, [ first, "second" ] );
			const draws = f.owner.prepare( f.gpu, {}, 257 );
			assert.deepEqual(
				draws.flatMap( draw => Array.from( { length: draw.count }, ( _, i ) => draw.instances[i * 16 + 12] ) )
					.sort(),
				[ 1, 2 ],
				"both requested assemblies must render after the second admission relieves residency"
			);
		} finally {
			f.owner.dispose( f.gpu, null );
		}
	});
}

test("a hidden session relieves the assembly budget without a prepare pass (BUG-070)", () => {
	// A hidden tab presents actors but draws nothing, so no prepare pass
	// retires residency. Assemblies nothing retains give way at the budget;
	// their draws are released by the next visible pass.
	const f = fixture();
	try {
		f.owner.retain( [ "m", "a0" ] );
		f.owner.assembly( "a0", "m", [] );
		f.owner.actors( [ { ...actors( [ 1 ], 0 )[0], model: "a0" } ] );
		f.owner.prepare( f.gpu, {}, 257 );
		assert.ok( f.stats().uploads > 0, "the drawn assembly owns draws" );
		f.owner.retain( [ "m" ] );
		f.owner.actors( [] );
		for ( let i = 1; i < CHARACTER_ASSEMBLIES; i++ ) {
			const id = "a" + i;
			f.owner.assembly( id, "m", [] );
			publishAssemblyFrame( f.owner, [ id ] );
		}
		const releases = f.stats().releases;
		assert.doesNotThrow( () => f.owner.assembly( "extra", "m", [] ) );
		assert.equal( f.stats().releases, releases, "no GPU release happens outside a prepare pass" );
		publishAssemblyFrame( f.owner, [ "extra" ] );
		f.owner.prepare( f.gpu, {}, 257 );
		assert.ok( f.stats().releases > releases, "the next prepare pass releases the retired draws" );
		// Retained assemblies are never relieved: a full retained budget refuses.
		const all = Array.from( { length: CHARACTER_ASSEMBLIES }, ( _, i ) => "r" + i );
		f.owner.actors( [] );
		f.owner.retain( [ "m", ...all ] );
		for ( const id of all ) f.owner.assembly( id, "m", [] );
		assert.throws( () => f.owner.assembly( "more", "m", [] ), /assembly residency exceeds budget/ );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});
test("animation growth relieves hidden stale sources but refuses a fully retained byte budget", () => {
	const f = fixture(), stale = [], closed = [];
	const bodyBytes = characterBytes( model, [] );
	const pixel = { width: 1, height: 1 };
	const pixelBytes = characterBytes( { ...model, images: [ pixel ] }, [ pixel ] ) - bodyBytes;
	let residentBytes = bodyBytes;
	try {
		// Dimension-only bitmaps charge residency without allocating their pixel buffers.
		const chunk = { width: 1024, height: 2048 };
		const chunkBytes = characterBytes( { ...model, images: [ chunk ] }, [ chunk ] );
		while ( CHARACTER_RESIDENT_BYTES - residentBytes >= bodyBytes + pixelBytes ) {
			const remaining = CHARACTER_RESIDENT_BYTES - residentBytes;
			let dimensions;
			if ( remaining >= chunkBytes ) {
				dimensions = [ chunk ];
			} else {
				const pixels = Math.floor( (remaining - bodyBytes) / pixelBytes );
				const height = Math.floor( pixels / chunk.width ), width = pixels % chunk.width;
				dimensions = [];
				if ( height ) dimensions.push( { width: chunk.width, height } );
				if ( width ) dimensions.push( { width, height: 1 } );
			}
			const images = dimensions.map( dimension => {
				const index = closed.length;
				closed.push( 0 );
				return {
					...dimension,
					/*
					================
					close

					Count ownership retirement without allocating browser image resources.
					================
					*/
					close() {
						closed[index]++;
					}
				};
			} );
			const source = { ...model, images: dimensions }, id = "stale" + stale.length;
			f.owner.model( id, source, images );
			residentBytes += characterBytes( source, images );
			stale.push( id );
		}
		const native = {
			duration: 1,
			channels: [ {
				bone: "root",
				path: "translation",
				interpolation: "LINEAR",
				times: Float32Array.of( 0, 1 ),
				values: Float32Array.of( 0, 0, 0, 10, 0, 0 )
			} ]
		};
		const expectedBytes = characterBytes( {
			...model,
			clips: [ ...model.clips, {
				name: "native:move",
				duration: native.duration,
				channels: native.channels.map( channel => ({ ...channel, node: 0 }) )
			} ]
		}, [] );
		assert.ok( residentBytes + expectedBytes - bodyBytes > CHARACTER_RESIDENT_BYTES );
		f.owner.actors( actors( [ 1 ], 0 ) );
		f.owner.retain( [ "m", ...stale ] );
		assert.throws( () => f.owner.animation( "m", "native:move", native ), /animation residency budget/ );
		assert.ok( closed.every( count => count === 0 ), "refusal preserves all retained images" );
		f.owner.retain( [ "m" ] );
		assert.equal( f.owner.animation( "m", "native:move", native ), expectedBytes );
		assert.ok( closed.every( count => count === 1 ), "admission retires each stale bitmap exactly once" );
		f.owner.actors( [ { ...actors( [ 1 ], 0 )[0], clip: "native:move", time: .5, loop: false } ] );
		const draws = f.owner.prepare( f.gpu, {}, 257 );
		assert.equal( draws.length, 1, "the active body survives residency relief" );
		assert.equal( draws[0].bones[12], 5, "the admitted native clip drives the body pose" );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
	assert.ok( closed.every( count => count === 1 ), "disposal does not close retired images twice" );
});

test("capacity changes retire obsolete batches before allocating replacement bands", () => {
	const owner = createCharacters();
	owner.model( "a", model, [] );
	owner.model( "b", model, [] );
	let held = 0, peak = 0;
	const gpu = geometryFake( {
		upload( g ) {
			const count = g.instances.length / 16;
			held += count;
			peak = Math.max( peak, held );
			return { count };
		},
		release( d ) {
			held -= d.count;
		}
	} );
	const population = (
		first,
		n,
		second,
		m
	) => [
		...actors( Array.from( { length: n }, ( _, i ) => i + 1 ), 0 ).map( a => ({ ...a, model: first }) ),
		...actors( Array.from( { length: m }, ( _, i ) => i + 100 ), 0 ).map( a => ({ ...a, model: second }) )
	];
	try {
		owner.actors( population( "a", 8, "b", 4 ) );
		owner.prepare( gpu, {}, 257 );
		assert.equal( held, 12 );
		owner.actors( population( "b", 8, "a", 4 ) );
		owner.prepare( gpu, {}, 257 );
		// "a" keeps its 8 rows of storage for 4 actors (one band, charged);
		// "b" outgrew its 4 and retired them before allocating 8.
		assert.equal( held, 16 );
		assert.equal( peak, 16 );
	} finally {
		owner.dispose( gpu, null );
	}
	assert.equal( held, 0 );
});
test("capacity retains geometry through membership changes with exact fresh-frame transforms and palettes", () => {
	const f = fixture();
	try {
		for ( let frame = 0; frame < 80; frame++ ) {
			const count = frame % 3 === 0 ? 7 : frame % 3 === 1 ? 5 : 8,
				rows = actors( Array.from( { length: count }, ( _, i ) => 1 + i + (frame % 2) * 10 ), frame / 80 );
			f.owner.actors( rows );
			const actual = f.owner.prepare( f.gpu, {}, 257 );
			const oracle = fixture();
			try {
				oracle.owner.actors( rows );
				const expected = oracle.owner.prepare( oracle.gpu, {}, 257 );
				assert.deepEqual( actual.map( visible ), expected.map( visible ), `frame ${frame}` );
			} finally {
				oracle.owner.dispose( oracle.gpu, null );
			}
		}
		assert.deepEqual( f.stats(), { uploads: 1, releases: 0 } );
		f.owner.actors( actors( Array.from( { length: 9 }, ( _, i ) => i + 1 ), .5 ) );
		assert.equal( f.owner.prepare( f.gpu, {}, 257 )[0].count, 9 );
		assert.equal( f.stats().uploads, 2 );
		f.owner.invalidate();
		f.owner.prepare( f.gpu, {}, 257 );
		assert.equal( f.stats().uploads, 3 );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});

test("a batch keeps its storage a band down, and the render budget charges what it keeps", () => {
	const f = fixture(), fresh = fixture();
	try {
		f.owner.actors( actors( [ 1, 2, 3, 4, 5, 6, 7, 8 ], 0 ) );
		f.owner.prepare( f.gpu, {}, 257 );
		const uploads = f.stats().uploads;
		f.owner.actors( actors( [ 1, 2, 3, 4 ], 0 ) );
		f.owner.prepare( f.gpu, {}, 257 );
		assert.equal( f.stats().uploads, uploads, "four rows draw from the eight-row batch" );
		assert.equal( f.stats().releases, 0 );
		fresh.owner.actors( actors( [ 1, 2, 3, 4 ], 0 ) );
		fresh.owner.prepare( fresh.gpu, {}, 257 );
		assert.ok( f.owner.stats().renderBytes > fresh.owner.stats().renderBytes, "the kept band is charged" );
		f.owner.actors( actors( [ 1 ], 0 ) );
		f.owner.prepare( f.gpu, {}, 257 );
		assert.equal( f.stats().releases, 1, "two bands down retires the batch" );
	} finally {
		f.owner.dispose( f.gpu, null );
		fresh.owner.dispose( fresh.gpu, null );
	}
});
test("a crowd keeps an idle assembly through a camera turn and releases it after expiry", async () => {
	const { CROWD_IDLE_SECONDS } = await import(
		"../../src/engine/runtime/renderer/characters/batch-plan.ts"
	);
	const f = fixture(), images = {};
	const prepare = t =>
		f.owner.prepare( f.gpu, images, 257, undefined, false, t, true, true, false, undefined, "refresh" );
	const actor = { ...actors( [ 1 ], 0 )[0], model: "a0" };
	try {
		f.owner.retain( [ "m", "a0" ] );
		f.owner.assembly( "a0", "m", [] );
		f.owner.actors( [ actor ] );
		prepare( 0 );
		const uploads = f.stats().uploads;
		assert.ok( uploads > 0 );
		f.owner.retain( [ "m" ] );
		f.owner.actors( [] );
		assert.deepEqual( prepare( .5 ), [] );
		assert.equal( f.stats().releases, 0 );
		f.owner.assembly( "a0", "m", [] );
		f.owner.actors( [ actor ] );
		assert.ok( prepare( 1 ).length );
		assert.equal( f.stats().uploads, uploads );
		f.owner.actors( [] );
		prepare( 1.5 );
		prepare( 1.6 + CROWD_IDLE_SECONDS );
		assert.equal( f.stats().releases, uploads );
		prepare( 1.7 + CROWD_IDLE_SECONDS );
		assert.equal( f.stats().releases, uploads );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});

test("an idle batch takes its key's next rows without an upload, and goes after its idle time", () => {
	const f = fixture();
	try {
		f.owner.actors( actors( [ 1 ], 0 ) );
		f.owner.prepare( f.gpu, {}, 257, undefined, false, 0 );
		const uploads = f.stats().uploads;
		f.owner.actors( [] );
		assert.deepEqual( f.owner.prepare( f.gpu, {}, 257, undefined, false, .5 ), [] );
		assert.equal( f.stats().releases, 0 );
		assert.ok( f.owner.stats().renderBytes > 0, "the idle batch is charged" );
		f.owner.actors( actors( [ 2 ], 0 ) );
		const draws = f.owner.prepare( f.gpu, {}, 257, undefined, false, 1 );
		assert.equal( f.stats().uploads, uploads );
		assert.equal( draws[0].instances[12], 2, "the new actor's row" );
		f.owner.actors( [] );
		f.owner.prepare( f.gpu, {}, 257, undefined, false, 1.5 );
		f.owner.prepare( f.gpu, {}, 257, undefined, false, 1.5 + BATCH_IDLE_SECONDS );
		assert.equal( f.stats().releases, 0 );
		f.owner.prepare( f.gpu, {}, 257, undefined, false, 1.6 + BATCH_IDLE_SECONDS );
		assert.equal( f.stats().releases, 1 );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});
test("opaque rows keep their slots and uploads carry only the changed rows, exactly", () => {
	// The device fake applies only the rows an update names, as the GPU
	// buffer does: any row the owner forgets to name stays stale.
	const f = fixture(), ranges = [];
	f.gpu.updateInstances = /** @type {any} */ (( d, m, opacity, appearance, lights, offsets, rows ) => {
		const next = new Float32Array( m.length );
		next.set( d.instances.subarray( 0, Math.min( d.instances.length, m.length ) ) );
		if ( rows ) next.set( m.subarray( rows.first * 16, rows.end * 16 ), rows.first * 16 );
		else next.set( m );
		ranges.push( rows ? [ rows.first, rows.end ] : "full" );
		d.instances = next;
		d.count = d.instanceCount = m.length / 16;
		return d;
	});
	const populations = [
		[ 1, 2, 3, 4 ],
		[ 1, 3, 4 ],
		[ 1, 3, 4, 5 ],
		[ 3, 4, 5 ],
		[ 3, 4, 5, 6 ],
		[ 6, 7, 3, 4 ]
	];
	try {
		populations.forEach( ( gids, frame ) => {
			const rows = actors( gids, 0 );
			f.owner.actors( rows );
			ranges.length = 0;
			const actual = f.owner.prepare( f.gpu, {}, 257 );
			const oracle = fixture();
			try {
				oracle.owner.actors( rows );
				const expected = oracle.owner.prepare( oracle.gpu, {}, 257 );
				assert.deepEqual( actual.map( byActor ), expected.map( byActor ), `frame ${frame}` );
			} finally {
				oracle.owner.dispose( oracle.gpu, null );
			}
			if ( frame === 1 ) {
				// Actor 2 left row 1: actor 4 moves from row 3 into it, alone.
				assert.deepEqual( ranges, [ [ 1, 2 ] ] );
				assert.deepEqual( Array.from( actual[0].instances.filter( ( _, i ) => i % 16 === 12 ) ), [ 1, 4, 3 ] );
			}
			if ( frame === 2 ) assert.deepEqual( ranges, [ [ 3, 4 ] ], "an arrival appends one row" );
		} );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});
test("a retained simple row still uploads a moved pose at an unchanged sample", () => {
	const f = fixture();
	try {
		const rows = actors( [ 1 ], 0 );
		const show = ( x, scale ) => {
			f.owner.actors( [ { ...rows[0], scale, pose: { ...rows[0].pose, x } } ] );
			return f.owner.prepare( f.gpu, {}, 257 )[0].instances.slice();
		};
		const first = show( 1, 1 );
		assert.deepEqual( show( 1, 1 ), first );
		assert.equal( show( 7, 1 )[12], 7 );
		assert.notEqual( show( 1, 2 )[0], first[0] );
		assert.deepEqual( show( 1, 1 ), first );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});

test("a moved row keeps its actor for picking and shadows", () => {
	const f = fixture();
	const placed = gids => actors( gids, 0 ).map( a => ({ ...a, shadowSize: 1, pose: { ...a.pose, x: a.gid * 5 } }) );
	// A ray down +z through x hits only the actor standing there.
	const at = x => ({ start: [ x, 0, 0 ], delta: [ 0, 0, 100 ] });
	try {
		f.owner.actors( placed( [ 1, 2, 3, 4 ] ) );
		f.owner.prepare( f.gpu, {}, 257 );
		f.owner.actors( placed( [ 1, 3, 4 ] ) );
		const draws = f.owner.prepare( f.gpu, {}, 257 );
		// Actor 4 now draws from row 1 (stableSlots).
		assert.deepEqual( Array.from( draws[0].instances.filter( ( _, i ) => i % 16 === 12 ) ), [ 5, 20, 15 ] );
		assert.equal( f.owner.pick( [ at( 20 ) ], 0 )?.gid, 4 );
		assert.equal( f.owner.pick( [ at( 15 ) ], 0 )?.gid, 3 );
		assert.equal( f.owner.pick( [ at( 10 ) ], 0 ), null, "the departed actor's spot" );
		// Nearest first from x 0: actors 1, 3, 4, each with its own row.
		const rows = f.owner.shadowCandidates( draws, [ 0, 0, 10 ], 1 ).map( c => c.parts[0].instance );
		assert.deepEqual( rows.map( row => draws[0].instances[row * 16 + 12] ), [ 5, 15, 20 ] );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});

test("drawing the previous publication cannot retire a staged effect before its first assembly", () => {
	const f = fixture();
	try {
		f.owner.retain( [ "m" ] );
		f.owner.actors( actors( [ 1 ], 0 ) );
		f.owner.prepare( f.gpu, {}, 257 );
		// prepareEvents admits the hit. The old actors are drawn before completeStaged.
		f.owner.model( "hit", model, [] );
		f.owner.prepare( f.gpu, {}, 257 );
		f.owner.assembly( "effect:slot-0:hit", "hit", [] );
		publishAssemblyFrame( f.owner, [ "effect:slot-0:hit" ] );
		assert.ok( f.owner.prepare( f.gpu, {}, 257 ).length );
		assert.equal( f.owner.hasModel( "hit" ), true );
		publishAssemblyFrame( f.owner, [] );
		f.owner.prepare( f.gpu, {}, 257 );
		assert.equal( f.owner.hasModel( "hit" ), false );
	} finally {
		f.owner.dispose( f.gpu, null );
	}
});

test("relief keeps a source admitted since the last retain until the next retain names it or not", () => {
	// Thread 1582812394223042640: a procedural effect is admitted on first
	// sight (resources.ts ready), before any retain names it. A second
	// admission at a full budget swept it with the stale sources, the
	// resource owner still called it loaded, and the stage's assembly
	// over it threw "Assembly body is not admitted" (presentation-stages.ts).
	const { gpu } = fixture(), owner = createCharacters();
	const kept = Array.from( { length: CHARACTER_MODELS - 2 }, ( _, i ) => "kept" + i );
	try {
		for ( const id of [ ...kept, "stale" ] ) owner.model( id, model, [] );
		owner.retain( kept );
		owner.model( "effect-a", model, [] );
		owner.model( "effect-b", model, [] );
		assert.equal( owner.hasModel( "stale" ), false, "relief still frees what nothing names" );
		assert.equal( owner.hasModel( "effect-a" ), true, "a fresh admission outlives this frame's relief" );
		assert.doesNotThrow( () => owner.assembly( "effect:slot-0:effect-a", "effect-a", [] ) );
		// The next retain decides: a source it does not name may go.
		owner.actors( [] );
		owner.retain( [ ...kept, "effect-b" ] );
		owner.prepare( gpu, {}, 257 );
		assert.equal( owner.hasModel( "effect-a" ), false );
		assert.equal( owner.hasModel( "effect-b" ), true );
	} finally {
		owner.dispose( gpu, null );
	}
});
