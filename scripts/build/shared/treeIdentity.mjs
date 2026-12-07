/*
===========================================================================

treeIdentity.mjs - what a tree is, without walking it

The resource build's skip and the lane memo's upstream used to stat every
file under every root (186,996 files on the variant tree: 22 s cold, 4.5 s
warm, twice per build, #4337). Each root kind has an owner that already
knows its identity:

- a checkout's files: git. A tracked file is its blob id from the index;
  a file git reports as modified or untracked is hashed by content; a
  tracked file that is gone says so. Ignored files are not sources.
- a produced tree (extracted/): the index the variant build commits
  over its content ledger (variant_settle.py: one digest per folder of
  every file's size and sha256), believed only for a finished build (the
  stamp variant_stamp.py clears before a rebuild starts) whose recorded
  directories all keep their times.
- the public tree: the publication ledger's committed owner records,
  plus the creation identity (birth time, inode) of the public root and
  each top folder, so a wiped and rebuilt folder is not the same folder.

A root none of these can name (not in a git repository, no producer
record) answers null and its caller walks it as before.

===========================================================================
*/
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { stateRootOf } from "../../lib/stateLayout.mjs";
import { noteVariantRead, untracked } from "../graph/reads.mjs";

const run = promisify( execFile );
// The variant build's records in the state beside the tree it describes
// (sro_paths tree_state_root, variant_settle.ledger_path,
// variant_stamp.stamp_path): fixed paths, not layout entries
// (stateLayout.mjs). This module is their one JS owner.
const VARIANT_LEDGER_FOLDER = "variant-content";
const VARIANT_INDEX = "index.json";
const VARIANT_PENDING = "pending.json";
const VARIANT_INDEX_FORMAT = "sro-variant-content-index";
const VARIANT_LEDGER_VERSION = 2;
const VARIANT_STAMP = "variant-stamp.json";
export const VARIANT_STAMP_FORMAT = "sro-variant-stamp";
// Between the variant and the question of a variant record read
// (reads.mjs VARIANT_READ): no Windows or POSIX path a build uses holds it.
export const VARIANT_QUESTION_SEPARATOR = "|";
// The questions a variant record read asks (variantAnswer): one argument
// of the build ("argument:vsro"), or its content generation.
const ARGUMENT_QUESTION = "argument:";
const GENERATION_QUESTION = "generation";
// The content generation of a tree no producer has finished.
export const ABSENT_GENERATION = "absent";
// What a generation was taken from: the producer's content index, or its
// stamp while it has none (contentGeneration).
const INDEX_GENERATION = "index:";
const STAMP_GENERATION = "stamp:";
const GIT_BUFFER_BYTES = 64 * 1024 * 1024;
// The pack tail's outputs below assets/ (publicationLedger PACK_TAIL_*).
const PACK_MANIFEST = "manifest.json";
const PACKS_FOLDER = "packs";

/*
================
sha256Hex
================
*/
function sha256Hex( bytes ) {
	return createHash( "sha256" ).update( bytes ).digest( "hex" );
}

/*
================
gitRepository

The work tree's top directory holding absolutePath (the nearest folder
with a .git entry: a directory in a checkout, a file in a worktree), or
null outside one. Found on disk and cached per folder: a code closure asks
for hundreds of files, and one git process each cost 12 s.
================
*/
const repositoryOf = new Map();
async function gitRepository( absolutePath ) {
	const visited = [];
	let folder = path.dirname( path.resolve( absolutePath ) );
	let top = null;
	for ( ;; ) {
		if ( repositoryOf.has( folder ) ) {
			top = repositoryOf.get( folder );
			break;
		}
		visited.push( folder );
		if ( await stat( path.join( folder, ".git" ) ).then( () => true, () => false ) ) {
			top = folder;
			break;
		}
		const parent = path.dirname( folder );
		if ( parent === folder ) break;
		folder = parent;
	}
	for ( const seen of visited ) repositoryOf.set( seen, top );
	return top;
}

/*
================
gitState

Every tracked path's blob id and every path git reports changed (modified,
added, deleted, untracked) in one repository: two git calls for the whole
work tree, cached per repository for the process (a build asks many times).
================
*/
const gitStates = new Map();
function gitState( top ) {
	if ( !gitStates.has( top ) ) gitStates.set( top, readGitState( top ) );
	return gitStates.get( top );
}

