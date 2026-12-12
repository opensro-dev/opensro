/*
===========================================================================

serverDataKey.mjs - what the data build reads of the server's Go code, as one key

The release's data steps (opensro-ops release_data.py, #598) key on the
game's "data" input set. Keyed on apps/server's Go sources, every server
change reran the whole variant build, so no freeze could be a server-only
release (opensro-ops #597). The data build reads the server's Go code in
exactly two ways, and this key is both, as bytes:

- the sro-evidence exports (cachedServerExportsKey, npcModelRoster.mjs):
  the npc bake's rosters and the unique-nest table. Equal exports build
  equal data whatever Go moved behind them. The cached form reruns the
  exports only when the sources, textdata, toolchain or flags moved
  (2026-12-03: 85 s cold in a fresh worktree, 3.6 s warm, less on a hit);
- the shard settings registry, read as text for each port-only switch's
  default (shardSwitch.mjs, and build_env.py's twin of it).

Command READMEs describe operator steps and are excluded from data inputs.
Other server files stay in the set by content. A Go
program the data build runs that is not an export here must join this
key: the data-build-go gate refuses a build script that spawns go
anywhere but the exporters it lists.

The exports read the process env (the SRO_ shard flags), so the release
runs this under the variant steps' own env, in the checkout at the
freeze. Prints the key (sha256 hex) and nothing else.

usage: node scripts/build/shared/serverDataKey.mjs

===========================================================================
*/

import { createHash } from "node:crypto";
import fs from "node:fs";
import { isMainScript } from "../../lib/fsUtils.mjs";
import { cachedServerExportsKey } from "../char/npcModelRoster.mjs";
import { shardRegistryPath } from "./shardSwitch.mjs";

/*
================
serverDataKey
================
*/
export async function serverDataKey() {
	return createHash( "sha256" )
		.update( await cachedServerExportsKey() )
		.update( "\n" )
		.update( fs.readFileSync( shardRegistryPath() ) )
		.digest( "hex" );
}

/*
================
main
================
*/
async function main() {
	process.stdout.write( `${await serverDataKey()}\n` );
}

if ( isMainScript( import.meta.url ) ) {
	main();
}
