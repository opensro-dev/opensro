/*
===========================================================================

runtime-crash-incidents.test.mjs - a runtime that ends on an error reaches the Agent

A "Runtime failed" used to reach only the player's screen: the frame's
outer catch reported it to the page and disposed, filing nothing, and the
worker was terminated before any queued report could go (thread
1582812394223042640, "Assembly body is not admitted", had no stack on the
server). Now the frame files runtime_failed with the error's stack before
the owners are disposed, and a stopping session sends what was filed
before the end.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { root } from "../../tools/project.mjs";
import { defined } from "../helpers/defined.mjs";
import { frameOwners, startRuntime } from "../helpers/runtime-boundary.mjs";

const { createSession } = await import(
	sourceFileUrl( path.join( root, "src/engine/runtime/simulation/worker/session/session.ts" ) ).href
);
const { createSimulationHost } = await import(
	sourceFileUrl( path.join( root, "src/engine/runtime/simulation/host.ts" ) ).href
);
const API_BASE = "http://localhost:8787";
const GLOBALS = [ "__runtimeOwners", "requestAnimationFrame", "cancelAnimationFrame", "location" ];
// The host's grace for a worker that never answers stop (host.ts).
const WORKER_STOP_GRACE_MS = 10000;
const settle = () => new Promise( resolve => setImmediate( resolve ) );

/*
================
keepGlobals

The runtime boundary is read through globals; each test puts them back.
================
*/
function keepGlobals( t ) {
	const previous = new Map( GLOBALS.map( key => [ key, Object.getOwnPropertyDescriptor( globalThis, key ) ] ) );
	t.after( () => {
		for ( const [key, value] of previous ) {
			if ( value ) Object.defineProperty( globalThis, key, value );
			else delete globalThis[key];
		}
	} );
}

/*
================
agentFake

The Agent's incident route: every report it was sent, and an answer
that holds until release() when held.
================
*/
function agentFake( t, held = false ) {
	const reports = [];
	/** @type {( value?: unknown ) => void} */
	let release = () => {};
	const gate = held ? new Promise( resolve => release = resolve ) : Promise.resolve();
	t.mock.method( globalThis, "fetch", async ( url, options ) => {
		if ( !url.endsWith( "/client/incident" ) ) return Response.json( [] );
		const body = JSON.parse( options.body );
		reports.push( body );
		await gate;
		return Response.json( { ok: true, id: body.id } );
	} );
	return { reports, release: () => release() };
}

test("a frame that throws files runtime_failed with its stack before the owners are disposed", t => {
	keepGlobals( t );
	const closed = [], reports = [], sounds = [], commands = [];
	/** @type {(( now: number ) => void) | undefined} */
	let callback;
	const owners = frameOwners( "characters", closed, reports, sounds );
	owners.simulation.session = command => {
		commands.push( { command, simulationClosed: closed.includes( "simulation" ) } );
	};
	const page = /** @type {any} */ (globalThis);
	page.location = { search: "", origin: "http://localhost" };
	page.__runtimeOwners = owners;
	page.requestAnimationFrame = ( /** @type {( now: number ) => void} */ fn ) => {
		callback = fn;
		return 1;
	};
	page.cancelAnimationFrame = () => {};
	const runtime = startRuntime( {}, {} );
	defined( callback )( 100000 );
	runtime.dispose();
	const crashes = commands.filter( c => c.command.code === "runtime_failed" );
	assert.equal( crashes.length, 1 );
	const crash = defined( crashes[0] );
	assert.equal( crash.simulationClosed, false, "filed while the session could still send it" );
	assert.equal( crash.command.kind, "client-report" );
	assert.equal( crash.command.incidentKind, "runtime" );
	assert.match( crash.command.message, /^Runtime failed: .*injected presentation failure/ );
	assert.match( crash.command.stack, /injected presentation failure\n\s+at / );
	assert.match( defined( reports[0] ), /injected presentation failure/, "the page still shows it" );
});

