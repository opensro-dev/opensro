/*
===========================================================================

pose-skeleton.ts - a pose's node hierarchy and its lazy settlement

Owns each node's local and global (model-space) matrix and the life of one
CPU evaluation: begin, settle node groups parent first, publish. A request
gathers only the unsettled ancestor chains it reads (a socket's marker, a
cloth step's joints); materializing settles the rest. A node depends only
on its own TRS and its parent's global matrix, so any parent-first order
gives the bytes of the full traversal.

Unchanged work is skipped exactly. A direct evaluation compares each
animated node's TRS with the sample it composed last time (pose-local.ts
same) and recomposes only what moved; an unchanged local under an
unchanged parent keeps its global. Only a fully settled direct evaluation
re-enables that reuse: a blended pass overwrites the retained samples, and
a partial one leaves unsettled nodes older than their settled parents.

===========================================================================
*/
import type { CharacterModel, CharacterNode } from "@/engine/contracts/character";
import { compose, multiplyDisjoint as multiply, multiplyQuaternion } from "@/engine/foundation/math/pose-math";
import type { LocalPose } from "./pose-local";

// A node's state in the begun evaluation: still to settle, gathered by
// the request being settled, or settled.
export const UNSETTLED = 0;
const SETTLING = 1;
const SETTLED = 2;
// Floats in a 4x4 matrix.
const MATRIX_FLOATS = 16;

/*
================
BoneRotator

One CCompChar bone rotator (spine-aim.ts): its node or -1, a node it left
that must recompose once (or -1), whether it changed since the last
evaluation, and its rotation (x y z w), applied after the sampled local
rotation (A9ADD0).
================
*/
export type BoneRotator = { node: number; released: number; changed: boolean; readonly rotation: Float32Array; };

/*
================
createBoneRotator
================
*/
export function createBoneRotator(): BoneRotator {
	return { node: -1, released: -1, changed: false, rotation: new Float32Array( 4 ) };
}

/*
================
parentFirstOrder

Every node after its parent: each node's unvisited ancestors, root first,
then the node.
================
*/
function parentFirstOrder( model: CharacterModel ): Int32Array {
	const order: number[] = [], visited = new Uint8Array( model.nodes.length ), climb: number[] = [];
	for ( let n = 0; n < model.nodes.length; n++ ) {
		for ( let at = n; at >= 0 && !visited[at]; at = model.nodes[at]!.parent ) climb.push( at );
		while ( climb.length ) {
			const at = climb.pop()!;
			visited[at] = 1;
			order.push( at );
		}
	}
	return Int32Array.from( order );
}

