/*
===========================================================================

program.ts - native effect programs (EFP) as character models

Parses one published effect file (foundation/assets/effect-programs.ts names
it; #3951 split the catalogue per effect) and compiles its emitter tree
into a CharacterModel: nodes, animated channels, mesh and particle
primitives with their native material state (the resource's D3D blend pair
and stage-0 ops, CEFEffect_Render B153A0), within the character budgets.

===========================================================================
*/
import { nativeImageName } from "@/engine/foundation/assets/native-image-path";
import { unboundTextureStage, validTextureStage } from "@/engine/foundation/rendering/texture-stage";
import { validBlend } from "@/engine/foundation/rendering/blend-state";
import { particleCommandFrames } from "@/engine/foundation/animation/particle-command-frames";
import type { ParticleEmitter } from "@/engine/foundation/animation/particle-graph-plan";
import { particleProgram } from "@/engine/foundation/animation/particle-program";
import { particleRotation } from "@/engine/foundation/animation/particle-rotation";
import { particleBirthFrames } from "@/engine/foundation/animation/particle-emission";
import { particleGraphOccupancy } from "@/engine/foundation/animation/particle-graph-occupancy";
import { effectLinks, type EffectLinks } from "@/engine/foundation/animation/effect-link-mode";
import {
	CHARACTER_PARTICLE_BIRTHS,
	CHARACTER_MODEL_BYTES,
	CHARACTER_NODES,
	CHARACTER_PRIMITIVES,
	CHARACTER_IMAGES
} from "@/engine/foundation/animation/character-budget";
import type { CharacterModel, CharacterNode, CharacterPrimitive, CharacterChannel } from "@/engine/contracts/character";
import { identity } from "@/engine/foundation/rendering/world-math";
import {
	EFFECT_FRAMES_PER_SECOND,
	EFFECT_MESH_BYTES,
	EFFECT_MESHES_BYTES,
	EFFECT_PROGRAM_FORMAT,
	EFFECT_PROGRAM_VERSION,
	effectProgramKey,
	isNasrunEffect
} from "@/engine/foundation/assets/effect-programs";
import { multiply } from "@/engine/foundation/math/pose-math";

// The frames a zero-frame element's StaticEmit runs over (walk zeroLife):
// the 60 s effect budget, the longest life any element may have.
const ZERO_LIFE_EMIT_FRAMES = 60 * EFFECT_FRAMES_PER_SECOND;
type Operation = {
	name: string;
	flags?: number;
	byte1?: number;
	start?: number;
	spacing?: number;
	end?: number;
	parameter?: {
		kind: string;
		value: unknown;
		left?: unknown;
		right?: unknown;
	};
};
type Node = {
	byte0?: number;
	byte1?: number;
	byte2?: number;
	byte3?: number;
	int0?: number;
	int1?: number;
	int2?: number;
	int3?: number;
	name: string;
	children: Node[];
	controllers?: { name: string; value?: unknown; }[];
	globalData: {
		totalFrames: number;
		parameters?: { kind: string; value: unknown; }[];
	};
	updateProgram?: Operation[];
	trailingProgram?: Operation[];
	preProgram: Operation[];
	postEmitterProgram: Operation[];
	emitterProgram: Operation[];
	renderProgram: Operation[];
	viewCommand: Operation;
	renderCommand: Operation;
	lifeCommand: Operation;
	resource: {
		srcBlend: number;
		dstBlend: number;
		backFaceType: number;
		// B153A0 stage 0: src* is COLORARG1/2/COLOROP, dst* is ALPHAARG1/2/ALPHAOP.
		srcTextureArg1: number;
		srcTextureArg2: number;
		srcTextureOp: number;
		dstTextureArg1: number;
		dstTextureArg2: number;
		dstTextureOp: number;
		meshes: {
			path: string;
			textures: string[];
		}[];
	};
};
// One BMS mesh, as its own published file carries it.
export type EffectMesh = {
	positions: number[];
	normals: number[];
	uvs: number[];
	indices: number[];
};
// One published effect file: the effect, or the archive evidence that the
// native client finds none, with the meshes and textures it draws.
export type EffectProgramFile = {
	effect?: {
		scale: number;
		root: Node;
	};
	// archiveSha256: the retail archive proves the EFP absent. closureGaps
	// (variant builds only): an added effect names files no source archive held.
	unavailable?: { archiveSha256?: string; closureGaps?: string[]; };
	meshes: string[];
	textures: Record<string, string>;
};
// Retail af7210 reads these four XYZ/UV vertices at cdd308 and indices at
// cdd2f8. RenderPlate owns a unit quad; it does not reference a BMS mesh.
const plate = {
	positions: [ -0.5, 0.5, 0, 0.5, 0.5, 0, 0.5, -0.5, 0, -0.5, -0.5, 0 ],
	normals: [ 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1 ],
	uvs: [ 0, 0, 1, 0, 1, 1, 0, 1 ],
	indices: [ 0, 1, 2, 0, 2, 3 ]
};
/*
================
keepEffectLayers

Port-only, custom (an entity aura's layers, contracts/world.ts
EntityAura): the file with only the named layers of its tree, each a
"/"-joined path of child names below the root ("jin/word02"), kept with
its whole subtree. A node on the way keeps its own state (its placement)
and loses its other children. No layers: the file as published. A layer
that names no node throws, since the aura would draw nothing.
================
*/
export function keepEffectLayers( file: EffectProgramFile, layers: readonly string[] ): EffectProgramFile {
	if ( !layers.length || !file.effect ) return file;
	const paths = layers.map( layer => layer.split( "/" ) ), found = new Set<readonly string[]>();
	const root = keptNode( file.effect.root, paths, 0, found );
	const missing = layers.filter( ( _layer, i ) => !found.has( paths[i]! ) );
	if ( !root || missing.length ) throw Error( `Effect layers not found: ${missing.join( ", " )}` );
	return { ...file, effect: { ...file.effect, root } };
}

