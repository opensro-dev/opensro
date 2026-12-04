/*
===========================================================================

publicationAudit.mjs - the public tree and the pack index read against the ledger

publicationLedger.mjs records which build owner produced each public
asset. This module reads those committed records against what is there:
the pack tail soft-archives every swept file no owner claimed before
packing (auditClaims), the ledger report says what an index holds that
no owner claims (indexClaimReport), and the release packager refuses an
index with unclaimed assets, or with claimed assets missing from it
(verifyIndexClaims). The audit also refuses the other direction: a
claimed file that is not on disk (a damaged copy of the tree renamed
it), and an unclaimed name that is neither ASCII nor Hangul (the damaged
spelling itself), so a published manifest can never lose a claimed path
silently.

Split from publicationLedger.mjs on that boundary: the ledger writes
claims while a build runs; nothing here writes a claim.

===========================================================================
*/
import { stat } from "node:fs/promises";
import path from "node:path";
import { listFiles } from "../../lib/fsUtils.mjs";
import { CLIENT_PUBLIC_ROOT, generatedPath } from "../../lib/generatedRoot.mjs";
import { archiveGeneratedArtifact } from "../artifacts/generatedArtifactArchive.mjs";
import { indexedPaths, resolveIndexRows } from "../assetPackAliases.mjs";
import { containedPublicFile } from "./assetPaths.mjs";
import { publishBytesAtomically } from "./atomicPublish.mjs";
import {
	currentOwnerClaims,
	expectedOwners,
	isClaimed,
	ledgerRoot,
	ownedByPackTail,
	PRECOMPRESSED,
	RECORD_SUFFIX,
	referencedFiles,
	toPublicPath
} from "./publicationLedger.mjs";
import { compareText } from "./textOrder.mjs";

// How many paths an error names before it stops: a refused audit, and a
// line of the ledger report.
const AUDIT_NAMED = 8;
const REPORT_NAMED = 5;
// A folder in the unclaimed totals: the leading "" of a public path and
// its first four segments.
const FOLDER_SEGMENTS = 5;
// The one loose family: the .ttf files under /assets/fonts/ ship loose
// beside the packs (shared/fontResources.mjs copies them into the
// tree and no pack group sweeps them). The font atlases in the same
// folder (native-ui-font-atlas.json/.png) are pack members like
// anything else, so the exemption is the .ttf files, not the folder:
// on the 2026-11-10 tree they were the only claimed paths absent from
// the pack index (3 of 42,358 claims). A claimed file anywhere else
// belongs in the index.
const LOOSE_FILE = /^\/assets\/fonts\/[^/]+\.ttf$/i;
// A damaged spelling: a character that is neither ASCII nor Hangul. The
// game names its files in Korean, and the 2026-11-10 copy damage read
// those Hangul names through the wrong code page (U+221E U+00F1 U+00E6
// for a rock texture). A Hangul name is the source's own spelling: the
// BC7 variant set (#5425) mirrors it, and a stale one left when that set
// was turned off (#5460) is an unclaimed file to archive, not damage.
const DAMAGED_NAME = /[^\x00-\x7F\u1100-\u11FF\u3130-\u318F\uAC00-\uD7AF]/;

/*
================
ledgerStatus

Splits the records into the claims of known owners, the files their
manifests name that no owner claimed, the expected owners with no record,
and records of owners that no longer exist (a renamed or removed family),
which claim nothing.
================
*/
async function ledgerStatus() {
	const { owners, known, spellings } = await currentOwnerClaims();
	const expected = expectedOwners();
	return {
		owners,
		claimed: new Set( spellings.keys() ),
		spellings,
		referenced: await referencedFiles( spellings ),
		missingOwners: expected.filter( owner => !owners.has( owner ) ),
		retiredOwners: [ ...owners.keys() ].filter( owner => !known.has( owner ) )
	};
}

/*
================
classify

Sorts public files against the ledger: claimed files are this pipeline's
output; local-only files are named by a claimed manifest yet produced by
no current step (they exist only because of an earlier run on this
machine); everything else is unclaimed garbage.
================
*/
function classify( rows, status ) {
	const localOnly = [], unclaimed = [];
	for ( const row of rows ) {
		if ( isClaimed( row.path, status.claimed ) ) continue;
		(isClaimed( row.path, status.referenced ) ? localOnly : unclaimed).push( row );
	}
	return { localOnly, unclaimed };
}

