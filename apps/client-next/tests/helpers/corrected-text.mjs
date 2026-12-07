/*
===========================================================================

corrected-text.mjs - the UI system catalog as the next asset build publishes it

The reviewed English corrections (scripts/build/shared/englishCorrections.json)
reach the published catalog only when the assets are rebuilt, so a test of a
newly corrected line would read the shared tree's older text until then. This
serves the built catalog with the named keys' corrections applied through
the build's own policy (correctedEnglish), which accepts an already-corrected
cell, so the result is the same before and after the rebuild. Only named
keys: later build steps rewrite some other cells, which the policy (rightly)
refuses to correct from their retail text.

===========================================================================
*/
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";
import { correctedEnglish } from "../../../../scripts/build/shared/englishCorrections.mjs";

export const UI_SYSTEM_CATALOG = "/assets/text/textuisystem.en.json";

/*
================
correctedUiSystemCatalog

{ [UI_SYSTEM_CATALOG]: bytes } for uiFixture's published argument, with
each of keys corrected.
================
*/
export function correctedUiSystemCatalog( keys ) {
	const catalog = readPublishedAssetJsonSync( UI_SYSTEM_CATALOG );
	const entries = { ...catalog.entries };
	for ( const key of keys ) entries[key] = correctedEnglish( "textuisystem.txt", key, entries[key] );
	return { [UI_SYSTEM_CATALOG]: Buffer.from( JSON.stringify( { ...catalog, entries } ) ) };
}