/*
================
keptNode

Node with only the children on paths (each a layer's names from depth
on), or null when none is: a child a path ends at is kept whole, one it
passes through is kept with its own kept children. found collects the
paths that reached their node.
================
*/
function keptNode(
	node: Node,
	paths: readonly (readonly string[])[],
	depth: number,
	found: Set<readonly string[]>
): Node | null {
	const children: Node[] = [];
	for ( const child of node.children ) {
		const below = paths.filter( path => path[depth] === child.name );
		if ( !below.length ) continue;
		// A path ending here keeps the child whole, and with it every
		// deeper path through it.
		const whole = below.some( path => path.length === depth + 1 );
		if ( whole ) below.forEach( path => found.add( path ) );
		const kept = whole ? child : keptNode( child, below, depth + 1, found );
		if ( kept ) children.push( kept );
	}
	return children.length ? { ...node, children } : null;
}

/*
================
matToQuat

The unit quaternion of a column-major rotation matrix.
================
*/
function matToQuat( m: readonly number[] ): number[] {
	const m00 = m[0]!, m01 = m[4]!, m02 = m[8]!;
	const m10 = m[1]!, m11 = m[5]!, m12 = m[9]!;
	const m20 = m[2]!, m21 = m[6]!, m22 = m[10]!;
	const tr = m00 + m11 + m22;
	let x = 0, y = 0, z = 0, w = 1;
	if ( tr > 0 ) {
		const s = 0.5 / Math.sqrt( tr + 1.0 );
		w = 0.25 / s;
		x = (m21 - m12) * s;
		y = (m02 - m20) * s;
		z = (m10 - m01) * s;
	} else if ( m00 > m11 && m00 > m22 ) {
		const s = 2.0 * Math.sqrt( Math.max( 1e-12, 1.0 + m00 - m11 - m22 ) );
		w = (m21 - m12) / s;
		x = 0.25 * s;
		y = (m01 + m10) / s;
		z = (m02 + m20) / s;
	} else if ( m11 > m22 ) {
		const s = 2.0 * Math.sqrt( Math.max( 1e-12, 1.0 + m11 - m00 - m22 ) );
		w = (m02 - m20) / s;
		x = (m01 + m10) / s;
		y = 0.25 * s;
		z = (m12 + m21) / s;
	} else {
		const s = 2.0 * Math.sqrt( Math.max( 1e-12, 1.0 + m22 - m00 - m11 ) );
		w = (m10 - m01) / s;
		x = (m02 + m20) / s;
		y = (m12 + m21) / s;
		z = 0.25 * s;
	}
	const len = Math.hypot( x, y, z, w );
	return [ x / len, y / len, z / len, w / len ];
}
/*
================
parseEffectProgram

One published effect file, validated before it is compiled: its layout,
time base, archive evidence (or a variant's closure gaps), and the paths it
names.
================
*/
export function parseEffectProgram( bytes: Uint8Array ): EffectProgramFile {
	const value = JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( bytes ) ) as
		& EffectProgramFile
		& { format?: unknown; version?: unknown; framesPerSecond?: unknown; };
	if ( value.format !== EFFECT_PROGRAM_FORMAT || value.version !== EFFECT_PROGRAM_VERSION ) {
		throw new Error( "Unsupported effect program layout" );
	}
	if ( value.framesPerSecond !== EFFECT_FRAMES_PER_SECOND ) {
		throw new Error( "Unsupported effect time base" );
	}
	if ( value.unavailable ) {
		const { archiveSha256, closureGaps } = value.unavailable;
		const archiveProof = typeof archiveSha256 === "string" && /^[a-f0-9]{64}$/.test( archiveSha256 );
		const gapProof = Array.isArray( closureGaps ) && closureGaps.length > 0 &&
			closureGaps.every( name => typeof name === "string" && name.length > 0 && !name.includes( ".." ) );
		// Exactly one proof key, and that one valid: a malformed second key
		// beside a valid first is refused too.
		const hasArchive = archiveSha256 !== undefined, hasGaps = closureGaps !== undefined;
		if ( value.effect || hasArchive === hasGaps || hasArchive && !archiveProof || hasGaps && !gapProof ) {
			throw Error( "Invalid native unavailable EFP evidence" );
		}
		return { unavailable: value.unavailable, meshes: [], textures: {} };
	}
	if ( !value.effect ) {
		throw new Error( "Missing effect program" );
	}
	if (
		!Array.isArray( value.meshes ) ||
		value.meshes.some( m => typeof m !== "string" || m.includes( ".." ) ) || !value.textures ||
		typeof value.textures !== "object" ||
		Object.values( value.textures ).some( t =>
			typeof t !== "string" || !t.startsWith( "/assets/" ) || t.includes( ".." )
		)
	) {
		throw new Error( "Invalid effect program file" );
	}
	return { effect: value.effect, meshes: value.meshes, textures: value.textures };
}

