import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { root, ts, visit } from "../../tools/project.mjs";
import { executionFlow } from "../../tools/execution/flow.mjs";
import { barrierSource, verifyExecution } from "../../tools/check/verify-execution.mjs";
import { serializeExecutionMap } from "../../tools/execution/map.mjs";
import { defined } from "../helpers/defined.mjs";
let applicationGraph;
const realGraph = () => applicationGraph ??= executionFlow();
// The file the execution gate walks the frame from (verify-execution.mjs FRAME_FILE).
const frameFile = "src/engine/runtime/runtime-frame.ts";
// Source mutations exercise the analyzer on a closed, minimal project. Keep
// application-wide grants and call resolution covered by realGraph below.
function fixture( edit, check, application = false ) {
	const dir = fs.mkdtempSync( path.join( os.tmpdir(), "sro-execution-" ) );
	const write = ( name, text ) => {
		const file = path.join( dir, name );
		fs.mkdirSync( path.dirname( file ), { recursive: true } );
		fs.writeFileSync( file, text );
	};
	try {
		if ( application ) {
			for (
				const name of [
					"src/engine/ownership.json",
					"src/engine/runtime/runtime.ts",
					frameFile,
					"execution-contract.json"
				]
			) {
				write( name, fs.readFileSync( path.join( root, name ) ) );
			}
		} else {
			write(
				"tsconfig.json",
				JSON.stringify( {
					compilerOptions: {
						target: "ES2022",
						module: "ESNext",
						moduleResolution: "Bundler",
						noLib: true,
						types: []
					},
					include: [ "src/**/*.ts" ]
				} )
			);
			write( "src/globals.d.ts", "declare function fetch(url: string): void;" );
			write(
				"src/engine/ownership.json",
				JSON.stringify( { bootstrap: frameFile, workers: {}, modules: {}, internals: {} } )
			);
			write(
				frameFile,
				`import {createRenderer} from './renderer/renderer';
import {createInput} from './input/input';
const renderer = createRenderer(), input = createInput();
const simulation = {poll() { return 1; }};
export function frame() {
 const snapshot = simulation.poll();
 input.drain();
 renderer.frame(snapshot);
}`
			);
			write(
				"src/engine/runtime/renderer/renderer.ts",
				"export function createRenderer() { return {frame(snapshot: number) {}}; }"
			);
			write( "src/engine/runtime/input/input.ts", "export function createInput() { return {drain() {}}; }" );
			write( "src/engine/runtime/platform/platform.ts", "export {};" );
			write( "proof.json", JSON.stringify( { functions: [ { va: 1 } ] } ) );
			write( "regression.mjs", "" );
			write(
				"execution-contract.json",
				JSON.stringify( {
					capabilities: [ [ "renderer/renderer", "createRenderer", "frame" ], [
						"input/input",
						"createInput",
						"drain"
					] ].map( ( [file, ...functions] ) => ({
						consumer: frameFile,
						provider: `src/engine/runtime/${file}.ts`,
						functions
					}) ),
					boundaries: [],
					sequences: [ {
						file: frameFile,
						function: "frame",
						calls: [
							"src/engine/runtime/runtime-frame.ts#poll",
							"src/engine/runtime/input/input.ts#drain",
							"src/engine/runtime/renderer/renderer.ts#frame"
						]
					} ],
					frameBarriers: [ {
						file: frameFile,
						function: "frame",
						sourceSha256: createHash( "sha256" )
							.update( barrierSource( fs.readFileSync( path.join( dir, frameFile ), "utf8" ), "frame" ) )
							.digest( "hex" ),
						reason: "Fixture seal",
						evidence: "proof.json",
						nativeFunction: 1,
						tests: [ "regression.mjs" ]
					} ]
				} )
			);
			assert.deepEqual( verifyExecution( dir ), [], "mutation fixture starts valid" );
		}
		// Sealed frame barriers also own evidence and regression dependencies. A
		// detached source fixture must include them before testing execution edits.
		const contract = JSON.parse( fs.readFileSync( path.join( dir, "execution-contract.json" ), "utf8" ) );
		for ( const barrier of application ? contract.frameBarriers ?? [] : [] ) {
			for ( const name of [ barrier.evidence, ...barrier.tests ] ) {
				const destination = path.join( dir, name );
				fs.mkdirSync( path.dirname( destination ), { recursive: true } );
				fs.copyFileSync( path.join( root, name ), destination );
			}
		}
		edit( dir );
		check( dir );
	} finally {
		const resolved = fs.realpathSync( dir );
		assert.equal( path.dirname( resolved ), fs.realpathSync( os.tmpdir() ) );
		assert.ok( path.basename( resolved ).startsWith( "sro-execution-" ) );
		fs.rmSync( resolved, { recursive: true, force: true } );
	}
}
test("current application execution contract passes", () =>
	assert.deepEqual( verifyExecution( root, realGraph() ), [] ));