async function readGitState( top ) {
	const options = { cwd: top, maxBuffer: GIT_BUFFER_BYTES };
	const listed = await run( "git", [ "ls-files", "-s", "-z" ], options );
	const blobs = new Map();
	for ( const row of listed.stdout.split( "\0" ) ) {
		if ( !row ) continue;
		// "<mode> <object> <stage>\t<path>"
		const tab = row.indexOf( "\t" );
		blobs.set( row.slice( tab + 1 ), row.slice( 0, tab ).split( " " )[1] );
	}
	// --no-optional-locks: status refreshes the index's stat cache and would
	// take index.lock, racing whatever else runs git in the same tree.
	const status = await run( "git", [
		"--no-optional-locks",
		"status",
		"--porcelain=v1",
		"-z",
		"--untracked-files=all",
		"--no-renames"
	], options );
	const changed = new Set();
	for ( const row of status.stdout.split( "\0" ) ) {
		if ( row.length > 3 ) changed.add( row.slice( 3 ) );
	}
	// Every path either set names, sorted, for a root's prefix range.
	const paths = [ ...new Set( [ ...blobs.keys(), ...changed ] ) ].sort();
	return { blobs, changed, paths };
}

/*
================
pathsUnder

The sorted paths equal to relativeRoot or below it: an exact lookup for a
file, a binary-searched range for a folder (a code closure asks for 300
roots of a 8,585-path index).
================
*/
function pathsUnder( paths, relativeRoot ) {
	const prefix = relativeRoot + "/";
	let low = 0, high = paths.length;
	while ( low < high ) {
		const middle = (low + high) >> 1;
		if ( paths[middle] < relativeRoot ) low = middle + 1;
		else high = middle;
	}
	const found = [];
	for ( let i = low; i < paths.length; i++ ) {
		const file = paths[i];
		if ( file === relativeRoot || file.startsWith( prefix ) ) found.push( file );
		// Sorted: after relativeRoot come names that extend it ("a.txt" before
		// "a/b" sorts by "." < "/"), so stop at the first that does not.
		else if ( !file.startsWith( relativeRoot ) ) break;
	}
	return found;
}

/*
================
forgetGitState

Drops the cached git state: a caller that changed the work tree (a test,
the build's own write of a source) asks again.
================
*/
export function forgetGitState() {
	gitStates.clear();
	repositoryOf.clear();
}

/*
================
gitWorkTreeIdentity

One digest for every source a git work tree holds: each tracked path's
blob id, and the content of each path git reports changed (modified,
untracked, or gone). Ignored files are not sources and do not count. null
outside a work tree.
================
*/
export async function gitWorkTreeIdentity( absolutePath ) {
	const top = await gitRepository( path.join( absolutePath, ".", "-" ) );
	if ( top === null ) return null;
	const { blobs, changed } = await gitState( top );
	const hash = createHash( "sha256" );
	for ( const [file, blob] of [ ...blobs ].sort( ( a, b ) => a[0] < b[0] ? -1 : 1 ) ) {
		if ( !changed.has( file ) ) {
			hash.update( `${file}|${blob}
` );
		}
	}
	for ( const file of [ ...changed ].sort() ) {
		const bytes = await readFile( path.join( top, file ) ).catch( () => null );
		hash.update( `${file}|${bytes === null ? "<absent-or-folder>" : sha256Hex( bytes )}
` );
	}
	return hash.digest( "hex" );
}

