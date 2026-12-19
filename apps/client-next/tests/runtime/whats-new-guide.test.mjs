import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const {
	EXPERIMENTAL_CONFIRM_ID,
	guideForChangelogEntry,
	isReleaseUnseen,
	locateExperimentalRow,
	WHATS_NEW_BACK_ID,
	WHATS_NEW_DISMISS_ID,
	WHATS_NEW_OPEN_ID,
	WHATS_NEW_SEEN_KEY,
	WHATS_NEW_SHOW_PREFIX
} = await import( "../../src/engine/foundation/ui/whats-new-guide.ts" );
const { EXPERIMENTAL_TABS } = await import( "../../src/engine/foundation/ui/experimental-tabs.ts" );
const { changelogView } = await import( "../../src/engine/runtime/ui/hud/changelog-view.ts" );
const { createWhatsNewHud } = await import( "../../src/engine/runtime/ui/hud/whats-new-hud.ts" );
const { featureMenuEntries } = await import( "../../src/engine/foundation/ui/feature-menu.ts" );

/** @returns {{ getItem(key: string): string | null; setItem(key: string, value: string): void; }} */
function memoryStorage() {
	/** @type {Map<string, string>} */
	const map = new Map();
	return {
		getItem: key => map.get( key ) ?? null,
		setItem: ( key, value ) => {
			map.set( key, String( value ) );
		}
	};
}

/** @returns {import("../../src/engine/runtime/ui/frame/frame-contract").UiFrame} */
function emptyFrame() {
	return /** @type {any} */ ({ quads: [], blocks: [], controls: [], full: [ 0, 0, 1280, 720 ] });
}

test("guideForChangelogEntry matches by PR number and by keyword, and returns null for unrelated notes", () => {
	const byPr = guideForChangelogEntry( {
		date: "2026-12-18",
		area: "UI",
		text: "Bulk pet bag helpers.",
		pr: 6573
	} );
	assert.equal( byPr?.key, "petBagActions" );

	const byKeyword = guideForChangelogEntry( {
		date: "2026-12-18",
		area: "Combat",
		text: "Improved Unique damage ranking table.",
		pr: 9999
	} );
	assert.equal( byKeyword?.key, "uniqueDamageRank" );

	// Automatic fallback matches any Experimental row label/key even if not in FEATURE_GUIDES.
	const byAutoFallback = guideForChangelogEntry( {
		date: "2026-12-19",
		area: "Interface",
		text: "Added Chat timestamps formatting option.",
		pr: 9997
	} );
	assert.equal( byAutoFallback?.key, "chatTimestamps" );

	const none = guideForChangelogEntry( {
		date: "2026-12-18",
		area: "Server",
		text: "Fixed a crash in town NPC pathing.",
		pr: 9998
	} );
	assert.equal( none, null );
});

test("locateExperimentalRow resolves tab index, clamped scroll step, and control id", () => {
	const petBag = locateExperimentalRow( EXPERIMENTAL_TABS, "petBagActions" );
	assert.ok( petBag );
	assert.equal( EXPERIMENTAL_TABS[petBag.tabIndex]?.title, "Pets" );
	assert.equal( petBag.controlId, "experimental-pet-bag-actions" );
	assert.ok( petBag.scroll >= 0 );

	const whatsNew = locateExperimentalRow( EXPERIMENTAL_TABS, "whatsNewGuide" );
	assert.ok( whatsNew );
	assert.equal( whatsNew.controlId, "experimental-whats-new-guide" );
});

test("changelogView and featureMenuEntries stay unchanged when whatsNewGuide is off, and show guides/badges when on", () => {
	const entries = [
		{ date: "2026-12-17", area: "Server", text: "Fixed town NPC pathing.", pr: 6500 },
		{ date: "2026-12-18", area: "UI", text: "Added pick pet transfer and auto-sell.", pr: 6573 }
	];
	const state = { status: /** @type {const} */ ("ready"), release: "2026.12.18", entries };

	// Off (native default): zero "Show me" buttons.
	const opsOff = changelogView( { origin: [ 0, 0 ], tile: "", state, guidesEnabled: false } );
	assert.equal( opsOff.some( op => op.kind === "button" ), false );

	// On: newest-first index 0 is PR 6573 -> gets a "Show me" button; index 1 (NPC pathing) gets none.
	const opsOn = changelogView( { origin: [ 0, 0 ], tile: "", state, guidesEnabled: true } );
	const buttons = opsOn.filter( op => op.kind === "button" );
	assert.equal( buttons.length, 1 );
	assert.equal( buttons[0]?.id, WHATS_NEW_SHOW_PREFIX + "0" );
	assert.equal( buttons[0]?.label, "Show me" );

	// Feature menu Changelog entry sets due only when changelogDue is true.
	const baseMenu = {
		world: true,
		panel: "",
		consignment: false,
		marketOpen: false,
		eventCalendar: false,
		uniqueStatus: false,
		uniqueHistory: false,
		dynamicRanking: false,
		jobHonor: false,
		news: true,
		collectionBook: false,
		laterBar: false
	};
	const menuOff = featureMenuEntries( { ...baseMenu, changelogDue: false } );
	assert.equal( menuOff?.find( e => e.icon === "changelog" )?.due, false );
	const menuOn = featureMenuEntries( { ...baseMenu, changelogDue: true } );
	assert.equal( menuOn?.find( e => e.icon === "changelog" )?.due, true );
});

