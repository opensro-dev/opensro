/*
===========================================================================

resource-contract.ts - the published world bundle as the decoder reads it

Types only: the region bundle layout the asset pipeline writes and the
world decoder admits.

===========================================================================
*/

import type { WorldObjectMaterialSource } from "@/engine/foundation/rendering/world-material";
/*
================
ObjectBranch
================
*/
export interface ObjectBranch {
	modifiers?: import("@/engine/foundation/rendering/scenery-modifiers").SceneryModifiers;
	sourcePath?: string;
	materialPaths: string[];
	meshPaths: string[];
	// cameraCollision[i] is mesh i's BSR collision dword (CPrimMesh +0x1E8);
	// absent when the resource carries none, and then every mesh collides.
	renderMeshSection?: { paths: string[]; cameraCollision?: boolean[]; };
}
/*
================
Mesh
================
*/
export interface Mesh {
	cloth?: unknown;
	sourcePath: string;
	headerOffsets?: number[];
	metadata: { materialName: string; };
	positions: number[];
	normals: number[];
	uvs: number[];
	indices: number[];
	bounds: { min: number[]; max: number[]; };
	// A 0x400 mesh's stage-1 lightmap and its second UV set (formats.mjs readBmsLightmap).
	lightmap?: { texturePublicPath: string; uvs: number[]; };
}
/*
================
Material
================
*/
export interface Material extends WorldObjectMaterialSource {
	name: string;
}
/*
================
Block
================
*/
export interface Block {
	blockX: number;
	blockZ: number;
	heights: number[];
	textureData: number[];
	water: { type: number; waveType: number; height: number; };
}
/*
================
Sector
================
*/
interface Sector {
	lightmapPublicPath?: string;
	sectorX: number;
	sectorY: number;
	blocks: Block[];
}
/*
================
AnimatedResource
================
*/
export interface AnimatedResource {
	sourcePath: string;
	glbPublicPath: string;
	clipName: string;
	skinnedMeshPaths: string[];
	model?: import("@/engine/contracts/character").CharacterModel;
}
/*
================
Bundle
================
*/
export interface Bundle {
	navmesh?: { regions: { dx: number; dz: number; tileTextureIds?: string; heightMap?: string; }[]; };
	dungeonBlocks?: {
		index: number;
		visibleBlocks: number[];
		ambientColor?: number;
		fog: NonNullable<import("@/engine/contracts/scene").WorldMaterial["fog"]>;
		// The block's authored Light1 point lights (DunBlockLightEntry,
		// CRTDunBlock_ReadFromArchive 0x00AD8090): dungeon-space position,
		// the diffuse/ambient/specular triplets, the range the port's
		// character channel does not consume (the builder 0xAD19F0 stores
		// the constant 99999.0), the (constant, linear) attenuation pair
		// and the separate quadratic term. See buildDungeonResources.mjs
		// and research/findings/dungeon-block-light-attenuation.md.
		lights?: {
			name: string;
			position: readonly [number, number, number];
			diffuse: readonly [number, number, number];
			ambient: readonly [number, number, number];
			specular: readonly [number, number, number];
			range: number;
			attenuation: readonly [number, number];
			attenuationQuadratic?: number;
		}[];
	}[];
	dungeonWater?: import("@/engine/foundation/rendering/dungeon-water").DungeonWaterSurface[];
	animated?: AnimatedResource[];
	sky?: {
		flareTexturePublicPaths?: string[];
		cloudTexturePublicPath?: string;
		sunTexturePublicPath?: string;
		moonTexturePublicPaths?: string[];
		starPrimitive?: {
			nativeRand?: { stateAfterConstruction?: number; };
			vertices: { x: number; y: number; z: number; colorArgb: number; }[];
		};
		environment?: import("@/engine/contracts/scene").WorldEnvironment;
	};
	source: { sectorX: number; sectorY: number; };
	terrain: { sectors?: Sector[]; blocks: Block[]; };
	terrainTextures: {
		sectors?: { sectorX: number; sectorY: number; lightmapPublicPath?: string; }[];
		lightmapPublicPath?: string;
		tileCatalog: { referencedTiles: { textureId: number; flags?: number; imagePublicPath: string; }[]; };
	};
	water?: { reflectionBumpPublicPath?: string; specialTexturePublicPath?: string; normalFramePublicPaths: string[]; };
	objects: {
		placements: {
			dungeonBlock?: number;
			lodGroupIndex?: number;
			// The seasonal world layer the placement belongs to (worldLayers.mjs).
			layer?: number;
			// The .o2 record's structure byte (+0x1B): a fortress structure's
			// placeholder (gate, tower, barricade), which the client never draws.
			isStruct?: boolean;
			blockX?: number;
			blockZ?: number;
			sourceSector?: { sectorId: string; };
			objectId: number;
			uid: number;
			regionId: string;
			position: { x: number; y: number; z: number; };
			yaw: number;
			// A DOF block object: the record's rotation vector and scale (dungeonObjectMatrix).
			rotation?: readonly [number, number, number];
			scaleXyz?: readonly [number, number, number];
		}[];
		resources: {
			meshes: Mesh[];
			bsr: (ObjectBranch & { objectId: number; branches?: ObjectBranch[]; })[];
			materialSets: { sourcePath: string; materials: Material[]; }[];
		};
	};
}