/*
================
gitRootLines

A source root's fingerprint lines from git, named as the walk names them
("<label>" for a file root, "<label>/<relative>" below a directory root):
"|git|<blob>" for a clean tracked file, "|dirty|<sha256>" for one git
reports changed, "|<absent>" for a changed path that is gone. null when
the root is not inside a git work tree (the caller walks it).
================
*/
export async function gitRootLines( root ) {
	const top = await gitRepository( root.absolutePath );
	if ( top === null ) return null;
	const { blobs, changed, paths } = await gitState( top );
	const relativeRoot = path.relative( top, root.absolutePath ).split( path.sep ).join( "/" );
	if ( relativeRoot.startsWith( ".." ) ) return null;
	const lines = [];
	const name = ( file ) =>
		file === relativeRoot ? root.label : `${root.label}/${file.slice( relativeRoot.length + 1 )}`;
	for ( const file of pathsUnder( paths, relativeRoot ) ) {
		if ( !changed.has( file ) && !changed.has( file + "/" ) ) {
			lines.push( `${name( file )}|git|${blobs.get( file )}` );
			continue;
		}
		const absolute = path.join( top, file );
		const fileStat = await stat( absolute ).catch( () => null );
		if ( fileStat === null ) lines.push( `${name( file )}|<absent>` );
		else if ( fileStat.isDirectory() ) {
			// An untracked folder: git names the folder; its files are named.
			for ( const entry of await readdir( absolute, { recursive: true, withFileTypes: true } ) ) {
				if ( !entry.isFile() ) continue;
				const inner = path.join( entry.parentPath, entry.name );
				const relative = path.relative( top, inner ).split( path.sep ).join( "/" );
				lines.push( `${name( relative )}|dirty|${sha256Hex( await readFile( inner ) )}` );
			}
		} else lines.push( `${name( file )}|dirty|${sha256Hex( await readFile( absolute ) )}` );
	}
	if ( lines.length === 0 ) lines.push( `${root.label}|<absent>` );
	return lines;
}

/*
================
variantStampPath

Where the variant build at variant keeps its stamp (variant_stamp.py
stamp_path): the one place a JS reader names it.
================
*/
export function variantStampPath( variant ) {
	return path.join( stateRootOf( variant ), VARIANT_STAMP );
}

/*
================
readVariantStamp

The stamp of the variant build at variant, or null when it has none.
Read untracked: the stamp holds the variant code digest and every
setting's answer, and a step that keyed on the whole file reran for
every one of them (the world lane, every release). A reader notes what it
depends on instead (stampedArgument, variantContentGeneration). Something
else at the stamp's path, or an unreadable stamp, throws: guessing would
bring a quiet skip back.
================
*/
export function readVariantStamp( variant ) {
	return untracked( () => {
		const file = variantStampPath( variant );
		let text;
		try {
			text = readFileSync( file, "utf8" );
		} catch ( error ) {
			if ( error?.code === "ENOENT" ) return null;
			throw error;
		}
		const stamp = JSON.parse( text );
		if ( stamp?.format !== VARIANT_STAMP_FORMAT ) throw Error( `${file} is not a variant stamp` );
		return stamp;
	} );
}

/*
================
stampArgumentValue

One argument the variant build was run with (variant_stamp.py
inputs.arguments), trimmed; "" when there is no stamp or it names none.
================
*/
function stampArgumentValue( variant, name ) {
	const value = readVariantStamp( variant )?.inputs?.arguments?.[name];
	return typeof value === "string" ? value.trim() : "";
}

/*
================
variantAnswer

What the variant build at variant answers to one question: an argument
it ran with ("argument:vsro"), or its content generation. Untracked and
noting nothing: the reads that depend on it note the question
(noteVariant), and readDigests.mjs digests the answer, never the files.
================
*/
export function variantAnswer( variant, question ) {
	if ( question === GENERATION_QUESTION ) return untracked( () => contentGeneration( variant ) );
	if ( question.startsWith( ARGUMENT_QUESTION ) ) {
		return stampArgumentValue( variant, question.slice( ARGUMENT_QUESTION.length ) );
	}
	throw Error( `no variant record answers ${question}` );
}

/*
================
noteVariant

variantAnswer, as a read of every enclosing scope keyed by the answer.
================
*/
function noteVariant( variant, question ) {
	const answer = variantAnswer( variant, question );
	noteVariantRead( `${path.resolve( variant )}${VARIANT_QUESTION_SEPARATOR}${question}` );
	return answer;
}

/*
================
stampedArgument

One argument of the variant build, keyed by its value: a step that took
the later client from the stamp reruns when the stamp names another,
though neither tree moved, and never for the rest of the stamp.
================
*/
export function stampedArgument( variant, name ) {
	return noteVariant( variant, ARGUMENT_QUESTION + name );
}

/*
================
variantContentGeneration

What the variant build at variant last laid (contentGeneration), keyed
by that answer: a settle that only moved directory times, or a variant
code move that laid the same bytes, keeps it.
================
*/
export function variantContentGeneration( variant ) {
	return noteVariant( variant, GENERATION_QUESTION );
}

