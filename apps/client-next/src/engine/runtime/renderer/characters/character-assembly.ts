/*
===========================================================================

character-assembly.ts - an equipped character's model from resident parts

Composes a body with its equipment parts: covered body primitives drop
out, a part's skins retexture body primitives, its primitives join with
their joints mapped onto the body's nodes (equipment branches appended as
sockets), and every image the result reads is listed once, body first.
Pure: the caller owns residency and the images.

===========================================================================
*/
import type {
	CharacterAttachment,
	CharacterModel,
	CharacterNode,
	CharacterPrimitive
} from "@/engine/contracts/character";
import type { WorldTexture } from "@/engine/contracts/texture";
import { appendEquipmentSockets } from "@/engine/foundation/animation/equipment-sockets";
import { selectEquipmentGlow } from "@/engine/foundation/rendering/equipment-glow";
import { weaponLightStrip } from "@/engine/foundation/rendering/weapon-light";

// The identity palette root exportGlb (avatarToGlb) gives a resource whose
// vertices have no influence.
const UNBOUND_JOINT = "NativeUnbound";
// A part primitive's name prefix in its resource.
const PART_PREFIX = /^part:/;
// An image index that names no image.
const NO_IMAGE = -1;

type Source = { readonly model: CharacterModel; readonly images: readonly WorldTexture[]; };

/*
================
identityNode

Whether node moves nothing: no matrix, zero translation, unit rotation
and scale.
================
*/
function identityNode( node: CharacterNode ): boolean {
	return !node.matrix && node.translation.every( v => v === 0 ) &&
		node.rotation[0] === 0 && node.rotation[1] === 0 && node.rotation[2] === 0 && node.rotation[3] === 1 &&
		node.scale.every( v => v === 1 );
}

/*
================
bodyAncestor

The body's index of a resource node's nearest ancestor the body also has
(by name; -1 at the root), passing only identity nodes on the way:
exportGlb's NativeModelSpace group holds NativeUnbound beside Bip01, under
the loader's __gltf_left_handed__ root. Undefined when an ancestor the
body lacks would move the joint.
================
*/
function bodyAncestor(
	resource: readonly CharacterNode[],
	parent: number,
	body: ReadonlyMap<string, number>
): number | undefined {
	for ( let depth = 0; parent >= 0 && depth < resource.length; depth++ ) {
		const node = resource[parent]!, index = body.get( node.name );
		if ( index !== undefined ) return index;
		if ( !identityNode( node ) ) return undefined;
		parent = node.parent;
	}
	return parent < 0 ? -1 : undefined;
}

/*
================
createAssembly

The composition in progress: the body's nodes by name, the node list
(grown by equipment branches and carried unbound joints), primitives and
images.
================
*/
function createAssembly( body: Source, parts: readonly CharacterAttachment[] ) {
	const hidden = new Set( parts.flatMap( part => [ ...part.covers ] ) );
	return {
		nodes: new Map( body.model.nodes.map( ( node, index ) => [ node.name, index ] ) ),
		assembledNodes: [ ...body.model.nodes ],
		primitives: body.model.primitives.filter( ( _, i ) => !hidden.has( i ) ),
		pixels: [ ...body.images ]
	};
}
type Assembly = ReturnType<typeof createAssembly>;

/*
================
bodyJoint

The assembled node a part joint binds to. exportGlb adds the model-space
identity joint NativeUnbound only to resources with unbound vertices (the
v1.696 female Plague Doctor); it is carried over when the body has none.
================
*/
function bodyJoint( assembly: Assembly, resource: CharacterModel, joint: number ): number {
	const node = resource.nodes[joint]!, name = node.name;
	let index = assembly.nodes.get( name );
	const parent = index === undefined && name === UNBOUND_JOINT ?
		bodyAncestor( resource.nodes, node.parent, assembly.nodes ) :
		undefined;
	if ( parent !== undefined ) {
		index = assembly.assembledNodes.length;
		assembly.assembledNodes = [ ...assembly.assembledNodes, { ...node, parent } ];
		assembly.nodes.set( name, index );
	}
	if ( index === undefined ) throw new Error( `Attachment joint ${name} is absent from body` );
	return index;
}

/*
================
partPrimitive

A part's primitive as the assembly draws it: joints on the body, images
past offset, its equipment glow selected for the item's plus.
================
*/
function partPrimitive(
	assembly: Assembly,
	part: CharacterAttachment,
	resource: CharacterModel,
	primitive: CharacterPrimitive,
	offset: number
): CharacterPrimitive {
	const joints = primitive.joints.map( joint => bodyJoint( assembly, resource, joint ) );
	// A wearer's own light (contracts/decor.ts) stands in its place.
	const glow = part.equipment && !part.equipment.light ?
		selectEquipmentGlow(
			resource.equipmentGlows?.[part.equipment.glowRef ?? part.equipment.refObjId],
			part.equipment.plus,
			part.equipment.enhanced === true
		) :
		undefined;
	return {
		...primitive,
		equipmentGlow: glow ? { ...glow, image: glow.image + offset } : undefined,
		joints,
		environmentImage: primitive.environmentImage === undefined ? undefined : primitive.environmentImage + offset,
		image: primitive.image < 0 ? NO_IMAGE : primitive.image + offset
	};
}

/*
================
addPart

One part into the assembly: its branches, images, skins and primitives, and
after a weapon the strip of its wearer's own light.
================
*/
function addPart( assembly: Assembly, part: CharacterAttachment, resource: Source ) {
	if ( part.branches ) {
		assembly.assembledNodes = appendEquipmentSockets(
			assembly.assembledNodes,
			part.branches.entries,
			part.branches.slot
		);
	}
	const offset = assembly.pixels.length;
	assembly.pixels.push( ...resource.images );
	for ( const [i, primitive] of assembly.primitives.entries() ) {
		if ( part.skins?.includes( primitive.name ) ) assembly.primitives[i] = { ...primitive, image: offset };
	}
	for ( const primitive of resource.model.primitives ) {
		if ( !part.parts.includes( primitive.name.replace( PART_PREFIX, "" ) ) ) continue;
		const drawn = partPrimitive( assembly, part, resource.model, primitive, offset );
		assembly.primitives.push( drawn );
		const light = part.equipment?.light && weaponLightStrip( drawn, part.equipment.light, assembly.pixels.length );
		if ( !light ) continue;
		assembly.primitives.push( light.primitive );
		assembly.pixels.push( light.sheet );
	}
}

/*
================
assembleCharacter

The body with parts, each part's resident source found by source; throws
when a part's source is not resident.
================
*/
export function assembleCharacter(
	body: Source,
	parts: readonly CharacterAttachment[],
	source: ReadonlyMap<string, Source>
): { model: CharacterModel; images: WorldTexture[]; } {
	// No parts: the assembly draws the body exactly. Give it its own model
	// object but the body's own topology arrays: plan caches (palette
	// bindings, compiled graph images) key on those arrays, and a copy per
	// assembly recompiled the graph image for every effect instance over
	// the same body (2026-12-07 heap window: the engine's largest
	// allocation source).
	if ( !parts.length ) {
		return { model: { ...body.model }, images: [ ...body.images ] };
	}
	const assembly = createAssembly( body, parts );
	for ( const part of parts ) {
		const resource = source.get( part.model );
		if ( !resource ) throw new Error( "Assembly attachment is not admitted" );
		addPart( assembly, part, resource );
	}
	return {
		model: { ...body.model, nodes: assembly.assembledNodes, primitives: assembly.primitives },
		images: assembly.pixels
	};
}