test("a stopping session sends the report filed just before the end", async t => {
	const agent = agentFake( t );
	const session = createSession();
	t.after( () => session.dispose() );
	session.command( { kind: "servers", apiBase: API_BASE } );
	session.step();
	await settle();
	// The frame files its crash, then the page ends the runtime at once:
	// no step runs between the two.
	session.command( { kind: "client-report", incidentKind: "runtime", code: "runtime_failed", message: "boom" } );
	await session.stop();
	assert.deepEqual( agent.reports.map( r => r.code ), [ "runtime_failed" ] );
	assert.equal( session.step(), null, "a stopped session is ended" );
});

test("stop waits out a send in flight, then sends the queue behind it", async t => {
	const agent = agentFake( t, true );
	const session = createSession();
	t.after( () => session.dispose() );
	session.command( { kind: "servers", apiBase: API_BASE } );
	session.step();
	await settle();
	session.command( { kind: "client-report", incidentKind: "runtime", code: "first_fault", message: "one" } );
	session.step();
	await settle();
	assert.equal( agent.reports.length, 1, "the first is in flight" );
	session.command( { kind: "client-report", incidentKind: "runtime", code: "runtime_failed", message: "two" } );
	let done = false;
	const stopped = session.stop().then( () => done = true );
	await settle();
	assert.equal( done, false, "stop holds while a send is in flight" );
	agent.release();
	await stopped;
	assert.deepEqual( agent.reports.map( r => r.code ), [ "first_fault", "runtime_failed" ] );
});

test("a stopped session with nothing queued settles at once", async t => {
	const agent = agentFake( t );
	const session = createSession();
	await session.stop();
	await session.stop();
	assert.equal( agent.reports.length, 0 );
});

/*
================
workerFake

A Worker that records what it was sent and whether it was terminated;
it answers nothing by itself.
================
*/
function workerFake( t ) {
	const fake = { sent: /** @type {any[]} */ ([]), terminated: 0, worker: /** @type {any} */ (null) };
	const original = Object.getOwnPropertyDescriptor( globalThis, "Worker" );
	Object.defineProperty( globalThis, "Worker", {
		configurable: true,
		writable: true,
		value: class {
			/** @type {any} */
			onmessage = null;
			constructor() {
				fake.worker = this;
			}
			/** @param {any} message */
			postMessage( message ) {
				fake.sent.push( message );
			}
			terminate() {
				fake.terminated++;
			}
		}
	} );
	t.after( () => {
		if ( original ) Object.defineProperty( globalThis, "Worker", original );
		else Reflect.deleteProperty( globalThis, "Worker" );
	} );
	return fake;
}

test("a disposed host tells the worker to stop and ends it when it answers stopped", t => {
	t.mock.timers.enable( { apis: [ "setTimeout" ] } );
	const fake = workerFake( t );
	const host = createSimulationHost();
	host.dispose();
	assert.deepEqual( fake.sent.at( -1 ), { kind: "stop" } );
	assert.equal( fake.terminated, 0, "the worker still sends what was filed" );
	fake.worker.onmessage( { data: { kind: "snapshot", snapshot: {} } } );
	assert.equal( host.poll(), null, "a stopping worker's steps are not read" );
	fake.worker.onmessage( { data: { kind: "stopped" } } );
	assert.equal( fake.terminated, 1 );
	t.mock.timers.tick( WORKER_STOP_GRACE_MS );
	assert.equal( fake.terminated, 1, "the grace was cleared" );
	host.dispose();
	assert.equal( fake.sent.filter( m => m.kind === "stop" ).length, 1, "dispose runs once" );
});

test("a worker that never answers stop is ended at the grace", t => {
	t.mock.timers.enable( { apis: [ "setTimeout" ] } );
	const fake = workerFake( t );
	createSimulationHost().dispose();
	t.mock.timers.tick( WORKER_STOP_GRACE_MS - 1 );
	assert.equal( fake.terminated, 0 );
	t.mock.timers.tick( 1 );
	assert.equal( fake.terminated, 1 );
});
