/*
===========================================================================

world-shadow-receivers.ts - the terrain meshes character shadows fall on

Retain terrain clipping by grid bounds; each changed point still gets
its exact triangle rejection, UV projection and native attenuation. A
receiver depends only on the shadow's point and size, the blob size and
the terrain, so a still character reuses last frame's mesh. A receiver is
rebuilt when a terrain cell under it changes, not when any selection
anywhere does: a dragged camera changes one nearly every frame.

===========================================================================
*/
import {
	BLOB_SHADOW_TEXTURE,
	characterShadowTopology,
	projectShadowReceiver,
	shadowReceiverBounds,
	type ShadowProjection
} from "@/engine/foundation/rendering/character-shadow";
import type { terrainInteractionCells } from "@/engine/foundation/rendering/terrain-interaction";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type {
	CharacterShadowRequest,
	GeometryCommands,
	GeometryDraw,
	ImageCommands,
	ImageDraw
} from "../internal/gpu-contract";
import type { createShadowSurfaces } from "./shadow-surfaces";
import type { WorldDecals } from "./world-decals";
import type { WorldImages } from "./world-images";
import { cellOf } from "./world-groups";

type Cells = ReturnType<typeof terrainInteractionCells>;
type Topology = ReturnType<typeof characterShadowTopology>;
type Receiver = ReturnType<typeof projectShadowReceiver>;

/*
================
ShadowCandidate

One character's shadow: its projection, a blob's size (none for a
projected shadow) and the drawn parts that cast it.
================
*/
export type ShadowCandidate = {
	projection: ShadowProjection;
	blobSize?: number;
	parts: readonly { draw: GeometryDraw; instance: number; }[];
};

/*
================
ReceiverPorts
================
*/
export type ReceiverPorts = {
	images: WorldImages;
	decals: WorldDecals;
	surfaces: ReturnType<typeof createShadowSurfaces>;
};

/*
================
createShadowReceivers
================
*/
export function createShadowReceivers( ports: ReceiverPorts ) {
	const surfaces = ports.surfaces;
	// Receivers by shadow key, kept only while a shadow uses them this frame.
	const receivers = new Map<string, { cells: Cells; stamp: number; topologyKey: string; receiver: Receiver; }>();
	// The clipped polygon superset depends on grid bounds and terrain only.
	// Entries live for one frame of use, just like complete receivers above.
	const topologies = new Map<string, { cells: Cells; stamp: number; topology: Topology; }>();
	const used = new Set<string>(), usedTopologies = new Set<string>();

	/*
	================
	receiverChanged

	True when a terrain cell under the receiver of a shadow at point changed
	after stamp.
	================
	*/
	function receiverChanged( stamp: number, point: readonly [number, number, number], blobSize?: number ) {
		const bounds = shadowReceiverBounds( point, blobSize );
		return surfaces.changedSince(
			stamp,
			cellOf( bounds.loX ),
			cellOf( bounds.loZ ),
			cellOf( bounds.hiX ),
			cellOf( bounds.hiZ )
		);
	}

	/*
	================
	topologyOf

	The retained clipped topology at topologyKey, rebuilt when stale.
	================
	*/
	function topologyOf( candidate: ShadowCandidate, cells: Cells, topologyKey: string ): Topology {
		const point = candidate.projection.point;
		let retained = topologies.get( topologyKey );
		const stale = !retained || retained.cells !== cells ||
			receiverChanged( retained.stamp, point, candidate.blobSize );
		if ( !stale ) return retained!.topology;
		const bounds = shadowReceiverBounds( point, candidate.blobSize );
		const blob = candidate.blobSize !== undefined;
		retained = {
			cells,
			stamp: surfaces.revision(),
			topology: characterShadowTopology( cells, bounds, blob, surfaces.surfaces() )
		};
		topologies.set( topologyKey, retained );
		return retained.topology;
	}

	/*
	================
	receiverOf

	The receiver of one shadow, kept while its cells hold.
	================
	*/
	function receiverOf( candidate: ShadowCandidate, cells: Cells ) {
		const point = candidate.projection.point;
		const key = `${candidate.blobSize ?? ""}:${candidate.projection.size}:${point[0]}:${point[1]}:${point[2]}`;
		used.add( key );
		let cached = receivers.get( key );
		if ( cached && cached.cells === cells && !receiverChanged( cached.stamp, point, candidate.blobSize ) ) {
			usedTopologies.add( cached.topologyKey );
			return cached.receiver;
		}
		const bounds = shadowReceiverBounds( point, candidate.blobSize );
		const topologyKey = cached?.topologyKey ??
			[ candidate.blobSize ?? "projected", bounds.tx, bounds.tz, bounds.extent ].join( ":" );
		const topology = topologyOf( candidate, cells, topologyKey );
		cached = {
			cells,
			stamp: surfaces.revision(),
			topologyKey,
			receiver: projectShadowReceiver( topology, candidate.projection, candidate.blobSize )
		};
		receivers.set( key, cached );
		usedTopologies.add( topologyKey );
		return cached.receiver;
	}

	/*
	================
	dropUnused

	Receivers and topologies no shadow used this frame go.
	================
	*/
	function dropUnused() {
		for ( const key of receivers.keys() ) if ( !used.has( key ) ) receivers.delete( key );
		for ( const key of topologies.keys() ) if ( !usedTopologies.has( key ) ) topologies.delete( key );
		used.clear();
		usedTopologies.clear();
	}

	return {
		/*
		================
		characterShadows

		The frame's shadow requests on their receivers. A blob shadow waits
		for its texture.
		================
		*/
		characterShadows(
			candidates: readonly ShadowCandidate[],
			geometry: GeometryCommands,
			textures: ImageCommands
		) {
			const cells = ports.decals.cells();
			const blobs = candidates.some( candidate => candidate.blobSize !== undefined );
			const image: ImageDraw | undefined = blobs ?
				ports.images.flatDraw( textures, nativeImage( BLOB_SHADOW_TEXTURE ) ) :
				undefined;
			const requests: CharacterShadowRequest[] = [];
			for ( const candidate of candidates ) {
				if ( candidate.blobSize !== undefined && !image ) continue;
				const receiver = receiverOf( candidate, cells );
				if ( !receiver ) continue;
				const blob = candidate.blobSize !== undefined;
				requests.push( { matrix: candidate.projection.matrix, receiver, parts: candidate.parts, blob } );
			}
			dropUnused();
			return geometry.characterShadows?.( requests, image ) ?? [];
		},
		/*
		================
		clear

		A new draw order rebuilds every surface: no receiver survives.
		================
		*/
		clear() {
			receivers.clear();
			topologies.clear();
		}
	};
}

export type ShadowReceivers = ReturnType<typeof createShadowReceivers>;
