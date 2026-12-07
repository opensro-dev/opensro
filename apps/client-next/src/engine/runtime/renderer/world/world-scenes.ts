/*
===========================================================================

world-scenes.ts - which world scenes the renderer holds, and their budget

The world renderer holds the drawn scene (current), the one being admitted
(pending) and retired ones awaiting release. This owner admits scenes
(adopt, scene) under the CPU residency budget, evicting displaced scenes
farthest from the incoming one first; releases retired scenes' draws;
collects images no held scene uses; and settles a drawn frontend scene
(settle.ts). The star field is the application's: the shared presentation
RNG makes it here, once, and every outdoor admission composes it.

===========================================================================
*/
import type { PresentationRandom } from "@/engine/contracts/presentation-random";
import type { WorldGroup, WorldScene } from "@/engine/contracts/scene";
import type { WorldSceneLease, WorldTerrainPart } from "@/engine/contracts/world-admission";
import type { GeometryCommands, GeometryDraw, ImageCommands } from "../internal/gpu-contract";
import type { PickBounds } from "@/engine/foundation/rendering/picking";
import { skyGroups } from "@/engine/foundation/rendering/sky-geometry";
import {
	copyWorldScene,
	FRONTEND_RESIDENCY_BYTES,
	FRONTEND_SCENE_BYTES,
	WORLD_RESIDENCY_BYTES,
	WORLD_SCENE_BYTES,
	worldSceneBytes
} from "@/engine/foundation/rendering/world-scene";
import { createWorldResidency } from "./residency";
import { settleReady, settleScene } from "./settle";
import type { createTerrainLayers } from "./terrain-layers";
import { imageDrawKey, SKY_STARS, stageTexture, texturePaths } from "./world-groups";
import type { WorldImages } from "./world-images";
import type { WorldSelections } from "./world-selections";

// A region id's x byte and its z shift.
const REGION_X_MASK = 255;
const REGION_Z_SHIFT = 8;

/*
================
ScenePorts

The resources a release or collection touches, the image paths other
owners keep alive, and the shared presentation RNG (the star field).
================
*/
export type ScenePorts = {
	budget?: number;
	random?: PresentationRandom;
	images: WorldImages;
	draws: Map<WorldGroup, GeometryDraw>;
	selections: WorldSelections;
	layers: ReturnType<typeof createTerrainLayers>;
	pickBounds: WeakMap<Float32Array, PickBounds>;
	keptPaths: () => readonly string[];
};

/*
================
regionDistance

The squared region distance of scene from the anchor region.
================
*/
function regionDistance( scene: WorldScene, anchorX: number, anchorZ: number ): number {
	const x = (scene.originRegion & REGION_X_MASK) - anchorX, z = (scene.originRegion >>> REGION_Z_SHIFT) - anchorZ;
	return x * x + z * z;
}

