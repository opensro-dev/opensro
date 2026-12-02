/*
===========================================================================

native-oracle.mjs - the identity of a native oracle's fixture

A fixture under tests/fixtures/native was produced by a tools/native
script running the original v1.150 client's bytes. It records the
client's hash and its generator's: a test pins both, so a fixture made
from another build, or by a generator edited since, fails instead of
passing on stale answers.

===========================================================================
*/
import { createHash } from "node:crypto";
import fs from "node:fs";

// The v1.150 SRO_Client.exe every native oracle runs.
export const CLIENT_SHA256 = "375e868234437e815af8ce9289ddea7ec9144430f4ea24e32988a6d6c9dd108a";

/*
================
generatorSha256

The hash of a generator script, named relative to the client root (the
tests' working directory), as its fixture records it.
================
*/
export function generatorSha256( script ) {
	return createHash( "sha256" ).update( fs.readFileSync( script ) ).digest( "hex" );
}
