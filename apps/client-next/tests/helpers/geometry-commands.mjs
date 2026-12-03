/*
===========================================================================

geometry-commands.mjs - the shared fake GeometryCommands

The runtime tests used to hand-build their geometry commands: dozens of
object literals (`upload: data => ({ data })`, `release() {}`,
`updateInstances: draw => draw`, ...), so every renderer contract change
that added a command the world calls each frame failed all of them at
once with `x is not a function` (twice in #4692: the cull commands and
the weather commands, each patched by hand across the files). This one
fixture implements the whole contract with inert bodies; a test passes
the commands it observes as overrides, spreads - OBJECT_CULL_COMMANDS
included, when the test still wants the per-fixture cull model from
cull-commands.mjs - and a new contract member now breaks only this file:
GEOMETRY_DEFAULTS below is typed against the contract.

===========================================================================
*/

/*
================
GEOMETRY_DEFAULTS

Every GeometryCommands member with an inert body: draws pass through,
updates land nowhere, the weather step is accepted. Two optional members
stay absent on purpose, because their mere presence is a signal:
prepareGpuBones arms pose deferral in the character renderer
(characters.ts) and gpuAnimationStats changes what it reports; both are
passed as overrides by the tests that exercise them. releasedDraw and
characterShadows are inert as functions (their callers read undefined
and [] exactly as they read absence).
================
*/
/** @type {import("../../src/engine/runtime/renderer/internal/gpu-contract.ts").GeometryCommands} */
const GEOMETRY_DEFAULTS = {
	hdrPreview: draws => draws,
	singleSampled: draws => draws,
	waterReflection: () => undefined,
	releasedDraw: () => undefined,
	characterShadows: () => [],
	updateMaterialColors() {},
	updateTextureFactor() {},
	updateEquipmentGlow() {},
	updateRowStates() {},
	updateTextureTransform() {},
	updateBones: () => 0,
	presentParticles() {},
	updateIndices() {},
	cullDraw() {},
	cullSource() {},
	cullRanges() {},
	cullView() {},
	cullObject() {},
	drawRevision: () => 0,
	updatePositions() {},
	writeVertices() {},
	writeClothStream() {},
	streamVertices() {},
	dropMirror() {},
	updateInstances: draw => draw,
	updateTransform() {},
	weatherSpawn() {},
	weatherCorners() {},
	weatherStep: () => true,
	// GPU handles are opaque to the tests (shadow-topology-world.test.mjs):
	// the draw a fake upload hands back only has to carry its geometry.
	upload: data => /** @type {any} */ ({ data }),
	release() {}
};

/*
================
geometryFake

The shared fake with a test's own commands over the inert defaults -
the index uploads, bone updates and instance updates a test observes,
and the recorders for them. The overrides are one plain object, spread
last, so a command the test names replaces the default outright.
================
*/
/**
 * @param {Record<string, unknown>} [overrides]
 * @returns {import("../../src/engine/runtime/renderer/internal/gpu-contract.ts").GeometryCommands}
 */
export function geometryFake( overrides = {} ) {
	return { ...GEOMETRY_DEFAULTS, ...overrides };
}