/*
================
createWorldScenes
================
*/
export function createWorldScenes( ports: ScenePorts ) {
	const residency = createWorldResidency(), retired: WorldScene[] = [];
	let current: WorldScene | null = null, pending: WorldScene | null = null;
	// The frontend scene its owner asked to settle, the scenes that settled,
	// and the id of a settled scene a device loss dropped: its owner
	// requests it again.
	let settling: WorldScene | null = null, lostSceneId: string | null = null;
	const settled = new WeakSet<WorldScene>();
	let startupStars: WorldGroup | undefined;
	// The admitted copy of the startup stars and its byte size, made once.
	let ownedStars: { readonly group: WorldGroup; readonly bytes: number; } | null = null;
	let prune = false;

	/*
	================
	starGroup

	The startup star field, made once from the shared RNG.
	================
	*/
	function starGroup(): WorldGroup {
		if ( !ports.random ) throw Error( "Missing shared presentation RNG" );
		startupStars ??= skyGroups( { starPrimitive: ports.random.sky() } ).find( g => g.material.sky === SKY_STARS )!;
		return startupStars;
	}

	/*
	================
	ownedStarGroup

	The application, not the asset worker, owns the shared star RNG. Only
	this small generated group needs local admission; the transferred city
	does not.
	================
	*/
	function ownedStarGroup() {
		const group = starGroup();
		if ( ownedStars ) return ownedStars;
		const stars: WorldScene = { id: "stars", originRegion: 0, warnings: [], groups: [ group ] };
		ownedStars = { group: copyWorldScene( stars ).groups[0]!, bytes: worldSceneBytes( stars ) };
		return ownedStars;
	}

	/*
	================
	capacity
	================
	*/
	function capacity( scene?: WorldScene | null ) {
		if ( ports.budget !== undefined ) return ports.budget;
		const frontend = scene?.residency === "frontend" || current?.residency === "frontend" ||
			pending?.residency === "frontend";
		return frontend ? FRONTEND_RESIDENCY_BYTES : WORLD_RESIDENCY_BYTES;
	}

	/*
	================
	retainedBytes
	================
	*/
	function retainedBytes() {
		return ports.images.bytes() + residency.retained();
	}

	/*
	================
	evictForAdmission

	Admission past the residency budget sheds the scenes the renderer
	already displaced, farthest from the incoming scene first, instead of
	failing the load: the budget is a target. Only the residency accounting
	moves early; prepare still releases the displaced scenes' GPU draws, and
	images no live scene uses go at the next collect. What fits nowhere is
	admitted anyway.
	================
	*/
	function evictForAdmission( incoming: number, limit: number, originRegion: number ) {
		if ( retainedBytes() + incoming <= limit ) return;
		const anchorX = originRegion & REGION_X_MASK, anchorZ = originRegion >>> REGION_Z_SHIFT;
		const farthestFirst = [ ...retired ].sort( ( a, b ) =>
			regionDistance( b, anchorX, anchorZ ) - regionDistance( a, anchorX, anchorZ )
		);
		for ( const scene of farthestFirst ) {
			if ( retainedBytes() + incoming <= limit ) break;
			residency.release( scene, [ current, pending, ...retired ] );
		}
		prune = true;
	}

	/*
	================
	release

	Groups another held scene still uses (a retained region) keep their
	draws.
	================
	*/
	function release( scene: WorldScene | null, geometry: GeometryCommands ) {
		if ( !scene ) return;
		for ( const group of residency.release( scene, [ current, pending, ...retired ] ) ) {
			const draw = ports.draws.get( group );
			if ( ports.layers.member( group ) ) ports.layers.remove( geometry, group );
			else if ( draw ) geometry.release( draw );
			ports.draws.delete( group );
			ports.selections.delete( group );
		}
	}

	/*
	================
	scenePaths

	Every texture path the drawn and pending scenes keep alive, the keys of
	their image draws, and the paths other owners keep.
	================
	*/
	function scenePaths() {
		const groups = [ ...(current?.groups ?? []), ...(pending?.groups ?? []) ];
		const kept = [
			...(current?.flareTextures ?? []),
			...(pending?.flareTextures ?? []),
			...(current?.waterBump ? [ current.waterBump ] : []),
			...(pending?.waterBump ? [ pending.waterBump ] : []),
			...ports.keptPaths()
		];
		const lightmaps = groups.flatMap( group => group.material.objectLightmap ?? [] );
		const drawKeys = new Set( [
			...groups.map( group => imageDrawKey( texturePaths( group ) ) ),
			...kept,
			...lightmaps
		] );
		const paths = new Set( [ ...groups.flatMap( group => [ ...texturePaths( group ) ] ), ...kept, ...lightmaps ] );
		return { drawKeys, paths };
	}

	/*
	================
	collectUnused
	================
	*/
	function collectUnused( textures: ImageCommands ) {
		const used = scenePaths();
		ports.images.collect( textures, used.drawKeys, used.paths );
		prune = false;
	}

	/*
	================
	hold

	replacement becomes the pending scene; the old pending one retires.
	================
	*/
	function hold( replacement: WorldScene, size: number, terrain: readonly WorldTerrainPart[] = [] ) {
		lostSceneId = null;
		if ( pending ) retired.push( pending );
		residency.hold( replacement, size, terrain );
		pending = replacement;
	}

	/*
	================
	withStars

	A received scene's star group replaced by the application's copy.
	================
	*/
	function withStars( replacement: WorldScene, size: number, starBytes: number ) {
		if ( !replacement.groups.some( group => group.material.sky === SKY_STARS ) ) return { replacement, size };
		const stars = ownedStarGroup();
		const groups = replacement.groups.map( group => group.material.sky === SKY_STARS ? stars.group : group );
		return {
			replacement: { ...replacement, starRandomState: undefined, groups },
			size: size + stars.bytes - starBytes
		};
	}

	/*
	================
	terrainBytes

	The scene's bytes with its terrain parts; each part joins in the
	scene's own coordinates, each region once.
	================
	*/
	function terrainBytes( replacement: WorldScene, size: number, terrain: readonly WorldTerrainPart[] ): number {
		const regions = new Set<number>();
		let whole = size;
		for ( const part of terrain ) {
			if (
				part.origin !== replacement.originRegion || regions.has( part.region ) ||
				!Number.isSafeInteger( part.bytes ) || part.bytes < 0 || replacement.residency === "frontend"
			) throw new Error( "Invalid world terrain part" );
			regions.add( part.region );
			whole += part.bytes;
		}
		return whole;
	}

	/*
	================
	budgetMessage

	What an admission past the scene limit held, for its error.
	================
	*/
	function budgetMessage( replacement: WorldScene, size: number ): string {
		const retained = retainedBytes(), images = ports.images.bytes(), limit = capacity( replacement );
		return `World CPU residency budget exceeded (incoming ${size}, retained ${retained}, images ${images}, capacity ${limit})`;
	}

	/*
	================
	sceneLimit
	================
	*/
	function sceneLimit( scene: WorldScene | null ): number {
		return scene?.residency === "frontend" ? FRONTEND_SCENE_BYTES : WORLD_SCENE_BYTES;
	}

	return {
		current: () => current,
		pending: () => pending,
		capacity,
		retainedBytes,
		evictForAdmission,
		lostSceneId: () => lostSceneId,
		needsPrune: () => prune,
		markPrune() {
			prune = true;
		},
		collectUnused,
		/*
		================
		adopt

		A leased scene, its star field composed and its terrain parts
		joined, becomes the pending scene.
		================
		*/
		adopt(
			lease: WorldSceneLease,
			detail: WorldScene["terrainDetail"] | undefined,
			terrain: readonly WorldTerrainPart[]
		) {
			const prepared = lease.takeWorld();
			if (
				!Number.isSafeInteger( prepared.bytes ) || prepared.bytes < 0 ||
				!Number.isSafeInteger( prepared.starBytes ) || prepared.starBytes < 0 ||
				prepared.starBytes > prepared.bytes
			) throw new Error( "Invalid world admission receipt" );
			let { replacement, size } = withStars( prepared.scene, prepared.bytes, prepared.starBytes );
			if ( detail !== undefined ) replacement = { ...replacement, terrainDetail: detail };
			const whole = terrainBytes( replacement, size, terrain );
			if ( terrain.length ) {
				replacement = {
					...replacement,
					groups: [ ...replacement.groups, ...terrain.flatMap( part => part.groups ) ]
				};
			}
			if ( whole > sceneLimit( replacement ) ) {
				throw new Error( budgetMessage( replacement, size ) );
			}
			evictForAdmission( residency.incoming( size, terrain ), capacity( replacement ), replacement.originRegion );
			hold( replacement, size, terrain );
		},
		/*
		================
		scene

		A scene handed over whole (frontend, or none), copied.
		================
		*/
		scene( scene: WorldScene | null ) {
			if ( scene?.groups.some( group => group.material.sky === SKY_STARS ) ) {
				const stars = starGroup();
				const groups = scene.groups.map( group => group.material.sky === SKY_STARS ? stars : group );
				scene = { ...scene, starRandomState: undefined, groups };
			}
			const size = worldSceneBytes( scene );
			if ( size > sceneLimit( scene ) ) throw new Error( "World CPU residency budget exceeded" );
			evictForAdmission( size, capacity( scene ), scene?.originRegion ?? current?.originRegion ?? 0 );
			const replacement = scene ?
				copyWorldScene( scene ) :
				{ id: "empty", originRegion: 0, groups: [], warnings: [] };
			hold( replacement, size );
		},
		/*
		================
		cancelPending
		================
		*/
		cancelPending() {
			if ( pending ) retired.push( pending );
			pending = null;
			prune = true;
		},
		/*
		================
		commit

		The pending scene becomes the drawn one; the old one's draws go.
		Returns the previous drawn scene.
		================
		*/
		commit( geometry: GeometryCommands ) {
			const previous = current;
			release( current, geometry );
			current = pending;
			pending = null;
			prune = true;
			return previous;
		},
		/*
		================
		releaseRetired

		The release half of prepare, safe to run while no frame can: retired
		scenes hold up to WORLD_SCENE_BYTES of CPU geometry and their GPU
		draws until the next visible frame, so a hidden tab that keeps
		crossing regions grew without bound (BUG-070's world half). Outside
		a frame the device destroys at once (retirement.ts).
		================
		*/
		releaseRetired( geometry: GeometryCommands ) {
			while ( retired.length ) release( retired.pop()!, geometry );
		},
		/*
		================
		settle

		Asks the drawn frontend scene sceneId to give up its CPU geometry
		(settle.ts). Only a scene at full terrain detail settles: one at
		distance detail re-chooses its ranges as the camera moves. Nor does a
		scene whose terrain draws through a layer: a layer rebuild re-streams
		every member from its own vertices, which a settled member no longer
		has (terrain-layers.ts). False when the scene is not the drawn one or
		cannot settle.
		================
		*/
		settle( sceneId: string ): boolean {
			if (
				!current || current.id !== sceneId || pending || current.residency !== "frontend" ||
				current.terrainDetail !== "full" || current.groups.some( group => ports.layers.member( group ) )
			) return false;
			if ( !settled.has( current ) ) settling = current;
			return true;
		},
		/*
		================
		settleDrawn

		A settling scene gives up its CPU geometry once every terrain group
		has chosen its ranges, which the previous frame's walk did. True when
		it settled now.
		================
		*/
		settleDrawn( geometry: GeometryCommands ): boolean {
			if ( !settling || settling !== current || pending ) return false;
			const state = { geometry, draws: ports.draws, selections: ports.selections, pickBounds: ports.pickBounds };
			if ( !settleReady( current, state ) ) return false;
			settleScene( current, state );
			settled.add( current );
			settling = null;
			return true;
		},
		/*
		================
		invalidate

		The device is gone: the drawn scene pends again, unless it settled
		(no CPU geometry is left to upload: its owner requests it again).
		================
		*/
		invalidate() {
			retired.length = 0;
			pending = pending ?? current;
			if ( pending && settled.has( pending ) ) {
				lostSceneId = pending.id;
				pending = null;
			}
			settling = null;
			residency.keepOnly( pending );
			current = null;
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			residency.clear();
			retired.length = 0;
			current = pending = null;
		},
		/*
		================
		stageOf

		A group's stage image path in the pending scene.
		================
		*/
		stageOf: ( group: WorldGroup ) => stageTexture( group, pending?.waterBump )
	};
}

export type WorldScenes = ReturnType<typeof createWorldScenes>;
