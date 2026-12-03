/*
===========================================================================

edge.mjs - the development and preview web edge

The same contract as the production edge in docs/HOSTING.md: /api reaches
Agent, and every shard whose catalog publicTransportUrl is a route reaches
its GameWorld through this origin. The edge vouches for its own pages, and
believes a tunnel's forwarded scheme only for a declared tunnel host.

===========================================================================
*/

import { readFileSync } from "node:fs";

const TRANSPORT_SUFFIX = "/transport";
const PORT_SUFFIX = /:\d+$/;

/*
================
shardRoute

One catalog shard as a proxy entry: <route>/transport/* (socket and
references) served from the shard's own transportUrl, so pages dial their
origin from any host or scheme.
================
*/
function shardRoute( shard, relay ) {
	const route = shard.publicTransportUrl;
	return [ `${route}${TRANSPORT_SUFFIX}`, {
		target: shard.transportUrl,
		ws: true,
		changeOrigin: true,
		rewrite: path => path.slice( route.length ),
		configure: relay
	} ];
}

/*
================
shardRoutes
================
*/
export function shardRoutes( catalogFile, relay = relaySameOrigin ) {
	let catalog;
	try {
		catalog = JSON.parse( readFileSync( catalogFile, "utf8" ) );
	} catch ( cause ) {
		throw Error( `Shard catalog ${catalogFile} is unreadable; set SRO_SHARD_CATALOG`, { cause } );
	}
	const routed = catalog.shards.filter( shard => shard.publicTransportUrl?.startsWith( "/" ) );
	return Object.fromEntries( routed.map( shard => shardRoute( shard, relay ) ) );
}

/*
================
sameOriginRelay

A request whose Origin is this server reaches loopback-only upstream
policies as a local caller, without Origin. Any other Origin is forwarded
untouched and meets the upstream allowlist. tunnelHosts are public names a
TLS-terminating tunnel serves this edge on.
================
*/
export function sameOriginRelay( tunnelHosts = [] ) {
	const tunneled = new Set( tunnelHosts.map( host => host.toLowerCase() ) );
	const relay = ( proxyReq, req ) => {
		const origin = req.headers.origin;
		if ( origin && origin.toLowerCase() === ownOrigin( req, tunneled ) ) proxyReq.removeHeader( "origin" );
	};
	return proxy => {
		proxy.on( "proxyReq", relay );
		proxy.on( "proxyReqWs", relay );
	};
}
export const relaySameOrigin = sameOriginRelay();

/*
================
tunnelHosts

SRO_DEV_TUNNEL_HOSTS: comma-separated host names (no scheme or port) that a
tunnel such as Cloudflare Tunnel or ngrok forwards to this edge.
================
*/
export function tunnelHosts( env ) {
	return (env.SRO_DEV_TUNNEL_HOSTS ?? "").split( "," ).map( host => host.trim().toLowerCase() ).filter( Boolean );
}

/*
================
ownOrigin

HTTP/2 names the authority in pseudo-headers; HTTP/1.1 and upgrades use
Host. A tunnel terminates TLS and forwards plain HTTP, so its
X-Forwarded-Proto names the page's scheme; it is believed only for a
declared tunnel host.
================
*/
function ownOrigin( req, tunneled ) {
	const host = req.headers[":authority"] ?? req.headers.host;
	if ( !host ) return null;
	const forwardedProto = String( req.headers["x-forwarded-proto"] ?? "" ).split( "," )[0].trim().toLowerCase();
	const forwarded = tunneled.has( host.toLowerCase().replace( PORT_SUFFIX, "" ) ) && forwardedProto === "https";
	const scheme = req.headers[":scheme"] ?? (req.socket.encrypted || forwarded ? "https" : "http");
	return `${scheme}://${host}`.toLowerCase();
}

/*
================
tlsCertificate

The `pnpm dev:https` certificate: an explicit pair (mkcert, trusted wherever
its CA is installed), or null for @vitejs/plugin-basic-ssl's self-signed one.
================
*/
export function tlsCertificate( env ) {
	const { SRO_DEV_TLS_CERT: cert, SRO_DEV_TLS_KEY: key } = env;
	if ( !cert && !key ) return null;
	if ( !cert || !key ) throw Error( "Set both SRO_DEV_TLS_CERT and SRO_DEV_TLS_KEY" );
	return { cert: readFileSync( cert ), key: readFileSync( key ) };
}
