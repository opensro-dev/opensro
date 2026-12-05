/*
===========================================================================

bench-environment.mjs - what machine, browser and display a bench row ran on

P0.4: a frame-time reading is comparable only with one taken on the same
hardware, browser, resolution, refresh rate and graphics settings. The
harness reads them once per window and the row keeps them
(result.environment), beside its build identity (build-identity.mjs).

The refresh rate is the display's, measured on an idle page before the
window opens (the median of REFRESH_FRAMES rAF intervals): it is never
inferred from the measured window, whose intervals an overloaded frame
lengthens (a 90 fps run on a 240 Hz display is not a 90 Hz display).

===========================================================================
*/
import os from "node:os";

// Idle rAF intervals sampled for the refresh rate, and the cap on waiting.
const REFRESH_FRAMES = 120;
const REFRESH_TIMEOUT_MS = 5000;
const BYTES_PER_GB = 1024 ** 3;
const MS_PER_SECOND = 1000;

/*
================
pageEnvironment

In the page: the browser's view of the display, and the WebGPU adapter's
identity and features.
================
*/
async function pageEnvironment( { frames, timeoutMs } ) {
	const intervals = [];
	await new Promise( resolve => {
		let last = 0;
		const stop = setTimeout( resolve, timeoutMs );
		const tick = now => {
			if ( last ) intervals.push( now - last );
			last = now;
			if ( intervals.length >= frames ) {
				clearTimeout( stop );
				resolve();
				return;
			}
			requestAnimationFrame( tick );
		};
		requestAnimationFrame( tick );
	} );
	intervals.sort( ( a, b ) => a - b );
	const adapter = await navigator.gpu?.requestAdapter();
	const info = adapter?.info;
	return {
		userAgent: navigator.userAgent,
		hardwareConcurrency: navigator.hardwareConcurrency,
		deviceMemoryGb: navigator.deviceMemory ?? null,
		viewport: { width: innerWidth, height: innerHeight, devicePixelRatio },
		screen: { width: screen.width, height: screen.height },
		refreshIntervalMs: intervals.length ? intervals[intervals.length >> 1] : null,
		gpuAdapter: info ?
			{
				vendor: info.vendor,
				architecture: info.architecture,
				device: info.device,
				description: info.description,
				features: adapter ? [ ...adapter.features ].sort() : []
			} :
			null
	};
}

/*
================
benchEnvironment

The host, the browser and the page's display and GPU for page.
================
*/
export async function benchEnvironment( page ) {
	const inPage = await page.evaluate( pageEnvironment, { frames: REFRESH_FRAMES, timeoutMs: REFRESH_TIMEOUT_MS } );
	const interval = inPage.refreshIntervalMs;
	return {
		host: {
			platform: os.platform(),
			release: os.release(),
			cpu: os.cpus()[0]?.model ?? "unknown",
			cores: os.cpus().length,
			memoryGb: Math.round( os.totalmem() / BYTES_PER_GB ),
			node: process.version
		},
		browser: page.context().browser()?.version() ?? "unknown",
		...inPage,
		refreshHz: interval ? Math.round( MS_PER_SECOND / interval ) : null
	};
}
