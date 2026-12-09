/*
===========================================================================

pose-mixer.ts - native layer mixing into a pose's local TRS

Owns how an evaluation's layers become each node's local TRS. A direct
pass (one full-weight layer, one channel per node/path) samples straight
into the TRS. A blended pass runs the native lanes, event tracks before
timed ones: within a lane CRTBone 0xab56c0 weighs each track by
w / (sum + w), and 0xab5780 commits the lane into the headroom earlier
lanes left. Each node/path mixes independently of every other, so a
caller may mix a chain of nodes first (a socket's ancestors) and the rest
later and get the bytes of one whole pass.

The GPU skeleton pass mixes the same way (animation-shader.ts layered).

===========================================================================
*/
import type { CharacterClip, CharacterModel } from "@/engine/contracts/character";
import { clipNodeChannels, type ClipNodeChannelCache, type ClipNodeChannels } from "./animation-timelines";
import type { PoseLayer } from "./gpu-pose-layers";
import { slerp } from "@/engine/foundation/math/pose-math";
import {
	channelPath,
	type ChannelClocks,
	type ChannelSampler,
	PATH_ROTATION,
	PATHS,
	pathWidth,
	QUATERNION_WIDTH,
	VECTOR_WIDTH
} from "./pose-channels";
import type { LocalPose } from "./pose-local";
import { UNSETTLED } from "./pose-skeleton";

// The native lanes, in commit order: event tracks precede timed tracks.
const LANES = [ "event", "timed" ] as const;

/*
================
MixerPorts

What a mixer reads: the model, the pose's TRS, its channel sampler and the
shared per-clip node index (clipNodeChannels).
================
*/
export type MixerPorts = {
	model: CharacterModel;
	local: LocalPose;
	sampler: ChannelSampler;
	nodeChannels: ClipNodeChannelCache;
};

/*
================
lerpInto

out moves toward value by weight of total, as the native mixer weighs a
track (one division, after the product).
================
*/
function lerpInto( out: Float32Array, value: Float32Array, weight: number, total: number ) {
	for ( let c = 0; c < VECTOR_WIDTH; c++ ) out[c] = out[c]! + (value[c]! - out[c]!) * weight / total;
}

/*
================
indexedNodes

How many nodes index names channels for.
================
*/
function indexedNodes( index: ClipNodeChannels ): number {
	return index.first.length - 1;
}

