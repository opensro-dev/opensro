/*
===========================================================================

experimental-origin.test.mjs - every Experimental row names its origin

#5934 gives every port-only switch one typed origin: later-native,
custom, tuning or port-fix. This file holds the client gate, and the
pinned list of rows that predate the field; the classification
follow-up labels those rows and deletes their lines here.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { EXPERIMENTAL_TABS, experimentalRows } = await import(
	"../../src/engine/foundation/ui/experimental-tabs.ts"
);

// An origin as #5934 spells it; a later-native version is "v", then
// dot-separated numbers, as the game data writes it ("v1.696").
const ORIGIN_PATTERN = /^(custom|tuning|port-fix|later-native:v\d+(?:\.\d+)*)$/;

// Rows that predate the origin field (#5934), alphabetical by row id.
const UNCLASSIFIED_ROW_IDS = new Set( [
	"experimental-ambient-occlusion",
	"experimental-anisotropic-filtering",
	"experimental-attendance-calendar",
	"experimental-auto-select",
	"experimental-bc7-textures",
	"experimental-break-notices",
	"experimental-chat-item-links",
	"experimental-chat-timestamps",
	"experimental-christmas-carols",
	"experimental-compressed-textures",
	"experimental-developer-diagnostics",
	"experimental-drop-plus-notices",
	"experimental-dungeon-footsteps",
	"experimental-dynamic-ranking",
	"experimental-dynamic-sun",
	"experimental-enchant-sparks",
	"experimental-event-calendar",
	"experimental-event-chat-tab",
	"experimental-exchange-click-shortcuts",
	"experimental-float-bloom",
	"experimental-guide-waypoint",
	"experimental-guild-gp-history",
	"experimental-hd-textures",
	"experimental-hdr-tone-map",
	"experimental-height-fog",
	"experimental-hide-weather",
	"experimental-highlight-event-notices",
	"experimental-homing-projectiles",
	"experimental-job-honor",
	"experimental-job-kill-notices",
	"experimental-main-menu",
	"experimental-maintenance-notice",
	"experimental-mall-categories",
	"experimental-monster-guide",
	"experimental-msaa",
	"experimental-notice-links",
	"experimental-other-player-effects",
	"experimental-per-pixel-lighting",
	"experimental-pet-click-opens-window",
	"experimental-pet-filter-alchemy",
	"experimental-pet-filter-equipment",
	"experimental-pet-filter-gold",
	"experimental-pet-filter-other",
	"experimental-pet-filter-potions",
	"experimental-pet-pickup-filter",
	"experimental-phone-render-cap",
	"experimental-player-menu-on-click",
	"experimental-post-processing",
	"experimental-predicted-queued-cast",
	"experimental-predicted-run-up",
	"experimental-quest-tracker-markers",
	"experimental-render-scale",
	"experimental-safe-loading-screen",
	"experimental-scene-fxaa",
	"experimental-seal-under-heading",
	"experimental-server-event-reopen",
	"experimental-set-bonus-tooltip",
	"experimental-short-notices",
	"experimental-silk-history",
	"experimental-sky-detail",
	"experimental-smallest-ammo-stack",
	"experimental-smooth-camera",
	"experimental-sro-macro",
	"experimental-staff-nameplate-fx",
	"experimental-sun-drop-marker",
	"experimental-sun-shadow",
	"experimental-touch-inspect",
	"experimental-transport-auto-potion",
	"experimental-ui-scale",
	"experimental-unique-damage-rank",
	"experimental-unique-history",
	"experimental-unique-spawn-points",
	"experimental-unique-status",
	"experimental-unlimited-zoom",
	"experimental-v-hides-companions",
	"experimental-v1696-interface",
	"experimental-warp-arrival-sound",
	"experimental-web-transport",
	"experimental-whole-game-install"
] );

/*
================
assertOrigin

One row against the origin gate (#5934).
================
*/
function assertOrigin( row ) {
	if ( row.origin === undefined ) {
		assert.ok(
			UNCLASSIFIED_ROW_IDS.has( row.id ),
			`${row.id} has no origin; a new row names its origin (#5934)`
		);
		return;
	}
	assert.match(
		row.origin,
		ORIGIN_PATTERN,
		`${row.id} origin ${row.origin} is not custom, tuning, port-fix or later-native:<version>`
	);
	assert.ok(
		!UNCLASSIFIED_ROW_IDS.has( row.id ),
		`${row.id} is classified now; drop it from UNCLASSIFIED_ROW_IDS`
	);
}

test("every experimental row names a valid origin or is pinned unclassified", () => {
	const rows = EXPERIMENTAL_TABS.flatMap( experimentalRows );
	const seen = new Set( rows.map( row => row.id ) );
	for ( const row of rows ) {
		assertOrigin( row );
	}
	for ( const id of UNCLASSIFIED_ROW_IDS ) {
		assert.ok( seen.has( id ), `unclassified list names ${id}, which is no longer a row` );
	}
});
