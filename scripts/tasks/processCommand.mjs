/*
===========================================================================
processCommand.mjs - select interpreters for child tasks without shell parsing.
===========================================================================
*/
import { existsSync } from "node:fs";
import path from "node:path";
import { pythonExecutable, pythonScriptArgs } from "../build/shared/pythonRun.mjs";

const PNPM_ENTRY = /(?:^|[\\/])pnpm\.[cm]?js$/i;
const PNPM_SCRIPTS = [ "pnpm/bin/pnpm.mjs", "pnpm/bin/pnpm.cjs", "corepack/dist/pnpm.js" ];
let cachedPnpmCli;

/*
================
resolveProcessCommand

Keep command arguments separate, including paths with spaces.
================
*/
export function resolveProcessCommand( command, args ) {
	if ( command === "node" ) {
		return { executable: process.execPath, args };
	}
	if ( command === "python" ) {
		const python = pythonExecutable();
		return { executable: python.command, args: [ ...python.args, ...pythonScriptArgs( args ) ] };
	}
	if ( command === "pnpm" && process.platform === "win32" ) {
		return { executable: process.execPath, args: [ resolvePnpmCli(), ...args ] };
	}
	return { executable: command, args };
}

/*
================
resolvePnpmCli

Prefer the launcher that started this task. Direct node invocations
also need the local node_modules/.bin and global Windows layouts.
================
*/
function resolvePnpmCli() {
	cachedPnpmCli ??= findPnpmCli( process.env );
	return cachedPnpmCli;
}

/*
================
findPnpmCli

Resolve the first installed script in PATH order without running it.
================
*/
export function findPnpmCli( env ) {
	const explicit = env.npm_execpath;
	if ( explicit && PNPM_ENTRY.test( explicit ) && existsSync( explicit ) ) return explicit;

	const roots = [ env.PNPM_HOME, ...(env.PATH ?? "").split( path.delimiter ) ].filter( Boolean );
	for ( const entry of roots ) {
		const root = entry.replace( /^"|"$/g, "" );
		if ( !root ) continue;
		const modules = path.basename( root ) === ".bin" && path.basename( path.dirname( root ) ) === "node_modules" ?
			path.dirname( root ) :
			path.join( root, "node_modules" );
		const script = PNPM_SCRIPTS.map( name => path.join( modules, name ) ).find( existsSync );
		if ( script ) return script;
	}

	throw new Error(
		"Unable to resolve pnpm's JavaScript CLI from PATH. Install the packageManager declared in package.json"
	);
}
