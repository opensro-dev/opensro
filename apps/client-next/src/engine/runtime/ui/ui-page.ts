/*
===========================================================================

ui-page.ts - browser defaults for interface preferences and release notices

===========================================================================
*/
/*
================
stampedClientRevision

The release's git revision as the build stamps it (tools/build-metadata.mjs);
"" where nothing defines it (a test importing the source).
================
*/
export function stampedClientRevision(): string {
	try {
		return String( import.meta.env.SRO_CLIENT_REVISION ?? "" );
	} catch {
		return "";
	}
}

/*
================
pageStorage

This page's localStorage, or null where a private window or blocked site
data refuses it.
================
*/
export function pageStorage(): Storage | null {
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null;
	}
}
