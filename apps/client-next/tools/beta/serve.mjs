/*
===========================================================================

serve.mjs - the beta deployment adapter: serve a verified package

Only manifest routes can read files: neither the working directory nor a
Vite development middleware is mounted, and the package is verified before
the server listens. /api/ goes to the configured Agent origin (never the
development or debug routes); everything else is a manifest route with
ETags, gzip negotiation and single byte ranges.

===========================================================================
*/

import { createReadStream } from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assetEncoding } from "../published-assets.mjs";
import { verifyDirectory } from "./policy.mjs";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 4180; // SRO_BETA_PORT when unset
const PARSE_BASE = "http://release.invalid"; // resolves a request target to a path
const API_PREFIX = "/api/";
const API_MOUNT = "/api"; // stripped before the upstream path
const PRIVATE_API = /^\/api\/(?:development|debug)(?:\/|$)/;
const PROXY_TIMEOUT_MS = 30000;
const INDEX_ROUTE = "/index.html";
const IMMUTABLE_NAME = /[-/][a-fA-F0-9_-]{8,}\.(?:js|css|bin|gz)$/; // content-hashed file names
const CACHE_IMMUTABLE = "public, max-age=31536000, immutable";
const CACHE_REVALIDATE = "no-cache";
const DEFAULT_MIME = "application/octet-stream";
const BYTE_RANGE = /^bytes=(\d+)-(\d*)$/;
const STATUS_PARTIAL = 206;
const STATUS_NOT_MODIFIED = 304;
const STATUS_BAD_REQUEST = 400;
const STATUS_NOT_FOUND = 404;
const STATUS_METHOD = 405;
const STATUS_NOT_ACCEPTABLE = 406;
const STATUS_RANGE = 416;
const STATUS_BAD_GATEWAY = 502;

/*
================
reply

A status with no body.
================
*/
function reply( res, status, headers ) {
	res.writeHead( status, headers );
	res.end();
}

/*
================
requestPath

The decoded path of a request target, or null when it does not decode.
================
*/
function requestPath( url ) {
	try {
		return decodeURIComponent( new URL( url, PARSE_BASE ).pathname );
	} catch {
		return null;
	}
}

/*
================
checkOrigins

The public origin must be bare HTTPS; the API target a bare HTTP(S) origin.
================
*/
function checkOrigins( publicSite, target ) {
	const site = publicSite;
	if (
		site &&
		(site.protocol !== "https:" || site.username || site.password || site.pathname !== "/" || site.search ||
			site.hash)
	) {
		throw Error( "Expected public HTTPS origin" );
	}
	if (
		target &&
		(![ "http:", "https:" ].includes( target.protocol ) || target.username || target.password ||
			target.pathname !== "/")
	) {
		throw Error( "Expected trusted API origin" );
	}
}

/*
================
forwardedHeaders

The request's headers with every client-sent forwarding header replaced by
what this edge saw.
================
*/
function forwardedHeaders( server, req ) {
	const headers = { ...req.headers };
	for ( const key of Object.keys( headers ) ) {
		if ( key.startsWith( "x-forwarded-" ) || key === "forwarded" ) delete headers[key];
	}
	headers["x-forwarded-host"] = server.publicSite?.host ?? req.headers.host;
	headers["x-forwarded-proto"] = server.publicSite ? "https" : "http";
	headers["x-forwarded-for"] = req.socket.remoteAddress;
	return headers;
}

/*
================
proxyApi

Assign the pathname rather than resolving a network-path reference: a
request such as /api//other-host must never change the upstream origin.
================
*/
function proxyApi( server, req, res, name ) {
	const target = server.target;
	if ( !target || name.includes( "//" ) || PRIVATE_API.test( name ) ) {
		reply( res, STATUS_NOT_FOUND );
		return;
	}
	const upstream = new URL( target );
	upstream.pathname = name.slice( API_MOUNT.length );
	upstream.search = new URL( req.url, PARSE_BASE ).search;
	const transport = target.protocol === "https:" ? https : http;
	const options = { method: req.method, headers: forwardedHeaders( server, req ), timeout: PROXY_TIMEOUT_MS };
	const proxy = transport.request( upstream, options, up => {
		res.writeHead( up.statusCode, { ...up.headers, "cache-control": "no-store" } );
		up.pipe( res );
	} );
	proxy.on( "error", () => {
		if ( !res.headersSent ) res.writeHead( STATUS_BAD_GATEWAY );
		res.end();
	} );
	proxy.on( "timeout", () => proxy.destroy() );
	req.on( "aborted", () => proxy.destroy() );
	req.pipe( proxy );
}

