/*
===========================================================================
processCommand.test.mjs - exercise Windows pnpm layouts on every host.
===========================================================================
*/
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { findPnpmCli } from "../../tasks/processCommand.mjs";

const PREFIX = "pnpm layout ";
const SCRIPTS = [ "pnpm.mjs", "pnpm.cjs", "pnpm.js" ];

/*
================
install

Create an empty stand-in. Resolution must never need to execute it.
================
*/
function install( root, name ) {
	const file = path.join( root, name );
	mkdirSync( path.dirname( file ), { recursive: true } );
	writeFileSync( file, "" );
	return file;
}

test("Windows tasks prefer the running pnpm, then the first installed script", t => {
	const root = mkdtempSync( path.join( os.tmpdir(), PREFIX ) );
	t.after( () => rmSync( root, { recursive: true, force: true } ) );
	const local = path.join( root, "local", "node_modules" );
	const bin = path.join( local, ".bin" );
	const esm = install( local, "pnpm/bin/pnpm.mjs" );
	const corepack = install( root, "node_modules/corepack/dist/pnpm.js" );
	const env = { PATH: [ '"' + bin + '"', root ].join( path.delimiter ) };
	assert.equal( findPnpmCli( env ), esm );
	assert.equal( findPnpmCli( { PNPM_HOME: root } ), corepack );
	assert.equal( findPnpmCli( { PNPM_HOME: root, ...env } ), esm );
	const native = install( root, "launcher/pnpm-native.exe" );
	assert.equal( findPnpmCli( { ...env, npm_execpath: native } ), esm );
	const sibling = install( root, "launcher/bin/pnpm.mjs" );
	assert.equal( findPnpmCli( { ...env, npm_execpath: native } ), sibling );
	const legacy = install( root, "node_modules/pnpm/bin/pnpm.cjs" );
	assert.equal( findPnpmCli( { PNPM_HOME: root, ...env } ), legacy );
	for ( const name of SCRIPTS ) {
		const file = install( root, name );
		assert.equal( findPnpmCli( { ...env, npm_execpath: file } ), file );
	}
	assert.equal( findPnpmCli( { ...env, npm_execpath: install( root, "notpnpm.mjs" ) } ), esm );
	assert.throws( () => findPnpmCli( { PATH: "", npm_execpath: path.join( bin, "pnpm.mjs" ) } ), /Unable to resolve/ );
});
