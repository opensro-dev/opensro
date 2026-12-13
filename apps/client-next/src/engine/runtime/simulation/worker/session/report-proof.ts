// Single-use report proof. The WELCOME resume key never leaves the worker.
const DOMAIN = "opensro/bug-report/v1\n";

function hex( bytes: ArrayBuffer ) {
	return Array.from( new Uint8Array( bytes ), byte => byte.toString( 16 ).padStart( 2, "0" ) ).join( "" );
}

export async function reportProof( resume: Uint8Array, session: string, sequence: number, token: string ) {
	const crypto = globalThis.crypto?.subtle;
	if ( !crypto ) return undefined;
	const utf8 = new TextEncoder();
	const key = await crypto.importKey( "raw", new Uint8Array( resume ), { name: "HMAC", hash: "SHA-256" }, false, [
		"sign"
	] );
	const digest = hex( await crypto.digest( "SHA-256", utf8.encode( token ) ) );
	const id = session + "." + sequence;
	const data = utf8.encode( DOMAIN + id + "\n" + digest );
	return id + "." + hex( await crypto.sign( "HMAC", key, data ) );
}
