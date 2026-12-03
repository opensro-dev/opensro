/*
===========================================================================

outdoorRegenerationProof.mjs - a kept output is made again only when the code moved

The outdoor builder keeps a region bundle or a shared store on its
record's word that this code would make the same bytes. The record names
a builder hash over a list of functions people maintain
(outdoorRegionLedger.mjs OUTDOOR_BYTE_CODE), so each kept output is also
held to its claim: a sample is generated again and compared
(assertKeptRegionsRegenerate, assertKeptRenderStoreRegenerates,
assertKeptObjectStoreRegenerates).

Those checks ran on every build. They can only ever find one thing, code
outside the seed list that changed a byte, and they looked for it whether
or not any code had changed: a warm outdoor pass that reused everything
went from 1.5 s to 5.9 s (#5184). A proof is the answer kept: under this
program, these kept records were made again and matched. While the
program and the records are the same, the next build takes the proof and
generates nothing. Any change to a file the builder program can run, or
to a kept record, is a different key, and the check runs again.

The program is the code closure of the region builder (codeStamp.mjs
codeHash), which is everything the three generators can reach. Walking
it costs about a second, so its file list is kept with each file's size
and time: while none moved, the hash stands. The stat list belongs to
one checkout; another worktree sharing the generated tree walks once and
takes the list over, and the proofs, keyed by content, stand for both.

The proofs live beside the action store they describe (the records
root), so every worktree sharing the tree shares them and a test's own
records root holds its own.

===========================================================================
*/
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { codeClosure, codeHash } from "../shared/codeStamp.mjs";
import { sha256Hex } from "../shared/hash.mjs";
import { writeStateFile } from "../shared/stateFile.mjs";
import { rebuildRoot } from "./paths.mjs";

const PROOFS_FORMAT = "sro-outdoor-regeneration-proofs";
const PROOFS_VERSION = 1;
const PROOFS_FILE = "regeneration-proofs.json";
// The module whose code closure is the builder program: the region
// builder imports the shared stores and every generator.
const PROGRAM_ENTRY = path.join(
	path.dirname( fileURLToPath( import.meta.url ) ),
	"buildOutdoorWorldRegionResources.mjs"
);
// Between the parts of a key.
const KEY_SEPARATOR = "\0";
// A file that is gone, in the stat list.
const MISSING = "missing";

// The program hash of this process, per records root: the code does not
// change under a running build.
const programs = new Map();
// This process's changes to the proofs, one at a time: the two shared
// stores finish together, and each would write the file the other had
// not read.
let lastChange = Promise.resolve();

/*
================
proofsPath
================
*/
function proofsPath( recordsRoot ) {
	return path.join( recordsRoot, PROOFS_FILE );
}

/*
================
readProofs

The kept proofs, or an empty set when there are none or the file is
another format: a proof only ever saves work, so an unreadable one costs
a check, never a build.
================
*/
async function readProofs( recordsRoot ) {
	const empty = { format: PROOFS_FORMAT, version: PROOFS_VERSION, program: null, proofs: {} };
	const text = await readFile( proofsPath( recordsRoot ), "utf8" ).catch( () => null );
	if ( text === null ) return empty;
	const parsed = parsedProofs( text );
	return parsed?.format === PROOFS_FORMAT && parsed.version === PROOFS_VERSION ? parsed : empty;
}

/*
================
parsedProofs
================
*/
function parsedProofs( text ) {
	try {
		return JSON.parse( text );
	} catch {
		return null;
	}
}

/*
================
changeProofs

Reads the proofs, applies change to them and writes the result, after
every earlier change of this process. A change that returns what it was
given writes nothing.
================
*/
function changeProofs( recordsRoot, change ) {
	const changed = lastChange.then( async () => {
		const proofs = await readProofs( recordsRoot );
		const next = change( proofs );
		if ( next !== proofs ) await writeStateFile( proofsPath( recordsRoot ), `${JSON.stringify( next )}\n` );
	} );
	// A failed write is its caller's to hear of; the next change still runs.
	lastChange = changed.catch( () => {} );
	return changed;
}

