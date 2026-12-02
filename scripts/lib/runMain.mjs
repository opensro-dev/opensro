/*
===========================================================================

runMain.mjs - runs one scripts/ module's main() as a program

	node scripts/lib/runMain.mjs <scripts/.../module.mjs> [arguments]

The checks and the focused builders carry no "am I the main script" block
of their own: each exports main( argv ), and this is the one entry that
runs it, with process.argv as a direct run would have it. A number main
returns is the exit code. The tasks (scripts/tasks/*.mjs) and the CI
workflows name the module by its path after this runner. The core/run.py
twin does the same for the Python programs.

===========================================================================
*/
import path from "node:path";
import { pathToFileURL } from "node:url";

const USAGE = "usage: node scripts/lib/runMain.mjs <scripts/.../module.mjs> [arguments]";
const EXIT_USAGE = 2;

/*
================
runMain
================
*/
async function runMain( [script, ...args] ) {
	if ( !script ) {
		console.error( USAGE );
		return EXIT_USAGE;
	}
	const file = path.resolve( script );
	const module = await import( pathToFileURL( file ).href );
	if ( typeof module.main !== "function" ) {
		console.error( `runMain: ${script} exports no main()` );
		return EXIT_USAGE;
	}
	process.argv = [ process.argv[0], file, ...args ];
	return module.main( args );
}

const code = await runMain( process.argv.slice( 2 ) );
if ( typeof code === "number" ) process.exitCode = code;
