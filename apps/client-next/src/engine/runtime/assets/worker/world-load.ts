/*
===========================================================================

world-load.ts - the asset worker's world loads

One world request (an outdoor region, one terrain part, a frontend
stage) from its bundle bytes to a packed scene: its authored
dependencies read through the pack reader under one transaction
budget, its animated objects' manifests and models, the interface props
a frontend stage adds, and the decode itself, driven step by step so a
cancel is read between spans (#3998). The decoder's work notes are the
job's liveness (#2862). Split from loader.ts, which schedules the job
and owns its slot.

===========================================================================
*/

import type { JsonDocuments } from "@/engine/foundation/assets/json-documents";
import { receivedJson } from "@/engine/foundation/assets/received-file";
import { freeSceneStreams, prepareWorldScene, worldSceneTransfers } from "@/engine/foundation/rendering/world-scene";
import type { AssetWorkerMessage } from "@/engine/contracts/assets";
import type { WorldScene } from "@/engine/contracts/scene";
import { createWorldDecoder, type WorldDecodePart } from "./world/world";
import type { CharacterModels, Deliver, LoadRequest, PackReads, StallWindows } from "./internal/loader-contract";

// One dependency read of a world transaction, and their sum with the bundle.
const WORLD_RESOURCE_BYTES = 128 << 20;
const WORLD_TRANSACTION_BYTES = 128 << 20;
// Stands in for a world bundle's bytes once they are parsed.
const RELEASED_WORLD_BYTES = new Uint8Array( 0 );
// An outdoor scene's coordinate anchor: a region id in hex.
const WORLD_ANCHOR = /^[0-9a-f]{1,4}$/;
const ANCHOR_RADIX = 16;
// A region id packs its sector row above its column.
const REGION_ROW_SHIFT = 8;
// The frontend stage's prop the interface never draws.
const SKIPPED_INTERFACE_PROP = "idol_lizard";
// The id prefix of the groups and emitters an interface prop adds.
const INTERFACE_PREFIX = "interface:";

type WorldDecoder = ReturnType<typeof createWorldDecoder>;
type ResolvedWorld = Awaited<ReturnType<WorldDecoder["resolve"]>>;
type AnimatedObject = NonNullable<ResolvedWorld["animated"]>[number];
type ReadWorldResource = ( path: string ) => Promise<Uint8Array<ArrayBuffer>>;

/*
================
WorldLoadPorts

What the world loads use of their worker: the character models of
animated objects, the pack reader, the index files every region shares,
the stall windows a synchronous span restarts, and a send that stays
quiet once the loader is disposed.
================
*/
export interface WorldLoadPorts {
	readonly characterModel: CharacterModels;
	readonly packs: PackReads;
	readonly documents: JsonDocuments;
	readonly downloads: StallWindows;
	readonly post: ( message: AssetWorkerMessage ) => void;
}

/*
================
WorldJob

One world request. source holds the bundle's only reference, so the
load can drop the bytes once they are parsed; live says whether the job
is still this loader's to deliver; deliver hands the scene over and ends
its demand.
================
*/
export interface WorldJob {
	readonly request: LoadRequest;
	readonly url: URL;
	readonly source: { bytes: Uint8Array<ArrayBuffer>; };
	readonly signal: AbortSignal;
	readonly live: () => boolean;
	readonly deliver: Deliver;
}

/*
================
InterfaceProps

A frontend stage's props manifest: the models placed on the stage and
their resources.
================
*/
interface InterfaceProps {
	props: {
		objectId: number;
		name: string;
		position: { x: number; y: number; z: number; };
		yaw: number;
		scale: number;
	}[];
	resources: ResolvedWorld["objects"]["resources"];
}

/*
================
DecodeNotes

One job's decoder work notes, forwarded as its liveness: each decode
call counts from zero, so a per-job base keeps the forwarded total
monotonic across the call sequence.
================
*/
interface DecodeNotes {
	readonly noteDecodeWork: ( units: number ) => void;
	readonly nextCall: () => void;
}

/*
================
decodeTurn

One turn of the worker's message loop between two decode spans,
and no further span once the decode's job was cancelled meanwhile.
A MessageChannel round trip is a task, not a timer: the queued
cancel is read during the turn, so its abort lands here instead of
after the whole decode. Both ports close before the promise
settles, so a long decode leaks no ports.
================
*/
function decodeTurn( signal: AbortSignal ): Promise<void> {
	signal.throwIfAborted();
	return new Promise<void>( ( resolve, reject ) => {
		const channel = new MessageChannel();
		channel.port1.onmessage = () => {
			channel.port1.close();
			channel.port2.close();
			if ( signal.aborted ) reject( signal.reason );
			else resolve();
		};
		channel.port2.postMessage( undefined );
	} );
}

