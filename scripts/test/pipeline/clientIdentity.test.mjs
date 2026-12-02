/*
===========================================================================

clientIdentity.test.mjs - a v1.150 client file is named by its pinned identity

The doctor names each client file retail, a recorded local variant (with
what it changes) or unknown, from scripts/data/v1150_client_pins.json.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { CLIENT_ARCHIVES, clientIdentity, readClientPins } from "../../build/shared/clientInputs.mjs";

const SHA256 = /^[0-9a-f]{64}$/;

test("every client file the build reads is pinned with its retail identity", () => {
	const files = readClientPins();
	for ( const name of [ ...CLIENT_ARCHIVES, "SRO_Client.exe" ] ) {
		assert.match( files[name]?.retail ?? "", SHA256, name );
		for ( const variant of files[name].variants ) {
			assert.match( variant.sha256, SHA256, name );
			assert.ok( variant.differs, `${name}: a variant names what it changes` );
			assert.notEqual( variant.sha256, files[name].retail, name );
		}
	}
});

test("a file is retail, a named variant or unknown", () => {
	const files = {
		"Media.pk2": { retail: "a".repeat( 64 ), variants: [ { sha256: "b".repeat( 64 ), differs: "gateway" } ] }
	};
	assert.equal( clientIdentity( files, "Media.pk2", "a".repeat( 64 ) ).kind, "retail" );
	const variant = clientIdentity( files, "Media.pk2", "b".repeat( 64 ) );
	assert.equal( variant.kind, "variant" );
	assert.match( variant.detail, /gateway/ );
	assert.equal( clientIdentity( files, "Media.pk2", "c".repeat( 64 ) ).kind, "unknown" );
	assert.equal( clientIdentity( files, "Data.pk2", "a".repeat( 64 ) ).kind, "unknown" );
});
