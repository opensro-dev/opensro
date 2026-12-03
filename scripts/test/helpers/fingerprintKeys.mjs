/*
===========================================================================

fingerprintKeys.mjs - the resource fingerprint's key roots, stubbed

computeResourceBuildFingerprint hashes the server's sro-evidence exports
by running them (serverExportsKey). A test about another root, a
setting or a switch passes these keys instead, so it builds no Go tool
and runs against a fixture server tree that has no Go code.

===========================================================================
*/
import { computeResourceBuildFingerprint, movedRoots } from "../../build/shared/resourceBuildFingerprint.mjs";

/** A fixed stand-in for every key root. */
export const STUB_FINGERPRINT_KEYS = Object.freeze( { serverExports: () => "stub-server-exports" } );

/*
================
FEW_ROOTS

computeResourceBuildFingerprint's options for a test of how the
fingerprint combines its parts: the key roots, the pack-layout baseline
and one small file root (so its hash still mixes files with keys), no
code closure, and no scan of the whole tree.
================
*/
export const FEW_ROOTS = Object.freeze( {
	select: ( root ) => root.key !== undefined || root.label === "pack-baseline" || root.label === "lock-helper",
	codeRoots: false
} );

/** A fingerprint of the settings alone: no root is walked. */
export const ROOTLESS = Object.freeze( { select: () => false, codeRoots: false } );

/*
================
flipMoves

What the fingerprint names as moved when the variable name turns from
one word to the other: a shard switch names its deployed word and its
value ("setting deployed NAME", "setting flag NAME"), which miss the
whole-build skip. The variable is left at the second word; the caller
restores it (withEnv).
================
*/
export async function flipMoves( name, from, to ) {
	process.env[name] = from;
	const before = await computeResourceBuildFingerprint( STUB_FINGERPRINT_KEYS, ROOTLESS );
	process.env[name] = to;
	return movedRoots( before, await computeResourceBuildFingerprint( STUB_FINGERPRINT_KEYS, ROOTLESS ) );
}

/*
================
shardFlipMoved

The moved list a shard switch's flip must give: both its answers.
================
*/
export function shardFlipMoved( name ) {
	return [ `setting deployed ${name}`, `setting flag ${name}` ];
}
