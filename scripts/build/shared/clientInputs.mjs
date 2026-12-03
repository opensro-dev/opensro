/*
===========================================================================

clientInputs.mjs - the client inputs the asset build reads

One definition of what a game root holds for the build, shared by the
build's preflight (build_sro_resources.mjs) and `pnpm assets doctor`. The
build reads the client's archives in place (gameTree.mjs); its only
prepared input is the music, converted to MP3 by
scripts/core/prepare_client_music.py (`pnpm assets prepare`).

===========================================================================
*/
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ARCHIVE_SUFFIX, GAME_ARCHIVES } from "../../lib/gameTree.mjs";
import { gameArchiveRoot, gameRoot, nativeMusicRoot } from "../world/paths.mjs";

// Client files the build itself opens: the executable (cursors, effect
// literals) and the particle archive (effect evidence).
export const BUILD_CLIENT_FILES = [ "SRO_Client.exe", "Particles.pk2" ];
// The client's archives: the ones the build reads in place, and the music
// archive `pnpm assets prepare` converts.
export const CLIENT_ARCHIVES = [ ...GAME_ARCHIVES.map( name => `${name}${ARCHIVE_SUFFIX}` ), "Music.pk2" ];
// The converted music's file type (prepare_client_music.py MUSIC_SUFFIX).
const MUSIC_SUFFIX = ".mp3";
// The v1.150 client's known identities: each file's retail sha256 (the
// GlobalOfficial installer) and the local variants with what they change.
const CLIENT_PINS = new URL( "../../data/v1150_client_pins.json", import.meta.url );
const CLIENT_PIN_FORMAT = "opensro-v1150-client-pins-v1";
// The Python modules of scripts/config/requirements-build.txt: import name, pip name, and
// whether the resource build itself imports it (Crypto decodes the archives' directories).
export const PYTHON_BUILD_MODULES = [
	{ module: "PIL", pip: "Pillow", build: true },
	{ module: "fontTools", pip: "fontTools", build: true },
	{ module: "pefile", pip: "pefile", build: true },
	{ module: "Crypto", pip: "pycryptodome", build: true }
];
// Windows uses the py launcher; elsewhere a venv selected through SRO_PYTHON.
export const PYTHON_INSTALL_HINT = process.platform === "win32" ?
	"py -3 -m pip install -r scripts/config/requirements-build.txt" :
	"python3 -m venv .venv && .venv/bin/pip install -r scripts/config/requirements-build.txt && export SRO_PYTHON=$PWD/.venv/bin/python";
const PREPARE_HINT = "run `pnpm assets prepare` (see docs/guides/GETTING_STARTED.md)";

/*
================
holdsMusic

True when the folder holds at least one converted track. An empty folder
publishes an empty music catalog, so it counts as missing.
================
*/
function holdsMusic( folder ) {
	return existsSync( folder ) && readdirSync( folder ).some( name => name.toLowerCase().endsWith( MUSIC_SUFFIX ) );
}

/*
================
missingClientInputs

Problems that stop the asset build before it starts: absent client files,
absent archives, and music not yet converted. Returns an empty list when
the game root is usable.
================
*/
export function missingClientInputs() {
	const problems = [];
	for ( const name of BUILD_CLIENT_FILES ) {
		if ( !existsSync( path.join( gameRoot, name ) ) ) {
			problems.push( `${name} is not in the game root ${gameRoot}` );
		}
	}
	for ( const name of GAME_ARCHIVES ) {
		if ( !existsSync( path.join( gameArchiveRoot, `${name}${ARCHIVE_SUFFIX}` ) ) ) {
			problems.push( `${name}${ARCHIVE_SUFFIX} is not in the client folder ${gameArchiveRoot}` );
		}
	}
	if ( !holdsMusic( nativeMusicRoot ) ) {
		problems.push( `${nativeMusicRoot} holds no converted music; ${PREPARE_HINT}` );
	}
	return problems;
}

/*
================
assertClientInputs

Refuse to start a build whose inputs are missing, listing all of them. A
missing input would otherwise surface deep in a lane, or leave a catalog
silently empty.
================
*/
export function assertClientInputs( build ) {
	const missing = missingClientInputs();
	if ( missing.length ) {
		throw new Error(
			`The ${build} cannot start:\n  ${missing.join( "\n  " )}\nRun \`pnpm assets doctor\` for the full report.`
		);
	}
}

/*
================
readClientPins

The files table of scripts/data/v1150_client_pins.json.
================
*/
export function readClientPins() {
	const pins = JSON.parse( readFileSync( CLIENT_PINS, "utf8" ) );
	if ( pins?.format !== CLIENT_PIN_FORMAT || typeof pins.files !== "object" ) {
		throw new Error( `v1150_client_pins.json is not a ${CLIENT_PIN_FORMAT} file` );
	}
	return pins.files;
}

/*
================
clientIdentity

Which known v1.150 build a client file is: "retail", a recorded variant
(with what it changes), or "unknown". Unknown is not an error: a
contributor's client may carry other local patches; the build reads its
archives whatever their identity.
================
*/
export function clientIdentity( files, name, sha256 ) {
	const pin = files[name];
	if ( !pin ) return { kind: "unknown", detail: `${name} is not pinned` };
	if ( sha256 === pin.retail ) return { kind: "retail", detail: "retail v1.150" };
	const variant = (pin.variants ?? []).find( row => row.sha256 === sha256 );
	if ( variant ) return { kind: "variant", detail: `local variant: ${variant.differs}` };
	return { kind: "unknown", detail: `sha256 ${sha256.slice( 0, 12 )} matches no pinned v1.150 build` };
}
