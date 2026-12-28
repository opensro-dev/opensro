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
	WHATS_NEW_NEXT_ID,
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

	assert.equal( locateExperimentalRow( [], "petBagActions" ), null );
});

test("Changelog guides only appear for available options and badge the existing menu", () => {
	const entries = [
		{ date: "2026-12-17", area: "Server", text: "Fixed town NPC pathing.", pr: 6500 },
		{ date: "2026-12-18", area: "UI", text: "Added pick pet transfer and auto-sell.", pr: 6573 }
	];
	const state = { status: /** @type {const} */ ("ready"), release: "2026.12.18", entries };

	// The relevant feature is hidden on this shard.
	const opsOff = changelogView( { origin: [ 0, 0 ], tile: "", state, tabs: [] } );
	assert.equal( opsOff.some( op => op.kind === "button" ), false );

	// On: newest-first index 0 is PR 6573 -> gets a "Show me" button; index 1 (NPC pathing) gets none.
	const opsOn = changelogView( { origin: [ 0, 0 ], tile: "", state, tabs: EXPERIMENTAL_TABS } );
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

test("the menu tracks releases and Show me spotlights an option without changing it", () => {
	const storage = memoryStorage();
	const hud = createWhatsNewHud( storage );
	const entries = [
		{ date: "2026-12-18", area: "UI", text: "Added pick pet transfer and auto-sell.", pr: 6573 }
	];

	assert.equal( isReleaseUnseen( "2026.12.18", "" ), true );
	assert.equal( isReleaseUnseen( "2026.12.18", "2026.12.18" ), false );

	assert.equal( hud.hasUnread( "2026.12.18" ), true );
	assert.equal( hud.activate( WHATS_NEW_SHOW_PREFIX + "0", "Changelog", entries, [] ).kind, "handled" );
	assert.equal( hud.active(), null );

	// Marking seen persists to storage and hides the unread badge until a newer release arrives.
	hud.markSeen( "2026.12.18" );
	assert.equal( storage.getItem( WHATS_NEW_SEEN_KEY ), "2026.12.18" );
	assert.equal( hud.hasUnread( "2026.12.18" ), false );
	assert.equal( hud.hasUnread( "2026.12.19" ), true );

	// Clicking "Show me" on PR 6573 jumps to Experimental Pets tab and starts the option spotlight.
	const show = hud.activate( WHATS_NEW_SHOW_PREFIX + "0", "Changelog", entries, EXPERIMENTAL_TABS );
	assert.equal( show.kind, "focus-experimental" );
	assert.equal( hud.active()?.phase, "option" );
	assert.equal( hud.active()?.controlId, "experimental-pet-bag-actions" );

	// Leaving the loaded Changelog acknowledges its release. Back remains available.
	hud.onPanelChange( "Changelog", "Experimental", "2026.12.19" );
	assert.equal( hud.hasUnread( "2026.12.19" ), false );

	// Navigation and dismissal are separate actions.
	const spotFrame = emptyFrame();
	spotFrame.controls.push( {
		id: "experimental-pet-bag-actions",
		label: "Pickup pet transfer & auto-sell",
		rect: [ 100, 200, 312, 44 ],
		kind: "button"
	} );
	assert.ok(
		hud.drawSpotlight( spotFrame, {
			nowMs: 1000,
			viewportW: 1280,
			viewportH: 720,
			hover: null,
			pressed: null
		} ).length > 0
	);
	assert.ok( spotFrame.controls.some( c => c.id === WHATS_NEW_BACK_ID ) );
	assert.ok( spotFrame.controls.some( c => c.id === WHATS_NEW_DISMISS_ID ) );
	assert.ok( spotFrame.controls.some( c => c.id === WHATS_NEW_NEXT_ID && c.label === "Next" ) );
	assert.deepEqual( hud.activate( WHATS_NEW_BACK_ID, "Experimental", entries, EXPERIMENTAL_TABS ), {
		kind: "open-changelog"
	} );

	// Toggling the highlighted option advances the spotlight to Step 2/2 (Confirm).
	hud.onControlActivated( "experimental-pet-bag-actions" );
	assert.equal( hud.active()?.phase, "confirm" );

	// Clicking Confirm clears the spotlight; closing Changelog normally marks the release seen.
	hud.onControlActivated( EXPERIMENTAL_CONFIRM_ID );
	assert.equal( hud.active(), null );
	hud.onPanelChange( "Changelog", "", "2026.12.19" );
	assert.equal( hud.hasUnread( "2026.12.19" ), false );
});

test("Next keeps the Click bar choice, Back revisits it and Close guide dismisses either step", () => {
	const entries = [ { area: "Interface", text: "Click bar", date: "2026-12-27", pr: 6847 } ];
	const hud = createWhatsNewHud( memoryStorage() );
	const press = id => hud.activate( id, "Experimental", entries, EXPERIMENTAL_TABS );
	for ( const selected of [ false, true ] ) {
		hud.activate( WHATS_NEW_SHOW_PREFIX + "0", "Changelog", entries, EXPERIMENTAL_TABS );
		assert.equal( hud.active()?.controlId, "experimental-click-bar" );
		assert.equal( press( WHATS_NEW_NEXT_ID ).kind, "handled" );
		assert.equal( hud.active()?.phase, "confirm" );
		const frame = emptyFrame();
		frame.controls.push(
			{ id: "experimental-click-bar", label: "Click bar", kind: "button", selected, rect: [ 240, 150, 300, 40 ] },
			{ id: EXPERIMENTAL_CONFIRM_ID, label: "Confirm", kind: "button", rect: [ 320, 480, 80, 24 ] }
		);
		const texts = hud.drawSpotlight( frame, {
			nowMs: 0,
			viewportW: 720,
			viewportH: 540,
			hover: null,
			pressed: null
		} ).map( text => text.value );
		assert.ok( texts.includes( "2 / 2" ) );
		assert.ok( texts.includes( selected ? "ON" : "OFF" ) );
		assert.equal( frame.controls.some( c => c.id === WHATS_NEW_NEXT_ID ), false );
		assert.equal( press( WHATS_NEW_BACK_ID ).kind, "handled" );
		assert.equal( hud.active()?.phase, "option" );
		if ( selected ) press( WHATS_NEW_NEXT_ID );
		assert.equal( press( WHATS_NEW_DISMISS_ID ).kind, "handled" );
		assert.equal( hud.active(), null );
	}
});

test("an unavailable storage area cannot break the HUD or repeat a badge in the same session", () => {
	const blocked = () => {
		throw Error( "no storage" );
	};
	const hud = createWhatsNewHud( { getItem: blocked, setItem: blocked } );
	hud.onPanelChange( "Changelog", "", "" );
	assert.equal( hud.hasUnread( "current" ), true );
	hud.onPanelChange( "Changelog", "", "current" );
	assert.equal( hud.hasUnread( "current" ), false );
});
