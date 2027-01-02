/*
===========================================================================
build.mjs - author and check the optional local ferry model.
===========================================================================
*/
import { publishHarbourArt } from "../../../../scripts/build/shared/harbourArt.mjs";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { strict as assert } from "node:assert";
import { GENERATED_ROOT } from "../../../../scripts/lib/generatedRoot.mjs";
import "../../tests/helpers/native-source-loader.mjs";

const source = dirname( fileURLToPath( import.meta.url ) );
const out = join( GENERATED_ROOT, "intermediate", "treasure-ship" );
const asset = join( out, "treasure-ship.bin" );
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
execFileSync( godot, [ "--headless", "--path", source, "--script", "preview.gd", "--", out ], options );
execFileSync( godot, [ "--headless", "--path", join( out, "Godot" ), "--quit-after", "12" ], options );

const { decodeShip } = await import( "../../src/engine/foundation/rendering/treasure-ship.ts" );
const { validateGeometry } = await import( "../../src/engine/foundation/rendering/geometry.ts" );
const model = decodeShip( new Uint8Array( readFileSync( asset ) ).buffer );
validateGeometry( model.hull );
validateGeometry( model.cloth );
const initial = model.wind( 0 ).slice();
const gust = model.wind( 4.75 );
assert.ok( gust.every( Number.isFinite ) );
assert.ok( gust.some( ( value, i ) => Math.abs( value - initial[i] ) > 1 ) );
assert.ok( model.wind( 6 ).every( ( value, i ) => Math.abs( value - initial[i] ) < .001 ) );
publishHarbourArt( "treasure-ship.bin", readFileSync( asset ) );
console.log( "Verified the wind loop and published treasure-ship.bin" );
