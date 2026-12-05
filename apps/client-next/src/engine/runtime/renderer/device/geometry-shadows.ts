/*
===========================================================================

geometry-shadows.ts - the shadow passes that borrow draws' buffers

Two owners draw live draws again as shadow casters: the character
silhouette shadows (character-shadows.ts) and the experimental sun
cascade (sun-shadow.ts). Both are made on first use and borrow each
caster's instances, material, skin and palette through casterOf, so a
draw whose buffers change (instance growth, a particle presentation)
must be forgotten by both.

===========================================================================
*/
import type { CharacterShadowRequest, GeometryDraw, GpuTimingFrame, ImageDraw } from "../internal/gpu-contract";
import { createCharacterShadows } from "./character-shadows";
import { ENVIRONMENT_SHADOW_MATRIX_OFFSET } from "./environment-block";
import type { ImageLeases } from "./images";
import { MSAA_SAMPLE_COUNT } from "./msaa";
import type { Retire } from "./retirement";
import { createSunShadow } from "./sun-shadow";
import type { DrawRegistry } from "./geometry-types";

// The scene target's colour format while the HDR stage runs.
const HDR_FORMAT: GPUTextureFormat = "rgba16float";

/*
================
SceneState

The scene surface every geometry pipeline renders into, and whether the
sun cascade is on: written by the binding owner (geometry-bindings.ts),
read here for the receivers' format and samples.
================
*/
export type SceneState = { floatScene: boolean; msaaScene: boolean; shadowEnabled: boolean; };

/*
================
ShadowPorts
================
*/
export type ShadowPorts = {
	current: () => GPUDevice;
	registry: DrawRegistry;
	images: ImageLeases;
	worldUniform: GPUBuffer;
	environment: GPUBuffer;
	format: GPUTextureFormat;
	scene: SceneState;
	retire: Retire;
};

/*
================
createGeometryShadows
================
*/
export function createGeometryShadows( ports: ShadowPorts ) {
	// One read a port (not a destructuring), so the execution map follows each
	// callback the ports carry (tools/execution/facts.mjs).
	const current = ports.current;
	const registry = ports.registry;
	const images = ports.images;
	const worldUniform = ports.worldUniform;
	const environment = ports.environment;
	const format = ports.format;
	const scene = ports.scene;
	const retire = ports.retire;
	let shadows: ReturnType<typeof createCharacterShadows> | undefined;
	let sunShadows: ReturnType<typeof createSunShadow> | undefined;

	/*
	================
	casterOf

	What a shadow pass binds for draw: what it draws (meta.drawn), its
	material and skin, and for the cascade its image too; undefined for a
	released draw.
	================
	*/
	function casterOf( draw: GeometryDraw ) {
		const meta = registry.metadata.get( draw ), buffers = registry.buffers.get( draw );
		if ( !meta || !buffers ) return undefined;
		const image = meta.image ? images.texture( meta.image ) : undefined;
		return {
			instances: meta.drawn.instances,
			material: meta.material,
			skin: meta.skin,
			bones: meta.drawn.bones,
			image
		};
	}

	/*
	================
	silhouetteCaster / cascadeCaster
	================
	*/
	function silhouetteCaster( draw: GeometryDraw ) {
		return casterOf( draw );
	}
	function cascadeCaster( draw: GeometryDraw ) {
		return casterOf( draw );
	}

	/*
	================
	sceneFormat / sceneSamples

	The receiver draws land in the scene target: these follow the HDR
	stage's format and the MSAA stage's samples.
	================
	*/
	function sceneFormat(): GPUTextureFormat {
		return scene.floatScene ? HDR_FORMAT : format;
	}
	function sceneSamples(): number {
		return scene.msaaScene ? MSAA_SAMPLE_COUNT : 1;
	}

	/*
	================
	sun

	The experimental cascade: created on first use (the renderer prepares
	it once the stage is on).
	================
	*/
	function sun() {
		const offset = ENVIRONMENT_SHADOW_MATRIX_OFFSET;
		// The assignment's value, returned as is: the execution map follows it.
		return sunShadows ??= createSunShadow( current(), environment, offset, cascadeCaster, retire );
	}

	return {
		sun,
		/*
		================
		characterShadows
		================
		*/
		characterShadows( requests: readonly CharacterShadowRequest[], blob?: ImageDraw ) {
			if ( !shadows && !requests.length ) return [];
			shadows ??= createCharacterShadows(
				current(),
				worldUniform,
				images.texture,
				silhouetteCaster,
				sceneFormat,
				sceneSamples,
				retire
			);
			return shadows.prepare( requests, blob );
		},
		/*
		================
		forget

		draw's buffers changed or it was released: both passes drop it.
		================
		*/
		forget( draw: GeometryDraw ) {
			shadows?.forget( draw );
			sunShadows?.forget( draw );
		},
		/*
		================
		encode
		================
		*/
		encode( encoder: GPUCommandEncoder, timing?: GpuTimingFrame ) {
			shadows?.encode( encoder, timing );
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			shadows?.dispose();
			sunShadows?.dispose();
		}
	};
}

export type GeometryShadows = ReturnType<typeof createGeometryShadows>;