/*
================
auditClaims

Compares the pack groups' files with the ledger. With every expected owner
recorded:
- a file a claimed manifest names but no current step produced fails the
  build: a fresh clone would not have it, so the release would break for
  everyone but this machine;
- a file an owner claims but that is not on disk fails the build, naming
  it: the manifest would lose a claimed path without a word (2026-11-10,
  three Korean-named textures a damaged tree copy had renamed);
- a file whose name is not ASCII and that no owner claims fails the
  build too: that is the damaged spelling itself, and soft-archiving it
  would bury the evidence;
- every other file no owner claimed is soft-archived (moved through
  archiveGeneratedArtifact, never deleted) and dropped from its group, and
  records of retired owners are archived too.
With an owner missing nothing moves and nothing fails: the files of a
family that never ran cannot be told from garbage. Writes the report to
generatedPath( "unclaimed-assets.json" ) and returns it with the groups to
pack. options.archiveRoot overrides the archive location (tests).
================
*/
/** @param {{ publicRoot?: string, archiveRoot?: string }} [options] */
export async function auditClaims( groups, options = {} ) {
	const { publicRoot = CLIENT_PUBLIC_ROOT, archiveRoot } = options;
	const status = await ledgerStatus();
	const rows = await unclaimedMembers( groups, status.claimed, publicRoot );
	const { localOnly, unclaimed } = classify( rows, status );
	// The disk itself, not the sweep: a claimed file the sweep never saw
	// (the tree under it was renamed) and an unswept stranger both live
	// here, and only the walk tells them from output.
	const onDisk = new Map();
	for ( const absolutePath of await listFiles( path.join( publicRoot, "assets" ), { missing: "empty" } ) ) {
		const publicPath = toPublicPath( absolutePath );
		if ( publicPath ) onDisk.set( publicPath.toLowerCase(), publicPath );
	}
	const onDiskPaths = new Set( onDisk.keys() );
	const missingClaimed = [];
	for ( const [key, spelling] of status.spellings ) {
		if ( isClaimed( spelling, onDiskPaths ) ) continue;
		missingClaimed.push( {
			path: spelling,
			owners: [ ...status.owners ].filter( ( [, files] ) => files.has( key ) ).map( ( [owner] ) => owner )
		} );
	}
	missingClaimed.sort( ( left, right ) => compareText( left.path, right.path ) );
	const suspectNames = [ ...onDisk.values() ]
		.filter( publicPath => DAMAGED_NAME.test( publicPath ) && !isClaimed( publicPath, status.claimed ) )
		.sort()
		.map( publicPath => ({ path: publicPath }) );
	const complete = status.missingOwners.length === 0;
	const report = {
		complete,
		archived: complete && localOnly.length === 0 && missingClaimed.length === 0 && suspectNames.length === 0,
		missingOwners: status.missingOwners,
		retiredOwners: status.retiredOwners,
		owners: [ ...status.owners ].map( ( [owner, files] ) => ({ owner, files: files.size }) ),
		localOnly,
		missingClaimed,
		suspectNames,
		files: unclaimed.length,
		bytes: unclaimed.reduce( ( sum, row ) => sum + row.bytes, 0 ),
		folders: folderTotals( unclaimed ),
		unclaimed
	};
	const reportBytes = Buffer.from( JSON.stringify( report, null, "\t" ) );
	await publishBytesAtomically( generatedPath( "unclaimed-assets.json" ), reportBytes, { claim: false } );
	if ( complete && missingClaimed.length > 0 ) {
		throw new Error(
			`${missingClaimed.length} file(s) are claimed by a build owner but are not on disk under the public tree, ` +
				"so the packs would publish without them (restore the files, or re-run the owner so its record " +
				`matches the tree; .generated/unclaimed-assets.json lists them): ` +
				missingClaimed.slice( 0, AUDIT_NAMED ).map( row => row.path ).join( ", " )
		);
	}
	if ( complete && suspectNames.length > 0 ) {
		throw new Error(
			`${suspectNames.length} file(s) under the public tree have damaged non-ASCII names no build owner claims; ` +
				"a name like that is a damaged (mojibake) copy of a claimed name, not output of this pipeline " +
				"(restore the claimed name or remove the file by hand; nothing was archived): " +
				suspectNames.slice( 0, AUDIT_NAMED ).map( row => row.path ).join( ", " )
		);
	}
	if ( complete && localOnly.length > 0 ) {
		throw new Error(
			`${localOnly.length} file(s) are named by a manifest but no current build step produced them, ` +
				"so a fresh clone would not have them (write them through shared/publicWrite.mjs or claim the " +
				`step's kept output; .generated/unclaimed-assets.json lists them): ` +
				localOnly.slice( 0, AUDIT_NAMED ).map( row => row.path ).join( ", " )
		);
	}
	if ( report.archived ) {
		for ( const row of unclaimed ) await archiveUnclaimedFamily( row, status.claimed, { publicRoot, archiveRoot } );
		for ( const owner of status.retiredOwners ) {
			await archiveGeneratedArtifact( path.join( ledgerRoot(), `${owner}${RECORD_SUFFIX}` ), {
				scopeRoot: ledgerRoot(),
				archiveRoot,
				reason: "retired-publication-owner"
			} );
		}
	}
	const archived = new Set( report.archived ? unclaimed.map( row => row.path ) : [] );
	return {
		...report,
		groups: groups.map( group => ({ ...group, files: group.files.filter( file => !archived.has( file ) ) }) )
	};
}

/*
================
unclaimedMembers

The group members no owner claims, as audit rows ({ path, group, bytes }).
================
*/
async function unclaimedMembers( groups, claimed, publicRoot ) {
	const members = groups.flatMap( group => group.files.map( file => ({ path: file, group: group.name }) ) );
	const rows = [];
	for ( const member of members ) {
		if ( isClaimed( member.path, claimed ) ) continue;
		rows.push( { ...member, bytes: (await stat( containedPublicFile( publicRoot, member.path ) )).size } );
	}
	return rows;
}