/*
================
parseEffectMesh

One published BMS mesh file. The compiler validates the geometry itself
(counts, ranges, budgets) when an effect draws it.
================
*/
function parseEffectMesh( bytes: Uint8Array ): EffectMesh {
	const value = JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( bytes ) ) as EffectMesh;
	if ( !value || typeof value !== "object" || Array.isArray( value ) ) throw new Error( "Invalid effect geometry" );
	return value;
}

/*
================
decodeEffectMeshes

The meshes a parsed effect file names, from their bytes in file.meshes
order (each read from effectMeshFile( key ) with the EFFECT_MESH_BYTES cap),
within the mesh budgets: the one rule every reader applies. Reading is the
caller's (the worker's packs, a tool's fetch); this stays synchronous.
================
*/
export function decodeEffectMeshes(
	file: EffectProgramFile,
	bytes: readonly Uint8Array[]
): Record<string, EffectMesh> {
	if ( bytes.length !== file.meshes.length ) throw new Error( "Effect meshes do not match their program" );
	const meshes: Record<string, EffectMesh> = {};
	let total = 0;
	for ( const [index, key] of file.meshes.entries() ) {
		const data = bytes[index]!;
		total += data.byteLength;
		if ( data.byteLength > EFFECT_MESH_BYTES || total > EFFECT_MESHES_BYTES ) {
			throw new Error( "Effect mesh transaction exceeds budget" );
		}
		meshes[key] = parseEffectMesh( data );
	}
	return meshes;
}

