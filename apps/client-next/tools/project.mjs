/*
===========================================================================

project.mjs - the TypeScript source model shared by the architecture tools

Parses every TypeScript file under src/ with the compiler API and loads the
ownership manifest. verify-ownership, verify-capabilities and the execution
flow all read the client through this one model, so they agree on what a
file, an import and a resolved module are.

===========================================================================
*/

import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { listFilesSync } from "../../../scripts/lib/fsUtils.mjs";
export { ts };
export const root = path.resolve( import.meta.dirname, ".." );
// The source files a program reads: every TypeScript module kind.
const TYPESCRIPT_EXTENSIONS = [ ".ts", ".tsx", ".mts", ".cts" ];
const OWNERSHIP_MANIFEST = "src/engine/ownership.json";

// Parsed files by base-relative path, reused while the text is identical.
// The architecture tests verify many near-identical copies of src/ in one
// process; each copy then re-parses only the file it changed. Consumers
// only read the trees.
const parsed = new Map();

/*
================
parse

One source file's tree, reused while its text is unchanged.
================
*/
export function parse( key, text ) {
	const cached = parsed.get( key );
	if ( cached && cached.text === text ) return cached.file;
	const file = ts.createSourceFile( key, text, ts.ScriptTarget.Latest, true );
	parsed.set( key, { text, file } );
	return file;
}

/*
================
sourceTexts

Every .ts/.tsx/.mts/.cts file under base/dir as [base-relative path,
text]. project() parses all of src; a test that audits one directory
reads only that directory and parses only what it needs.
================
*/
export function sourceTexts( dir, base = root ) {
	return listFilesSync( path.join( base, dir ), { extensions: TYPESCRIPT_EXTENSIONS } ).map( file => [
		path.relative( base, file ).replaceAll( "\\", "/" ),
		fs.readFileSync( file, "utf8" )
	] );
}

/*
================
project

Parses every .ts/.tsx/.mts/.cts file under base/src, keyed by its
base-relative path, and loads src/engine/ownership.json.
================
*/
export function project( base = root ) {
	const files = new Map();
	for ( const [key, text] of sourceTexts( "src", base ) ) files.set( key, parse( key, text ) );
	return {
		base,
		files,
		manifest: JSON.parse( fs.readFileSync( path.join( base, OWNERSHIP_MANIFEST ), "utf8" ) )
	};
}
/*
================
visit

Depth-first walk that calls fn on node and every descendant.
================
*/
export function visit( node, fn ) {
	fn( node );
	ts.forEachChild( node, n => visit( n, fn ) );
}
/*
================
imports

Returns every module edge a file declares (static, type-only, re-export,
dynamic and worker) and an error for each one computed at run time: the
architecture checks can only reason about statically declared edges.
================
*/
export function imports( file, node ) {
	const found = { edges: [], errors: [] };
	visit( node, n => {
		const edge = nodeEdge( n );
		if ( edge ) addEdge( file, edge, found );
	} );
	for ( const ref of node.referencedFiles ) {
		found.edges.push( { specifier: ref.fileName, kind: "reference", typeOnly: true } );
	}
	return found;
}

/*
================
addEdge

One edge into found, or an error when its specifier is computed or the
node said why it cannot be an edge.
================
*/
function addEdge( file, edge, found ) {
	if ( edge.error ) {
		found.errors.push( `${file}: ${edge.error}` );
		return;
	}
	if ( !edge.arg || !ts.isStringLiteralLike( edge.arg ) ) {
		found.errors.push( `${file}: computed ${edge.kind} is forbidden` );
		return;
	}
	found.edges.push( { specifier: edge.arg.text, kind: edge.kind, typeOnly: edge.typeOnly } );
}

/*
================
namedTypes

Whether named bindings are all type-only, and there is at least one.
================
*/
function namedTypes( bindings ) {
	return bindings && ts.isNamedImports( bindings ) && bindings.elements.length > 0 &&
		bindings.elements.every( e => e.isTypeOnly );
}

/*
================
exportTypeOnly
================
*/
function exportTypeOnly( n ) {
	if ( n.isTypeOnly ) return true;
	if ( !n.exportClause || !ts.isNamedExports( n.exportClause ) ) return false;
	return n.exportClause.elements.length > 0 && n.exportClause.elements.every( e => e.isTypeOnly );
}

/*
================
isDynamicImport

import( x ) or require( x ).
================
*/
function isDynamicImport( n ) {
	if ( !ts.isCallExpression( n ) ) return false;
	return n.expression.kind === ts.SyntaxKind.ImportKeyword ||
		ts.isIdentifier( n.expression ) && n.expression.text === "require";
}

/*
================
isStaticWorkerUrl

new URL( x, import.meta.url ), the only worker URL the checks can follow.
================
*/
function isStaticWorkerUrl( url ) {
	if ( !url || !ts.isNewExpression( url ) || url.expression.getText() !== "URL" ) return false;
	const base = url.arguments?.[1];
	if ( !base || !ts.isPropertyAccessExpression( base ) || base.name.text !== "url" ) return false;
	return ts.isMetaProperty( base.expression ) && base.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
		base.expression.name.text === "meta";
}