/*
================
contentGeneration

The content digest the producer's committed index carries (its "root":
variant_settle.py root_digest over each folder's file count and content
digest, no times), so it moves with what the tree holds and not with the
producer's code, its settings or a directory's time. A commit the
producer did not finish (its pending marker), or an index without a
root, falls back to the stamp's digest, and no stamp is
ABSENT_GENERATION. The kinds carry a prefix, so the first finished index
after a fallback moves the generation once instead of latching.
================
*/
function contentGeneration( variant ) {
	const ledger = path.join( stateRootOf( variant ), VARIANT_LEDGER_FOLDER );
	const root = indexRoot( path.join( ledger, VARIANT_INDEX ) );
	if ( root && !existsSync( path.join( ledger, VARIANT_PENDING ) ) ) return INDEX_GENERATION + root;
	const stamp = readOrNull( variantStampPath( variant ) );
	return stamp === null ? ABSENT_GENERATION : STAMP_GENERATION + sha256Hex( stamp );
}

/*
================
indexRoot

The content root of a committed index of this module's format, or ""
for none, another format or an unreadable one.
================
*/
function indexRoot( file ) {
	const bytes = readOrNull( file );
	if ( bytes === null ) return "";
	let document;
	try {
		document = JSON.parse( bytes.toString( "utf8" ) );
	} catch {
		return "";
	}
	if ( document?.format !== VARIANT_INDEX_FORMAT || document.version !== VARIANT_LEDGER_VERSION ) return "";
	const root = document.index?.root;
	return typeof root === "string" ? root : "";
}

/*
================
readOrNull

A file's bytes, or null when it is absent.
================
*/
function readOrNull( file ) {
	try {
		return readFileSync( file );
	} catch ( error ) {
		if ( error?.code === "ENOENT" ) return null;
		throw error;
	}
}

/*
================
producedTreeLines

A produced tree's lines from the index its producer committed
(variant_settle.py): one "<label>/<folder>|<files>|<content digest>" per
folder GROUP_DEPTH levels down, the digests the producer computed from
its content ledger (no mtimes, no stamp: the stamp says the build
finished, not what it holds). The tree's own state is checked before the
index is believed: every recorded directory must keep its time and the
root its top-level names, so a file added, removed or renamed since is
never covered by the record. The folders the asset build adds beside the
producer's content (the index's "excluded") are walked: they are small
and the producer does not own them.

null when there is no finished build (no stamp, or a foreign one), no
index, an index of another format, a commit the producer did not finish
(its pending marker), or a moved directory: the caller
walks the tree. An in-place edit that keeps every directory's time is
what the full verification finds (variant_settle.ledger_difference,
SRO_VERIFY_VARIANT_TREE=1).
================
*/
export async function producedTreeLines( root ) {
	const variant = path.dirname( root.absolutePath );
	const state = stateRootOf( variant );
	let index;
	try {
		if ( readVariantStamp( variant ) === null ) return null;
		const document = JSON.parse(
			await readFile( path.join( state, VARIANT_LEDGER_FOLDER, VARIANT_INDEX ), "utf8" )
		);
		if ( document?.format !== VARIANT_INDEX_FORMAT || document.version !== VARIANT_LEDGER_VERSION ) return null;
		index = document.index;
	} catch {
		return null;
	}
	// A commit the producer did not finish: its shards may be ahead of the
	// index, so the index does not describe the tree.
	const pending = path.join( state, VARIANT_LEDGER_FOLDER, VARIANT_PENDING );
	if ( await stat( pending ).then( () => true, () => false ) ) return null;
	const groups = Object.entries( index?.groups ?? {} );
	const directories = Object.entries( index?.directories ?? {} );
	const excluded = new Set( index?.excluded ?? [] );
	if ( groups.length === 0 || !Array.isArray( index.top ) ) return null;
	const top = (await readdir( root.absolutePath ).catch( () => null ))?.filter( name => !excluded.has( name ) );
	if (
		top === undefined ||
		top.sort( compareNames ).join( "\0" ) !== [ ...index.top ].sort( compareNames ).join( "\0" )
	) {
		return null;
	}
	const moved = await Promise.all( directories.map( async ( [relative, mtime] ) => {
		const folderStat = await stat( path.join( root.absolutePath, relative ), { bigint: true } ).catch( () => null );
		// The producer writes the time as text: JSON numbers stop at 2**53.
		return folderStat === null || String( folderStat.mtimeNs ) !== mtime;
	} ) );
	if ( moved.some( Boolean ) ) return null;
	const lines = groups.map( ( [group, [files, digest]] ) => `${root.label}/${group}|${files}|${digest}` );
	for ( const name of [ ...excluded ].sort( compareNames ) ) {
		lines.push( ...(await statLines( path.join( root.absolutePath, name ), `${root.label}/${name}` )) );
	}
	return lines;
}

