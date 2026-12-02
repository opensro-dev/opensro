/*
===========================================================================

world-replay.mjs - deterministic replay of the world core and presentation

Drives the worker's world core, the presentation projection and both input
owners from a journal of events (packets, commands, ticks, deliveries,
display input), so a recorded session can be checkpointed, restored and
compared witness for witness.

The replayed modules load through the shared TypeScript loader, the same
sources the client ships, never a private bundle. Their import closure is
hashed into every checkpoint, so a checkpoint names the exact code it was
taken with and a restore under other code is refused.

A checkpoint is a bounded genesis-to-cursor event prefix, publication and
acknowledgement order included. A restore re-executes it, rebuilding the
private pending queues, movement IDs and clocks, rather than copying only
the last visible snapshot.

===========================================================================
*/
import "../tests/helpers/native-source-loader.mjs";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { importClosure, root, sourceImports, tsConfig } from "./project.mjs";

// The modules a replay drives: [export, source under the client root].
const REPLAYED = [
	[ "createWorldCore", "src/engine/runtime/simulation/worker/session/world/core.ts" ],
	[ "createPresentation", "src/engine/runtime/presentation/presentation.ts" ],
	[ "createSimulationInput", "src/engine/runtime/simulation/worker/input/input.ts" ],
	[ "createInput", "src/engine/runtime/input/input.ts" ]
];
// The witness and checkpoint budget, in UTF-16 bytes of their JSON.
const BUDGET_BYTES = 64 << 20;
const UTF16_BYTES = 2;
const MAX_EVENTS = 100000;
const MAX_OPCODE = 0xFFFF;
const MAX_BYTE = 0xFF;
const MAX_PACKET_BYTES = 1 << 20;
const CHECKPOINT_VERSION = 2;
const CHECKPOINT_SCOPE = "admitted-client-world";

let loaded;

/*
================
sha256
================
*/
function sha256( bytes ) {
	return createHash( "sha256" ).update( bytes ).digest( "hex" );
}

/*
================
canonical

Sorted-key, finite, plain-data form of a value, for hashing and witnesses.
================
*/
function canonical( value ) {
	if ( value === null || typeof value === "string" || typeof value === "boolean" ) return value;
	if ( typeof value === "number" ) {
		if ( !Number.isFinite( value ) ) throw new Error( "Non-finite replay value" );
		return value;
	}
	if ( ArrayBuffer.isView( value ) ) return Array.from( value );
	if ( Array.isArray( value ) ) return value.map( canonical );
	if ( !value || typeof value !== "object" ) throw new Error( "Non-serializable replay value" );
	const keys = Object.keys( value ).sort().filter( key => value[key] !== undefined );
	return Object.fromEntries( keys.map( key => [ key, canonical( value[key] ) ] ) );
}

/*
================
encode
================
*/
function encode( value ) {
	return JSON.stringify( canonical( value ) );
}

/*
================
weight

A value's charge against the budget.
================
*/
function weight( text ) {
	return text.length * UTF16_BYTES;
}

/*
================
sourceHash

The hash of every client file the replayed modules import, by path
under the client root and content.
================
*/
function sourceHash( sources ) {
	const read = file => fs.readFileSync( file );
	const closure = importClosure( sources, sourceImports( root, tsConfig( root ), read ) );
	const relative = file => path.relative( root, file ).replaceAll( "\\", "/" );
	const files = [ ...closure ].map( relative ).sort();
	return sha256( encode( files.map( file => [ file, sha256( read( path.join( root, file ) ) ) ] ) ) );
}

/*
================
loadCore

Loads the replayed modules once and hashes their sources.
================
*/
async function loadCore() {
	if ( loaded ) return loaded;
	loaded = (async () => {
		const sources = REPLAYED.map( ( [, source] ) => path.join( root, source ).replaceAll( "\\", "/" ) );
		const modules = await Promise.all( sources.map( source => import( pathToFileURL( source ).href ) ) );
		const factories = Object.fromEntries( REPLAYED.map( ( [name], i ) => [ name, modules[i][name] ] ) );
		return {
			factory: factories.createWorldCore,
			projection: factories.createPresentation,
			inputFactory: factories.createSimulationInput,
			cameraFactory: factories.createInput,
			sourceHash: sourceHash( sources )
		};
	})();
	return loaded;
}