/*
================
nodeEdge

The module edge one node declares as { arg, kind, typeOnly }, { error }
for a worker URL computed at run time, or null for any other node.
================
*/
function nodeEdge( n ) {
	if ( ts.isImportDeclaration( n ) ) {
		const clause = n.importClause;
		const typeOnly = !!clause && (clause.isTypeOnly || !clause.name && !!namedTypes( clause.namedBindings ));
		return { arg: n.moduleSpecifier, kind: "import", typeOnly };
	}
	if ( ts.isExportDeclaration( n ) && n.moduleSpecifier ) {
		return { arg: n.moduleSpecifier, kind: "export", typeOnly: exportTypeOnly( n ) };
	}
	if ( ts.isImportTypeNode( n ) ) {
		return {
			arg: ts.isLiteralTypeNode( n.argument ) ? n.argument.literal : null,
			kind: "import type",
			typeOnly: true
		};
	}
	if ( ts.isImportEqualsDeclaration( n ) && ts.isExternalModuleReference( n.moduleReference ) ) {
		return { arg: n.moduleReference.expression, kind: "require", typeOnly: n.isTypeOnly };
	}
	if ( isDynamicImport( n ) ) return { arg: n.arguments[0], kind: "dynamic import", typeOnly: false };
	if ( !ts.isNewExpression( n ) || !ts.isIdentifier( n.expression ) || n.expression.text !== "Worker" ) return null;
	const url = n.arguments?.[0];
	if ( !isStaticWorkerUrl( url ) ) return { error: "worker URL must be statically declared" };
	return { arg: url.arguments?.[0], kind: "worker", typeOnly: false };
}

/*
================
resolve

Resolves a relative or @/ specifier to a file in the model, following the
bundler's .js -> .ts substitution. Package imports return null.
================
*/
export function resolve( model, file, specifier ) {
	const aliased = specifier.startsWith( "@/" );
	if ( !aliased && !specifier.startsWith( "./" ) && !specifier.startsWith( "../" ) ) {
		return null;
	}
	const candidate = path.posix.normalize(
		aliased ?
			path.posix.join( "src", specifier.slice( 2 ) ) :
			path.posix.join( path.posix.dirname( file ), specifier )
	);
	if ( aliased && !candidate.startsWith( "src/" ) ) return null;
	const substitution = /\.jsx?$/.test( candidate ) ?
		[ candidate.replace( /\.jsx?$/, ".ts" ), candidate.replace( /\.jsx?$/, ".tsx" ) ] :
		/\.mjs$/.test( candidate ) ?
		[ candidate.replace( /\.mjs$/, ".mts" ) ] :
		/\.cjs$/.test( candidate ) ?
		[ candidate.replace( /\.cjs$/, ".cts" ) ] :
		[];
	return [
		...substitution,
		candidate,
		`${candidate}.ts`,
		`${candidate}.tsx`,
		`${candidate}/index.ts`,
		`${candidate}/index.tsx`
	].find( p => model.files.has( p ) ) ?? null;
}
/*
================
main

Runs one checker and turns its issue list into output and an exit code.
================
*/
export function main( fn ) {
	try {
		const issues = fn();
		if ( issues.length ) {
			console.error( issues.join( "\n" ) );
			process.exitCode = 1;
		} else {
			console.log( "PASS" );
		}
	} catch ( e ) {
		console.error( e );
		process.exitCode = 1;
	}
}
/*
================
tsConfig

The client's tsconfig.json under base, parsed.
================
*/
export function tsConfig( base = root ) {
	const config = ts.readConfigFile( path.join( base, "tsconfig.json" ), ts.sys.readFile );
	if ( config.error ) throw new Error( ts.flattenDiagnosticMessageText( config.error.messageText, "\n" ) );
	return ts.parseJsonConfigFileContent( config.config, ts.sys, base );
}

/*
================
sourceImports

A memoized (file -> the source files it imports) for one parsed
tsconfig. read( file ) returns a file's bytes, so a caller that also
hashes the files reads each once. Triple-slash references count as
imports: they bring a file's declarations into the type closure.
================
*/
export function sourceImports( base, parsed, read ) {
	const cache = ts.createModuleResolutionCache( base, name => name, parsed.options );
	const resolution = { options: parsed.options, cache };
	const imports = new Map();
	return file => {
		if ( !imports.has( file ) ) {
			const info = ts.preProcessFile( read( file ).toString( "utf8" ), true, true );
			imports.set( file, [ ...referencedFiles( file, info ), ...resolvedImports( file, info, resolution ) ] );
		}
		return imports.get( file );
	};
}

/*
================
referencedFiles

The files a file's triple-slash references name that exist.
================
*/
function referencedFiles( file, info ) {
	const targets = info.referencedFiles.map( reference =>
		path.resolve( path.dirname( file ), reference.fileName ).replaceAll( "\\", "/" )
	);
	return targets.filter( target => fs.existsSync( target ) );
}

/*
================
resolvedImports

The source files a file's imports resolve to; packages are left out.
================
*/
function resolvedImports( file, info, { options, cache } ) {
	const modules = info.importedFiles.map( imported =>
		ts.resolveModuleName( imported.fileName, file, options, ts.sys, cache ).resolvedModule
	);
	return modules.filter( module => module && !module.isExternalLibraryImport ).map( module =>
		module.resolvedFileName.replaceAll( "\\", "/" )
	);
}

/*
================
importClosure

Every file the sources reach through importsOf, the sources included.
================
*/
export function importClosure( sources, importsOf ) {
	const closure = new Set( sources ), stack = [ ...sources ];
	while ( stack.length ) {
		for ( const next of importsOf( stack.pop() ) ) {
			if ( closure.has( next ) ) continue;
			closure.add( next );
			stack.push( next );
		}
	}
	return closure;
}
