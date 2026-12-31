/*
===========================================================================

native-source-loader.mjs - load the client's TypeScript sources in a test

Register only in this test worker; application imports are not rewritten.
Tests import TypeScript sources through Node's built-in type stripping
instead of an esbuild bundle, so a private bundle cannot diverge from
what the client ships.

Node 26 removed mode: "transform" from stripTypeScriptTypes (only "strip"
remains, together with the --experimental-transform-types flag), so the
mode is asked of the running Node once. Sources therefore stay strip-safe:
no enums, namespaces or parameter properties.

===========================================================================
*/
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/*
================
stripMode

The stripTypeScriptTypes mode this Node accepts: "transform" where it
exists, "strip" on Node 26 and later.
================
*/
function stripMode() {
	try {
		stripTypeScriptTypes( "", { mode: "transform" } );
		return "transform";
	} catch {
		return "strip";
	}
}

const mode = stripMode();
const sourceRoot = new URL( "../../src/", import.meta.url );

registerHooks( {
	resolve( specifier, context, nextResolve ) {
		let target;
		if ( specifier.startsWith( "@/" ) ) target = new URL( specifier.slice( 2 ), sourceRoot );
		else if ( specifier.startsWith( "." ) && context.parentURL?.endsWith( ".ts" ) ) {
			target = new URL( specifier, context.parentURL );
		}
		if ( target && !/\.[a-z]+$/i.test( target.pathname ) ) {
			const direct = new URL( target.href + ".ts" ), index = new URL( target.href + "/index.ts" );
			if ( existsSync( fileURLToPath( direct ) ) ) target = direct;
			else if ( existsSync( fileURLToPath( index ) ) ) target = index;
		}
		return nextResolve( target?.href ?? specifier, context );
	},
	load( url, context, nextLoad ) {
		if ( url.startsWith( sourceRoot.href ) && url.endsWith( ".ts" ) ) {
			return {
				format: "module",
				shortCircuit: true,
				source: stripTypeScriptTypes( readFileSync( fileURLToPath( url ), "utf8" ), { mode, sourceUrl: url } )
			};
		}
		return nextLoad( url, context );
	}
} );