/*
================
retain

Keeps one witness value in list, charged against the budget.
================
*/
function retain( replay, list, value ) {
	const bytes = weight( encode( value ) );
	if ( replay.size + bytes > BUDGET_BYTES ) throw new Error( "Replay witness exceeds budget" );
	replay.size += bytes;
	list.push( value );
}

/*
================
validPacket
================
*/
function validPacket( event ) {
	if ( !Number.isInteger( event.opcode ) || event.opcode < 0 || event.opcode > MAX_OPCODE ) return false;
	if ( !Array.isArray( event.payload ) || event.payload.length > MAX_PACKET_BYTES ) return false;
	return event.payload.every( n => Number.isInteger( n ) && n >= 0 && n <= MAX_BYTE );
}

/*
================
applyInput

Raw display input: the display owner moves the camera and drains the keys
and focus releases the worker receives (contracts/input.ts).
================
*/
function applyInput( replay, event ) {
	if ( !Array.isArray( event.events ) ) throw new Error( "Invalid replay input" );
	for ( const raw of event.events ) replay.cameraInput.accept( raw );
	if ( replay.cameraInput.error() ) throw new Error( replay.cameraInput.error() );
	const drained = replay.cameraInput.drain();
	if ( drained ) replay.simulationInput.receive( drained );
}

/*
================
applyPresent

Presents the outstanding world batch; the event must name it.
================
*/
function applyPresent( replay, event ) {
	const batch = replay.pendingDelivery;
	if ( !batch || batch.sequence !== event.sequence ) {
		throw new Error( "Presentation does not match outstanding world batch" );
	}
	const reset = replay.presentation.apply( batch );
	replay.presentedSequence = batch.sequence;
	retain( replay, replay.presented, { atMs: replay.time, sequence: batch.sequence, reset } );
}

/*
================
EVENT_HANDLERS

One handler per journal event kind.
================
*/
const EVENT_HANDLERS = {
	bootstrap( replay, event ) {
		replay.core.bootstrap( event.value );
	},
	packet( replay, event ) {
		if ( !validPacket( event ) ) throw new Error( "Invalid replay packet" );
		replay.core.receive( { opcode: event.opcode, payload: Uint8Array.from( event.payload ) }, replay.time );
	},
	command( replay, event ) {
		replay.core.command( event.command, replay.time );
	},
	input: applyInput,
	"commit-input"( replay ) {
		replay.simulationInput.commit( command => replay.core.command( command, replay.time ) );
	},
	tick( replay, event ) {
		if ( typeof event.advance !== "boolean" ) throw new Error( "Missing replay tick phase" );
		replay.core.step( replay.time, event.advance );
	},
	take( replay ) {
		const batch = replay.core.take();
		if ( batch ) replay.pendingDelivery = batch;
		retain( replay, replay.observations, { atMs: replay.time, batch: canonical( batch ) } );
	},
	present: applyPresent,
	"drain-native"( replay ) {
		retain( replay, replay.native, { atMs: replay.time, events: canonical( replay.presentation.takeNative() ) } );
	},
	ack( replay, event ) {
		replay.core.ack( event.sequence );
		if ( replay.pendingDelivery?.sequence === event.sequence ) replay.pendingDelivery = null;
	},
	"reset-gameplay"( replay ) {
		replay.core.resetGameplay();
	},
	clear( replay ) {
		replay.core.clear();
	}
};

/*
================
dispose
================
*/
function dispose( replay ) {
	replay.disposed = true;
	replay.core.dispose();
	replay.presentation.dispose();
}