test("camera sequence binds both the call site and resolved owner despite conservative step unions", () => {
	const graph = realGraph(), defs = new Map( graph.functions.map( f => [ f.id, f ] ) );
	const pump = graph.calls.find( c => c.file === frameFile && c.expression === "world.pumpCameraScripts" );
	const character = graph.calls.find( c => c.file === frameFile && c.expression === "characters.step" );
	const world = graph.calls.find( c => c.file === frameFile && c.expression === "world.step" );
	assert.ok( pump && character && world );
	const reordered = graph.calls.filter( c => c !== pump );
	reordered.splice( reordered.indexOf( world ) + 1, 0, pump );
	assert.ok(
		verifyExecution( root, { ...graph, calls: reordered } ).some( s =>
			s.includes( "required order" ) && s.includes( "pumpCameraScripts" )
		)
	);
	const wrong = graph.calls.map( c =>
		c === character ?
			{
				...c,
				targets: c.targets.filter( id => defs.get( id ).file !== "src/engine/runtime/characters/characters.ts" )
			} :
			c
	);
	assert.ok(
		verifyExecution( root, { ...graph, calls: wrong } ).some( s =>
			s.includes( "required order" ) && s.includes( "characters.step" )
		),
		"the right spelling cannot replace the required provider"
	);
});
test("comments and blank lines do not change execution identities or freshness", () => {
	let before;
	fixture( dir => {
		before = serializeExecutionMap( executionFlow( dir ) );
		for (
			const name of [ frameFile, "src/engine/runtime/input/input.ts", "src/engine/runtime/renderer/renderer.ts" ]
		) {
			const file = path.join( dir, name );
			fs.writeFileSync(
				file,
				"// Formatting-only change\n\n" + fs.readFileSync( file, "utf8" ).replaceAll( "\n", "\n\n" )
			);
		}
	}, dir => {
		const graph = executionFlow( dir );
		assert.equal( serializeExecutionMap( graph ), before );
		assert.deepEqual(
			verifyExecution( dir, graph ),
			[ `Unverified native frame barrier: ${frameFile}#frame` ],
			"semantic identities survive formatting, but the byte seal must still reject changed source"
		);
	} );
});
test("resolves issued GPU methods and input callback implementations", () => {
	const graph = realGraph();
	const defs = new Map( graph.functions.map( f => [ f.id, f ] ) );
	const move = graph.calls.find( c =>
		c.file.endsWith( "/renderer/world/world-scenes.ts" ) && c.expression === "lease.takeWorld"
	);
	assert.ok(
		move.targets.some( t =>
			defs.get( t ).file.endsWith( "/assets/world-lease.ts" ) && defs.get( t ).name === "takeWorld"
		),
		"Map-held job capabilities retain their actual provider"
	);
	const call = graph.calls.find( c => c.file.endsWith( "/frame/frame.ts" ) && c.expression.endsWith( ".submit" ) );
	assert.ok( call.targets.some( t => defs.get( t ).file.endsWith( "/device/device.ts" ) ) );
	assert.ok(
		graph.calls.some( c =>
			c.file.endsWith( "/platform/platform.ts" ) &&
			c.targets.some( t => defs.get( t ).file.endsWith( "/input/input.ts" ) )
		)
	);
});