/*
================
interfaceParts

The scene groups and emitters an interface prop adds, renamed under the
prop so they never collide with the stage's own.
================
*/
function interfaceParts( objectId: number, product: WorldScene ) {
	const prefix = INTERFACE_PREFIX + objectId + ":";
	return {
		groups: product.groups.map( group => ({
			...group,
			id: prefix + group.id,
			visibility: undefined,
			material: { ...group.material, objectFade: false }
		}) ),
		scenery: (product.scenery ?? []).map( emitter => ({
			...emitter,
			id: prefix + emitter.id,
			placement: prefix + emitter.placement
		}) )
	};
}

/*
================
createWorldLoads

One worker's world loads, with the animation manifests they share:
parsed immutable metadata belongs to this worker/manifest lifetime.
Model buffers remain owned by individual decode transactions and are
transferred.
================
*/
export function createWorldLoads( ports: WorldLoadPorts ) {
	const { characterModel, packs, downloads } = ports;
	const worlds = createWorldDecoder( undefined, ports.documents );
	const animationCatalogs = new Map<string, { objects: Record<string, AnimatedObject>; }>();
	/*
	================
	decodeWorld

	Drive one world decode (world.ts decodeSteps) to its scene. At
	each of the decode's yields the worker's message loop gets a turn
	(decodeTurn), so a cancel posted during a minutes-long city decode
	is read and the decode abandoned instead of outliving the caller's
	acknowledgement window (#3998). The synchronous spans between the
	turns still park the loop, so when the decode settles every
	in-flight download's stall window restarts, as after a syncWork
	span (#2862).
	================
	*/
	async function decodeWorld( steps: Generator<void, WorldScene>, signal: AbortSignal ): Promise<WorldScene> {
		try {
			let step = steps.next();
			while ( !step.done ) {
				await decodeTurn( signal );
				step = steps.next();
			}
			return step.value;
		} finally {
			downloads.restartStallWindows();
		}
	}
	/*
	================
	worldReader

	Resolve authored world dependencies through the same bounded asset
	reader, under one budget with the bundle itself.
	================
	*/
	function worldReader( job: WorldJob ): ReadWorldResource {
		let total = job.source.bytes.byteLength;
		return async function readWorldResource( path: string ) {
			if ( !path.startsWith( "/assets/" ) || path.includes( ".." ) || path.includes( "\\" ) ) {
				throw new Error( "Invalid world resource path" );
			}
			const resource = await packs.read( new URL( path, job.url.origin ), WORLD_RESOURCE_BYTES, job.signal );
			total += resource.byteLength;
			if ( total > WORLD_TRANSACTION_BYTES ) throw new Error( "World resource transaction exceeds budget" );
			return resource;
		};
	}
	/*
	================
	decodeNotes
	================
	*/
	function decodeNotes( id: number ): DecodeNotes {
		let decodeBase = 0, decodeUnits = 0;
		return {
			noteDecodeWork: ( units: number ) => {
				const total = decodeBase + units;
				if ( total <= decodeUnits ) return;
				decodeUnits = total;
				ports.post( { kind: "job-decoding-progress", id, units: total } );
			},
			nextCall: () => {
				decodeBase = decodeUnits;
			}
		};
	}
	/*
	================
	animationManifest

	One animation manifest, parsed once per worker and keyed by its
	objects' lower-cased source paths.
	================
	*/
	async function animationManifest( path: string, read: ReadWorldResource ) {
		const known = animationCatalogs.get( path );
		if ( known ) return known;
		const document = receivedJson( await read( path ) ) as {
			objects: Record<string, Omit<AnimatedObject, "sourcePath">>;
		};
		const manifest = {
			objects: Object.fromEntries(
				Object.entries( document.objects ).map( (
					[sourcePath, entry]
				) => [ sourcePath.toLowerCase(), { ...entry, sourcePath } ] )
			)
		};
		animationCatalogs.set( path, manifest );
		return manifest;
	}
	/*
	================
	animateObjects

	The bundle's placed animated objects, with their models. GLBs provide
	geometry and animation only; native BMTs own world texture identity
	and draw state, for both backends. False when the job ended meanwhile.
	================
	*/
	async function animateObjects( job: WorldJob, resolved: ResolvedWorld, read: ReadWorldResource ) {
		const placedIds = new Set( resolved.objects.placements.map( row => row.objectId ) );
		const refs = new Set(
			resolved.objects.resources.bsr.filter( row => placedIds.has( row.objectId ) ).flatMap( row =>
				(row.branches ?? [ row ]).map( branch => branch.sourcePath?.toLowerCase() )
			)
		);
		const animated = new Map<string, AnimatedObject>();
		for ( const path of await packs.worldAnimationManifests( job.url.origin, refs ) ) {
			const manifest = await animationManifest( path, read );
			for ( const sourcePath of refs ) {
				if ( sourcePath && manifest.objects[sourcePath] ) {
					animated.set( sourcePath, manifest.objects[sourcePath] );
				}
			}
		}
		for ( const entry of animated.values() ) {
			entry.model = { ...characterModel( await read( entry.glbPublicPath ) ), images: [] };
			if ( !job.live() ) return false;
		}
		resolved.animated = [ ...animated.values() ];
		return true;
	}
	/*
	================
	interfacePropScene

	One interface prop decoded on its own, in the stage's region.
	================
	*/
	function interfacePropScene(
		prop: InterfaceProps["props"][number],
		bundle: ResolvedWorld,
		resources: InterfaceProps["resources"],
		notes: DecodeNotes,
		signal: AbortSignal
	) {
		const region = bundle.source.sectorX | (bundle.source.sectorY << REGION_ROW_SHIFT);
		return decodeWorld(
			worlds.decodeSteps(
				{
					source: bundle.source,
					terrain: { blocks: [] },
					terrainTextures: { tileCatalog: { referencedTiles: [] } },
					objects: {
						resources,
						placements: [ { ...prop, uid: prop.objectId, regionId: String( region ) } ]
					}
				},
				true,
				{ onProgress: notes.noteDecodeWork, signal }
			),
			signal
		);
	}
	/*
	================
	withInterfaceProps

	A frontend stage with the props its manifest places, each decoded on
	its own and added under its own ids.
	================
	*/
	async function withInterfaceProps(
		scene: WorldScene,
		bundle: ResolvedWorld,
		manifest: InterfaceProps,
		notes: DecodeNotes,
		signal: AbortSignal
	): Promise<WorldScene> {
		const added: WorldScene["groups"][number][] = [],
			addedScenery: NonNullable<WorldScene["scenery"]>[number][] = [];
		for ( const prop of manifest.props ) {
			if ( prop.name === SKIPPED_INTERFACE_PROP ) continue;
			if ( prop.scale !== 1 ) throw Error( "Unsupported interface model scale" );
			const product = await interfacePropScene( prop, bundle, manifest.resources, notes, signal );
			notes.nextCall();
			const parts = interfaceParts( prop.objectId, product );
			added.push( ...parts.groups );
			addedScenery.push( ...parts.scenery );
		}
		return {
			...scene,
			groups: [ ...scene.groups, ...added ],
			scenery: [ ...(scene.scenery ?? []), ...addedScenery ]
		};
	}
	/*
	================
	loadTerrain

	One terrain part: one region's ground, no objects.
	================
	*/
	async function loadTerrain(
		job: WorldJob,
		read: ReadWorldResource,
		notes: DecodeNotes,
		place: { origin: number | undefined; part: WorldDecodePart; }
	) {
		const terrain = await worlds.resolveTerrain( job.source.bytes, read, job.url.pathname );
		if ( !job.live() ) return;
		const decoded = await decodeWorld(
			worlds.decodeSteps( terrain, false, { ...place, onProgress: notes.noteDecodeWork, signal: job.signal } ),
			job.signal
		);
		const prepared = downloads.syncWork( () => prepareWorldScene( decoded ) );
		freeSceneStreams( decoded, prepared.scene );
		notes.nextCall();
		job.deliver( { kind: "world", id: job.request.id, prepared }, worldSceneTransfers( prepared.scene ) );
	}
	/*
	================
	load

	One world request to its delivered scene. An outdoor scene names its
	coordinate anchor and which part it wants (world.ts
	WorldDecodeOptions); a terrain part is one region. The source bytes
	die once the bundle is parsed: a frontend stage holds them at several
	hundred MB, which otherwise all coexist with the packed arena.
	================
	*/
	async function load( job: WorldJob ) {
		const { request, url, signal } = job;
		const read = worldReader( job ), notes = decodeNotes( request.id );
		const hash = new URLSearchParams( url.hash.slice( 1 ) ),
			anchor = hash.get( "anchor" ),
			part = (hash.get( "part" ) ?? "all") as WorldDecodePart,
			origin = anchor === null ? undefined : Number.parseInt( anchor, ANCHOR_RADIX );
		if ( anchor !== null && !WORLD_ANCHOR.test( anchor ) ) throw new Error( "Invalid world anchor" );
		if ( part === "terrain" ) return loadTerrain( job, read, notes, { origin, part } );
		const resolved = await worlds.resolve( job.source.bytes, read, url.pathname );
		job.source.bytes = RELEASED_WORLD_BYTES;
		if ( !job.live() ) return;
		if ( !await animateObjects( job, resolved, read ) ) return;
		const frontend = request.decode === "frontend-world";
		let scene = await decodeWorld(
			worlds.decodeSteps( resolved, frontend, {
				origin,
				part,
				fullDetail: frontend && hash.get( "detail" ) === "full",
				onProgress: notes.noteDecodeWork,
				signal
			} ),
			signal
		);
		notes.nextCall();
		const propsPath = hash.get( "props" );
		if ( propsPath && frontend ) {
			const manifest = receivedJson( await read( propsPath ) ) as InterfaceProps;
			scene = await withInterfaceProps( scene, resolved, manifest, notes, signal );
		}
		if ( !job.live() ) return;
		const prepared = downloads.syncWork( () => prepareWorldScene( scene ) );
		freeSceneStreams( scene, prepared.scene );
		job.deliver( { kind: "world", id: request.id, prepared }, worldSceneTransfers( prepared.scene ) );
	}
	return {
		load,
		/*
		================
		dispose
		================
		*/
		dispose() {
			animationCatalogs.clear();
		}
	};
}
