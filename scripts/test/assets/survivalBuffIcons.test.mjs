/*
===========================================================================

survivalBuffIcons.test.mjs - the arena buff icons ship as the containers
the client asks for

#5535: the survival arena's buff icons were published as PNGs while the
client loads every icon as "<name>.texture", so each buff drew the default
icon. port_icon_textures.py turns the painted sources into NTX containers;
these tests pin the bytes and the name.

===========================================================================
*/
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runPython } from "../../build/shared/pythonRun.mjs";
import { decodePngRgba } from "../lib/pngRgba.mjs";
import { nativeImage } from "../../../apps/client-next/src/engine/foundation/assets/native-image-path.ts";

const SCRIPT = fileURLToPath( new URL( "../../build/shared/port_icon_textures.py", import.meta.url ) );
const ART = new URL( "../../../docs/features/assets/survival/", import.meta.url );
// One painted source the arena names (param-job.ts names "port/survival/
// <name>.ddj"; icon.ts roots it under Media/icon) and its published name.
const SAMPLE = "arena-ward";
const SAMPLE_PUBLIC = "/assets/images/Media_extracted/icon/port/survival/arena-ward.texture";
// NTX header (textureContainers.mjs): magic "NTX1", width, height, code, levels.
const NTX_MAGIC = 0x3158544E;
const NTX_HEADER_BYTES = 20;
const D3DFMT_A8R8G8B8 = 21;
const CHANNELS = 4;

/*
================
containerOf

The one container the script prints for a source PNG.
================
*/
async function containerOf( source ) {
	const { stdout } = await runPython( [ SCRIPT, source ], { task: "Survival icon container test" } );
	const [icon] = JSON.parse( stdout );
	return Buffer.from( icon.texture, "base64" );
}

test("an arena buff icon is an A8R8G8B8 container of its painted pixels", async () => {
	const source = fileURLToPath( new URL( `${SAMPLE}.png`, ART ) );
	const { width, height, rgba } = decodePngRgba( await readFile( source ) );
	const texture = await containerOf( source );
	assert.equal( texture.readUInt32LE( 0 ), NTX_MAGIC );
	assert.equal( texture.readUInt32LE( 4 ), width );
	assert.equal( texture.readUInt32LE( 8 ), height );
	assert.equal( texture.readUInt32LE( 12 ), D3DFMT_A8R8G8B8 );
	assert.equal( texture.readUInt32LE( 16 ), 1 );
	const level = texture.subarray( NTX_HEADER_BYTES );
	assert.equal( level.length, width * height * CHANNELS );
	const bgra = Buffer.from( rgba );
	for ( let i = 0; i < bgra.length; i += CHANNELS ) {
		bgra[i] = rgba[i + 2];
		bgra[i + 2] = rgba[i];
	}
	assert.ok( level.equals( bgra ), "the level holds the source's pixels as BGRA" );
});

test("the client asks for the arena icon under the name it is published at", () => {
	assert.equal( nativeImage( `Media/icon/port/survival/${SAMPLE}.ddj` ), SAMPLE_PUBLIC );
});
