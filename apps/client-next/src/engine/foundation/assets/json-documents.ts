/*
===========================================================================

json-documents.ts - published JSON files many loads share, parsed once

The region catalogue and the outdoor object index are the same for every
region. The object index is about 19 MB of JSON, and the scene decoder and
the walk decoder each parsed their own copy, the walk decoder a new one for
every region a player walked into. Both read them here. A parsed document
is never mutated; callers build new objects around it.

===========================================================================
*/
import { receivedJson } from "@/engine/foundation/assets/received-file";

/*
================
DocumentRead

Reads a published file for one load.
================
*/
export type DocumentRead = ( path: string ) => Promise<Uint8Array>;

/*
================
JsonDocuments

A document by its path, read with the caller's own reader when nobody has
it yet.
================
*/
export type JsonDocuments = <T>( path: string, read: DocumentRead ) => Promise<T>;

/*
================
createJsonDocuments

Keeps every document for as long as its owner lives. Callers that ask while a
document is being read wait for that read. When it fails (its load was
cancelled), the next waiting caller reads with its own reader, so one
load's cancellation never fails another.
================
*/
export function createJsonDocuments(): JsonDocuments {
	const parsed = new Map<string, unknown>();
	const reading = new Map<string, Promise<void>>();

	/*
	================
	admit

	Starts a step late: reading holds this promise by then, so even a
	reader that throws at the call is forgotten and the next caller reads.
	================
	*/
	async function admit( path: string, read: DocumentRead ) {
		await null;
		try {
			parsed.set( path, receivedJson( await read( path ) ) );
		} finally {
			reading.delete( path );
		}
	}

	/*
	================
	settle

	One step towards the document: the read that is running, or an own one.
	================
	*/
	async function settle( path: string, read: DocumentRead ) {
		const running = reading.get( path );
		if ( running ) return running.catch( () => {} );
		const own = admit( path, read );
		reading.set( path, own );
		return own;
	}

	return async <T>( path: string, read: DocumentRead ) => {
		while ( !parsed.has( path ) ) await settle( path, read );
		return parsed.get( path ) as T;
	};
}
