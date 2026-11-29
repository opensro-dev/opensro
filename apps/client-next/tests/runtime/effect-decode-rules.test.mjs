/*
===========================================================================

effect-decode-rules.test.mjs - the native rules later-client effects reach

Arabia and Seth effects (later-client data) carry three shapes the v1.150
data never did: SetPosition modes above 7, zero-frame elements and effect
meshes with no texture. Each rule is checked here on its own, without
assets; particle-catalog.test.mjs decodes the real effects.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { particleProgram } = await import( "../../src/engine/foundation/animation/particle-program.ts" );
const { particleCommandFrames } = await import( "../../src/engine/foundation/animation/particle-command-frames.ts" );
const stage = await import( "../../src/engine/foundation/rendering/texture-stage.ts" );

/*
================
vectorFlags

The flags of the one vector command program holds (undefined admits nothing).
================
*/
function vectorFlags( program ) {
	assert.ok( program?.vectors?.length === 1 );
	return program.vectors[0]?.flags;
}

/*
================
vectorOp

One vector command with the given flags and a unit parameter.
================
*/
function vectorOp( name, flags ) {
	return { name, flags, parameter: { kind: "Vector", value: [ 1, 2, 3 ] } };
}

test("SetPosition admits its twelve modes and Velocity and Force their four", () => {
	for ( let flags = 0; flags <= 11; flags++ ) {
		assert.equal( vectorFlags( particleProgram( [ vectorOp( "SetPosition", flags ) ] ) ), flags );
	}
	assert.throws( () => particleProgram( [ vectorOp( "SetPosition", 12 ) ] ), /Invalid vector command flags/ );
	for ( const name of [ "SetVelocity", "Force" ] ) {
		assert.equal( vectorFlags( particleProgram( [ vectorOp( name, 3 ) ] ) ), 3 );
		assert.throws( () => particleProgram( [ vectorOp( name, 4 ) ] ), /Invalid vector command flags/ );
	}
});

test("a zero-frame element schedules no command, whatever the schedule", () => {
	for ( const byte1 of [ 0, 1, 2, 3, 4, 5, 8, 12, 16 ] ) {
		assert.deepEqual( particleCommandFrames( { name: "Force", byte1, start: 0, spacing: 1, end: 100 }, 0 ), [] );
	}
	assert.deepEqual( particleCommandFrames( { name: "Force", start: 0, spacing: 1, end: 2 }, 5 ), [ 0, 1, 2 ] );
	assert.throws( () => particleCommandFrames( { name: "Force" }, -1 ), /Invalid particle command schedule/ );
});

test("an unbound texture stage passes the diffuse colour through", () => {
	const T = stage.D3DTA_TEXTURE, D = stage.D3DTA_DIFFUSE;
	const modulate = { colorOp: 4, colorArg1: T, colorArg2: D, alphaOp: 4, alphaArg1: T, alphaArg2: D };
	const bypass = stage.unboundTextureStage( modulate );
	assert.ok( bypass );
	const inputs = {
		texture: [ 0.5, 0.25, 1, 0.75 ],
		diffuse: [ 0.5, 1, 0.25, 0.5 ],
		specular: [ 0, 0, 0, 0 ],
		factor: [ 0, 0, 0, 0 ]
	};
	assert.deepEqual( stage.stageColor( bypass, inputs ), inputs.diffuse );
	// Not texture-led: the stage runs as authored.
	const diffuseOnly = { colorOp: 2, colorArg1: D, colorArg2: D, alphaOp: 2, alphaArg1: D, alphaArg2: D };
	assert.equal( stage.unboundTextureStage( diffuseOnly ), diffuseOnly );
	// A texture read the rule does not cover has no defined value.
	assert.equal( stage.unboundTextureStage( { ...diffuseOnly, alphaArg1: T } ), undefined );
});