test("createWhatsNewHud gates unread badge, Show me activation, and spotlight on whatsNewGuide (off vs on)", () => {
	const storage = memoryStorage();
	const hud = createWhatsNewHud( storage );
	const entries = [
		{ date: "2026-12-18", area: "UI", text: "Added pick pet transfer and auto-sell.", pr: 6573 }
	];

	assert.equal( isReleaseUnseen( "2026.12.18", "" ), true );
	assert.equal( isReleaseUnseen( "2026.12.18", "2026.12.18" ), false );

	// Off (default): no unread badge, no info button, no Show me activation, no spotlight.
	assert.equal( hud.hasUnread( "2026.12.18", false ), false );
	const offFrame = emptyFrame();
	assert.equal(
		hud.drawInfoButton( offFrame, {
			x: 1100,
			y: 200,
			release: "2026.12.18",
			enabled: false,
			nowMs: 1000,
			hover: null,
			pressed: null
		} ).length,
		0
	);
	assert.equal( offFrame.controls.length, 0 );
	assert.deepEqual( hud.activate( WHATS_NEW_OPEN_ID, "", false, entries, EXPERIMENTAL_TABS ), { kind: "none" } );
	assert.deepEqual(
		hud.activate( WHATS_NEW_SHOW_PREFIX + "0", "Changelog", false, entries, EXPERIMENTAL_TABS ),
		{ kind: "none" }
	);

	// On: unread release draws the "i What's New" button and opens Changelog on click.
	assert.equal( hud.hasUnread( "2026.12.18", true ), true );
	const onFrame = emptyFrame();
	assert.ok(
		hud.drawInfoButton( onFrame, {
			x: 1100,
			y: 200,
			release: "2026.12.18",
			enabled: true,
			nowMs: 1000,
			hover: null,
			pressed: null
		} ).length > 0
	);
	assert.equal( onFrame.controls[0]?.id, WHATS_NEW_OPEN_ID );
	assert.deepEqual( hud.activate( WHATS_NEW_OPEN_ID, "", true, entries, EXPERIMENTAL_TABS ), {
		kind: "open-changelog"
	} );

	// Marking seen persists to storage and hides the unread badge until a newer release arrives.
	hud.markSeen( "2026.12.18" );
	assert.equal( storage.getItem( WHATS_NEW_SEEN_KEY ), "2026.12.18" );
	assert.equal( hud.hasUnread( "2026.12.18", true ), false );
	assert.equal( hud.hasUnread( "2026.12.19", true ), true );

	// Clicking "Show me" on PR 6573 jumps to Experimental Pets tab and starts the option spotlight.
	const show = hud.activate( WHATS_NEW_SHOW_PREFIX + "0", "Changelog", true, entries, EXPERIMENTAL_TABS );
	assert.equal( show.kind, "focus-experimental" );
	assert.equal( hud.active()?.phase, "option" );
	assert.equal( hud.active()?.controlId, "experimental-pet-bag-actions" );

	// Leaving Changelog via Show me does NOT mark the release seen yet (so remaining items stay accessible).
	hud.onPanelChange( "Changelog", "Experimental", "2026.12.19" );
	assert.equal( hud.hasUnread( "2026.12.19", true ), true );

	// Spotlight draws border + callout + "< Back" and "Got it" buttons when the target control is in the frame.
	const spotFrame = emptyFrame();
	spotFrame.controls.push( {
		id: "experimental-pet-bag-actions",
		label: "Pickup pet transfer & auto-sell",
		rect: [ 100, 200, 312, 44 ],
		kind: "button"
	} );
	assert.ok(
		hud.drawSpotlight( spotFrame, {
			enabled: true,
			nowMs: 1000,
			viewportW: 1280,
			viewportH: 720,
			hover: null,
			pressed: null
		} ).length > 0
	);
	assert.ok( spotFrame.controls.some( c => c.id === WHATS_NEW_BACK_ID ) );
	assert.ok( spotFrame.controls.some( c => c.id === WHATS_NEW_DISMISS_ID ) );
	assert.deepEqual( hud.activate( WHATS_NEW_BACK_ID, "Experimental", true, entries, EXPERIMENTAL_TABS ), {
		kind: "open-changelog"
	} );

	// Toggling the highlighted option advances the spotlight to Step 2/2 (Confirm).
	hud.onControlActivated( "experimental-pet-bag-actions" );
	assert.equal( hud.active()?.phase, "confirm" );

	// Clicking Confirm clears the spotlight; closing Changelog normally marks the release seen.
	hud.onControlActivated( EXPERIMENTAL_CONFIRM_ID );
	assert.equal( hud.active(), null );
	hud.onPanelChange( "Changelog", "", "2026.12.19" );
	assert.equal( hud.hasUnread( "2026.12.19", true ), false );
});