/*
================
isNotModified
================
*/
function isNotModified( req, etag ) {
	const tags = String( req.headers["if-none-match"] ?? "" ).split( "," );
	return tags.some( tag => tag.trim() === "*" || tag.trim().replace( /^W\//, "" ) === etag );
}

/*
================
byteRange

The span to send: the whole route, or one requested range. Null when the
range cannot be served (malformed, out of bounds, or on an encoded route).
================
*/
function byteRange( req, route, etag ) {
	const whole = { start: 0, end: route.length - 1, partial: false };
	const range = req.headers.range, ifRange = req.headers["if-range"];
	if ( !range || ifRange && ifRange !== etag ) return whole;
	const match = BYTE_RANGE.exec( range );
	if ( !match || route.encoding ) return null;
	const start = Number( match[1] );
	const end = match[2] ? Math.min( Number( match[2] ), whole.end ) : whole.end;
	if ( !Number.isSafeInteger( start ) || !Number.isSafeInteger( end ) ) return null;
	if ( start < 0 || start > end || start >= route.length ) return null;
	return { start, end, partial: true };
}

/*
================
negotiated

The route as it will be sent: its gzip twin when the client takes gzip.
Undefined when no acceptable encoding exists.
================
*/
function negotiated( req, res, route ) {
	const offerGzip = !!route.gzip && !req.headers.range || !!route.encoding;
	const encoding = assetEncoding( req.headers["accept-encoding"], offerGzip );
	if ( encoding === null || route.encoding && encoding !== route.encoding ) return undefined;
	if ( !route.gzip ) return route;
	res.setHeader( "Vary", "Accept-Encoding" );
	return encoding === "gzip" ? { ...route, ...route.gzip, encoding: "gzip" } : route;
}

/*
================
serveRoute
================
*/
function serveRoute( server, req, res, name ) {
	if ( req.method !== "GET" && req.method !== "HEAD" ) {
		reply( res, STATUS_METHOD, { Allow: "GET, HEAD" } );
		return;
	}
	const listed = server.routes.get( name === "/" ? INDEX_ROUTE : name );
	if ( !listed ) {
		reply( res, STATUS_NOT_FOUND, { "Cache-Control": "no-store" } );
		return;
	}
	const route = negotiated( req, res, listed );
	if ( !route ) {
		reply( res, STATUS_NOT_ACCEPTABLE );
		return;
	}
	const etag = '"' + server.manifest.releaseId + "-" + route.file.split( "/" ).at( -1 ) + "-" + route.offset + "-" +
		route.length + '"';
	res.setHeader( "ETag", etag );
	res.setHeader( "Cache-Control", IMMUTABLE_NAME.test( name ) ? CACHE_IMMUTABLE : CACHE_REVALIDATE );
	res.setHeader( "Content-Type", route.mime ?? DEFAULT_MIME );
	if ( isNotModified( req, etag ) ) {
		reply( res, STATUS_NOT_MODIFIED );
		return;
	}
	if ( route.encoding ) {
		res.setHeader( "Content-Encoding", route.encoding );
		res.setHeader( "Vary", "Accept-Encoding" );
	}
	sendBytes( server, req, res, { route, etag } );
}

/*
================
sendBytes

The range headers and the payload, read straight from the package file.
================
*/
function sendBytes( server, req, res, { route, etag } ) {
	const span = byteRange( req, route, etag );
	if ( !span ) {
		reply( res, STATUS_RANGE, { "Content-Range": `bytes */${route.length}` } );
		return;
	}
	if ( span.partial ) {
		res.statusCode = STATUS_PARTIAL;
		res.setHeader( "Content-Range", `bytes ${span.start}-${span.end}/${route.length}` );
	}
	res.setHeader( "Accept-Ranges", "bytes" );
	res.setHeader( "Content-Length", Math.max( 0, span.end - span.start + 1 ) );
	if ( req.method === "HEAD" || !route.length ) {
		res.end();
		return;
	}
	const stream = createReadStream( path.join( server.root, route.file ), {
		start: route.offset + span.start,
		end: route.offset + span.end
	} );
	stream.on( "error", () => res.destroy() );
	res.on( "close", () => stream.destroy() );
	stream.pipe( res );
}

/*
================
handleRequest
================
*/
function handleRequest( server, req, res ) {
	const name = requestPath( req.url );
	if ( name === null ) {
		reply( res, STATUS_BAD_REQUEST );
		return;
	}
	res.setHeader( "X-Content-Type-Options", "nosniff" );
	if ( server.publicSite && req.headers.host !== server.publicSite.host ) {
		reply( res, STATUS_BAD_REQUEST );
		return;
	}
	if ( name.startsWith( API_PREFIX ) ) {
		proxyApi( server, req, res, name );
		return;
	}
	serveRoute( server, req, res, name );
}

/*
================
serveBeta
================
*/
export async function serveBeta( { root, port = 0, host = DEFAULT_HOST, apiTarget, publicOrigin } ) {
	const manifest = await verifyDirectory( root );
	const target = apiTarget ? new URL( apiTarget ) : null;
	const publicSite = publicOrigin ? new URL( publicOrigin ) : null;
	checkOrigins( publicSite, target );
	const state = {
		root,
		manifest,
		routes: new Map( manifest.routes.map( route => [ route.url, route ] ) ),
		target,
		publicSite
	};
	const server = http.createServer( ( req, res ) => handleRequest( state, req, res ) );
	await new Promise( ( resolve, reject ) => {
		server.once( "error", reject );
		server.listen( port, host, resolve );
	} );
	const close = () =>
		new Promise( resolve => {
			server.closeAllConnections();
			server.close( resolve );
		} );
	return { server, manifest, url: `http://${host}:${server.address().port}`, close };
}

/*
================
main

serve.mjs PACKAGE, configured by SRO_BETA_PORT, SRO_AGENT_PROXY_TARGET and
SRO_BETA_PUBLIC_ORIGIN.
================
*/
async function main() {
	if ( !process.argv[2] ) throw Error( "Usage: serve.mjs PACKAGE (SRO_BETA_PORT / SRO_AGENT_PROXY_TARGET)" );
	const service = await serveBeta( {
		root: path.resolve( process.argv[2] ),
		port: Number( process.env.SRO_BETA_PORT ?? DEFAULT_PORT ),
		apiTarget: process.env.SRO_AGENT_PROXY_TARGET,
		publicOrigin: process.env.SRO_BETA_PUBLIC_ORIGIN
	} );
	console.log( service.url );
}

if ( process.argv[1] && path.resolve( process.argv[1] ) === fileURLToPath( import.meta.url ) ) await main();