test("Map-held scene handoffs still require their explicit consumer grant", () =>
	fixture( dir => {
		const p = path.join( dir, "execution-contract.json" ), contract = JSON.parse( fs.readFileSync( p, "utf8" ) );
		contract.capabilities = contract.capabilities.filter( g =>
			!(g.consumer.endsWith( "/renderer/world/world-scenes.ts" ) &&
				g.provider.endsWith( "/assets/world-lease.ts" ))
		);
		fs.writeFileSync( p, JSON.stringify( contract ) );
	}, dir => {
		assert.ok(
			verifyExecution( dir, realGraph() ).some( issue =>
				issue.includes( "undeclared capability" ) && issue.includes( "world-lease.ts#takeWorld" )
			)
		);
	}, true ));
test("rejects unresolvable indirect execution", () =>
	fixture(
		dir =>
			fs.appendFileSync(
				path.join( dir, frameFile ),
				"\nconst untracked:any=globalThis; untracked.arbitrary();"
			),
		dir => assert.ok( verifyExecution( dir ).some( x => x.includes( "unresolved execution" ) ) )
	));

test("scenery admission, warnings, material updates and frontend logout require their exact grants", () =>
	fixture( dir => {
		const p = path.join( dir, "execution-contract.json" ), contract = JSON.parse( fs.readFileSync( p, "utf8" ) );
		for ( const grant of contract.capabilities ) {
			if ( grant.consumer === "src/engine/foundation/animation/scenery-emission.ts" ) {
				grant.functions = grant.functions.filter( n => n !== "ready" );
			}
			if ( grant.consumer === "src/engine/foundation/animation/animation-dispatch.ts" ) {
				grant.functions = grant.functions.filter( n => n !== "callback:step:2" && n !== "motionDuration" );
			}
			if (
				grant.consumer === "src/engine/foundation/animation/model-emission.ts" &&
				grant.provider === "src/engine/runtime/characters/presentation-finalize.ts"
			) grant.functions = grant.functions.filter( n => n !== "callback:step:4" );
			if (
				grant.consumer === "src/engine/runtime/characters/characters.ts" &&
				grant.provider === "src/engine/runtime/renderer/renderer.ts"
			) grant.functions = grant.functions.filter( n => n !== "presentationCamera" );
			if ( grant.consumer === "src/engine/foundation/rendering/scenery-particles.ts" ) {
				grant.functions = grant.functions.filter( n => n !== "callback:sceneryParticles:5" );
			}
			if (
				grant.consumer === "src/engine/runtime/characters/characters.ts" &&
				grant.provider === "src/engine/runtime/renderer/world/world.ts"
			) grant.functions = grant.functions.filter( n => n !== "scenery" );
			if (
				grant.consumer === "src/engine/runtime/renderer/world/world-animation.ts" &&
				grant.provider === "src/engine/runtime/renderer/device/geometry.ts"
			) grant.functions = grant.functions.filter( n => n !== "updateMaterialColors" );
			if (
				grant.consumer === "src/engine/runtime/characters/presentation-finalize.ts" &&
				grant.provider === "src/engine/runtime/renderer/world/world.ts"
			) grant.functions = grant.functions.filter( n => n !== "scenery" );
			if (
				grant.consumer === "src/engine/runtime/frontend/frontend.ts" &&
				grant.provider === "src/engine/runtime/runtime.ts"
			) {
				grant.functions = grant.functions.filter( n => n !== "callback:createFrontend:3" );
			}
		}
		contract.boundaries = contract.boundaries.filter( boundary =>
			!(boundary.file === "src/engine/foundation/animation/scenery-emission.ts" &&
				boundary.expression === "ready" && boundary.function === "step") &&
			!(boundary.file === "src/engine/runtime/characters/presentation-finalize.ts" &&
				boundary.expression === "renderer.scenery" && boundary.function === "presentEmission")
		);
		fs.writeFileSync( p, JSON.stringify( contract ) );
	}, dir => {
		const issues = verifyExecution( dir, realGraph() );
		for (
			const target of [
				"characters/actor-advance.ts#motionDuration",
				"characters/presentation-finalize.ts#callback:step:4",
				"renderer/renderer.ts#presentationCamera",
				"world/world.ts#callback:sceneryParticles:5",
				"device/geometry.ts#updateMaterialColors",
				"runtime.ts#callback:createFrontend:3"
			]
		) assert.ok( issues.some( s => s.includes( "undeclared capability" ) && s.endsWith( target ) ), target );
		// Both calls reach their owners through destructured ports (the
		// readiness port, the finalization bindings' renderer). Since #6090 the
		// gate resolves them, so without their grants each is an undeclared
		// capability rather than an unresolved call.
		for (
			const [consumer, target] of [
				[ "foundation/animation/scenery-emission.ts", "characters/resources/resources.ts#ready" ],
				[ "runtime/characters/presentation-finalize.ts", "renderer/world/world.ts#scenery" ]
			]
		) {
			assert.ok(
				issues.some( s =>
					s.startsWith( `src/engine/${consumer}:` ) && s.includes( "undeclared capability" ) &&
					s.endsWith( target )
				),
				`${consumer}: ${target}`
			);
		}
	}, true ));
