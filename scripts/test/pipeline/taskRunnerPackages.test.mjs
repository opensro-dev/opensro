/*
===========================================================================

taskRunnerPackages.test.mjs - the task runner loads with no packages installed

CI's server-policy job runs `node scripts/tasks/task.mjs check:...` on a
checkout with no node_modules. When pythonRun.mjs, which the runner
loads, came to import codeStamp.mjs, the runner reached the TypeScript
compiler and every policy step died with ERR_MODULE_NOT_FOUND. A child
Node here loads the runner under a resolve hook that refuses every
installed package, as that job's checkout would.

===========================================================================
*/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

// The module every task goes through; task.mjs only parses argv around it.
const RUNNER = new URL( "../../tasks/runner.mjs", import.meta.url ).href;
// A resolve hook that refuses any specifier that is not relative, absolute,
// a node: builtin or a bare builtin name: what an install-free checkout cannot
// resolve.
const REFUSE_PACKAGES = `
import { builtinModules } from "node:module";
export async function resolve( specifier, context, next ) {
	const bare = !/^(\\.|\\/|[a-zA-Z]:|file:|node:|data:)/.test( specifier );
	if ( bare && !builtinModules.includes( specifier.split( "/" )[0] ) ) {
		throw Object.assign( new Error( "package " + specifier + " refused" ), { code: "ERR_MODULE_NOT_FOUND" } );
	}
	return next( specifier, context );
}
`;
// Registers the hook in the child before any import.
const REGISTER = `import { register } from "node:module"; register( "data:text/javascript,${
	encodeURIComponent( REFUSE_PACKAGES )
}" );`;

test("the task runner loads with no installed package", () => {
	const result = spawnSync( process.execPath, [
		"--import",
		`data:text/javascript,${encodeURIComponent( REGISTER )}`,
		"--input-type=module",
		"-e",
		`await import( ${JSON.stringify( RUNNER )} );`
	], {
		encoding: "utf8",
		cwd: fileURLToPath( new URL( "../../..", import.meta.url ) )
	} );
	assert.equal( result.status, 0, result.stderr );
});
