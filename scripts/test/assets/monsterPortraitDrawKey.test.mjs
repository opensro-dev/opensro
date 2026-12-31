/*
===========================================================================

monsterPortraitDrawKey.test.mjs - the still key's code part reads the
client's TypeScript

The draw key once seeded a reach that parsed only .mjs and .js, so the .ts
viewer entry was refused and every build with a portrait to draw stopped
(#5835). These pin the key on a fixture client: an extensionless import and
the "@/" alias are followed, a file the entry reaches moves the key, and a
file it never imports does not.

===========================================================================
*/

import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { portraitKeyParts } from "../../build/char/monsterPortraitStills.mjs";

// The fixture's files, relative to its client root.
const FIXTURE = {
	"tsconfig.json": JSON.stringify( { compilerOptions: { baseUrl: ".", paths: { "@/*": [ "src/*" ] } } } ),
	"src/engine/runtime/viewer-runtime.ts":
		'import { draw } from "./draw";\nexport function startViewerRuntime() { return draw(); }\n',
	"src/engine/runtime/draw.ts": 'import { tint } from "@/engine/colour";\nexport function draw() { return tint; }\n',
	"src/engine/colour.ts": "export const tint = 1;\n",
	"src/engine/unrelated.ts": "export const other = 2;\n"
};

/*
================
writeFixture
================
*/
async function writeFixture( client, files ) {
	for ( const [file, text] of Object.entries( files ) ) {
		await mkdir( path.dirname( path.join( client, file ) ), { recursive: true } );
		await writeFile( path.join( client, file ), text );
	}
}

/*
================
codePart
================
*/
async function codePart( client ) {
	const parts = await portraitKeyParts( import.meta.filename, async () => "", { client } );
	return parts.code;
}

test("the draw key follows the client's TypeScript imports", async () => {
	const client = await mkdtemp( path.join( os.tmpdir(), "portrait-key-" ) );
	try {
		await writeFixture( client, FIXTURE );
		const before = await codePart( client );
		await writeFile( path.join( client, "src/engine/unrelated.ts" ), "export const other = 3;\n" );
		assert.equal( await codePart( client ), before, "a file the entry never imports moved the key" );
		const colour = path.join( client, "src/engine/colour.ts" );
		await writeFile( colour, "export const tint = 1; export const menu = 2;\n" );
		assert.equal( await codePart( client ), before, "a game-only export redrew the viewer" );
		await writeFile( colour, "export const tint = 1; globalThis.sideEffect = true;\n" );
		assert.notEqual( await codePart( client ), before, "a module side effect left the key standing" );
		await writeFile( colour, "export const tint = 4;\n" );
		assert.notEqual(
			await codePart( client ),
			before,
			"an aliased import the entry reaches left the key standing"
		);
	} finally {
		await rm( client, { recursive: true, force: true } );
	}
});
