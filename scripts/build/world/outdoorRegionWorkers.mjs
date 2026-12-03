/*
===========================================================================

outdoorRegionWorkers.mjs - region generation on worker threads

The outdoor pass ran its region builders as async tasks in one process,
so --jobs=16 kept one core busy (34% CPU on 16 cores, 2026-12-03): the
bundle is JavaScript work. generateOutdoorRegionBundle is a pure function
of a sector and the shared region context (it holds no record, claim or
lock), so each worker gets the context once and generates regions; the
main thread keeps storing, verifying and committing them. Its side
effects, publishing the region's terrain tiles and its sectors' terrain
lightmaps, are claimed in a worker's own ledger: the main thread claims
them again (generateRegion, claimGeneratedRegion).

The workers read the default build game tree, which each one builds from
the same paths. A build that swapped the tree in (a test, through
gameTree.useBuildGameTree) generates in-process instead, as does a
context that cannot be cloned.

===========================================================================
*/
import { Worker } from "node:worker_threads";

// The worker entry point.
const WORKER_URL = new URL( "./outdoorRegionWorker.mjs", import.meta.url );
// Below this many jobs a worker buys nothing over the main thread.
const MIN_WORKER_JOBS = 2;

/*
================
startRegionWorkers

A pool of count workers holding context, or null when the region pass
should stay in-process (one job, or a context that cannot be cloned).
generate( sector ) resolves { bytes, fields }; close() ends the workers.
================
*/
export function startRegionWorkers( context, count, log = console.log ) {
	if ( count < MIN_WORKER_JOBS ) return null;
	let workers;
	try {
		workers = Array.from( { length: count }, () => new Worker( WORKER_URL, { workerData: { context } } ) );
	} catch ( error ) {
		log( `[world:outdoor] regions stay in-process: ${error.message}` );
		return null;
	}
	const idle = [ ...workers ];
	/** @type {Array<( worker: Worker ) => void>} */
	const waiting = [];
	const pending = new Map();
	let nextId = 0;
	for ( const worker of workers ) {
		worker.on( "message", message => settle( worker, message ) );
		worker.on( "error", error => failAll( error ) );
	}

	function settle( worker, message ) {
		const task = pending.get( message.id );
		if ( !task ) {
			// failAll already settled every task (a sibling worker errored);
			// this late result has no waiter left.
			release( worker );
			return;
		}
		pending.delete( message.id );
		release( worker );
		if ( message.error ) task.reject( new Error( message.error ) );
		else task.resolve( { bytes: Buffer.from( message.bytes ), fields: message.fields } );
	}

	function release( worker ) {
		const next = waiting.shift();
		if ( next ) next( worker );
		else idle.push( worker );
	}

	function failAll( error ) {
		for ( const task of pending.values() ) task.reject( error );
		pending.clear();
	}

	async function generate( sector ) {
		/** @type {Worker} */
		const worker = idle.pop() ?? await new Promise( resolve => waiting.push( resolve ) );
		const id = nextId++;
		return new Promise( ( resolve, reject ) => {
			pending.set( id, { resolve, reject } );
			worker.postMessage( { id, sector } );
		} );
	}

	async function close() {
		await Promise.all( workers.map( worker => worker.terminate() ) );
	}

	log( `[world:outdoor] regions generate on ${count} worker threads` );
	return { generate, close };
}

/*
================
lazyRegionWorkers

The pool, started by the first region that generates. A pass that keeps
every region starts no worker, so its read scope sees every read it made
and the outdoor pass memo can record it (outdoorBuildRun.mjs): a started
worker makes the scope opaque, and the workers used to start before the
first region was even looked at. inProcess( sector ) generates when the
pool stays null (one job, a context that cannot be cloned).
================
*/
export function lazyRegionWorkers( context, count, inProcess, log = console.log ) {
	let pool;
	async function generate( sector ) {
		if ( pool === undefined ) pool = startRegionWorkers( context, count, log );
		return pool ? pool.generate( sector ) : inProcess( sector );
	}
	async function close() {
		await pool?.close();
	}
	return { generate, close };
}
