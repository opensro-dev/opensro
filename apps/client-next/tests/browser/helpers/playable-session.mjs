/*
===========================================================================

playable-session.mjs - authenticated scratch-character browser admission

The optional pre-login hook admits diagnostic transport faults before any
world socket exists. Ordinary probes use the same unmodified login path.

===========================================================================
*/
import assert from "node:assert/strict";
import { CLIENT_NEXT_BASE_URL } from "../../../../../scripts/lib/probeEndpoints.mjs";
import { resolveProbeCredentials, resolveProbeDivisionId } from "../../../../../scripts/lib/probeSession.mjs";
import { assertCharacterAllowed } from "../../../../../scripts/lib/probeCharacter.mjs";

const WORLD_POLL_MS = 250;
// The Agent route every title screen asks first, through the page's /api.
const AGENT_PREFLIGHT_ROUTE = "/api/title/servers";
const HTTP_FORBIDDEN = 403;
// What Vite's /api proxy answers when no Agent listens behind it.
const HTTP_BAD_GATEWAY = 502;
// The fix each preflight refusal names.
const AGENT_FIXES = {
	[HTTP_FORBIDDEN]: " Restart the local stack with this origin in SRO_AGENT_ALLOWED_ORIGINS" +
		" (scripts/local/run.mjs admits only LOCAL_CLIENT_PORT).",
	[HTTP_BAD_GATEWAY]: " No Agent answers behind the page's /api proxy: start the preview with" +
		" SRO_AGENT_PROXY_TARGET set to the running Agent (vite.config.ts defaults to http://127.0.0.1:8787)."
};

/*
================
bindPlayableRuntime

The runtime belongs to the page's own entry module. On the dev server that
is /src/bootstrap.ts. A bench bundle (pnpm build:bench) re-exports it from
/assets/bench-runtime.js, a facade over the chunk the page already ran, so
importing it returns that same runtime, never a second one. A release bundle
has neither, on purpose, so binding to one fails with the reason.
================
*/
export async function bindPlayableRuntime( page ) {
	await page.evaluate( async () => {
		// The exact href the page loaded, query included: another URL for the
		// same file would be a second module instance with a second runtime.
		const dev = [ ...document.querySelectorAll( 'script[type="module"][src]' ) ]
			.map( script => new URL( script.getAttribute( "src" ) ?? "", location.href ) )
			.find( url => url.origin === location.origin && url.pathname === "/src/bootstrap.ts" );
		const url = dev ? dev.href : new URL( "/assets/bench-runtime.js", location.href ).href;
		let runtime, revision;
		try {
			({ runtime, revision } = await import( url ));
		} catch ( error ) {
			throw Error(
				`${url} did not load (${error}): benchmark the dev server or a bench bundle (pnpm build:bench)`
			);
		}
		if ( !runtime ) throw Error( `${url} exports no runtime` );
		globalThis.__playableRuntime = runtime;
		// The served build's own stamp (bootstrap.ts revision): the measured
		// commit, whichever checkout runs the harness.
		globalThis.__playableRevision = typeof revision === "string" ? revision : "";
	} );
}
/*
================
waitPlayableWorld

Polls on a timer: Playwright's default animation-frame polling never runs
in a hidden tab, where a background entry must still be observed.
================
*/
export async function waitPlayableWorld( page, character ) {
	await page.waitForFunction(
		character => {
			const state = __playableRuntime.sessionState();
			if (
				state?.phase === "failed" || state?.phase === "disconnected" ||
				state?.phase === "character-select" && state.error
			) {
				// The bare error is what the retry rule matches; the close
				// line says why (code, never opened, the address dialed).
				const why = state.entryFailure?.detail;
				throw Error( (state.error ?? "World admission failed") + (why ? ` (${why})` : "") );
			}
			return state?.phase === "world" && state.character === character &&
				/Frontend: world\n/.test( document.querySelector( "output" )?.textContent );
		},
		character,
		{ timeout: 60000, polling: WORLD_POLL_MS }
	);
}
/*
================
enterPlayableSession

Log in and press Enter for the scratch character, without waiting for the
world. A probe that changes the page between entry and arrival (a hidden
tab) starts here; everything else uses bootPlayableSession. search is the
page URL's query (bootstrap.ts diagnosticsFromQuery reads it at boot: a
probe that needs GPU timing passes "?gpu-timing=1").
================
*/
/*
================
assertAgentAdmitsPage

Asks the Agent, through the page's own /api and with the page's Origin,
what the title screen asks first, and fails at once with the cause and
the fix when it refuses. The local runner admits only LOCAL_CLIENT_PORT's
origins, so a bench bundle on another port used to wait 30 s at world
entry and fail as "Session HTTP request rejected" (2026-12-08).
================
*/
async function assertAgentAdmitsPage() {
	const origin = new URL( CLIENT_NEXT_BASE_URL ).origin;
	const response = await fetch( origin + AGENT_PREFLIGHT_ROUTE, { headers: { Origin: origin } } );
	// Only the two answers this check diagnoses fail it: this request carries
	// no release header, so a healthy Agent may answer 426, which the
	// client's own request never gets.
	const fix = AGENT_FIXES[response.status];
	if ( fix === undefined ) return;
	const reason = (await response.text()).trim();
	throw new Error( `The Agent refuses ${origin}: HTTP ${response.status} ${reason}.${fix}` );
}

/**
 * @param {((page: import('playwright-core').Page) => Promise<void>) | undefined} [beforeLogin]
 * @param {{ search?: string }} [options]
 */
export async function enterPlayableSession( page, name, beforeLogin = undefined, { search = "" } = {} ) {
	const character = assertCharacterAllowed( name, { context: "client-next playable skill acceptance" } );
	await assertAgentAdmitsPage();
	await page.setViewportSize( { width: 1024, height: 768 } );
	await page.route( "**/character/list", async route => {
		const response = await route.fetch(), body = await response.json();
		assert.ok( body.characters.some( row => row.name === character ), "scratch character must exist" );
		await route.fulfill( {
			response,
			json: { ...body, characters: body.characters.filter( row => row.name === character ) }
		} );
	} );
	await page.goto( CLIENT_NEXT_BASE_URL + search );
	await bindPlayableRuntime( page );
	await page.waitForFunction( () => __playableRuntime.sessionState()?.phase === "signed-out" );
	if ( beforeLogin ) await beforeLogin( page );
	const { loginId, loginPassword } = resolveProbeCredentials(), serverId = resolveProbeDivisionId();
	await page.evaluate(
		( { id, password, serverId } ) =>
			__playableRuntime.session( { kind: "login", apiBase: location.origin + "/api", id, password, serverId } ),
		{ id: loginId, password: loginPassword, serverId }
	);
	await page.locator( '[data-ui-id="frontend:create"]' ).waitFor( { timeout: 30000 } );
	await page.mouse.click( 505, 430 );
	await page.locator( '[data-ui-id="enter"]' ).waitFor();
	await page.waitForFunction( () => document.querySelector( '[data-ui-id="enter"]' )?.disabled === false );
	await page.locator( '[data-ui-id="enter"]' ).click();
	return character;
}
/*
================
bootPlayableSession
================
*/
/**
 * @param {((page: import('playwright-core').Page) => Promise<void>) | undefined} [beforeLogin]
 * @param {{ search?: string }} [options]
 */
export async function bootPlayableSession( page, name, beforeLogin = undefined, options = {} ) {
	const character = await enterPlayableSession( page, name, beforeLogin, options );
	await waitPlayableWorld( page, character );
	return character;
}
