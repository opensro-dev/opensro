/*
===========================================================================

uiImageEligibility.mjs - UI preload eligibility shared by full and focused builds

The inventory contains published and incoming image paths, never a partial
loose-tree projection. Callers retain original spelling for publication.

===========================================================================
*/

// The UI image types: an archive image's .texture, the port's own .png art.
export const UI_IMAGE_SUFFIXES = [ ".texture", ".png" ];
export const INTERACTIVE_IMAGE_PATTERN = /_(focus|press|disable)(\.texture|\.png)$/i;
const INTERACTIVE_STATES = [ "focus", "press", "disable" ];

/*
================
uiImagePreloadReason

Inventory keys are case-folded public paths. State images take priority over
interface images; normal companions qualify only when a state exists.
================
*/
export function uiImagePreloadReason( publicPath, inventory ) {
	const lower = publicPath.toLowerCase();
	const suffix = UI_IMAGE_SUFFIXES.find( candidate => lower.endsWith( candidate ) );
	if ( !suffix ) return null;
	if ( INTERACTIVE_IMAGE_PATTERN.test( lower ) ) return "interactive-state";
	if ( lower.includes( "/media_extracted/interface/" ) ) return "native-interface";
	const stem = lower.slice( 0, -suffix.length );
	if ( INTERACTIVE_STATES.some( state => inventory.has( `${stem}_${state}${suffix}` ) ) ) {
		return "interactive-normal";
	}
	return null;
}
