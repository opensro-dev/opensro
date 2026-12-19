/*
===========================================================================

whats-new-hud.ts - "What's New" unread badge and guided option spotlight

Port-only, custom (gated on Experimental whatsNewGuide). Tracks which
published catalogue release the player has acknowledged, draws a compact
"i What's New" info button when a newer release arrives, and renders a
pulsing highlight border + callout card when a player clicks "Show me" on
a Changelog note.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { ChangelogEntry } from "@/engine/foundation/ui/changelog";
import type { ExperimentalTab } from "@/engine/foundation/ui/experimental-row";
import type { UiFrame } from "../frame/frame-contract";
import {
	EXPERIMENTAL_CONFIRM_ID,
	type ExperimentalRowLocation,
	type FeatureGuide,
	guideForChangelogEntry,
	isReleaseUnseen,
	locateExperimentalRow,
	WHATS_NEW_BACK_ID,
	WHATS_NEW_CONFIRM_HINT,
	WHATS_NEW_DISMISS_ID,
	WHATS_NEW_OPEN_ID,
	WHATS_NEW_SEEN_KEY,
	WHATS_NEW_SHOW_PREFIX
} from "@/engine/foundation/ui/whats-new-guide";

type Color = UiQuad["color"];

export interface WhatsNewTextOp {
	readonly value: string;
	readonly rect: UiRect;
	readonly clip: UiRect;
	readonly color: Color;
	readonly hAlign: number;
	readonly vAlign: number;
	readonly overflow?: "ellipsis" | "clip";
}

const FULL_UV: UiRect = [ 0, 0, 1, 1 ];
const DARK_BG: Color = [ 0.08, 0.07, 0.05, 0.94 ];
const BORDER_DARK: Color = [ 0.12, 0.09, 0.04, 1 ];
const GOLD_BRIGHT: Color = [ 0.98, 0.86, 0.45, 1 ];
const GOLD_TEXT: Color = [ 1, 0.88, 0.52, 1 ];
const WHITE: Color = [ 0.96, 0.95, 0.92, 1 ];
const BTN_NORMAL: Color = [ 0.24, 0.19, 0.11, 1 ];
const BTN_HOVER: Color = [ 0.34, 0.27, 0.15, 1 ];
const BTN_PRESS: Color = [ 0.18, 0.14, 0.08, 1 ];
const INFO_WIDTH = 104;
const INFO_HEIGHT = 24;
const CARD_WIDTH = 336;
const CARD_HEIGHT = 78;

export interface ActiveWhatsNewGuide {
	readonly guide: FeatureGuide;
	readonly controlId: string;
	readonly phase: "option" | "confirm";
}

function readSeen( storage: Pick<Storage, "getItem"> | undefined ): string {
	try {
		return storage?.getItem( WHATS_NEW_SEEN_KEY ) ?? "";
	} catch {
		return "";
	}
}

function writeSeen( storage: Pick<Storage, "setItem"> | undefined, release: string ) {
	try {
		storage?.setItem( WHATS_NEW_SEEN_KEY, release );
	} catch {
		// Ignore restricted storage; in-memory seenRelease still prevents repeat badges.
	}
}

function pushRect( frame: UiFrame, rect: UiRect, color: Color ) {
	frame.quads.push( { rect, color, texture: "", uv: FULL_UV, clip: frame.full } );
}

function pushBorder( frame: UiFrame, [x, y, w, h]: UiRect, thickness: number, color: Color ) {
	pushRect( frame, [ x, y, w, thickness ], color );
	pushRect( frame, [ x, y + h - thickness, w, thickness ], color );
	pushRect( frame, [ x, y + thickness, thickness, Math.max( 0, h - thickness * 2 ) ], color );
	pushRect( frame, [ x + w - thickness, y + thickness, thickness, Math.max( 0, h - thickness * 2 ) ], color );
}

function splitTwoLines( message: string, maxChars = 48 ): [string, string] {
	if ( message.length <= maxChars ) return [ message, "" ];
	const cut = message.lastIndexOf( " ", maxChars );
	if ( cut <= 0 ) return [ message.slice( 0, maxChars ), message.slice( maxChars ) ];
	return [ message.slice( 0, cut ), message.slice( cut + 1 ) ];
}

/*
================
createWhatsNewHud
================
*/
export function createWhatsNewHud(
	storage: Pick<Storage, "getItem" | "setItem"> | undefined = typeof localStorage !== "undefined" ?
		localStorage :
		undefined
) {
	let seenRelease = readSeen( storage );
	let current: ActiveWhatsNewGuide | null = null;

	return {
		seenRelease: () => seenRelease,
		hasUnread( release: string, enabled: boolean ): boolean {
			return enabled && isReleaseUnseen( release, seenRelease );
		},
		markSeen( release: string ) {
			if ( !release || release === seenRelease ) return;
			seenRelease = release;
			writeSeen( storage, release );
		},
		active: () => current,
		start( guide: FeatureGuide, location: ExperimentalRowLocation ) {
			current = { guide, controlId: location.controlId, phase: "option" };
		},
		stop() {
			current = null;
		},
		onPanelChange( previousPanel: string, nextPanel: string, release = "" ) {
			if ( previousPanel === "Changelog" && nextPanel !== "Changelog" && !current && release ) {
				this.markSeen( release );
			}
			if ( nextPanel !== "Experimental" ) current = null;
		},
		onControlActivated( id: string ): boolean {
			if ( id === WHATS_NEW_DISMISS_ID ) {
				current = null;
				return true;
			}
			if ( !current ) return false;
			if (
				current.phase === "option" &&
				(id === current.controlId ||
					current.guide.key === "petGearFilter" && id === "experimental-pet-gear-filter:open")
			) {
				current = { ...current, phase: "confirm" };
				return false;
			}
			if ( id === EXPERIMENTAL_CONFIRM_ID || id === "experimental-cancel" ) {
				current = null;
			}
			return false;
		},
		/*
		================
		activate

		Routes What's New button / Show-me / Dismiss activations into a single
		action result for ui.ts.
		================
		*/
		activate(
			id: string,
			panel: string,
			enabled: boolean,
			entries: readonly ChangelogEntry[],
			tabs: readonly ExperimentalTab[]
		):
			| { readonly kind: "none" | "handled" | "open-changelog"; }
			| { readonly kind: "focus-experimental"; readonly tabIndex: number; readonly scroll: number; } {
			if ( this.onControlActivated( id ) ) return { kind: "handled" };
			if ( !enabled ) return { kind: "none" };
			if ( id === WHATS_NEW_OPEN_ID || id === WHATS_NEW_BACK_ID ) return { kind: "open-changelog" };
			if ( panel === "Changelog" && id.startsWith( WHATS_NEW_SHOW_PREFIX ) ) {
				const hit = resolveWhatsNewShow( id, entries, tabs );
				if ( hit ) {
					current = { guide: hit.guide, controlId: hit.location.controlId, phase: "option" };
					return { kind: "focus-experimental", tabIndex: hit.location.tabIndex, scroll: hit.location.scroll };
				}
				return { kind: "handled" };
			}
			return { kind: "none" };
		},
		/*
		================
		drawOverlay

		Draws both the unread "i What's New" button and any active option
		spotlight in a single call from ui.ts.
		================
		*/
		drawOverlay(
			frame: UiFrame,
			opts: {
				readonly enabled: boolean;
				readonly release: string;
				readonly nowMs: number;
				readonly viewportW: number;
				readonly viewportH: number;
				readonly infoY: number;
				readonly hover: string | null;
				readonly pressed: string | null;
			}
		): WhatsNewTextOp[] {
			if ( !opts.enabled ) {
				current = null;
				return [];
			}
			return [
				...this.drawInfoButton( frame, {
					x: Math.max( 8, opts.viewportW - INFO_WIDTH - 10 ),
					y: opts.infoY,
					release: opts.release,
					enabled: true,
					nowMs: opts.nowMs,
					hover: opts.hover,
					pressed: opts.pressed
				} ),
				...this.drawSpotlight( frame, {
					enabled: true,
					nowMs: opts.nowMs,
					viewportW: opts.viewportW,
					viewportH: opts.viewportH,
					hover: opts.hover,
					pressed: opts.pressed
				} )
			];
		},
		/*
		================
		drawInfoButton

		Compact "i What's New" HUD button drawn near the top-right when a new
		server release has not yet been seen.
		================
		*/
		drawInfoButton(
			frame: UiFrame,
			opts: {
				readonly x: number;
				readonly y: number;
				readonly release: string;
				readonly enabled: boolean;
				readonly nowMs: number;
				readonly hover: string | null;
				readonly pressed: string | null;
			}
		): WhatsNewTextOp[] {
			if ( !opts.enabled || !isReleaseUnseen( opts.release, seenRelease ) ) return [];
			const rect: UiRect = [ opts.x, opts.y, INFO_WIDTH, INFO_HEIGHT ];
			const pulse = 0.55 + 0.45 * Math.sin( opts.nowMs / 320 );
			const isHover = opts.hover === WHATS_NEW_OPEN_ID;
			const isPress = isHover && opts.pressed === WHATS_NEW_OPEN_ID;
			pushRect( frame, rect, isPress ? BTN_PRESS : isHover ? BTN_HOVER : DARK_BG );
			pushBorder( frame, rect, 1, [ GOLD_BRIGHT[0], GOLD_BRIGHT[1], GOLD_BRIGHT[2], 0.65 + 0.35 * pulse ] );
			const badge: UiRect = [ opts.x + 6, opts.y + 4, 16, 16 ];
			pushRect( frame, badge, [ 0.78, 0.6, 0.22, 0.85 + 0.15 * pulse ] );
			pushBorder( frame, badge, 1, BORDER_DARK );
			const labelRect: UiRect = [ opts.x + 25, opts.y, INFO_WIDTH - 29, INFO_HEIGHT ];
			frame.blocks.push( rect );
			frame.controls.push( { id: WHATS_NEW_OPEN_ID, label: "What's New", rect, kind: "button" } );
			return [
				{ value: "i", rect: badge, clip: badge, color: DARK_BG, hAlign: 1, vAlign: 1 },
				{ value: "What's New", rect: labelRect, clip: labelRect, color: GOLD_TEXT, hAlign: 0, vAlign: 1 }
			];
		},
		/*
		================
		drawSpotlight

		Highlights the active guide's target control (Experimental option or
		Confirm button) with a pulsing gold border and callout tooltip card.
		================
		*/
		drawSpotlight(
			frame: UiFrame,
			opts: {
				readonly enabled: boolean;
				readonly nowMs: number;
				readonly viewportW: number;
				readonly viewportH: number;
				readonly hover: string | null;
				readonly pressed: string | null;
			}
		): WhatsNewTextOp[] {
			if ( !opts.enabled || !current ) {
				if ( !opts.enabled ) current = null;
				return [];
			}
			const targetId = current.phase === "option" ? current.controlId : EXPERIMENTAL_CONFIRM_ID;
			const control = frame.controls.find( c => c.id === targetId );
			if ( !control ) return [];
			const [tx, ty, tw, th] = control.rect;
			const pulse = 0.5 + 0.5 * Math.sin( opts.nowMs / 220 );
			const glowRect: UiRect = [ tx - 3, ty - 3, tw + 6, th + 6 ];
			pushRect( frame, [ tx, ty, tw, th ], [ 1, 0.84, 0.35, 0.1 + 0.1 * pulse ] );
			pushBorder( frame, glowRect, 2, [ 1, 0.86, 0.38, 0.65 + 0.35 * pulse ] );

			const cx = Math.max( 8, Math.min( opts.viewportW - CARD_WIDTH - 8, tx ) );
			const aboveY = ty - CARD_HEIGHT - 10;
			const cy = aboveY >= 8 ? aboveY : Math.min( opts.viewportH - CARD_HEIGHT - 8, ty + th + 10 );
			const card: UiRect = [ cx, cy, CARD_WIDTH, CARD_HEIGHT ];
			pushRect( frame, card, DARK_BG );
			pushBorder( frame, card, 1, GOLD_BRIGHT );

			const stepLabel = current.phase === "option" ?
				`Step 1/2: ${current.guide.title}` :
				`Step 2/2: Save ${current.guide.title}`;
			const [line1, line2] = splitTwoLines(
				current.phase === "option" ? current.guide.hint : WHATS_NEW_CONFIRM_HINT
			);
			const texts: WhatsNewTextOp[] = [
				{
					value: stepLabel,
					rect: [ cx + 10, cy + 6, CARD_WIDTH - 128, 16 ],
					clip: card,
					color: GOLD_TEXT,
					hAlign: 0,
					vAlign: 1,
					overflow: "ellipsis"
				},
				{
					value: line1,
					rect: [ cx + 10, cy + 28, CARD_WIDTH - 20, 16 ],
					clip: card,
					color: WHITE,
					hAlign: 0,
					vAlign: 1,
					overflow: "ellipsis"
				}
			];
			if ( line2 ) {
				texts.push( {
					value: line2,
					rect: [ cx + 10, cy + 48, CARD_WIDTH - 20, 16 ],
					clip: card,
					color: WHITE,
					hAlign: 0,
					vAlign: 1,
					overflow: "ellipsis"
				} );
			}
			const backRect: UiRect = [ cx + CARD_WIDTH - 114, cy + 6, 52, 18 ];
			const backHover = opts.hover === WHATS_NEW_BACK_ID;
			const backPress = backHover && opts.pressed === WHATS_NEW_BACK_ID;
			pushRect( frame, backRect, backPress ? BTN_PRESS : backHover ? BTN_HOVER : BTN_NORMAL );
			pushBorder( frame, backRect, 1, GOLD_BRIGHT );
			texts.push( { value: "< Back", rect: backRect, clip: backRect, color: GOLD_TEXT, hAlign: 1, vAlign: 1 } );
			const dismissRect: UiRect = [ cx + CARD_WIDTH - 58, cy + 6, 50, 18 ];
			const isHover = opts.hover === WHATS_NEW_DISMISS_ID;
			const isPress = isHover && opts.pressed === WHATS_NEW_DISMISS_ID;
			pushRect( frame, dismissRect, isPress ? BTN_PRESS : isHover ? BTN_HOVER : BTN_NORMAL );
			pushBorder( frame, dismissRect, 1, GOLD_BRIGHT );
			texts.push( {
				value: "Got it",
				rect: dismissRect,
				clip: dismissRect,
				color: GOLD_TEXT,
				hAlign: 1,
				vAlign: 1
			} );
			frame.blocks.push( card );
			frame.controls.push(
				{ id: WHATS_NEW_BACK_ID, label: "Back to What's New", rect: backRect, kind: "button" },
				{ id: WHATS_NEW_DISMISS_ID, label: "Got it", rect: dismissRect, kind: "button" }
			);
			return texts;
		}
	};
}

/*
================
resolveWhatsNewShow

Resolves a "whats-new-show:<index>" click from the Changelog window into its
FeatureGuide and Experimental tab/scroll location, or null if not listed.
================
*/
export function resolveWhatsNewShow(
	id: string,
	entries: readonly ChangelogEntry[],
	tabs: readonly ExperimentalTab[]
): { readonly guide: FeatureGuide; readonly location: ExperimentalRowLocation; } | null {
	if ( !id.startsWith( WHATS_NEW_SHOW_PREFIX ) ) return null;
	const index = Number( id.slice( WHATS_NEW_SHOW_PREFIX.length ) );
	if ( !Number.isInteger( index ) || index < 0 ) return null;
	const newest = [ ...entries ].reverse();
	const entry = newest[index];
	if ( !entry ) return null;
	const guide = guideForChangelogEntry( entry );
	if ( !guide ) return null;
	const location = locateExperimentalRow( tabs, guide.key );
	return location ? { guide, location } : null;
}