/*
================
compareNames

Code-point order, as Python's sorted() gives the index's names.
================
*/
function compareNames( a, b ) {
	return a < b ? -1 : a > b ? 1 : 0;
}

/*
================
statLines

"<label>/<relative>|<size>|<mtime>" for every file below a small folder
the record does not own, or "<label>|<absent>".
================
*/
async function statLines( folder, label ) {
	const entries = await readdir( folder, { recursive: true, withFileTypes: true } ).catch( () => null );
	if ( entries === null ) return [ `${label}|<absent>` ];
	const lines = [];
	for ( const entry of entries ) {
		if ( !entry.isFile() ) continue;
		const absolute = path.join( entry.parentPath, entry.name );
		const fileStat = await stat( absolute, { bigint: true } );
		const relative = path.relative( folder, absolute ).split( path.sep ).join( "/" );
		lines.push( `${label}/${relative}|${fileStat.size}|${fileStat.mtimeNs}` );
	}
	return lines.sort( compareNames );
}

/*
================
publishedTreeLines

The public tree's identity without walking its files:

- every entry of the publication ledger folder by its bytes: each owner's
  committed record (with every claimed file's sha256 and size) and any
  owner's .dirty marker, so an unfinished publication is never a match;
- the web manifest's bytes (the pack tail's index of every shipped file);
- each pack's name, size and mtime (220 content-named files);
- the birth time and inode of the public root and each folder directly
  below assets/, so a wiped and rebuilt folder is not the same folder.

Loose files are written only through ledger claims under the generated-
assets lock. An outside edit that keeps a file's size and time is what
the explicit check finds (publicationLedger verifyRecordedDigests).
================
*/
export async function publishedTreeLines( root, { ledgerRoot, assetsRoot } ) {
	const lines = [];
	const ledgerEntries = await readdir( ledgerRoot ).catch( () => [] );
	for ( const name of ledgerEntries.sort() ) {
		const bytes = await readFile( path.join( ledgerRoot, name ) ).catch( () => null );
		lines.push( `${root.label}|ledger/${name}|${bytes === null ? "<unreadable>" : sha256Hex( bytes )}` );
	}
	if ( ledgerEntries.length === 0 ) lines.push( `${root.label}|ledger|<absent>` );
	const manifest = await readFile( path.join( assetsRoot, PACK_MANIFEST ) ).catch( () => null );
	lines.push( `${root.label}|manifest|${manifest === null ? "<absent>" : sha256Hex( manifest )}` );
	const packsRoot = path.join( assetsRoot, PACKS_FOLDER );
	for ( const name of (await readdir( packsRoot ).catch( () => [] )).sort() ) {
		const packStat = await stat( path.join( packsRoot, name ), { bigint: true } ).catch( () => null );
		lines.push(
			packStat === null ?
				`${root.label}|pack/${name}|<absent>` :
				`${root.label}|pack/${name}|${packStat.size}|${packStat.mtimeNs}`
		);
	}
	const folder = async ( label, absolute ) => {
		const folderStat = await stat( absolute, { bigint: true } ).catch( () => null );
		lines.push(
			folderStat === null ?
				`${label}|<absent>` :
				`${label}|folder|${folderStat.birthtimeNs}|${folderStat.ino}`
		);
	};
	await folder( root.label, root.absolutePath );
	await folder( `${root.label}/assets`, assetsRoot );
	// An absent assets folder lists nothing.
	/** @type {import("node:fs").Dirent[]} */
	const entries = await readdir( assetsRoot, { withFileTypes: true } ).catch( () => [] );
	for ( const entry of entries.filter( e => e.isDirectory() ).sort( ( a, b ) => a.name < b.name ? -1 : 1 ) ) {
		await folder( `${root.label}/assets/${entry.name}`, path.join( assetsRoot, entry.name ) );
	}
	return lines;
}
