/*
===========================================================================

world-endpoint.ts - the transport base and socket URL of a world entry

The transport base (possibly an edge route) serves the socket and its
references. An advertised base may already name the socket itself (the
public WebTransport posture's advertised URL ends /transport/ws): it is
normalised once here, so the references base never carries the socket
suffix and the socket path is never doubled.

===========================================================================
*/
const TRANSPORT_SOCKET_PATH = "/transport/ws";
const TRAILING_SLASH = /\/$/;
const ROOT_PATH = "/";
const SECURE_PAGE_PROTOCOL = "https:";
const SECURE_SOCKET_PROTOCOL = "wss:";
const PLAIN_SOCKET_PROTOCOL = "ws:";

/*
================
worldEndpoints

transport: the base the references load from. endpoint: the socket URL.
================
*/
export function worldEndpoints( base: string ): { transport: string; endpoint: string; } {
	const url = new URL( base );
	const advertised = url.pathname.replace( TRAILING_SLASH, "" );
	const basePath = advertised.endsWith( TRANSPORT_SOCKET_PATH ) ?
		advertised.slice( 0, advertised.length - TRANSPORT_SOCKET_PATH.length ) :
		advertised;
	url.pathname = basePath || ROOT_PATH;
	const transport = url.toString();
	url.protocol = url.protocol === SECURE_PAGE_PROTOCOL ? SECURE_SOCKET_PROTOCOL : PLAIN_SOCKET_PROTOCOL;
	url.pathname = basePath + TRANSPORT_SOCKET_PATH;
	return { transport, endpoint: url.toString() };
}
