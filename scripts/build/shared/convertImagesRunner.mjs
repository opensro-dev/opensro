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

Before it asks 30,087 images one by one, the unfiltered pass asks once
whether anything it reads or writes has moved since the last one that
succeeded (images/imagePassStamp.mjs). If not, it is skipped whole: the
pass cost about 40 s to convert nothing, twice in every full build
(#5087).

A filtered pass (a model builder's own subtree) still keeps a PNG newer
than its source, which says nothing about the code that wrote it. The
converter's code stamp (codeStamp.mjs, over convert_images.py and the
modules beside it that it imports) forces those passes to reconvert until
an unfiltered pass under the current code succeeds.

===========================================================================
*/

import path from "node:path";
import { fileURLToPath } from "node:url";
import { convertSourceImages } from "../images/imageActions.mjs";
import { IMAGE_PASS_SOURCES, IMAGE_PASS_STAMP, imagePassKey } from "../images/imagePassStamp.mjs";
import { codeHash, invalidateStamp, stampIsCurrent, writeStamp } from "./codeStamp.mjs";
import { spawnPythonScript } from "./pythonRun.mjs";

const rebuildRoot = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "..", "..", ".." );
const CONVERT_IMAGES_SCRIPT = path.join( rebuildRoot, "scripts", "core", "convert_images.py" );
const CONVERTER_CODE_STAMP = "image-conversion";
// "1" reconverts every image, whatever is recorded.
const FORCE_CONVERT_ENV = "SRO_FORCE_IMAGE_CONVERT";
// "1" reuses the converted images on disk (convertTextureTrees).
const SKIP_CONVERT_ENV = "SRO_SKIP_TEXTURE_CONVERT";
const ENV_ON = "1";

// How this process identifies the data roots a full pass reads and writes
// (identifyImageDataRoots); null until a build names it.
let imageDataRoots = null;

/*
================
identifyImageDataRoots

Names the data roots' identity for the full pass's stamp: a function
giving the fingerprint's root hashes by label (resourceBuildFingerprint.mjs
dataRootsHash). The resource build calls it before its first pass. A
process that never does keeps the pass as it always was: with nothing to
say what a pass read, it is never skipped.
================
*/
export function identifyImageDataRoots( dataRoots ) {
	imageDataRoots = dataRoots;
}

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
	const env = codeCurrent ? process.env : { ...process.env, [FORCE_CONVERT_ENV]: ENV_ON };
	if ( !codeCurrent ) {
		console.log( "[convert_images] converter code changed since the last full pass; reconverting" );
		// This pass writes with other code: the old stamp must not survive it.
		await invalidateStamp( CONVERTER_CODE_STAMP );
	}
	return spawnPython( args, env );
}

/*
================
fullImagePass

Every image, by content, unless nothing the pass reads or writes has
moved since the last one that succeeded. steps: codeHash (the
converter's), passKey (imagePassStamp.mjs), the three stamp functions
(codeStamp.mjs), convert (imageActions.mjs), force and log.

A success leaves the whole tree converted by the current code, so the
code stamp the filtered passes read is written with the pass's own. The
pass's stamp is keyed after the pass: what it left is what the next one
finds. Neither stamp survives a pass that fails. A tree with no key
(its converted images do not stand, imagePassKey) is never skipped and
never stamped.
================
*/
export async function fullImagePass( steps ) {
	const converterHash = await steps.codeHash();
	const found = steps.force ? null : await steps.passKey( converterHash );
	if ( found !== null && await steps.stampIsCurrent( IMAGE_PASS_STAMP, found ) ) {
		steps.log(
			"[image-actions] sources, converter, toolchain and converted images unchanged since the last full pass; skipped"
		);
		return { status: 0 };
	}
	await steps.invalidateStamp( CONVERTER_CODE_STAMP );
	await steps.invalidateStamp( IMAGE_PASS_STAMP );
	const result = await steps.convert( steps.force );
	if ( result.status !== 0 ) return { status: result.status };
	await steps.writeStamp( CONVERTER_CODE_STAMP, converterHash );
	const left = await steps.passKey( converterHash );
	if ( left !== null ) await steps.writeStamp( IMAGE_PASS_STAMP, left );
	return { status: 0 };
}

/*
================
convertAllImages

The full pass with this process's steps.
================
*/
function convertAllImages() {
	return fullImagePass( {
		codeHash: () => codeHash( CONVERT_IMAGES_SCRIPT ),
		passKey: converterHash => imagePassKey( converterHash, { ...IMAGE_PASS_SOURCES, dataRoots: imageDataRoots } ),
		stampIsCurrent,
		invalidateStamp,
		writeStamp,
		convert: force => convertSourceImages( args => spawnPython( args, process.env ), { force } ),
		force: process.env[FORCE_CONVERT_ENV] === ENV_ON,
		log: console.log
	} );
}

/*
================
spawnPython
================
*/
function spawnPython( args, env ) {
	return spawnPythonScript( CONVERT_IMAGES_SCRIPT, args, env );
}

/*
================
createConvertImagesRunner

A runner that serializes every call through spawnConversion and skips
filtered passes once an unfiltered pass has succeeded.
================
*/
export function createConvertImagesRunner( spawnConversion ) {
	// queueTail is the tail of the serialization chain: each call appends
	// itself, so two runs never overlap even when parallel lanes call in
	// concurrently.
	const runner = { spawnConversion, queueTail: Promise.resolve(), fullConversionComplete: false };
	return function runConvertImages( args ) {
		const run = runner.queueTail.then( () => queuedPass( runner, args ) );
		runner.queueTail = run.then( () => undefined, () => undefined );
		return run;
	};
}

/*
================
queuedPass

One pass of a runner, in its turn. The full resource build runs the
unfiltered pass first so a missing staging cache is recreated once;
later model builders need not rescan the same extracted corpus.
================
*/
async function queuedPass( runner, args ) {
	if ( runner.fullConversionComplete && args.length > 0 ) return { status: 0 };
	const result = await runner.spawnConversion( args );
	if ( args.length === 0 && result.status === 0 ) runner.fullConversionComplete = true;
	return result;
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
	return process.env[SKIP_CONVERT_ENV] === ENV_ON;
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
		console.log( `[${label}] skipping texture conversion (${SKIP_CONVERT_ENV}=${ENV_ON})` );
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
