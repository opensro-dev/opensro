/*
===========================================================================

bsr-transforms.mjs - the port's BSR particle rotation and transform against original AD05F0/AEC1F0

Run by the BSR audit (pnpm audit:bsr --verify). Freezes the port's
answers first: every rotation of an angle grid and every particle
transform of a scale/bone/rotation grid, with the hash of the source that
made them, in temp/artifacts/bsr-parity/rotation-candidates.json. Then
tools/native/verify-native-bsr-transforms.py refuses a stale freeze and
runs the original bytes on the same inputs; its output and exit code are
this check's.

===========================================================================
*/
import fs from "node:fs";
import path from "node:path";
import { CLIENT_ROOT, loadClientModule, reportFolder, runCheck, sha256 } from "../harness.mjs";

const SOURCE = "src/engine/foundation/animation/bsr-particle-transform.ts";
const VALIDATOR = "tools/native/verify-native-bsr-transforms.py";
const CANDIDATES = "rotation-candidates.json";
// The angle grid (radians) every rotation is frozen for.
const ANGLES_X = [ 0, 0.2, -0.7, Math.PI / 2, Math.PI ];
const ANGLES_Y = [ 0, 0.3, -1.2 ];
const ANGLES_Z = [ 0, 0.4, -Math.PI / 2 ];
// The transform grid: scales, root or boned, rotated or not.
const SCALES = [ 0.5, 1, 2 ];
const SWITCH = [ true, false ];
// The fixed world, bone and particle rotations and translations.
const WORLD_ANGLES = [ 0, 0.7, 0 ];
const WORLD_TRANSLATION = [ 100, 200, 300 ];
const BONE_ANGLES = [ 0.4, 0.2, 0 ];
const BONE_TRANSLATION = [ 7, 8, 9 ];
const PARTICLE_ANGLES = [ 0.2, 0.3, 0.4 ];
const OFFSET = [ 2, 3, 4 ];
// A 4x4 matrix's translation row starts at this element.
const TRANSLATION_ELEMENT = 12;

/*
================
placed

A rotation of angles with a translation row.
================
*/
function placed( transform, angles, translation ) {
	const matrix = transform.bsrParticleRotation( angles );
	matrix.set( translation, TRANSLATION_ELEMENT );
	return matrix;
}

/*
================
rotationCases
================
*/
function rotationCases( transform ) {
	const grid = ANGLES_X.flatMap( x => ANGLES_Y.flatMap( y => ANGLES_Z.map( z => [ x, y, z ] ) ) );
	return grid.map( angles => ({ angles, matrix: [ ...transform.bsrParticleRotation( angles ) ] }) );
}

/*
================
transformCase

One frozen particle transform: the port's matrix for a root or boned,
rotated or plain particle at scale.
================
*/
function transformCase( transform, { scale, root, rotated } ) {
	const world = placed( transform, WORLD_ANGLES, WORLD_TRANSLATION );
	const bone = root ? null : placed( transform, BONE_ANGLES, BONE_TRANSLATION );
	const rotation = rotated ? transform.bsrParticleRotation( PARTICLE_ANGLES ) : undefined;
	const result = transform.bsrParticleTransform( world, bone, OFFSET, scale, rotation );
	return {
		scale,
		world: [ ...world ],
		bone: bone ? [ ...bone ] : null,
		offset: OFFSET,
		rotation: rotation ? [ ...rotation ] : null,
		matrix: [ ...result.matrix ]
	};
}

/*
================
main
================
*/
async function main() {
	const transform = await loadClientModule( SOURCE );
	const grid = SCALES.flatMap( scale =>
		SWITCH.flatMap( root => SWITCH.map( rotated => ({ scale, root, rotated }) ) )
	);
	const frozen = {
		sourceSha256: sha256( fs.readFileSync( path.join( CLIENT_ROOT, SOURCE ) ) ),
		cases: rotationCases( transform ),
		transforms: grid.map( row => transformCase( transform, row ) )
	};
	fs.writeFileSync( path.join( reportFolder( "bsr-parity" ), CANDIDATES ), JSON.stringify( frozen ) );
	const result = runCheck( { python: true, args: [ VALIDATOR ] } );
	process.stdout.write( result.output );
	if ( result.exit !== 0 ) process.exitCode = 1;
}

await main();
