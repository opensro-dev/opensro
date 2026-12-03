/*
===========================================================================

imagePassStamp.mjs - whether the last full image pass still stands

The unfiltered image pass (imageActions.mjs) answers 30,087 images one by
one: convert_images.py discovers them, each is keyed by its source bytes
and looked up in the action store, and convert_images.py runs again to
write the manifest. With nothing to convert that is still about 40 s,
and `assets build full` pays it twice, once in the outdoor pass and once
in the resource build that follows it. On a staging build restarted
after a failure (2026-12-02) the two passes took 44 s and 40 s to
convert nothing.

A pass that changed nothing cannot have a different answer than the one
before it. What a full pass reads and writes is named here as one key:

	the converter's code (convert_images.py and what it imports);
	the toolchain that decides the PNG bytes (the converter's own
	toolchain(): Python, Pillow, ffmpeg), asked of the converter so the
	two never disagree;
	the extracted tree's identity and the converted-image tree's
	manifests, as the resource build's fingerprint names them
	(resourceBuildFingerprint.mjs dataRootsHash: "extracted",
	"rebuild-assets"), handed in by the build that owns that
	fingerprint;
	every converted image, by the size and time the converter recorded
	for it when it last wrote the manifest (image-output-digests.json).
	The manifests alone would outlive the images: a cleanup that removed
	intermediate/images and kept the manifests would otherwise be
	skipped over, and the model builders only warn about a texture they
	cannot find.

convertImagesRunner.mjs stamps the key after a successful full pass and
skips the next one while the key still holds. A tree whose converted images do not
stand has no key at all: such a pass is never skipped and never stamped.
Were it keyed as "moved", a converter that left no record of its outputs
would stamp that key, and every pass after it would match and skip, with
the images gone (review of #5181).

===========================================================================
*/
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { generatedPath, intermediateImagePath } from "../../lib/generatedRoot.mjs";
import { mapWithConcurrency } from "../shared/asyncUtils.mjs";
import { runPython } from "../shared/pythonRun.mjs";

// The stamp a successful full pass leaves (codeStamp.mjs).
export const IMAGE_PASS_STAMP = "image-pass";
// The data roots a full pass reads and writes, by fingerprint label.
const PASS_ROOTS = [ "extracted", "rebuild-assets" ];
// A root the fingerprint does not name keys as this, never as another's hash.
const ABSENT_ROOT = "absent";
// Asks the converter for the toolchain string its own action keys carry.
const TOOLCHAIN_PROBE = "from core import convert_images; print(convert_images.toolchain())";
const KEY_SEPARATOR = "\0";
// The converter's record of every converted image, by output name:
// [size, mtime in nanoseconds, sha256] (convert_images.py fill_output_digests).
const OUTPUT_RECORD_NAME = "image-output-digests.json";
const OUTPUT_RECORD_FORMAT = "sro-image-output-digests";
// Stats in flight while the converted images are checked.
const STAT_CONCURRENCY = 64;

/*
================
converterToolchain

The converter's toolchain() string: one short Python start, no discovery.
================
*/
export async function converterToolchain() {
	const probe = await runPython( [ "-c", TOOLCHAIN_PROBE ], {
		task: "[image-actions] converter toolchain",
		context: [ "The image pass keys on the Python, Pillow and ffmpeg that write its PNGs." ]
	} );
	return probe.stdout.trim();
}

/*
================
convertedImagesStand

Whether every image the converter recorded is on disk with the size and
time it recorded. No record, an empty one or one of another format
stands for nothing.
================
*/
export async function convertedImagesStand(
	recordPath = generatedPath( "intermediate", OUTPUT_RECORD_NAME ),
	imageRoot = intermediateImagePath()
) {
	const document = await readFile( recordPath, "utf8" ).then( JSON.parse ).catch( () => null );
	if ( document?.format !== OUTPUT_RECORD_FORMAT ) return false;
	const rows = Object.entries( document.entries ?? {} );
	const stand = await mapWithConcurrency(
		rows,
		STAT_CONCURRENCY,
		( [name, recorded] ) => convertedImageStands( path.join( imageRoot, name ), recorded )
	);
	return rows.length > 0 && stand.every( Boolean );
}

/*
================
convertedImageStands

One converted image against [size, mtime in nanoseconds]. The recorded
time is a JSON number, past what a double holds exactly; the file's
time is rounded the same way, so equal times compare equal.
================
*/
async function convertedImageStands( file, [size, mtimeNs] ) {
	const info = await stat( file, { bigint: true } ).catch( () => null );
	return info !== null && Number( info.size ) === size && Number( info.mtimeNs ) === mtimeNs;
}

// The key's sources this module answers for itself (imagePassKey). The
// data roots are the build's to name (convertImagesRunner.mjs
// identifyImageDataRoots): the fingerprint that hashes them reaches
// builders that import the image runner.
export const IMAGE_PASS_SOURCES = Object.freeze( { toolchain: converterToolchain, convertedImagesStand } );

/*
================
imagePassKey

The key of a full image pass as the tree stands now, or null when there
is nothing to key: the converted images do not stand, so nothing says
the last pass's result is still on disk, or nobody named the data roots
(sources.dataRoots absent), so nothing says what the pass read. sources:
the toolchain, the data roots and the converted images' check.
================
*/
export async function imagePassKey( converterHash, sources ) {
	if ( !sources.dataRoots ) return null;
	const [toolchain, roots, stand] = await Promise.all( [
		sources.toolchain(),
		sources.dataRoots(),
		sources.convertedImagesStand()
	] );
	if ( !stand ) return null;
	const parts = [ converterHash, toolchain, ...PASS_ROOTS.map( label => `${label}=${roots[label] ?? ABSENT_ROOT}` ) ];
	return createHash( "sha256" ).update( parts.join( KEY_SEPARATOR ) ).digest( "hex" );
}