/*
================
createLayerMixer
================
*/
export function createLayerMixer( ports: MixerPorts ) {
	const { model, local, sampler, nodeChannels } = ports;
	const weights = new Float32Array( model.nodes.length * PATHS ),
		committed = new Float32Array( model.nodes.length * PATHS ),
		sample = new Float32Array( QUATERNION_WIDTH );
	const sample3 = sample.subarray( 0, VECTOR_WIDTH );

	/*
	================
	scratch

	The blend scratch a sample of width floats goes to.
	================
	*/
	function scratch( width: number ): Float32Array {
		return width === QUATERNION_WIDTH ? sample : sample3;
	}

	/*
	================
	blendChannel

	Accumulates one sampled channel of a layer into its node/path pass value.
	================
	*/
	function blendChannel( node: number, path: number, target: Float32Array, weight: number ) {
		const index = node * PATHS + path;
		const out = local.pass( node, path ), before = weights[index]!, total = before + weight;
		if ( before === 0 ) out.set( target );
		else if ( path === PATH_ROTATION ) slerp( out, target, weight / total, out );
		else lerpInto( out, target, weight, total );
		weights[index] = total;
	}

	/*
	================
	commitPath

	Commits node n's lane value for path into its TRS, capped to the
	headroom earlier lanes left.
	================
	*/
	function commitPath( n: number, path: number ) {
		const index = n * PATHS + path, weight = Math.min( weights[index]!, 1 - committed[index]! );
		if ( weight <= 0 ) return;
		const out = local.trs( n, path ), value = local.pass( n, path ), previous = committed[index]!;
		if ( previous === 0 ) out.set( value );
		else if ( path === PATH_ROTATION ) slerp( out, value, weight / (previous + weight), out );
		else lerpInto( out, value, weight, previous + weight );
		committed[index] = previous + weight;
	}

	/*
	================
	commitNode
	================
	*/
	function commitNode( n: number ) {
		for ( let path = 0; path < PATHS; path++ ) commitPath( n, path );
	}

	/*
	================
	clearWeights
	================
	*/
	function clearWeights( n: number ) {
		weights.fill( 0, n * PATHS, n * PATHS + PATHS );
	}

	/*
	================
	sampleDirectNode

	Samples node n's channels of clip straight into its TRS.
	================
	*/
	function sampleDirectNode( clip: CharacterClip, clocks: ChannelClocks, index: ClipNodeChannels, n: number ) {
		for ( let k = index.first[n]!; k < index.first[n + 1]!; k++ ) {
			const channelIndex = index.channels[k]!, path = channelPath( clip.channels[channelIndex]!.path );
			sampler.sample( clip, clocks, channelIndex, local.trs( n, path ), pathWidth( path ) );
		}
	}

	/*
	================
	blendNode

	Samples node n's channels of layer and blends them into its pass values.
	================
	*/
	function blendNode( layer: PoseLayer, clocks: ChannelClocks, index: ClipNodeChannels, n: number ) {
		const clip = layer.clip!;
		for ( let k = index.first[n]!; k < index.first[n + 1]!; k++ ) {
			const channelIndex = index.channels[k]!, path = channelPath( clip.channels[channelIndex]!.path );
			const target = scratch( pathWidth( path ) );
			sampler.sample( clip, clocks, channelIndex, target, pathWidth( path ) );
			blendChannel( n, path, target, layer.weight );
		}
	}

	/*
	================
	blendLayerChain

	Blends layer's channels of chain[0..count) alone, through its clip's
	node index. The clock is sampled right before the channels, as a whole
	pass does (two layers of one clip share its clock object).
	================
	*/
	function blendLayerChain( layer: PoseLayer, chain: Int32Array, count: number ) {
		const clip = layer.clip!, clocks = sampler.clocks( clip, layer.time );
		const index = clipNodeChannels( clip, nodeChannels ), indexed = indexedNodes( index );
		for ( let i = 0; i < count; i++ ) {
			const n = chain[i]!;
			if ( n < indexed ) blendNode( layer, clocks, index, n );
		}
	}

	/*
	================
	blendLayerRemaining

	Blends every channel of layer whose node has not settled.
	================
	*/
	function blendLayerRemaining( layer: PoseLayer, ready: Uint8Array ) {
		const clip = layer.clip!, clocks = sampler.clocks( clip, layer.time );
		for ( let channelIndex = 0; channelIndex < clip.channels.length; channelIndex++ ) {
			const channel = clip.channels[channelIndex]!;
			if ( ready[channel.node] !== UNSETTLED ) continue;
			const path = channelPath( channel.path ), width = pathWidth( path ), target = scratch( width );
			sampler.sample( clip, clocks, channelIndex, target, width );
			blendChannel( channel.node, path, target, layer.weight );
		}
	}

	/*
	================
	mixesIn

	Whether layer contributes to lane.
	================
	*/
	function mixesIn( layer: PoseLayer, lane: PoseLayer["lane"] ): boolean {
		return layer.lane === lane && layer.weight !== 0 && !!layer.clip;
	}

	/*
	================
	mixLaneRemaining

	One lane of a blended pass over every node not yet settled.
	================
	*/
	function mixLaneRemaining( layers: readonly PoseLayer[], ready: Uint8Array, lane: PoseLayer["lane"] ) {
		for ( let n = 0; n < model.nodes.length; n++ ) {
			if ( ready[n] === UNSETTLED ) clearWeights( n );
		}
		for ( let layerIndex = 0, layerList = layers; layerIndex < layerList.length; layerIndex++ ) {
			const layer = layerList[layerIndex]!;
			if ( mixesIn( layer, lane ) ) blendLayerRemaining( layer, ready );
		}
		for ( let n = 0; n < model.nodes.length; n++ ) {
			if ( ready[n] === UNSETTLED ) commitNode( n );
		}
	}

	/*
	================
	sampleDirectRemaining

	A direct pass's channels of every node not yet settled, at clocks the
	evaluation prepared once for all its groups.
	================
	*/
	function sampleDirectRemaining( layer: PoseLayer, ready: Uint8Array, clocks: ChannelClocks ) {
		const clip = layer.clip;
		if ( !clip ) return;
		for ( let channelIndex = 0; channelIndex < clip.channels.length; channelIndex++ ) {
			const channel = clip.channels[channelIndex]!;
			if ( ready[channel.node] !== UNSETTLED ) continue;
			const path = channelPath( channel.path );
			sampler.sample( clip, clocks, channelIndex, local.trs( channel.node, path ), pathWidth( path ) );
		}
	}

	/*
	================
	mixLaneChain
	================
	*/
	function mixLaneChain( layers: readonly PoseLayer[], chain: Int32Array, count: number, lane: PoseLayer["lane"] ) {
		for ( let i = 0; i < count; i++ ) clearWeights( chain[i]! );
		for ( let layerIndex2 = 0, layerList2 = layers; layerIndex2 < layerList2.length; layerIndex2++ ) {
			const layer = layerList2[layerIndex2]!;
			if ( mixesIn( layer, lane ) ) blendLayerChain( layer, chain, count );
		}
		for ( let i = 0; i < count; i++ ) commitNode( chain[i]! );
	}

	return {
		/*
		================
		beginBlended

		A blended evaluation starts with all its headroom.
		================
		*/
		beginBlended() {
			committed.fill( 0 );
		},
		/*
		================
		blendRemaining

		Every lane of a blended pass over every node not yet settled.
		================
		*/
		blendRemaining( layers: readonly PoseLayer[], ready: Uint8Array ) {
			for ( let laneIndex = 0, laneList = LANES; laneIndex < laneList.length; laneIndex++ ) {
				const lane = laneList[laneIndex]!;
				mixLaneRemaining( layers, ready, lane );
			}
		},
		/*
		================
		blendChain

		Every lane of a blended pass over chain[0..count) alone, layer by layer.
		================
		*/
		blendChain( layers: readonly PoseLayer[], chain: Int32Array, count: number ) {
			for ( let laneIndex2 = 0, laneList2 = LANES; laneIndex2 < laneList2.length; laneIndex2++ ) {
				const lane = laneList2[laneIndex2]!;
				mixLaneChain( layers, chain, count, lane );
			}
		},
		directRemaining: sampleDirectRemaining,
		/*
		================
		directChain

		A direct pass's channels of chain[0..count) alone, through the clip's
		shared node index.
		================
		*/
		directChain( layer: PoseLayer, clocks: ChannelClocks, chain: Int32Array, count: number ) {
			const clip = layer.clip;
			if ( !clip ) return;
			const index = clipNodeChannels( clip, nodeChannels ), indexed = indexedNodes( index );
			for ( let i = 0; i < count; i++ ) {
				const n = chain[i]!;
				if ( n < indexed ) sampleDirectNode( clip, clocks, index, n );
			}
		}
	};
}

export type LayerMixer = ReturnType<typeof createLayerMixer>;