/*
================
fileStamp

A file's size and time as the stat list keeps them.
================
*/
async function fileStamp( file ) {
	const stats = await stat( file ).catch( () => null );
	return stats ? `${stats.size}:${stats.mtimeMs}` : MISSING;
}

/*
================
closureStands

Whether every file of a kept program is as it was listed. A new import
can only come from a listed file that changed, so an unchanged list is
an unchanged closure.
================
*/
async function closureStands( program, root ) {
	if ( !program || program.root !== root ) return false;
	const stamps = await Promise.all(
		Object.keys( program.files ).map( ( relative ) => fileStamp( path.join( root, relative ) ) )
	);
	return Object.values( program.files ).every( ( kept, index ) => kept === stamps[index] );
}

/*
================
walkProgram

The program made again from the sources: its hash, and its files with
their stamps. walk is { closure, hash } (codeStamp.mjs; a test's own).
================
*/
async function walkProgram( entry, root, walk ) {
	const hash = await walk.hash( entry, root );
	const files = {};
	for ( const file of await walk.closure( entry, root ) ) {
		files[path.relative( root, file ).split( path.sep ).join( "/" )] = await fileStamp( file );
	}
	return { root, hash, files };
}

/*
================
currentProgram

The builder program's identity for a records root: the kept hash while
its files stand, else walked again and kept. program is { entry, root,
walk }; the defaults are this checkout's builder.
================
*/
export async function currentProgram( recordsRoot, program = {} ) {
	const { entry = PROGRAM_ENTRY, root = rebuildRoot, walk = { closure: codeClosure, hash: codeHash } } = program;
	const proofs = await readProofs( recordsRoot );
	if ( await closureStands( proofs.program, root ) ) return proofs.program.hash;
	const walked = await walkProgram( entry, root, walk );
	await changeProofs( recordsRoot, ( kept ) => ({ ...kept, program: walked }) );
	return walked.hash;
}

/*
================
outdoorProgramHash

currentProgram once a process and records root.
================
*/
export function outdoorProgramHash( recordsRoot ) {
	if ( !programs.has( recordsRoot ) ) programs.set( recordsRoot, currentProgram( recordsRoot ) );
	return programs.get( recordsRoot );
}

/*
================
proofKey

One key over the program and what a kept output's record says of it.
================
*/
export function proofKey( programHash, parts ) {
	return sha256Hex( [ programHash, ...parts ].join( KEY_SEPARATOR ) );
}

/*
================
commitProof

Under this program these records need no check: they were made again
and matched, or this program has just built them.
================
*/
export function commitProof( recordsRoot, kind, key ) {
	return changeProofs(
		recordsRoot,
		( kept ) => kept.proofs[kind] === key ? kept : { ...kept, proofs: { ...kept.proofs, [kind]: key } }
	);
}

/*
================
proveMade

What this program has just built needs no check against itself. made is
{ recordsRoot, kind, parts, programHash }, as holdKeptToItsCode takes
them.
================
*/
export async function proveMade( made ) {
	const programHash = made.programHash ?? (await outdoorProgramHash( made.recordsRoot ));
	await commitProof( made.recordsRoot, made.kind, proofKey( programHash, made.parts ) );
}

/*
================
holdKeptToItsCode

Runs a kept output's regeneration check unless its proof stands, and
keeps the proof of a check that passed. kept is { recordsRoot, kind,
parts, regenerate, programHash }: parts are what the record says of the
output, regenerate throws on a difference, and programHash is a test's
own program. Returns whether the check ran.
================
*/
export async function holdKeptToItsCode( kept ) {
	const { recordsRoot, kind, parts, regenerate } = kept;
	const key = proofKey( kept.programHash ?? (await outdoorProgramHash( recordsRoot )), parts );
	if ( (await readProofs( recordsRoot )).proofs[kind] === key ) return false;
	await regenerate();
	await commitProof( recordsRoot, kind, key );
	return true;
}
