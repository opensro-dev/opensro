/*
===========================================================================

convertImagesRunner.mjs - the async, serialized runner for convert_images.py

The old call sites used spawnSync, which blocks the Node event loop and
stalls every other parallel build lane for the whole Python run. This runner
spawns asynchronously so the other lanes keep making progress, but keeps all
convert_images.py invocations in this process strictly serialized:
convert_images.py rewrites the image manifest from scratch on every run, so
two concurrent invocations would truncate or interleave each other's rows.

The contract mirrors spawnSync: it resolves { status }, the exit code, or
null when the process could not be spawned or died from a signal, and it
never rejects. A successful unfiltered pass covers every filtered tree, so
filtered passes after it are skipped.

The unfiltered pass decides by content (images/imageActions.mjs, plan
slice B2): each image is keyed on its source bytes, the converter's code
and the toolchain, so a source rewritten with a fresh time is not
reconverted. SRO_FORCE_IMAGE_CONVERT=1 still reconverts everything.

A filtered pass (a model builder's own subtree) still keeps a PNG newer
than its source, which says nothing about the code that wrote it. The
converter's code stamp (codeStamp.mjs, over convert_images.py and the
modules beside it that it imports) forces those passes to reconvert until
an unfiltered pass under the current code succeeds.

===========================================================================
*/

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { convertSourceImages } from "../images/imageActions.mjs";
import { codeHash, invalidateStamp, stampIsCurrent, writeStamp } from "./codeStamp.mjs";
import { pythonAttempts } from "./pythonRun.mjs";

const rebuildRoot = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "..", "..", ".." );
const CONVERT_IMAGES_SCRIPT = path.join( rebuildRoot, "scripts", "core", "convert_images.py" );
const CONVERTER_CODE_STAMP = "image-conversion";

/*
================
spawnConvertImages

The unfiltered pass through the image actions; a filtered one as one
convert_images.py process, forced to reconvert while the converter's code
stamp is stale.
================
*/
async function spawnConvertImages( args ) {
	if ( args.length === 0 ) return convertAllImages();
	const converterHash = await codeHash( CONVERT_IMAGES_SCRIPT );
	const codeCurrent = await stampIsCurrent( CONVERTER_CODE_STAMP, converterHash );
	const env = codeCurrent ? process.env : { ...process.env, SRO_FORCE_IMAGE_CONVERT: "1" };
	if ( !codeCurrent ) {
		console.log( "[convert_images] converter code changed since the last full pass; reconverting" );
		// This pass writes with other code: the old stamp must not survive it.
		await invalidateStamp( CONVERTER_CODE_STAMP );
	}
	return spawnPython( args, env );
}

/*
================
convertAllImages

Every image, by content. A success leaves the whole tree converted by the
current code, so the code stamp the filtered passes read is written.
================
*/
async function convertAllImages() {
	const converterHash = await codeHash( CONVERT_IMAGES_SCRIPT );
	await invalidateStamp( CONVERTER_CODE_STAMP );
	const force = process.env.SRO_FORCE_IMAGE_CONVERT === "1";
	const result = await convertSourceImages( args => spawnPython( args, process.env ), { force } );
	if ( result.status === 0 ) await writeStamp( CONVERTER_CODE_STAMP, converterHash );
	return { status: result.status };
}

/*
================
spawnPython
================
*/
function spawnPython( args, env ) {
	return new Promise( ( resolve ) => {
		const [{ command, args: pythonArgs }] = pythonAttempts( [ CONVERT_IMAGES_SCRIPT, ...args ] );
		const child = spawn( command, pythonArgs, { stdio: "inherit", env } );
		let settled = false;
		const settle = ( status ) => {
			if ( settled ) return;
			settled = true;
			resolve( { status } );
		};
		child.on( "error", () => settle( null ) );
		child.on( "close", ( code ) => settle( code ) );
	} );
}

/*
================
createConvertImagesRunner

A runner that serializes every call through spawnConversion and skips
filtered passes once an unfiltered pass has succeeded.
================
*/
export function createConvertImagesRunner( spawnConversion ) {
	// Tail of the serialization chain: each call appends itself, so two runs
	// never overlap even when parallel lanes call in concurrently.
	let queueTail = Promise.resolve();
	let fullConversionComplete = false;
	return function runConvertImages( args ) {
		const run = queueTail.then( async () => {
			// The full resource build runs the unfiltered pass first so a missing
			// staging cache is recreated once; later model builders need
			// not rescan the same extracted corpus.
			if ( fullConversionComplete && args.length > 0 ) return { status: 0 };
			const result = await spawnConversion( args );
			if ( args.length === 0 && result.status === 0 ) fullConversionComplete = true;
			return result;
		} );
		queueTail = run.then( () => undefined, () => undefined );
		return run;
	};
}

/*
================
runConvertImages

The process-wide runner: run convert_images.py with the given CLI filters.
Resolves { status }.
================
*/
export const runConvertImages = createConvertImagesRunner( spawnConvertImages );

/*
================
textureConversionSkipped

SRO_SKIP_TEXTURE_CONVERT=1 reuses the converted images already on disk (a
fingerprinted build knob for iterating on a model builder).
================
*/
export function textureConversionSkipped() {
	return process.env.SRO_SKIP_TEXTURE_CONVERT === "1";
}

/*
================
convertTextureTrees

Converts every source texture under the given extracted subtrees before a
model builder reads them. A failed conversion fails the builder: carrying
on would publish models textured from whatever an earlier run left on this
machine, and untextured ones on a fresh clone.
================
*/
export async function convertTextureTrees( label, trees ) {
	if ( textureConversionSkipped() ) {
		console.log( `[${label}] skipping texture conversion (SRO_SKIP_TEXTURE_CONVERT=1)` );
		return;
	}
	const result = await runConvertImages( trees );
	if ( result.status !== 0 ) {
		throw new Error(
			`[${label}] texture conversion of ${trees.join( ", " )} exited ${result.status}; ` +
				"intermediate/image-conversion-failures.txt lists the files"
		);
	}
}
