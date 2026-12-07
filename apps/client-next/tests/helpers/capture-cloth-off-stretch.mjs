/*
===========================================================================

capture-cloth-off-stretch.mjs - freeze the renderer's far-cloth oracle

The far-cloth scenario (character-cloth-palette-fixture.mjs offStretch)
drawn by the renderer as it was before off cloth frames stopped building a
CPU skeleton: every off frame then anchored the cloth from this frame's
palette. Run from a checkout whose apps/client-next/src tree matches
BASELINE_COMMIT, with this generator, the fixture and cloth-vertex-cases.mjs
restored into it from the commit introducing this oracle, without
replacing src. Since #5633 the crowd gate holds poses on native frames of
the presentation clock, not on prepare calls: overlay that change (OVERLAY,
named in the fixture's provenance) onto the baseline tree, which is why the
tree check below names the overlaid files. Command from apps/client-next:
node tests/helpers/capture-cloth-off-stretch.mjs

===========================================================================
*/
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { captureClothPalettes } from "./character-cloth-palette-fixture.mjs";
const BASELINE_COMMIT = "c6b42997";
// The files #5633 changes (pose-lod.ts and the native-cadence.ts it reads,
// and the renderer's one line passing its pose seconds to the gate).
const OVERLAY = [
	"apps/client-next/src/engine/foundation/animation/pose-lod.ts",
	"apps/client-next/src/engine/foundation/rendering/native-cadence.ts",
	"apps/client-next/src/engine/runtime/renderer/characters/characters.ts"
];
const OVERLAY_NOTE =
	"foundation/animation/pose-lod.ts and foundation/rendering/native-cadence.ts from #5633, with the renderer passing its pose seconds to the gate: the crowd gate holds poses on native frames of the clock";
const root = fileURLToPath( new URL( "../../../../", import.meta.url ) );
execFileSync( "git", [
	"diff",
	"--exit-code",
	BASELINE_COMMIT,
	"--",
	"apps/client-next/src",
	...OVERLAY.map( file => ":!" + file )
], {
	cwd: root,
	stdio: "pipe"
} );
const result = captureClothPalettes( true, false, { gpuTakes: true, offStretch: "mixed" } );
const fixture = {
	provenance: {
		sourceCommit: BASELINE_COMMIT,
		overlay: OVERLAY_NOTE,
		owner: "apps/client-next/src/engine/foundation/animation/cloth-stream.ts",
		command: "node tests/helpers/capture-cloth-off-stretch.mjs",
		scope:
			"The far-cloth scenario: whole-frame draw order and presentation RNG, per-primitive palettes and cloth vertices, and every word of every cloth stream, each frame."
	},
	frames: result.frames.map( frame => frame.digest ),
	streams: result.frames.map( frame => frame.streams ),
	primitives: Object.fromEntries(
		Object.keys( result.frames[0].primitives ).map( name => [
			name,
			result.frames.map( frame => frame.primitives[name] )
		] )
	)
};
writeFileSync(
	new URL( "../fixtures/cloth/off-stretch-before.json", import.meta.url ),
	JSON.stringify( fixture, null, "\t" ) + "\n"
);
