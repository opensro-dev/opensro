/*
===========================================================================

buried-object.ts - an object that lies as a whole deep under the ground

A walker on the ground is walled by a placed object whatever its height
(CRTNavMeshObj_EnterFromOutside cuts the walk with each outline edge in x and
z alone). The one exception is the port's own, not native: where an object
lies deep under the walk and no part of it comes near the surface, it walls
nothing. Server twin: outlineBuried.

===========================================================================
*/
import type { NavPlacement } from "@/engine/contracts/navigation";
// How far below the ground the object must lie. Trees and rocks on a slope
// reach tens of units into it and still stand in view. Server twin:
// buriedOutlineDepthUnits.
const BURIED_DEPTH = 100;
const EDGE_STRIDE = 6, EDGE_KIND = 5, OUTLINE = 0;
type GroundAt = ( x: number, z: number ) => number | null;
export type OverBuried = ( p: NavPlacement, x: number, y: number, z: number ) => boolean;
/*
================
outlineBuried

Whether every outline corner of the object lies deep under the ground. One
nearer the surface, or one without known ground, keeps every wall.
================
*/
function outlineBuried( p: NavPlacement, deep: ( x: number, y: number, z: number ) => boolean ): boolean {
	const { edges, vertices } = p.mesh, c = Math.cos( p.yaw ), s = Math.sin( p.yaw );
	const buried = ( vertex: number ) => {
		const x = vertices[vertex * 3]!, y = vertices[vertex * 3 + 1]!, z = vertices[vertex * 3 + 2]!;
		return deep( c * x - s * z + p.x, y + p.y, s * x + c * z + p.z );
	};
	let outlines = 0;
	for ( let row = 0; row < edges.length; row += EDGE_STRIDE ) {
		if ( edges[row + EDGE_KIND] !== OUTLINE ) continue;
		if ( !buried( edges[row]! ) || !buried( edges[row + 1]! ) ) return false;
		outlines++;
	}
	return outlines > 0;
}
/*
================
createOverBuried

Answers whether a walk passes over a buried object where it meets this point
of its edge. The whole object is asked once, at the first deep edge met.
================
*/
export function createOverBuried( groundAt: GroundAt ): OverBuried {
	const known = new WeakMap<NavPlacement, boolean>();
	const deep = ( x: number, y: number, z: number ) => {
		const ground = groundAt( x, z );
		return ground !== null && ground - y > BURIED_DEPTH;
	};
	return ( p, x, y, z ) => {
		if ( !deep( x, y, z ) ) return false;
		const buried = known.get( p ) ?? outlineBuried( p, deep );
		known.set( p, buried );
		return buried;
	};
}