/*
================
compileEffectProgram

The model of the effect at path, from its parsed file and the meshes that
file names, and the images it draws.
================
*/
export function compileEffectProgram(
	file: EffectProgramFile,
	meshes: Readonly<Record<string, EffectMesh>>,
	path: string
): {
	model: CharacterModel;
	imagePaths: string[];
} {
	// B1F270 resets before loading; AFF730 retains that empty stored
	// object on failure. A known archive miss has no visual children.
	if ( file.unavailable ) {
		return { model: { nodes: [], clips: [], images: [], primitives: [] }, imagePaths: [] };
	}
	const effect = file.effect;
	if ( !effect ) {
		throw new Error( `Missing effect program ${path}` );
	}
	const effectScale = effect.scale;
	if ( !Number.isFinite( effectScale ) || effectScale <= 0 ) throw new Error( "Invalid effect scale" );
	// Later-client (SRO_NASRUN) content: born instances live in world space
	// (particle-graph-shader.ts), as the later engine leaves them where they were
	// born; the EFP data itself is the v1.150 format byte for byte (#4754).
	const worldSpace = isNasrunEffect( path );
	const nodes: CharacterNode[] = [],
		primitives: CharacterPrimitive[] = [],
		channels: CharacterChannel[] = [],
		imagePaths: string[] = [];
	const particleGraph: ParticleEmitter[] = [];
	let duration = 0, expanded = 0, primitiveCount = 0;
	/*
		================
		reserve

		Charges expanded bytes against the model budget.
		================
		*/
	function reserve( bytes: number ) {
		expanded += bytes;
		if ( !Number.isSafeInteger( bytes ) || bytes < 0 || expanded > CHARACTER_MODEL_BYTES ) {
			throw new Error( "Effect expansion exceeds budget" );
		}
	}
	/*
		================
		walk

		Compiles node and its children under parent; compile false only
		counts what the node would expand to.
		================
		*/
	function walk(
		node: Node,
		parent: number,
		compile: boolean,
		parentBirths: readonly number[] = [ 0 ],
		parentFrames = node.globalData.totalFrames,
		parentEmitter = -1
	) {
		// The compiled graph is a character model, so its node budget is the
		// model's (CHARACTER_NODES); a rotated node adds one helper node.
		// Arabia's dun/bagh_masin_bridge01_90.efp compiles to 347 nodes.
		if ( nodes.length >= CHARACTER_NODES ) {
			throw new Error( "Effect node budget exceeded" );
		}
		const isLeafAnchor = node.emitterProgram.length === 0 && node.lifeCommand.name === "NeverExtinct" &&
			node.renderCommand.name === "RenderNone" && node.children.length === 0;
		// A zero-frame element (later-client Arabia data; v1.150's has none).
		// AEFE50 extincts only when frame == totalFrames, so natively it never
		// dies, and B0C290 schedules none of its commands, so its graphs never
		// run. Its StaticEmit therefore emits until it closes: children are born
		// over the frame budget. Port-only, not native: the element itself draws
		// nothing and adds no duration - an endless draw that never receives its
		// authored colour is a native defect, fixed rather than copied.
		const zeroLife = node.lifeCommand.name === "NormalTimeExtinct" && node.globalData.totalFrames === 0;
		if (
			node.updateProgram?.some( op => op.name !== "ProgramUpdate" ) || node.trailingProgram?.length ||
			node.preProgram.length || node.postEmitterProgram.length ||
			(!isLeafAnchor && ![ "NormalTimeExtinct", "NormalTimeLoop" ].includes( node.lifeCommand.name )) ||
			![ "ViewNone", "ViewBillboard", "ViewYBillboard", "ViewVBillboard" ].includes(
				node.viewCommand.name
			)
		) {
			throw new Error( `Unsupported effect lifecycle/view ${node.name}` );
		}
		if (
			!isLeafAnchor && (node.emitterProgram.length !== 1 || node.emitterProgram[0]!.name !== "StaticEmit")
		) {
			throw new Error( `Unsupported effect emitter ${node.name}` );
		}
		let births: number[] = [], birthParents: number[] = [], general = false;
		let emission: import("@/engine/foundation/animation/particle-emission").ParticleEmitter | undefined;
		if ( !isLeafAnchor ) {
			const emit = node.emitterProgram[0]!.parameter?.value as {
				min: number;
				max: number;
				minParticles: number;
				burstRate: number;
				spawnRate: number;
			} | undefined;
			if ( !emit ) throw new Error( "Missing particle emitter" );
			emission = {
				start: emit.min,
				duration: emit.max,
				period: emit.burstRate,
				limit: emit.minParticles,
				rate: emit.spawnRate
			};
			const schedule = particleBirthFrames( emission, parentFrames );
			if ( parentBirths.length * schedule.length > CHARACTER_PARTICLE_BIRTHS ) {
				throw new Error( "Effect population exceeds budget" );
			}
			births = parentBirths.flatMap( ( parent, b ) =>
				schedule.map( frame => {
					birthParents.push( b );
					return parent + frame;
				} )
			);
			general = births.length !== 1 || births[0] !== 0;
		}
		const render = node.renderCommand.name;
		if (
			![ "RenderMesh", "RenderPlate", "RenderNone", "RenderLinkPipe", "RenderLinkDPipe", "RenderLinkObj" ]
				.includes( render )
		) {
			throw new Error( `Unsupported effect render command ${render}` );
		}
		const allowed = new Set( [
			"SetGraphDiffuse",
			"SetGraphScale",
			"TextureSlide",
			"SetPosition",
			"SetSpherePos",
			"SetConeVel",
			"SetGraphRandomScale",
			"SetShapeRot",
			"SetShapeRotVel",
			"SetRotation",
			"SetRotationMat",
			"Force",
			"SetVelocity",
			"SetBANRot",
			"SetBANPos",
			"Attraction",
			"ConeForce",
			"SetRVelocity",
			"SetConePos"
		] );
		for ( const op of node.renderProgram ) {
			if ( !allowed.has( op.name ) ) {
				throw new Error( `Unsupported effect operation ${op.name}` );
			}
		}
		const program = particleProgram(
			node.renderProgram,
			node.globalData.parameters,
			node.globalData.totalFrames
		);
		const position = node.renderProgram.find( op => op.name === "SetPosition" )?.parameter?.value ??
			[ 0, 0, 0 ];
		if (
			!Array.isArray( position ) || position.length !== 3 ||
			position.some( n => typeof n !== "number" || !Number.isFinite( n ) )
		) {
			throw new Error( "Invalid effect position" );
		}
		const rotations = node.renderProgram.filter( op => op.name === "SetRotation" || op.name === "SetRotationMat" );
		let combinedMatrix: number[] | null = null;
		if ( rotations.length ) {
			if ( nodes.length >= CHARACTER_NODES - 1 ) throw new Error( "Effect node budget exceeded" );
			for ( const op of rotations ) {
				if ( op.start === 0 && op.spacing === 0 && op.end === 0 ) {
					// Native CEESourceListLineState_ResolveFrameWindow returns count=0 (period < 1e-6); CEESourceListLineState_ScheduleCommands skips scheduling.
					continue;
				}
				const matrix = particleRotation( op.parameter );
				// AFE1E0 emits the Matrix command, using RotVector's converted
				// matrix (AFD030). Keep this static transform above animated
				// scale channels; a matrix on their node would suppress them.
				const validSchedule = op.start === 0 && (
					((op.flags === 0 || op.flags === 1) && op.end === 0 && op.spacing === 1) ||
					// Reassigning the same matrix on later frames preserves this
					// static transform, as flags 3 does: the parameter is one
					// constant matrix (particle-rotation.ts), and AF4410 overwrites
					// last-wins, so a window of any length writes the same value
					// each frame. The later client's dun/demon_altar_*.efp schedule
					// it over frames 0-100. The spacing only picks which frames
					// write it: from frame 0, every spacing of one frame or more
					// leaves the same matrix in place (v1.188 Haroeris,
					// monster/sd/skill_haroeris_ac1_headimpact.efp, spacing 2).
					((op.flags === 2 || op.flags === 3) && typeof op.end === "number" &&
						Number.isInteger( op.end ) && op.end >= 0 &&
						typeof op.spacing === "number" && Number.isInteger( op.spacing ) && op.spacing >= 1)
				);
				if (
					!validSchedule || !Array.isArray( matrix ) || matrix.length !== 16 || matrix.some( v =>
						typeof v !== "number" || !Number.isFinite( v )
					) || matrix[3] !== 0 || matrix[7] !== 0 || matrix[11] !== 0 || matrix[15] !== 1
				) {
					throw new Error( "Unsupported particle rotation assignment" );
				}
				// AF4410: Opcode execution uses last-wins overwrite semantics
				combinedMatrix = [ ...matrix ];
			}
			if ( combinedMatrix ) {
				const transform = [ ...combinedMatrix ];
				transform[12] = position[0]!;
				transform[13] = position[1]!;
				transform[14] = position[2]!;
				const rotationParent = nodes.length;
				nodes.push( {
					name: node.name + ":rotation",
					parent,
					matrix: transform,
					translation: [ 0, 0, 0 ],
					rotation: [ 0, 0, 0, 1 ],
					scale: [ 1, 1, 1 ]
				} );
				parent = rotationParent;
			}
		}
		const index = nodes.length;
		nodes.push( {
			name: node.name,
			parent,
			translation: combinedMatrix !== null ? [ 0, 0, 0 ] : position,
			rotation: [ 0, 0, 0, 1 ],
			scale: [ 1, 1, 1 ]
		} );
		const life = node.globalData.totalFrames / EFFECT_FRAMES_PER_SECOND;
		if (
			!isLeafAnchor && !zeroLife &&
			(!Number.isInteger( node.globalData.totalFrames ) || !Number.isFinite( life ) || life <= 0 ||
				life > 60)
		) {
			throw new Error( "Effect lifetime exceeds budget" );
		}
		if ( !isLeafAnchor && !zeroLife ) {
			duration = Math.max( duration, life + (births.at( -1 ) ?? 0) / EFFECT_FRAMES_PER_SECOND );
		}
		const table = ( name: string, width: number, selected?: Operation ): number[][] => {
			const value = (selected ?? node.renderProgram.find( op => op.name === name ))?.parameter?.value;
			if ( value === undefined ) {
				return [];
			}
			if (
				!Array.isArray( value ) || value.length > 4096 ||
				value.some( row =>
					!Array.isArray( row ) || row.length !== width ||
					row.some( n => typeof n !== "number" || !Number.isFinite( n ) )
				)
			) {
				throw new Error( "Invalid effect frame table" );
			}
			return value;
		};
		const scales = table( "SetGraphScale", 3 ),
			colors = table( "SetGraphDiffuse", 4 ),
			windows = table( "TextureSlide", 4 ),
			banPositions = table( "SetBANPos", 3 ),
			banRotations = table( "SetBANRot", 16 );
		const emitterIndex = particleGraph.length;
		const commands = node.renderProgram.flatMap<NonNullable<ParticleEmitter["commands"]>[number]>( op => {
			if ( isLeafAnchor ) return [];
			const flags = op.flags ?? 0;
			if ( op.name === "SetBANRot" || op.name === "SetRotation" || op.name === "SetRotationMat" ) {
				const frames = particleCommandFrames( op, node.globalData.totalFrames );
				if ( !frames.length ) return [];
				if ( flags < 0 || flags > 3 ) throw Error( "Unsupported effect orientation mode" );
				const rotations = op.name === "SetBANRot" ?
					table( op.name, 16, op ) :
					[ Array.from( particleRotation( op.parameter! ) ) ];
				return [ { name: op.name, frames, flags, rotations, program: {} } ];
			}
			if ( op.name === "SetBANPos" ) {
				const frames = particleCommandFrames( op, node.globalData.totalFrames );
				if ( flags < 0 || flags > 11 ) throw Error( "Unsupported effect position mode" );
				return [ { name: op.name, frames, flags, positions: table( op.name, 3, op ), program: {} } ];
			}
			const command = particleProgram( [ op ], node.globalData.parameters, node.globalData.totalFrames );
			return command ?
				[ {
					name: op.name,
					frames: particleCommandFrames( op, node.globalData.totalFrames ),
					program: command
				} ] :
				[];
		} );
		particleGraph.push( {
			emission,
			loop: node.lifeCommand.name === "NormalTimeLoop",
			commands,
			parent: parentEmitter,
			parents: birthParents,
			births,
			frames: node.globalData.totalFrames,
			program,
			matrix: combinedMatrix ?? undefined,
			localMotion: !!node.byte2,
			shapeMotion: !!node.byte3,
			worldSpace,
			// The header's links as the element's LinkMode overrides them
			// (effect-link-mode.ts, B298F0 then B1F6F0).
			...links.get( node )!,
			scales,
			positions: banPositions,
			rotations: banRotations
		} );
		if ( !compile ) reserve( (scales.length + banPositions.length + banRotations.length) * 16 );
		if ( compile && scales.length ) {
			const times = Float32Array.from( scales.map( ( _, i ) => i / EFFECT_FRAMES_PER_SECOND ) );
			channels.push( {
				node: index,
				path: "scale",
				interpolation: "STEP",
				times,
				values: Float32Array.from( scales.flat() )
			} );
		}
		if ( compile && banPositions.length ) {
			const times = Float32Array.from( banPositions.map( ( _, i ) => i / EFFECT_FRAMES_PER_SECOND ) );
			channels.push( {
				node: index,
				path: "translation",
				interpolation: "LINEAR",
				times,
				values: Float32Array.from( banPositions.flat() )
			} );
		}
		if ( compile && banRotations.length ) {
			const times = Float32Array.from( banRotations.map( ( _, i ) => i / EFFECT_FRAMES_PER_SECOND ) );
			channels.push( {
				node: index,
				path: "rotation",
				interpolation: "LINEAR",
				times,
				values: Float32Array.from( banRotations.flatMap( matToQuat ) )
			} );
		}
		if (
			births.length && !zeroLife &&
			[ "RenderMesh", "RenderPlate", "RenderLinkPipe", "RenderLinkDPipe", "RenderLinkObj" ].includes(
				render
			)
		) {
			const resource = node.resource;
			// B153A0 sets SRCBLEND/DESTBLEND from the resource as authored.
			const blendPair = { source: resource.srcBlend, destination: resource.dstBlend };
			if ( !validBlend( blendPair ) ) {
				throw new Error( "Undefined native effect blend" );
			}
			if (
				!validTextureStage( {
					colorOp: resource.srcTextureOp,
					colorArg1: resource.srcTextureArg1,
					colorArg2: resource.srcTextureArg2,
					alphaOp: resource.dstTextureOp,
					alphaArg1: resource.dstTextureArg1,
					alphaArg2: resource.dstTextureArg2
				} )
			) {
				throw new Error( "Undefined native effect texture stage" );
			}
			for ( const mesh of resource.meshes ) {
				const data =
					[ "RenderPlate", "RenderLinkPipe", "RenderLinkDPipe", "RenderLinkObj" ].includes( render ) ?
						plate :
						meshes[effectProgramKey( mesh.path )];
				if ( !data || mesh.textures.length !== 1 ) {
					throw new Error( "Missing effect mesh/texture" );
				}
				const authoredStage = {
					colorOp: resource.srcTextureOp,
					colorArg1: resource.srcTextureArg1,
					colorArg2: resource.srcTextureArg2,
					alphaOp: resource.dstTextureOp,
					alphaArg1: resource.dstTextureArg1,
					alphaArg2: resource.dstTextureArg2
				};
				// An empty texture name loads nothing: the draw binds no texture
				// (image -1) and stage 0 runs as D3D9 runs it unbound. Only an
				// empty name means this; a named file missing from the publish
				// is still refused.
				const unbound = mesh.textures[0] === "";
				const textureStage = unbound ? unboundTextureStage( authoredStage ) : authoredStage;
				if ( !textureStage ) {
					throw new Error( "Untextured effect mesh reads its texture" );
				}
				let image = -1;
				if ( !unbound ) {
					const texture = file.textures[nativeImageName( effectProgramKey( mesh.textures[0]! ) )];
					if ( !texture ) {
						throw new Error( "Missing published effect image" );
					}
					image = imagePaths.indexOf( texture );
					if ( image < 0 ) {
						image = imagePaths.length;
						imagePaths.push( texture );
						if ( imagePaths.length > CHARACTER_IMAGES ) {
							throw new Error( "Effect image budget exceeded" );
						}
					}
				}
				if ( !compile && ++primitiveCount > CHARACTER_PRIMITIVES ) {
					throw new Error( "Effect primitive budget exceeded" );
				}
				const count = data.positions.length / 3;
				if ( count > 65536 || data.indices.length > 393216 ) {
					throw new Error( "Effect geometry exceeds budget" );
				}
				if (
					!Number.isInteger( count ) || !count || data.normals.length !== count * 3 ||
					data.uvs.length !== count * 2 || [ data.positions, data.normals, data.uvs ].some( values =>
						values.some( n =>
							!Number.isFinite( n )
						)
					) || data.indices.some( n => !Number.isInteger( n ) || n < 0 || n >= count )
				) {
					throw new Error( "Invalid effect geometry" );
				}
				if ( count > 65536 || data.indices.length > 393216 ) {
					throw new Error( "Effect geometry exceeds budget" );
				}
				const frameCount = Math.max( 2, node.globalData.totalFrames + 1 );
				if ( !compile ) {
					// Every reference produces its own geometry and material frames.
					reserve( count * 64 + data.indices.length * 4 + 128 + frameCount * 32 );
					continue;
				}
				const weights = new Float32Array( count * 4 );
				for ( let i = 0; i < count; i++ ) {
					weights[i * 4] = 1;
				}
				const frames = Math.max( 2, node.globalData.totalFrames + 1 ),
					frameColors = new Float32Array( frames * 4 ),
					frameWindows = new Float32Array( frames * 4 );
				for ( let i = 0; i < frames; i++ ) {
					const age = i / (frames - 1),
						color = colors[Math.min( i, colors.length - 1 )] ?? [ 255, 255, 255, 255 ];
					for ( let c = 0; c < 4; c++ ) frameColors[i * 4 + c] = color[c]! / 255;
					if ( i === frames - 1 ) {
						frameColors[i * 4 + 3] = 0;
					}
					const uv = windows[Math.min( windows.length - 1, Math.floor( age * windows.length ) )] ??
						[ 0, 0, 1, 1 ];
					frameWindows.set( [ uv[2]!, uv[3]!, uv[0]!, uv[1]! ], i * 4 );
				}
				primitives.push( {
					particleEmitter: emitterIndex,
					ribbon: [ "RenderLinkPipe", "RenderLinkDPipe", "RenderLinkObj" ].includes( render ) ?
						{
							widths: Float32Array.from( scales.map( row => row[0]! ) ),
							fps: 20,
							spline: render === "RenderLinkPipe"
						} :
						undefined,
					particleProgram: program,
					emission: {
						loop: node.lifeCommand.name === "NormalTimeLoop",
						births: births.map( frame => frame / EFFECT_FRAMES_PER_SECOND ),
						lifetime: life,
						follow: !general
					},
					billboard: node.viewCommand.name === "ViewBillboard" ?
						"camera" :
						node.viewCommand.name === "ViewYBillboard" ?
						"y" :
						node.viewCommand.name === "ViewVBillboard" ?
						"v" :
						undefined,
					name: node.name,
					node: index,
					joints: [ index ],
					inverseBind: identity(),
					image,
					materialFrames: {
						sampling: "step",
						fps: (frames - 1) / life,
						colors: frameColors,
						windows: frameWindows
					},
					geometry: {
						positions: Float32Array.from( data.positions ),
						indices: Uint32Array.from( data.indices ),
						normals: Float32Array.from( data.normals ),
						uvs: Float32Array.from( data.uvs ),
						joints: new Uint32Array( count * 4 ),
						weights,
						transform: identity(),
						material: {
							color: [ 1, 1, 1, 1 ],
							alphaCutoff: 0,
							blend: true,
							blendPair,
							doubleSided: resource.backFaceType === 1,
							unlit: true,
							// B153F0..B153F9 disables D3DRS_FOGENABLE for every EFP draw.
							fogDisabled: true,
							textureStage
						}
					}
				} );
			}
		}
		for ( const child of node.children ) {
			walk(
				child,
				index,
				compile,
				births,
				zeroLife ? ZERO_LIFE_EMIT_FRAMES : node.globalData.totalFrames,
				emitterIndex
			);
		}
	}
	// Validate the entire graph and its cumulative expansion before the
	// first typed-array allocation, including later nodes and references.
	const root: CharacterNode = {
		name: "effect-scale",
		parent: -1,
		translation: [ 0, 0, 0 ],
		rotation: [ 0, 0, 0, 1 ],
		scale: [ effectScale, effectScale, effectScale ]
	};
	const links: Map<object, EffectLinks> = effectLinks( effect.root );
	nodes.push( root );
	walk( effect.root, 0, false );
	particleGraph.length = 0;
	nodes.length = 0;
	imagePaths.length = 0;
	duration = 0;
	nodes.push( root );
	walk( effect.root, 0, true );
	// Completion includes the last possible emission and its descendant
	// tail. An emitter limit is concurrent occupancy, not a total quota.
	const latestBirth: number[] = [];
	for ( let n = 0; n < particleGraph.length; n++ ) {
		const def = particleGraph[n]!, emit = def.emission;
		const parentEnd = def.parent < 0 ? Infinity : particleGraph[def.parent]!.frames;
		const last = emit && emit.period > 0 && emit.rate > 0 && emit.limit > 0 ?
			Math.min( parentEnd, emit.start + emit.duration ) - 1 :
			-1;
		latestBirth[n] = last >= 0 && emit && last >= emit.start && (def.parent < 0 || latestBirth[def.parent]! >= 0) ?
			(def.parent < 0 ? 0 : latestBirth[def.parent]!) + emit.start +
			Math.floor( (last - emit.start) / emit.period ) * emit.period :
			-1;
		if ( latestBirth[n]! >= 0 ) {
			duration = Math.max( duration, (latestBirth[n]! + def.frames) / EFFECT_FRAMES_PER_SECOND );
		}
	}
	const tails = particleGraph.map( () => 0 );
	for ( let n = particleGraph.length - 1; n >= 0; n-- ) {
		const def = particleGraph[n]!;
		if ( def.parent >= 0 ) tails[def.parent] = Math.max( tails[def.parent]!, def.frames + tails[n]! );
	}
	for ( let n = 0; n < particleGraph.length; n++ ) {
		const def = particleGraph[n]!,
			parentCapacity = def.parent < 0 ? 1 : particleGraph[def.parent]!.capacity ?? 1;
		if ( !def.emission ) {
			particleGraph[n] = { ...def, capacity: def.births.length };
			continue;
		}
		const emit = def.emission, parent = def.parent < 0 ? undefined : particleGraph[def.parent];
		const repeats = parent && (parent.loop || parent.parent < 0);
		const window = Math.max( 0, Math.min( emit.duration, (parent?.frames ?? Infinity) - emit.start ) );
		const lifetimeBirths = repeats ?
			Infinity :
			emit.period > 0 ?
			Math.ceil( window / emit.period ) * Math.ceil( emit.rate ) :
			0;
		const retained = emit.limit * (1 + Math.ceil( tails[n]! / Math.max( 1, def.frames ) ));
		const capacity = Math.min(
			CHARACTER_PARTICLE_BIRTHS,
			Math.max( def.births.length, parentCapacity * Math.min( retained, lifetimeBirths ) )
		);
		particleGraph[n] = { ...def, capacity };
	}
	// The bound above multiplies whole ranges and tails and reserved 4.7
	// times the slots the catalogue's effects hold (#6067): an emission
	// range is cut to the high-water mark the executor's rules reach.
	const occupancy = particleGraphOccupancy( particleGraph );
	for ( let n = 0; n < particleGraph.length; n++ ) {
		const def = particleGraph[n]!;
		if ( def.emission ) particleGraph[n] = { ...def, capacity: Math.min( def.capacity!, occupancy[n]! ) };
	}
	for ( let p = 0; p < primitives.length; p++ ) {
		const primitive = primitives[p]!;
		if ( primitive.emission && primitive.particleEmitter !== undefined ) {
			primitives[p] = {
				...primitive,
				emission: {
					...primitive.emission,
					capacity: particleGraph[primitive.particleEmitter]!.capacity
				}
			};
		}
	}
	return {
		model: {
			particleGraph,
			nodes,
			primitives,
			clips: [ { name: "effect", duration, channels } ],
			images: []
		},
		imagePaths
	};
}
