/*
===========================================================================

gpu-facts.ts - what the player's WebGPU adapter offers, for a report

A phone that crashes on memory may lack the compressed texture formats the
client uses (BC) and fall back to uncompressed RGBA8; whether it offers
ETC2 or ASTC instead decides the fix. A report therefore carries the
adapter's texture-compression and related features, the limits that bound
the client's buffers, and its vendor and architecture tokens: enums and
numbers only (bug-report archive.ts admits nothing else). The device owner
reads them (gpuFacts in renderer/device/device.ts); this is only their shape.

===========================================================================
*/

// GPU_TOKEN_PATTERN is the shape of an adapter's vendor or architecture
// token ("apple", "common-3", "gen-12lp"), at most 32 characters; the bug
// report's archive builds its allowlist pattern from the same source.
export const GPU_TOKEN_PATTERN = "^[a-z0-9][a-z0-9-]{0,31}$";

// How a lost device's error names a graphics chip that stopped answering.
const DEVICE_HUNG = "DXGI_ERROR_DEVICE_HUNG";

/*
================
reportedGpuFeatures

The adapter features a report names when present: the compressed texture
families and the few capabilities the renderer branches on.
================
*/
export function reportedGpuFeatures(): readonly string[] {
	return [
		"texture-compression-bc",
		"texture-compression-bc-sliced-3d",
		"texture-compression-etc2",
		"texture-compression-astc",
		"texture-compression-astc-sliced-3d",
		"timestamp-query",
		"shader-f16",
		"float32-filterable"
	];
}

/*
================
reportedDegradedPipelines

Optional pipelines that degrade to CPU or no-op paths when a driver
fails to compile them.
================
*/
export function reportedDegradedPipelines(): readonly string[] {
	return [
		"skeletal-animation",
		"particle-presentation",
		"particle-graph",
		"flare-visibility",
		"weather-thunder"
	];
}

/*
================
adapterRoutesBitmapsViaPixels

Whether UI bitmaps reach the GPU as read-back pixels instead of an
external-image copy on this adapter. The Kepler-generation NVIDIA
sessions of #3147 came up with the copied bitmaps broken - the font
atlas read as rows of dots and large window plates transparent -
while every byte-uploaded texture on the same device (the world, the
native UI tiles) rendered. The pixel route is the byte upload those
textures took; every other adapter keeps the copy.
================
*/
export function adapterRoutesBitmapsViaPixels( facts: GpuFacts ): boolean {
	return facts.vendor === "nvidia" && facts.architecture === "kepler";
}

/*
================
adapterHangsOnIndirectDraws

Whether this adapter's driver hangs the GPU on WebGPU indirect draws.
Intel's D3D12 driver for the gen-12lp family (Iris Xe, UHD 730/770)
hangs on indirect draws (Intel support article 000102979): the GPU
stops (DXGI_ERROR_DEVICE_HUNG), the device is removed, and replacement
devices refuse command queues for a while, so every recovery attempt
dies before it builds anything. Dawn carries no toggle for it and
current drivers hang too. On this adapter the renderer submits no
indirect draws at all; its culls choose on the CPU instead.
================
*/
export function adapterHangsOnIndirectDraws( facts: GpuFacts ): boolean {
	return facts.vendor === "intel" && facts.architecture === "gen-12lp";
}

/*
================
avoidsIndirectDraws

Whether the device after a lost one draws without indirect draws: the lost
one did (drewDirectly), its adapter is known to hang on them, or its chip
hung. The adapter's name alone is not enough. Of one laptop's 41 hangs on
2026-12-29 and 30 (qualcomm, adreno-7xx), 36 came from devices whose
adapter gave no name, some within two minutes of a named one; a gate by
name would let such a replacement draw indirectly again.
================
*/
export function avoidsIndirectDraws( drewDirectly: boolean, facts: GpuFacts | null, error: string | null ): boolean {
	return drewDirectly || (facts !== null && adapterHangsOnIndirectDraws( facts )) ||
		(error?.includes( DEVICE_HUNG ) ?? false);
}

/*
================
isGpuToken

Whether value has the shape of an adapter's vendor or architecture token
("apple", "common-3", "gen-12lp"): lowercase letters, digits and hyphens.
Anything else may be free text and is left out.
================
*/
export function isGpuToken( value: string ): boolean {
	return new RegExp( GPU_TOKEN_PATTERN ).test( value );
}

/*
================
ParticleGraphFacts

The particle graph passes build in the background after the renderer has
started (particle-graphs.ts), and a one-shot effect that begins before
they are ready never shows. graphsReady is whether both passes are built,
graphsBuildMs how long the build took (so far, while it still runs), and
graphsEarly how many graph effects began while it ran. graphsAlive is how
many effects stand, graphsHeld how many of them draw nothing while they
catch up, and graphsTicks the simulation ticks the last frame ran for all
of them: a slow frame runs more.
================
*/
export interface ParticleGraphFacts {
	readonly graphsReady: boolean;
	readonly graphsBuildMs: number;
	readonly graphsEarly: number;
	readonly graphsAlive: number;
	readonly graphsHeld: number;
	readonly graphsTicks: number;
}

/*
================
GpuFacts
================
*/
export interface GpuFacts {
	readonly features: readonly string[];
	readonly limits: {
		readonly maxBufferSize: number;
		readonly maxStorageBufferBindingSize: number;
		readonly maxTextureDimension2D: number;
	};
	readonly vendor?: string;
	readonly architecture?: string;
	// The browser's software renderer stands in for the graphics chip.
	readonly software?: boolean;
	readonly degradedPipelines?: readonly string[];
	readonly particleGraphs?: ParticleGraphFacts;
}

/*
================
particleGraphsSettled

Whether the particle graph passes are built or never will be: until then
a graph effect is part of the scene but draws nothing.
================
*/
export function particleGraphsSettled( facts: GpuFacts | null ): boolean {
	const graphs = facts?.particleGraphs;
	return !graphs || graphs.graphsReady || facts.degradedPipelines?.includes( "particle-graph" ) === true;
}
