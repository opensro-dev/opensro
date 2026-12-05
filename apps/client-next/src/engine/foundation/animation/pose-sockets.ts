/*
===========================================================================

pose-sockets.ts - a pose's socket table and compound socket matrices

Owns which node a socket name reads and the native compound adjustment.
Body nodes precede attached handles; unqualified lookups keep that
compound order, as A981A0 searches compound branches in order for a
marker, while explicit equipment branch names stay distinct even when
both weapons carry an identically named marker.

===========================================================================
*/
import type { CharacterModel } from "@/engine/contracts/character";
import { createAttachmentBindPose } from "./equipment-sockets";

// An attached equipment branch's node name pattern; the capture is its
// marker (a string: shared module state is a literal, never a RegExp).
const EQUIPMENT_MARKER = "^equipment:\\d+:[^:]+:(.+)$";
// A branch's own root, never a marker.
const BRANCH_ROOT = "$root";
// A 4x4 matrix's column stride and its rotation's size.
const MATRIX_COLUMN = 4;
const ROTATION_SIZE = 3;
// A 4x4 matrix's floats, and its last word.
const MATRIX_FLOATS = 16;
const MATRIX_LAST = 15;

/*
================
socketTable

Each socket name's node: every node by its name, then each equipment
marker by its bare name, first come first served.
================
*/
function socketTable( model: CharacterModel ): Map<string, number> {
	const sockets = new Map<string, number>(), pattern = new RegExp( EQUIPMENT_MARKER );
	for ( let index = 0; index < model.nodes.length; index++ ) {
		const name = model.nodes[index]!.name;
		if ( !sockets.has( name ) ) sockets.set( name, index );
		const marker = pattern.exec( name )?.[1];
		if ( marker && marker !== BRANCH_ROOT && !sockets.has( marker ) ) sockets.set( marker, index );
	}
	return sockets;
}

/*
================
createPoseSockets
================
*/
export function createPoseSockets( model: CharacterModel ) {
	const sockets = socketTable( model );
	const attachmentBind = createAttachmentBindPose( model.nodes );
	// Each node's compound right factor, made on first ask (compoundRight).
	const rights = new Map<number, Float32Array>();
	return {
		/*
		================
		node

		The node socket name reads, if the model has it.
		================
		*/
		node: ( name: string ): number | undefined => sockets.get( name ),
		/*
		================
		compound

		Node index's compound socket matrix from its global matrix current:
		AB58C5..AB5924 cancels the bind rotation but copies the current
		position. The child resource supplies its own import adapter once.
		================
		*/
		compound( index: number, current: Float32Array ): Float32Array {
			const rest = attachmentBind( index ), result = current.slice();
			for ( let c = 0; c < ROTATION_SIZE; c++ ) {
				for ( let r = 0; r < ROTATION_SIZE; r++ ) {
					result[c * MATRIX_COLUMN + r] = current[r]! * rest[c]! +
						current[MATRIX_COLUMN + r]! * rest[MATRIX_COLUMN + c]! +
						current[2 * MATRIX_COLUMN + r]! * rest[2 * MATRIX_COLUMN + c]!;
				}
			}
			return result;
		},
		/*
		================
		compoundRight

		Node index's compound socket as a right factor: compound( index, g )
		is g x compoundRight( index ) for every global g, the bind rotation's
		transpose with no translation. The GPU socket pass (socket-jobs.ts)
		composes a compound socket from a GPU bone with it.
		================
		*/
		compoundRight( index: number ): Float32Array {
			let right = rights.get( index );
			if ( right ) return right;
			const rest = attachmentBind( index );
			right = new Float32Array( MATRIX_FLOATS );
			for ( let c = 0; c < ROTATION_SIZE; c++ ) {
				for ( let k = 0; k < ROTATION_SIZE; k++ ) right[c * MATRIX_COLUMN + k] = rest[k * MATRIX_COLUMN + c]!;
			}
			right[MATRIX_LAST] = 1;
			rights.set( index, right );
			return right;
		}
	};
}
