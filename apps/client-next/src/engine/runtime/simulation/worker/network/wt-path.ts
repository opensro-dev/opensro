/*
===========================================================================

wt-path.ts - where a WebTransport attempt dials, and how long it may take

Experimental WebTransport (#1448) dials beside the socket's own path on the
same authority: the QUIC endpoint and the development certificate's pin
document are siblings of ".../transport/ws". Whether that authority offers
QUIC at all is the Agent's statement (connect's edgeRoute), not this
path's. An attempt that cannot establish inside WT_CONNECT_DEADLINE_MS
hands its admission to the socket (network.ts).

===========================================================================
*/
const TRANSPORT_SOCKET_SUFFIX = "/transport/ws";
// The socket path's own leaf ("ws"), replaced by a sibling's.
const SOCKET_LEAF = "ws";
const WT_LEAF = "wt";
const CERT_HASH_LEAF = "cert-hash";
const SECURE_HTTP = "https:";
const PLAIN_HTTP = "http:";
const SECURE_SOCKET = "wss:";
// What a WebTransport URL asks for: large server frames gzip-compressed. A
// server without the form, or with its switch off, ignores it (conn_wt_compress.go).
const WT_COMPRESS_QUERY = "compress", WT_COMPRESS_GZIP = "gzip";
// A WebTransport attempt gets this long to fetch its certificate pin and
// establish (session plus control stream) before the socket takes the
// same admission over.
export const WT_CONNECT_DEADLINE_MS = 3000;
const CONNECT_DEADLINE_ERROR = "Transport connect deadline";
// The serverCertificateHashes pinning window: the browser pins only
// certificates valid for at most 14 days (apps/server certs.go), which
// is exactly the development certificate; a public one is used plainly.
const WT_CERT_PIN_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const CERT_PIN_ALGORITHM = "sha-256";

/*
================
CertHashDocument

The transport's cert-hash document, as served (unchecked).
================
*/
interface CertHashDocument {
	sha256Base64?: unknown;
	notBefore?: unknown;
	notAfter?: unknown;
}

/*
================
transportSibling

A resource beside the socket's path (".../transport/ws" ->
".../transport/<leaf>") on the same authority, or null when the socket
path is not a transport's.
================
*/
function transportSibling( endpoint: URL, leaf: string, protocol: string ): URL | null {
	if ( !endpoint.pathname.endsWith( TRANSPORT_SOCKET_SUFFIX ) ) return null;
	const url = new URL( endpoint );
	url.protocol = protocol;
	url.pathname = endpoint.pathname.slice( 0, endpoint.pathname.length - SOCKET_LEAF.length ) + leaf;
	return url;
}

/*
================
wtEndpoint

The WebTransport URL beside the socket's, over https. It asks for
compressed records where the browser can inflate them.
================
*/
export function wtEndpoint( endpoint: URL ): string | null {
	const url = transportSibling( endpoint, WT_LEAF, SECURE_HTTP );
	if ( !url ) return null;
	if ( typeof DecompressionStream !== "undefined" ) url.searchParams.set( WT_COMPRESS_QUERY, WT_COMPRESS_GZIP );
	return url.toString();
}

/*
================
certPin

A cert-hash document's pin, when its certificate falls inside the
browser's pinning window.
================
*/
function certPin( doc: CertHashDocument ): WebTransportHash[] | undefined {
	if ( typeof doc.sha256Base64 !== "string" || typeof doc.notBefore !== "string" ) return undefined;
	if ( typeof doc.notAfter !== "string" ) return undefined;
	const span = Date.parse( doc.notAfter ) - Date.parse( doc.notBefore );
	if ( !(span >= 0) || span > WT_CERT_PIN_WINDOW_MS ) return undefined;
	const binary = atob( doc.sha256Base64 );
	const value = new Uint8Array( binary.length );
	for ( let i = 0; i < binary.length; i++ ) value[i] = binary.charCodeAt( i );
	return [ { algorithm: CERT_PIN_ALGORITHM, value } ];
}

/*
================
certHashes

The development certificate's pin, fetched from the transport's own
cert-hash document before the attempt (the server's stated client flow).
Only a certificate inside the browser's 14-day pinning window is pinned;
a public certificate is used plainly. Best effort: any failure means no
pins, and a path that then cannot verify falls back to the socket like
any other failure.
================
*/
export async function certHashes( endpoint: URL ): Promise<WebTransportHash[] | undefined> {
	try {
		const protocol = endpoint.protocol === SECURE_SOCKET ? SECURE_HTTP : PLAIN_HTTP;
		const url = transportSibling( endpoint, CERT_HASH_LEAF, protocol );
		if ( !url ) return undefined;
		const response = await fetch( url, { signal: AbortSignal.timeout( WT_CONNECT_DEADLINE_MS ) } );
		if ( !response.ok ) return undefined;
		return certPin( await response.json() as CertHashDocument );
	} catch {
		return undefined;
	}
}

/*
================
establish
================
*/
async function establish( transport: WebTransport ) {
	await transport.ready;
	return transport.createBidirectionalStream();
}

/*
================
establishWithin

The session's control stream, or a rejection once ms pass first
(isConnectDeadline).
================
*/
export function establishWithin( transport: WebTransport, ms: number ): Promise<WebTransportBidirectionalStream> {
	return new Promise( ( resolve, reject ) => {
		const timer = setTimeout( () => reject( new Error( CONNECT_DEADLINE_ERROR ) ), ms );
		establish( transport ).then(
			value => {
				clearTimeout( timer );
				resolve( value );
			},
			( error: unknown ) => {
				clearTimeout( timer );
				reject( error instanceof Error ? error : new Error( String( error ) ) );
			}
		);
	} );
}

/*
================
isConnectDeadline
================
*/
export function isConnectDeadline( error: unknown ): boolean {
	return error instanceof Error && error.message === CONNECT_DEADLINE_ERROR;
}