/*
================
archiveUnclaimedFamily

Soft-archives one unclaimed file with its compressed family: a stale base
left behind would have its packed .gz regenerated by the next build's JSON
compressor. A member another owner claims stays.
================
*/
async function archiveUnclaimedFamily( row, claimed, { publicRoot, archiveRoot } ) {
	for ( const member of compressedFamily( row.path ) ) {
		if ( member !== row.path && isClaimed( member, claimed ) ) continue;
		await archiveGeneratedArtifact( containedPublicFile( publicRoot, member ), {
			scopeRoot: publicRoot,
			archiveRoot,
			reason: "unclaimed-public-asset"
		} );
	}
}

/*
================
indexClaimReport

Read-only: the published pack index's assets no build owner claims (split
into local-only files a manifest names and unclaimed garbage), with totals
per folder, the expected owners that have no record, and the claimed
assets the index is missing (the pack tail's own files and the loose
font family are not pack members and never count). Nothing moves;
`pnpm assets ledger` prints it and the release packager refuses on
anything but an empty report (verifyIndexClaims).
================
*/
export async function indexClaimReport( index ) {
	const status = await ledgerStatus();
	// Every served path claims as itself: an alias (assetPackAliases.mjs)
	// is published by its group as surely as a member, at its member's size.
	const rows = resolveIndexRows( index );
	const served = indexedPaths( index ).map( publicPath => {
		const row = rows.get( publicPath.toLowerCase() );
		return { path: publicPath, group: row.group, bytes: row.length };
	} );
	const { localOnly, unclaimed } = classify( served, status );
	const indexPaths = new Set( served.map( row => row.path.toLowerCase() ) );
	const missingClaimed = [];
	for ( const [key, spelling] of status.spellings ) {
		if ( ownedByPackTail( key ) ) continue;
		if ( LOOSE_FILE.test( key ) ) continue;
		if ( isClaimed( spelling, indexPaths ) ) continue;
		missingClaimed.push( spelling );
	}
	missingClaimed.sort( ( left, right ) => compareText( left, right ) );
	return {
		missingOwners: status.missingOwners,
		retiredOwners: status.retiredOwners,
		owners: [ ...status.owners ].map( ( [owner, files] ) => ({ owner, files: files.size }) ),
		localOnly,
		missingClaimed,
		files: unclaimed.length,
		bytes: unclaimed.reduce( ( sum, row ) => sum + row.bytes, 0 ),
		folders: folderTotals( unclaimed ),
		unclaimed
	};
}

/*
================
verifyIndexClaims

The release gate: every expected owner has a record, every asset of a
published pack index is claimed, and every claimed pack-bound asset is
in the index. Returns the problems; empty means the tree holds only
what the current pipeline produces. The last clause is the 2026-11-10
direction: an index that quietly lost claimed paths passes the first
two and ships a thinner world, so the packager refuses it too.
================
*/
export async function verifyIndexClaims( index ) {
	const report = await indexClaimReport( index );
	const problems = report.missingOwners.map( owner => `no publication record for ${owner}` );
	if ( report.localOnly.length > 0 ) {
		problems.push(
			`${report.localOnly.length} packed asset(s) named by a manifest but produced by no current build step, e.g. ` +
				report.localOnly.slice( 0, REPORT_NAMED ).map( row => row.path ).join( ", " )
		);
	}
	if ( report.files > 0 ) {
		problems.push(
			`${report.files} packed asset(s) claimed by no build owner, e.g. ` +
				report.unclaimed.slice( 0, REPORT_NAMED ).map( row => row.path ).join( ", " )
		);
	}
	if ( report.missingClaimed.length > 0 ) {
		problems.push(
			`${report.missingClaimed.length} asset(s) claimed by a build owner but missing from the pack index, e.g. ` +
				report.missingClaimed.slice( 0, REPORT_NAMED ).join( ", " )
		);
	}
	return problems;
}

/*
================
compressedFamily

A public path with its base and every precompressed sidecar of that base
(x.json, x.json.gz, x.json.br, x.json.zst); a path with no sidecar suffix
is its own base. archiveGeneratedArtifact skips members that do not exist.
================
*/
function compressedFamily( publicPath ) {
	const base = publicPath.replace( PRECOMPRESSED, "" );
	return [ base, ...[ ".gz", ".br", ".zst" ].map( suffix => base + suffix ) ];
}

/*
================
folderTotals

Unclaimed rows summed per folder (the first four path segments), largest first.
================
*/
function folderTotals( rows ) {
	const folders = new Map();
	for ( const row of rows ) {
		const folder = row.path.split( "/" ).slice( 0, FOLDER_SEGMENTS ).join( "/" );
		const total = folders.get( folder ) ?? { folder, files: 0, bytes: 0 };
		total.files++;
		total.bytes += row.bytes;
		folders.set( folder, total );
	}
	return [ ...folders.values() ].sort( ( left, right ) => right.bytes - left.bytes );
}