/*
================
admitEvent

The event as canonical data, after its budget and clock checks; it is
charged against the budget.
================
*/
function admitEvent( replay, input ) {
	if ( replay.disposed ) throw new Error( "Replay disposed" );
	const text = encode( input );
	if ( replay.size + weight( text ) > BUDGET_BYTES || replay.events.length >= MAX_EVENTS ) {
		throw new Error( "Replay checkpoint exceeds budget" );
	}
	const event = JSON.parse( text );
	if ( !Number.isFinite( event.atMs ) || event.atMs < 0 || event.atMs < replay.time ) {
		throw new Error( "Replay clock/order violation" );
	}
	replay.size += weight( text );
	replay.time = event.atMs;
	return event;
}

/*
================
applyEvent

Applies one journal event; events must not go back in time. A failed
event disposes the replay.
================
*/
function applyEvent( replay, input ) {
	const event = admitEvent( replay, input );
	try {
		const handler = Object.hasOwn( EVENT_HANDLERS, event.kind ) ? EVENT_HANDLERS[event.kind] : null;
		if ( !handler ) throw new Error( "Unknown replay event" );
		handler( replay, event );
	} catch ( error ) {
		dispose( replay );
		throw error;
	}
	replay.events.push( event );
}

/*
================
witness
================
*/
function witness( replay ) {
	if ( replay.disposed ) throw new Error( "Replay disposed" );
	return canonical( {
		observations: replay.observations,
		sent: replay.sent,
		count: replay.core.count(),
		synchronized: replay.core.synchronized(),
		input: { accepted: replay.simulationInput.lastAccepted(), camera: replay.cameraInput.camera() },
		presentation: {
			sequence: replay.presentedSequence,
			entities: replay.presentation.entities(),
			gameplay: replay.presentation.gameplay(),
			bootstrap: replay.presentation.bootstrap(),
			presented: replay.presented,
			native: replay.native
		}
	} );
}

/*
================
save
================
*/
function save( replay ) {
	if ( replay.disposed ) throw new Error( "Replay disposed" );
	const body = {
		version: CHECKPOINT_VERSION,
		scope: CHECKPOINT_SCOPE,
		sourceHash: replay.sourceHash,
		events: replay.events,
		witness: witness( replay )
	};
	return JSON.parse( encode( { ...body, sha256: sha256( encode( body ) ) } ) );
}

/*
================
restore

Re-executes a checkpoint's events after checking its envelope, and
requires the same witness.
================
*/
function restore( replay, checkpoint ) {
	const { sha256: sealed, ...body } = checkpoint;
	if (
		checkpoint.version !== CHECKPOINT_VERSION || checkpoint.scope !== CHECKPOINT_SCOPE ||
		checkpoint.sourceHash !== replay.sourceHash || sealed !== sha256( encode( body ) )
	) throw new Error( "Checkpoint version/source/integrity mismatch" );
	if ( !Array.isArray( checkpoint.events ) || weight( encode( checkpoint ) ) > BUDGET_BYTES ) {
		throw new Error( "Invalid checkpoint envelope" );
	}
	for ( const event of checkpoint.events ) applyEvent( replay, event );
	if ( encode( witness( replay ) ) !== encode( checkpoint.witness ) ) {
		throw new Error( "Restored world witness mismatch" );
	}
}

/*
================
createWorldReplay

A replay, empty or restored from checkpoint.
================
*/
export async function createWorldReplay( checkpoint ) {
	const { factory, projection, inputFactory, cameraFactory, sourceHash } = await loadCore();
	const replay = {
		sourceHash,
		time: -Infinity,
		size: 0,
		disposed: false,
		events: [],
		observations: [],
		sent: [],
		presented: [],
		native: [],
		presentedSequence: 0,
		pendingDelivery: null,
		presentation: projection(),
		simulationInput: inputFactory(),
		cameraInput: cameraFactory(),
		core: null
	};
	replay.core = factory( frame =>
		retain( replay, replay.sent, { atMs: replay.time, opcode: frame.opcode, payload: Array.from( frame.payload ) } )
	);
	try {
		if ( checkpoint ) restore( replay, checkpoint );
	} catch ( error ) {
		replay.core.dispose();
		replay.presentation.dispose();
		throw error;
	}
	return {
		apply: event => applyEvent( replay, event ),
		checkpoint: () => save( replay ),
		witness: () => witness( replay ),
		dispose: () => dispose( replay )
	};
}
