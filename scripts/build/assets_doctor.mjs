/*
===========================================================================

assets_doctor.mjs - check that this machine can build the game assets

`pnpm assets doctor` reads, never writes. It reports every input the asset
pipeline needs together, each with the next action, and exits non-zero when
any required one is missing:

	the game root and its client files (SRO_GAME_ROOT or the checkout parent)
	the prepared extraction, and whether it still matches the archives
	Python and the build's modules, ffmpeg, and the Windows-only runtimes
	the optional later clients, and what a build without each leaves out

A v1.150 client alone builds the native game. The later clients add the
later content (#4466); each is named by its variable, and an unset one is
a warning, never a failure, because every later layer skips without it.

===========================================================================
*/
import { existsSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { extractedRoot, gameArchiveRoot, gameRoot, gameRootSource, rebuildRoot } from "./world/paths.mjs";
import {
	CLIENT_ARCHIVES,
	clientIdentity,
	missingClientInputs,
	PYTHON_BUILD_MODULES,
	PYTHON_INSTALL_HINT,
	readClientPins
} from "./shared/clientInputs.mjs";
import { sha256File } from "./shared/hash.mjs";
import { PORTABLE_OPT_IN, portableAllowed } from "./shared/nativeMipGenerator.mjs";
import { resolveVsroRoot } from "./shared/laterClientRoot.mjs";
import { runPython } from "./shared/pythonRun.mjs";
import { setting } from "../lib/buildSettings.mjs";

const D3DX_RUNTIME = "d3dx9_39.dll";

// The optional later sources: the variable naming each, the archive its
// folder must hold, the pin file the build checks it against, and what a
// build without it leaves out. SRO_VSRO_ROOT also falls back to the root
// the game tree's variant stamp names (laterClientRoot.mjs).
const LATER_SOURCES = [
	{
		env: "SRO_VSRO_ROOT",
		archive: "Media.pk2",
		pin: "scripts/data/vsro_archive_pins.json",
		without: "no Alexandria, later dungeon maps, tomb minimap or world-map buttons"
	},
	{
		env: "SRO_V1696_ROOT",
		archive: "Media.pk2",
		pin: "scripts/data/v1696_archive_pins.json",
		without: "no v1.696 worlds, Rigid scrolls, later mall goods, map and macro guides or the v1.696 interface data"
	},
	{
		env: "SRO_AVATARS_ZIP",
		archive: "",
		pin: "scripts/data/avatars_archive_pins.json",
		without: "no later mall avatars"
	}
];

// The retired extraction's record and the folders of copies it made
// (prepare_client_resources.py, removed with #5300).
const LEFTOVER_EXTRACTION_RECORD = ".opensro-preparation.json";
const LEFTOVER_EXTRACTION_FOLDERS = [ "Media_extracted", "Data_extracted", "Map_extracted", "Particles_extracted" ];

/*
================
checkLeftoverExtraction

A game root extracted before the build read the archives in place still
holds the extraction's record and its 2 GB of copies under extracted/.
The build lays extracted/ over the archives, so the copies would read as
overlay content: they are moved aside by hand (soft-delete into temp/).
================
*/
function checkLeftoverExtraction( report ) {
	const record = path.join( extractedRoot, LEFTOVER_EXTRACTION_RECORD );
	if ( !existsSync( record ) ) {
		report.pass( "extraction", "none left over; the build reads the archives in place" );
		return;
	}
	report.fail(
		"extraction",
		`${record} is left over from the retired extraction: move it and the ` +
			`${LEFTOVER_EXTRACTION_FOLDERS.join( ", " )} copies it made aside into temp/`
	);
}

/*
================
checkClientIdentity

Name each client file's known identity (scripts/data/v1150_client_pins.json):
retail, a recorded local variant, or unknown (a warning). Each archive
is hashed where the build reads it, and the executable in the game root.
================
*/
async function checkClientIdentity( report ) {
	const files = readClientPins();
	const hashes = {};
	for ( const archive of CLIENT_ARCHIVES ) {
		const file = path.join( gameArchiveRoot, archive );
		if ( existsSync( file ) ) hashes[archive] = await sha256File( file );
	}
	const client = path.join( gameRoot, "SRO_Client.exe" );
	if ( existsSync( client ) ) hashes["SRO_Client.exe"] = await sha256File( client );
	for ( const [name, sha256] of Object.entries( hashes ) ) {
		const identity = clientIdentity( files, name, sha256 );
		if ( identity.kind === "unknown" ) report.warn( `identity ${name}`, identity.detail );
		else report.pass( `identity ${name}`, identity.detail );
	}
}

/*
================
checkPython
================
*/
async function checkPython( report ) {
	const probe = "import importlib.util, json, sys; print(json.dumps({'version': sys.version.split()[0], 'missing': " +
		`[m for m in ${JSON.stringify( PYTHON_BUILD_MODULES.map( row => row.module ) )} ` +
		"if importlib.util.find_spec(m) is None]}))";
	try {
		const result = await runPython( [ "-c", probe ], { task: "[doctor] Python probe" } );
		const { version, missing } = JSON.parse( result.stdout );
		if ( missing.length ) {
			const packages = PYTHON_BUILD_MODULES.filter( row => missing.includes( row.module ) ).map( row => row.pip );
			report.fail( "Python modules", `missing ${packages.join( ", " )}; ${PYTHON_INSTALL_HINT}` );
		} else report.pass( "Python modules", `${result.command} ${version}` );
	} catch ( error ) {
		report.fail( "Python", `no usable Python 3 interpreter (${String( error ).split( "\n" )[0]})` );
	}
}

/*
================
checkTools
================
*/
function checkTools( report ) {
	const ffmpeg = spawnSync( "ffmpeg", [ "-hide_banner", "-version" ], { encoding: "utf8" } );
	if ( ffmpeg.status === 0 ) report.pass( "ffmpeg", ffmpeg.stdout.split( "\n" )[0] );
	else report.fail( "ffmpeg", "not on PATH; `assets prepare` converts the music with it" );
	if ( process.platform !== "win32" ) {
		// Portable paths: native_texture_mips.py (no D3DX) and the FreeType font atlas.
		report.warn(
			"platform",
			`${process.platform}: portable mip and font generators (equivalent output, not Windows byte-identical)`
		);
		return;
	}
	const runtime = path.join( process.env.WINDIR ?? "C:\\Windows", "SysWOW64", D3DX_RUNTIME );
	if ( existsSync( runtime ) ) report.pass( "DirectX runtime", runtime );
	else if ( portableAllowed() ) {
		// The build accepts this host: the portable mips are equivalent, not
		// byte-identical, so a release build still needs the runtime.
		report.warn(
			"DirectX runtime",
			`${D3DX_RUNTIME} is missing; ${PORTABLE_OPT_IN}=1 builds portable mips (not byte-identical)`
		);
	} else {
		report.fail(
			"DirectX runtime",
			`${D3DX_RUNTIME} is missing; install the DirectX End-User Runtime, or set ${PORTABLE_OPT_IN}=1 for a local build`
		);
	}
}

/*
================
checkLaterSources

Each optional later source: ok when it is named and holds its archive,
FAIL when it is named but holds none (that tree was meant to carry the
later content, and the build would fail in its step), warn when unset,
saying what the build leaves out. The archives' pins are checked by the
build steps that read them, not here: hashing gigabytes is the build's.
================
*/
function checkLaterSources( report, env = process.env ) {
	for ( const source of LATER_SOURCES ) {
		const named = source.env === "SRO_VSRO_ROOT" ? resolveVsroRoot( env ).root : setting( source.env, env );
		if ( !named ) {
			report.warn( source.env, `not set: ${source.without} (optional; pins in ${source.pin})` );
			continue;
		}
		const file = source.archive ? path.join( named, source.archive ) : named;
		if ( existsSync( file ) ) report.pass( source.env, named );
		else report.fail( source.env, `${file} is missing; point ${source.env} at the pinned source or unset it` );
	}
}

/*
================
createReport
================
*/
function createReport() {
	const rows = [];
	const add = status => ( name, detail ) => rows.push( { status, name, detail } );
	return { rows, pass: add( "ok" ), warn: add( "warn" ), fail: add( "FAIL" ) };
}

/*
================
main
================
*/
async function main() {
	const report = createReport();
	report.pass( "repository", rebuildRoot );
	report.pass( "game root", `${gameRoot} (${gameRootSource})` );
	const missing = missingClientInputs();
	for ( const problem of missing ) report.fail( "build input", problem );
	if ( !missing.length ) report.pass( "build inputs", `archives in ${gameArchiveRoot}, music converted` );
	checkLeftoverExtraction( report );
	await checkClientIdentity( report );
	await checkPython( report );
	checkTools( report );
	checkLaterSources( report );
	for ( const row of report.rows ) {
		console.log( `${row.status.padEnd( 4 )}  ${row.name.padEnd( 22 )}  ${row.detail}` );
	}
	const failed = report.rows.filter( row => row.status === "FAIL" ).length;
	console.log(
		failed ?
			`\n${failed} problem(s) to fix before \`pnpm assets build full\`.` :
			"\nReady: `pnpm assets build full`."
	);
	process.exitCode = failed ? 1 : 0;
}

await main();
