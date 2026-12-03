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
import { extractedRoot, gameRoot, gameRootSource, rebuildRoot } from "./world/paths.mjs";
import {
	BUILD_CLIENT_FILES,
	CLIENT_ARCHIVES,
	clientIdentity,
	missingClientInputs,
	PYTHON_BUILD_MODULES,
	PYTHON_INSTALL_HINT,
	readClientPins,
	readPreparationManifest
} from "./shared/clientInputs.mjs";
import { sha256File } from "./shared/hash.mjs";
import { PORTABLE_OPT_IN, portableAllowed } from "./shared/nativeMipGenerator.mjs";
import { resolveVsroRoot } from "./shared/laterClientRoot.mjs";
import { runPython } from "./shared/pythonRun.mjs";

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

/*
================
checkPreparation

Compare the preparation record with the archives now in the game root. An
extraction made without `assets prepare` has no record; it is usable but
unverified.
================
*/
async function checkPreparation( report ) {
	let manifest;
	try {
		manifest = readPreparationManifest();
	} catch ( error ) {
		report.fail( "extraction record", `unreadable (${error.message}); run \`pnpm assets prepare\`` );
		return;
	}
	if ( !manifest ) {
		report.warn( "extraction record", "no .opensro-preparation.json; run `pnpm assets prepare` to verify it" );
		return;
	}
	const recorded = { ...manifest.archives, ...(manifest.music ? { Music: manifest.music } : {}) };
	for ( const archive of CLIENT_ARCHIVES ) {
		const name = archive.replace( /\.pk2$/, "" ), file = path.join( gameRoot, archive );
		if ( !recorded[name] ) {
			report.fail( `extraction ${name}`, "not prepared (or interrupted); run `pnpm assets prepare`" );
		} else if ( existsSync( file ) && await sha256File( file ) !== recorded[name].sha256 ) {
			report.fail( `extraction ${name}`, `${archive} changed since preparation; run \`pnpm assets prepare\`` );
		} else {report.pass(
				`extraction ${name}`,
				recorded[name].files ?
					`${recorded[name].files} files` :
					`${Object.keys( recorded[name].tracks ?? {} ).length} tracks`
			);}
	}
}

/*
================
checkClientIdentity

Name each client file's known identity (scripts/data/v1150_client_pins.json):
retail, a recorded local variant, or unknown (a warning). An archive's
sha256 comes from the extraction record checkPreparation just verified;
without a record, and for the executable, the file is hashed here.
================
*/
async function checkClientIdentity( report ) {
	const files = readClientPins();
	let recorded = {};
	try {
		const manifest = readPreparationManifest();
		recorded = { ...manifest?.archives, ...(manifest?.music ? { Music: manifest.music } : {}) };
	} catch {
		// checkPreparation has already reported an unreadable record.
	}
	const hashes = {};
	for ( const archive of CLIENT_ARCHIVES ) {
		const sha256 = recorded[archive.replace( /.pk2$/, "" )]?.sha256, file = path.join( gameRoot, archive );
		if ( sha256 ) hashes[archive] = sha256;
		else if ( existsSync( file ) ) hashes[archive] = await sha256File( file );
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
		const named = source.env === "SRO_VSRO_ROOT" ? resolveVsroRoot( env ).root : (env[source.env] ?? "").trim();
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
	for ( const archive of CLIENT_ARCHIVES.filter( name => !BUILD_CLIENT_FILES.includes( name ) ) ) {
		if ( !existsSync( path.join( gameRoot, archive ) ) ) {
			report.warn(
				archive,
				`not in the game root; \`assets prepare\` needs it unless extracted/ is already complete`
			);
		}
	}
	const missing = missingClientInputs();
	for ( const problem of missing ) report.fail( "build input", problem );
	if ( !missing.length ) report.pass( "build inputs", `${extractedRoot} is complete` );
	await checkPreparation( report );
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