test("rejects a renamed external capability through a computed key", () =>
	fixture(
		dir =>
			fs.appendFileSync(
				path.join( dir, "src/engine/runtime/platform/platform.ts" ),
				'\nconst browser = globalThis; const key = ("fet" + "ch") as "fetch"; const stolen = browser[key]; stolen("/unexpected");'
			),
		dir =>
			assert.ok( verifyExecution( dir ).some( x => x.includes( "resolved external fetch escapes its owner" ) ) )
	));
test("rejects async helper reached through a returned method", () =>
	fixture( dir => {
		const p = path.join( dir, "src/engine/runtime/input/input.ts" );
		let text = fs.readFileSync( p, "utf8" );
		// Returning a Promise from drain violates both the type gate and frame closure.
		text = text.replace( /drain\(\)/, "async drain()" );
		fs.writeFileSync( p, text );
	}, dir => assert.ok( verifyExecution( dir ).some( x => x.includes( "Async function in frame closure" ) ) ) ));
test("rejects frame sequence drift", () =>
	fixture( dir => {
		const p = path.join( dir, frameFile );
		fs.writeFileSync(
			p,
			fs.readFileSync( p, "utf8" ).replace(
				"const snapshot = simulation.poll();",
				"renderer.frame(0);\n        const snapshot = simulation.poll();"
			)
		);
	}, dir => assert.ok( verifyExecution( dir ).some( x => x.includes( "required order" ) ) ) ));
test("rejects undeclared issued capability even with valid imports", () =>
	fixture( dir => {
		const p = path.join( dir, "execution-contract.json" ), contract = JSON.parse( fs.readFileSync( p, "utf8" ) );
		contract.capabilities = contract.capabilities.filter( c => !c.consumer.endsWith( "/frame/frame.ts" ) );
		fs.writeFileSync( p, JSON.stringify( contract ) );
	}, dir =>
		assert.ok( verifyExecution( dir, realGraph() ).some( x => x.includes( "undeclared capability" ) ) ), true ));
test("rejects a declared grant no resolved call takes", () => {
	// #3808: a split or a rename can leave a grant behind that widens what its
	// consumer may call; the planted name sits on an edge the code does take.
	let planted;
	fixture( dir => {
		const p = path.join( dir, "execution-contract.json" ), contract = JSON.parse( fs.readFileSync( p, "utf8" ) );
		planted = defined( contract.capabilities.find( c => c.consumer.endsWith( "/frame/frame.ts" ) ) );
		planted.functions.push( "neverCalled" );
		fs.writeFileSync( p, JSON.stringify( contract ) );
	}, dir =>
		// The copied application keeps its frame-barrier seals unproven, so only
		// the grant issues are compared, and exactly.
		assert.deepEqual( verifyExecution( dir, realGraph() ).filter( x => x.startsWith( "unused grant" ) ), [
			`unused grant ${planted.consumer} -> ${planted.provider}#neverCalled`
		] ), true );
});
test("follows local aliases instead of trusting spelling", () =>
	fixture( dir => {
		const p = path.join( dir, frameFile ),
			text = fs.readFileSync( p, "utf8" ),
			source = ts.createSourceFile( frameFile, text, ts.ScriptTarget.Latest, true );
		let call;
		visit( source, node => {
			if ( ts.isCallExpression( node ) && node.expression.getText() === "renderer.frame" ) call = node;
		} );
		assert.ok( call, "runtime invokes renderer.frame" );
		fs.writeFileSync(
			p,
			text.slice( 0, call.getStart() ) + "const submitScene = renderer.frame; submitScene" +
				text.slice( call.expression.end )
		);
	}, dir => {
		const graph = executionFlow( dir ), defs = new Map( graph.functions.map( f => [ f.id, f ] ) );
		assert.ok(
			defined( graph.calls.find( c => c.expression === "submitScene" ) ).targets.some( t =>
				defs.get( t ).file.endsWith( "/renderer/renderer.ts" )
			)
		);
		assert.deepEqual(
			verifyExecution( dir, graph ),
			[ `Unverified native frame barrier: ${frameFile}#frame` ],
			"alias resolves correctly but does not bypass the source seal"
		);
	} ));