/*
================
createPoseSkeleton
================
*/
export function createPoseSkeleton( model: CharacterModel, local: LocalPose, rotator: BoneRotator ) {
	const nodes = model.nodes.length;
	// One packed array per family, a view per node (pose-local.ts packs
	// the same way): one matrix array per node was two of the five
	// per-node allocations in pose creation (2026-12-07 heap window).
	const localData = new Float32Array( nodes * MATRIX_FLOATS ),
		globalData = new Float32Array( nodes * MATRIX_FLOATS );
	const locals = model.nodes.map( ( _, n ) => localData.subarray( n * MATRIX_FLOATS, (n + 1) * MATRIX_FLOATS ) ),
		globals = model.nodes.map( ( _, n ) => globalData.subarray( n * MATRIX_FLOATS, (n + 1) * MATRIX_FLOATS ) );
	const order = parentFirstOrder( model ), chain = new Int32Array( nodes );
	const animatedLocal = new Uint8Array( nodes ), changedGlobal = new Uint8Array( nodes );
	const ready = new Uint8Array( nodes );
	// initialized: every node has settled once. directMatrices: the last
	// complete evaluation was direct, so its retained samples are good.
	let initialized = false, directMatrices = false, begun = false, readyCount = 0;
	let directPass = false, reuseMatrices = false, refresh = false, matricesChanged = false;

	/*
	================
	updateLocal

	Recomposes node n's local matrix when its inputs may have moved; true
	when it changed.
	================
	*/
	function updateLocal( n: number, node: CharacterNode ): boolean {
		const rotated = n === rotator.node || n === rotator.released;
		if ( !refresh && !animatedLocal[n] && !rotated ) return false;
		if ( !rotated && reuseMatrices && local.same( n ) ) return false;
		if ( node.matrix ) locals[n]!.set( node.matrix );
		else compose( local.translations[n]!, local.rotations[n]!, local.scales[n]!, locals[n]! );
		if ( directPass ) local.retain( n );
		return true;
	}

	/*
	================
	settleNode

	Node n's local and global matrices; true when its global changed. A
	changed ancestor propagates through static descendants.
	================
	*/
	function settleNode( n: number ): boolean {
		const node = model.nodes[n]!;
		if ( n === rotator.node ) multiplyQuaternion( rotator.rotation, local.rotations[n]!, local.rotations[n]! );
		const localChanged = updateLocal( n, node );
		const globalChanged = localChanged || (node.parent >= 0 && changedGlobal[node.parent] !== 0);
		changedGlobal[n] = globalChanged ? 1 : 0;
		if ( !globalChanged ) return false;
		if ( node.parent < 0 ) globals[n]!.set( locals[n]! );
		else multiply( globals[node.parent]!, locals[n]!, globals[n]! );
		return true;
	}

	/*
	================
	settle

	Settles nodes[first..end) of the begun evaluation, skipping settled ones;
	every parent precedes its children or has settled.
	================
	*/
	function settle( group: Int32Array, first: number, end: number ) {
		let changed = false, count = 0;
		for ( let i = first; i < end; i++ ) {
			const n = group[i]!;
			if ( ready[n] === SETTLED ) continue;
			if ( settleNode( n ) ) changed = true;
			ready[n] = SETTLED;
			count++;
		}
		if ( changed ) matricesChanged = true;
		readyCount += count;
	}

	return {
		globals,
		chain,
		ready,
		/*
		================
		markAnimated

		Node n has a clip channel, so it recomposes whenever it is sampled.
		A node with a fixed matrix never does.
		================
		*/
		markAnimated( n: number ) {
			if ( !model.nodes[n]!.matrix ) animatedLocal[n] = 1;
		},
		begun: () => begun,
		direct: () => directPass,
		/*
		================
		begin

		Starts an evaluation: every node unsettled, its TRS at rest.
		================
		*/
		begin( direct: boolean ) {
			directPass = direct;
			reuseMatrices = direct && directMatrices;
			directMatrices = false;
			refresh = !initialized;
			matricesChanged = refresh;
			local.reset();
			ready.fill( UNSETTLED );
			readyCount = 0;
			begun = true;
		},
		/*
		================
		abandon

		Drops a begun evaluation whose inputs were replaced: what it settled
		is not the new inputs' skeleton. Its begin left reuse off.
		================
		*/
		abandon() {
			begun = false;
		},
		/*
		================
		forbidReuse

		The retained samples no longer describe the next evaluation (a newly
		animated node has none).
		================
		*/
		forbidReuse() {
			directMatrices = false;
		},
		/*
		================
		gather

		Appends to chain[end..) node n's ancestors that neither have settled
		nor were gathered by this request, root first, and marks them
		SETTLING; returns the new end. An ancestor gathered earlier sits
		earlier in chain, so the whole run stays parent first.
		================
		*/
		gather( n: number, end: number ): number {
			let low = end;
			for ( let at = n; at >= 0 && ready[at] === UNSETTLED; at = model.nodes[at]!.parent ) {
				chain[end++] = at;
				ready[at] = SETTLING;
			}
			for ( let high = end - 1; low < high; low++, high-- ) {
				const swap = chain[low]!;
				chain[low] = chain[high]!;
				chain[high] = swap;
			}
			return end;
		},
		settleChain: ( count: number ) => settle( chain, 0, count ),
		settleAll: () => settle( order, 0, order.length ),
		complete: () => readyCount === nodes,
		/*
		================
		publish

		Ends a fully settled evaluation; true when any matrix changed.
		================
		*/
		publish(): boolean {
			initialized = true;
			directMatrices = directPass;
			begun = false;
			return matricesChanged;
		}
	};
}

export type PoseSkeleton = ReturnType<typeof createPoseSkeleton>;
