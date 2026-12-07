/*
============================================================================

json-envelope.ts - the one strict decode of a server JSON envelope

The server builds every JSON envelope it sends (movement receipts,
commerce answers) with json.Marshal, so the bytes of a genuine envelope
are always well-formed UTF-8 holding one JSON value. Bytes that fail the
strict decode or the parse are therefore not a message the server sent:
the frame was damaged in delivery. Prod incident 264354 (2026-12-07) is
the shape: a movement receipt whose valid JSON prefix ended mid-object
and whose tail was the following frame's wire bytes, and the strict
decoder's throw ended the session as packet_application_failed.

decodeJsonEnvelope marks that one failure with the DAMAGED_FRAME cause
so an applier can drop just the damaged frame and report it degraded
(client AGENTS.md "Degraded reports"). A well-formed envelope whose
content breaks the contract is a different fact - server and client
disagree - and keeps throwing plainly, which stays fatal.

============================================================================
*/
import { DAMAGED_FRAME } from "@/engine/contracts/network";

/*
================
decodeJsonEnvelope

The parsed value of one server JSON envelope's payload, read with the
strict decoder (fatal on invalid UTF-8, built per call: a shared module
holds no decoder state). Bytes that are not the JSON the server sent
throw an error whose cause is DAMAGED_FRAME; every check of the value
itself is the caller's and throws plainly.
================
*/
export function decodeJsonEnvelope( payload: Uint8Array ): unknown {
	try {
		return JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( payload ) );
	} catch ( error ) {
		throw new Error( `Damaged server message: ${String( error )}`, { cause: DAMAGED_FRAME } );
	}
}

/*
================
isDamagedFrame

Whether an applier error is a damaged frame's (decodeJsonEnvelope): the
one failure an applier of a self-contained acknowledgement drops and
reports instead of ending the session. Anything else - a well-formed
envelope with bad content, a frame the stream cannot be read past -
stays fatal.
================
*/
export function isDamagedFrame( error: unknown ): boolean {
	return error instanceof Error && error.cause === DAMAGED_FRAME;
}