// #6090: a ports object unpacked by destructuring (`const { frame } =
// renderer`, or a destructured parameter) reads the same property as
// `renderer.frame`; the gate must resolve the call through either spelling.
for (
	const [name, rewrite] of [
		[ "declaration", ( head, args ) => `const { frame: submitScene } = renderer; submitScene${args}` ],
		[
			"parameter",
			( head, args ) => `(( { frame: submitScene }: typeof renderer ) => submitScene${args})( renderer )`
		]
	]
) {
	test(`follows a destructured ${name} to its owner`, () =>
		fixture( dir => {
			const p = path.join( dir, frameFile ),
				text = fs.readFileSync( p, "utf8" ),
				source = ts.createSourceFile( frameFile, text, ts.ScriptTarget.Latest, true );
			let call;
			visit( source, node => {
				if ( ts.isCallExpression( node ) && node.expression.getText() === "renderer.frame" ) call = node;
			} );
			assert.ok( call, "runtime invokes renderer.frame" );
			const args = text.slice( call.expression.end, call.end );
			fs.writeFileSync(
				p,
				text.slice( 0, call.getStart() ) + rewrite( "renderer", args ) + text.slice( call.end )
			);
		}, dir => {
			const graph = executionFlow( dir ), defs = new Map( graph.functions.map( f => [ f.id, f ] ) );
			assert.ok(
				defined( graph.calls.find( c => c.expression === "submitScene" ) ).targets.some( t =>
					defs.get( t ).file.endsWith( "/renderer/renderer.ts" )
				)
			);
		} ));
}
// A callback handed to a synchronous array method on a property receiver
// (`holder.list.every(...)`) is the same execution as one handed to the
// same method on a local: the callback's calls are covered as
// callback:array:<argument>, never by the receiving method's spelling
// (#4878, where `.every( path => resources.ready( path ) )` failed while
// the `.map(...)` spelling passed).
test("covers a callback passed to an array method on a property receiver", () =>
	fixture( dir => {
		const write = ( name, text ) => fs.writeFileSync( path.join( dir, name ), text );
		write(
			"src/globals.d.ts",
			"declare function fetch(url: string): void;\ninterface ReadonlyArray<T> {\n\tevery( predicate: ( value: T ) => unknown ): boolean;\n}\n"
		);
		write( "src/engine/runtime/dep.ts", "export interface Dep {\n\tfn( item: string ): boolean;\n}\n" );
		write(
			"src/engine/runtime/aux.ts",
			`import type { Dep } from "./dep";
export interface Holder {
	readonly list: readonly string[];
}
export function checkAll( holder: Holder, dep: Dep ): boolean {
	return holder.list.every( item => dep.fn( item ) );
}
`
		);
		const contractPath = path.join( dir, "execution-contract.json" ),
			contract = JSON.parse( fs.readFileSync( contractPath, "utf8" ) );
		contract.boundaries.push( {
			file: "src/engine/runtime/aux.ts",
			expression: "dep.fn",
			function: "callback:array:0",
			kind: "callback",
			reason: "The port is reached only synchronously through the array callback."
		} );
		fs.writeFileSync( contractPath, JSON.stringify( contract ) );
	}, dir => {
		const graph = executionFlow( dir );
		const call = defined( graph.calls.find( c => c.expression === "dep.fn" ) );
		assert.ok( call.caller.endsWith( "/checkAll/callback:array:0" ), call.caller );
		assert.deepEqual( verifyExecution( dir, graph ), [] );
	} ));
