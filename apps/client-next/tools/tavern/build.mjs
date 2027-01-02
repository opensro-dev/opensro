/*
===========================================================================
build.mjs - author and check the riverside tavern.
===========================================================================
*/
import "./inn-badges.mjs";
import { publishHarbourArt } from "../../../../scripts/build/shared/harbourArt.mjs";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { readPublishedAssetBytesSync } from "../../../../scripts/lib/publishedAsset.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { strict as assert } from "node:assert";
import { GENERATED_ROOT } from "../../../../scripts/lib/generatedRoot.mjs";
import "../../tests/helpers/native-source-loader.mjs";

const source = dirname( fileURLToPath( import.meta.url ) );
const out = join( GENERATED_ROOT, "intermediate", "black-gull" );
const asset = join( out, "black-gull.bin" );
const godot = process.env.GODOT || "godot";
const blender = process.env.BLENDER || "blender";
const options = { stdio: /** @type {const} */ ("inherit"), windowsHide: true };

mkdirSync( dirname( asset ), { recursive: true } );
execFileSync( blender, [
	"-b",
	"--factory-startup",
	"--python-exit-code",
	"1",
	"-P",
	join( source, "build.py" ),
	"--",
	out,
	asset
], options );
const resident = join( out, "resident.glb" );
writeFileSync( resident, readPublishedAssetBytesSync( "/assets/npc/npc/npc/rocmountainquest_youngwoman1.glb" ) );
execFileSync( blender, [
	"-b",
	"--factory-startup",
	"--python-exit-code",
	"1",
	"-P",
	join( source, "kali.py" ),
	"--",
	resident,
	join( dirname( asset ), "black-gull-kali-v3.bin" ),
	join( out, "Kali.blend" )
], options );
execFileSync( blender, [
	"-b",
	"--factory-startup",
	"--python-exit-code",
	"1",
	"-P",
	join( source, "dining.py" ),
	"--",
	out,
	join( dirname( asset ), "black-gull-dining.bin" )
], options );
execFileSync( godot, [
	"--headless",
	"--log-file",
	join( out, "import.log" ),
	"--path",
	source,
	"--script",
	"preview.gd",
	"--",
	out
], options );
execFileSync( godot, [
	"--headless",
	"--log-file",
	join( out, "scene.log" ),
	"--path",
	join( out, "Godot" ),
	"--quit-after",
	"12"
], options );

const { decodeTavern } = await import( "../../src/engine/foundation/rendering/tavern.ts" );
const { validateGeometry } = await import( "../../src/engine/foundation/rendering/geometry.ts" );
for ( const suffix of [ "", "-taproom", "-loft" ] ) {
	const path = asset.replace( ".bin", suffix + ".bin" );
	const mesh = decodeTavern( new Uint8Array( readFileSync( path ) ).buffer );
	validateGeometry( mesh );
	assert.ok( mesh.positions.length > 10000 );
	console.log( "Verified", path );
}

for (
	const name of [
		"black-gull.bin",
		"black-gull-taproom.bin",
		"black-gull-loft.bin",
		"black-gull-surfaces.png",
		"black-gull-kali-v3.bin",
		"black-gull-pipa.bin",
		"black-gull-dining.bin"
	]
) publishHarbourArt( name, readFileSync( join( out, name ) ) );
