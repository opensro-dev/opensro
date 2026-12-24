/*
===========================================================================
asset-telemetry.mjs - separate worker observations from asset answers
===========================================================================
*/
const TELEMETRY = new Set( [
	"progress",
	"job-progress",
	"job-decoding",
	"job-decoding-progress",
	"job-fetching",
	"hd-availability",
	"request-timings"
] );

/*
================
isAssetTelemetry

Keep unexpected messages visible to tests that count worker answers.
================
*/
export function isAssetTelemetry( kind ) {
	return TELEMETRY.has( kind );
}
