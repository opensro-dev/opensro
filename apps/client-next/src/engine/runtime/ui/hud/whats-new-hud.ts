/*
===========================================================================

whats-new-hud.ts - "What's New" unread badge and guided option spotlight

Port-only, custom. The existing Features button owns the notification.
This module remembers the last viewed release and highlights an option
only while the player follows a Changelog guide.

===========================================================================
*/
import { noteLines } from "@/engine/foundation/ui/text-lines";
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
	WHATS_NEW_NEXT_ID,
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
const DARK_BG: Color = [ 0.045, 0.075, 0.10, 1 ];
const EDGE: Color = [ .23, .42, .44, 1 ];
const GOLD_TEXT: Color = [ 1, 0.88, 0.52, 1 ];
const WHITE: Color = [ 0.96, 0.95, 0.92, 1 ];
const BTN_NORMAL: Color = [ 0.24, 0.19, 0.11, 1 ];
const BTN_HOVER: Color = [ 0.34, 0.27, 0.15, 1 ];
const BTN_PRESS: Color = [ 0.18, 0.14, 0.08, 1 ];
const ACCENT: Color = [ .45, .95, .84, 1 ];
const HIGHLIGHT: Color = [ .15, .95, .8, .13 ];
const CARD_WIDTH = 630;
const MARGIN = 6;
const GAP = 14;
const ROW = 17;
const PAD = 12;
const TEXT_TOP = 34;
const BUTTON_W = 94;
const BUTTON_H = 26;
const BORDER = 1;
const STROKE = 2;
const PROGRESS_H = 3;
const STATUS_W = 46;
const STEP_W = 48;
const PRIMARY: Color = [ .08, .27, .26, 1 ];
const PRIMARY_HOVER: Color = [ .10, .38, .36, 1 ];
const SECONDARY: Color = [ .07, .12, .15, 1 ];
const STEP_HINT = "Change the highlighted setting, or press Next to keep it.";
const MIN_HEIGHT = PAD * 2 + BUTTON_H * 2 + MARGIN;
const FIRST_HEIGHT = MIN_HEIGHT + BUTTON_H + MARGIN;
const CARD_ID = "whats-new-guide-card";

interface GuidePaint {
	readonly frame: UiFrame;
	readonly texts: WhatsNewTextOp[];
	readonly hover: string | null;
	readonly pressed: string | null;
}

export interface ActiveWhatsNewGuide {
	readonly guide: FeatureGuide;
	readonly controlId: string;
	readonly phase: "option" | "confirm";
}

/*
================
browserStorage

A sandboxed browser can throw on access to the storage property itself.
================
*/
function browserStorage() {
	try {
		return globalThis.localStorage;
	} catch {
		return undefined;
	}
}

/*
================
readSeen
================
*/
function readSeen( storage: Pick<Storage, "getItem"> | undefined ): string {
	try {
		return storage?.getItem( WHATS_NEW_SEEN_KEY ) ?? "";
	} catch {
		return "";
	}
}

/*
================
writeSeen
================
*/
function writeSeen( storage: Pick<Storage, "setItem"> | undefined, release: string ) {
	try {
		storage?.setItem( WHATS_NEW_SEEN_KEY, release );
	} catch {
		// Ignore restricted storage; in-memory seenRelease still prevents repeat badges.
	}
}

/*
================
pushRect
================
*/
function pushRect( frame: UiFrame, rect: UiRect, color: Color ) {
	frame.quads.push( { rect, color, texture: "", uv: FULL_UV, clip: frame.full } );
}

/*
================
pushBorder
================
*/
function pushBorder( frame: UiFrame, [x, y, w, h]: UiRect, thickness: number, color: Color ) {
	pushRect( frame, [ x, y, w, thickness ], color );
	pushRect( frame, [ x, y + h - thickness, w, thickness ], color );
	pushRect( frame, [ x, y + thickness, thickness, Math.max( 0, h - thickness * 2 ) ], color );
	pushRect( frame, [ x + w - thickness, y + thickness, thickness, Math.max( 0, h - thickness * 2 ) ], color );
}

/*
================
guideButton

The high-contrast button advances the guide without changing a preference.
================
*/
function guideButton( paint: GuidePaint, id: string, label: string, rect: UiRect ) {
	const { frame, texts, hover, pressed } = paint;
	const primary = id === WHATS_NEW_NEXT_ID;
	const normal = primary ? PRIMARY : SECONDARY;
	const focus = primary ? PRIMARY_HOVER : BTN_HOVER;
	pushRect( frame, rect, pressed === id ? BTN_PRESS : hover === id ? focus : normal );
	pushBorder( frame, rect, BORDER, primary ? ACCENT : EDGE );
	texts.push( { value: label, rect, clip: rect, color: primary ? WHITE : GOLD_TEXT, hAlign: 1, vAlign: 1 } );
	frame.controls.push( { id, label, rect, kind: "button" } );
}

/*
================
guideHeader

Show the draft value if the selected control is a toggle.
================
*/
function guideHeader( paint: GuidePaint, card: UiRect, guide: ActiveWhatsNewGuide, selected?: boolean ) {
	const [x, y, w] = card, choosing = guide.phase === "option";
	const left = x + PAD, top = y + PAD, right = x + w - PAD - BUTTON_W - PAD;
	const progress: UiRect = [ x, y, choosing ? Math.floor( w / 2 ) : w, PROGRESS_H ];
	pushRect( paint.frame, progress, ACCENT );
	const step: UiRect = [ left, top, STEP_W, ROW ];
	paint.texts.push( {
		value: choosing ? "1 / 2" : "2 / 2",
		rect: step,
		clip: card,
		color: ACCENT,
		hAlign: 0,
		vAlign: 1
	} );
	const title: UiRect = [ left + STEP_W, top, right - left - STEP_W - STATUS_W, ROW ];
	paint.texts.push( {
		value: guide.guide.title,
		rect: title,
		clip: title,
		color: GOLD_TEXT,
		hAlign: 0,
		vAlign: 1,
		overflow: "ellipsis"
	} );
	if ( selected === undefined ) return;
	const badge: UiRect = [ right - STATUS_W, top, STATUS_W, ROW ];
	pushRect( paint.frame, badge, selected ? PRIMARY : BTN_NORMAL );
	paint.texts.push( {
		value: selected ? "ON" : "OFF",
		rect: badge,
		clip: card,
		color: selected ? ACCENT : GOLD_TEXT,
		hAlign: 1,
		vAlign: 1
	} );
}

/*
================
createWhatsNewHud
================
*/
export function createWhatsNewHud(
	storage: Pick<Storage, "getItem" | "setItem"> | undefined = browserStorage()
) {
	let seenRelease = readSeen( storage );
	let current: ActiveWhatsNewGuide | null = null;

	return {
		seenRelease: () => seenRelease,
		hasUnread( release: string ): boolean {
			return isReleaseUnseen( release, seenRelease );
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
			if ( previousPanel === "Changelog" && nextPanel !== "Changelog" && release ) {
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
			if ( id === WHATS_NEW_NEXT_ID ) {
				current = { ...current, phase: "confirm" };
				return true;
			}
			if ( id === WHATS_NEW_BACK_ID && current.phase === "confirm" ) {
				current = { ...current, phase: "option" };
				return true;
			}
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
			entries: readonly ChangelogEntry[],
			tabs: readonly ExperimentalTab[]
		):
			| { readonly kind: "none" | "handled" | "open-changelog"; }
			| { readonly kind: "focus-experimental"; readonly tabIndex: number; readonly scroll: number; } {
			if ( this.onControlActivated( id ) ) return { kind: "handled" };
			if ( current && id === WHATS_NEW_BACK_ID ) return { kind: "open-changelog" };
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
		drawSpotlight

		Highlight the option or the real Confirm button. Navigation never saves.
		================
		*/
		drawSpotlight(
			frame: UiFrame,
			opts: {
				readonly nowMs: number;
				readonly viewportW: number;
				readonly measure?: ( value: string ) => number;
				readonly viewportH: number;
				readonly hover: string | null;
				readonly pressed: string | null;
			}
		): WhatsNewTextOp[] {
			if ( !current ) return [];
			const choosing = current.phase === "option";
			const { controlId } = current;
			const option = frame.controls.find( c => c.id === controlId );
			const save = frame.controls.find( c => c.id === EXPERIMENTAL_CONFIRM_ID );
			const control = choosing ? option : save;
			if ( !control ) return [];
			const [tx, ty, tw, th] = control.rect;
			pushRect( frame, control.rect, HIGHLIGHT );
			pushBorder( frame, [ tx - STROKE, ty - STROKE, tw + STROKE * 2, th + STROKE * 2 ], STROKE, ACCENT );
			const confirm = save?.rect;
			const width = Math.min( CARD_WIDTH, opts.viewportW - MARGIN * 2 );
			const center = confirm ? confirm[0] + confirm[2] / 2 : tx + tw / 2;
			const cx = Math.max(
				MARGIN,
				Math.min( opts.viewportW - width - MARGIN, Math.round( center - width / 2 ) )
			);
			const available = width - PAD * 2 - BUTTON_W - PAD;
			const hint = choosing ? current.guide.hint : WHATS_NEW_CONFIRM_HINT;
			const measure = opts.measure;
			const lines = noteLines( hint, available, measure );
			const instruction = choosing ? noteLines( STEP_HINT, available, measure ) : [];
			const height = Math.max(
				choosing ? FIRST_HEIGHT : MIN_HEIGHT,
				TEXT_TOP + (lines.length + instruction.length) * ROW + PAD
			);
			const bottom = (confirm?.[1] ?? opts.viewportH) - height - GAP;
			const preferred = bottom >= ty + th + GAP || !choosing ? bottom : ty - height - GAP;
			const cy = Math.max( MARGIN, preferred >= MARGIN ? preferred : Math.min( bottom, ty + th + GAP ) );
			const card: UiRect = [ cx, cy, width, height ];
			pushRect( frame, card, DARK_BG );
			pushBorder( frame, card, BORDER, EDGE );
			const texts: WhatsNewTextOp[] = [];
			const paint = { frame, texts, hover: opts.hover, pressed: opts.pressed };
			guideHeader( paint, card, current, option?.selected );
			[ ...lines, ...instruction ].forEach( ( value, index ) =>
				texts.push( {
					value,
					rect: [ cx + PAD, cy + TEXT_TOP + ROW * index, available, ROW ],
					clip: card,
					color: index < lines.length ? WHITE : ACCENT,
					hAlign: 0,
					vAlign: 1
				} )
			);
			frame.blocks.push( card );
			frame.controls.push( { id: CARD_ID, label: "Setting guide", rect: card, kind: "button" } );
			const right = cx + width - PAD - BUTTON_W;
			const first: UiRect = [ right, cy + PAD, BUTTON_W, BUTTON_H ];
			const last: UiRect = [ right, cy + height - PAD - BUTTON_H, BUTTON_W, BUTTON_H ];
			guideButton( paint, choosing ? WHATS_NEW_NEXT_ID : WHATS_NEW_BACK_ID, choosing ? "Next" : "Back", first );
			guideButton( paint, WHATS_NEW_DISMISS_ID, "Close guide", last );
			if ( choosing ) {
				guideButton( paint, WHATS_NEW_BACK_ID, "Changelog", [
					right,
					cy + PAD + BUTTON_H + MARGIN,
					BUTTON_W,
					BUTTON_H
				] );
			}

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
	const raw = id.slice( WHATS_NEW_SHOW_PREFIX.length );
	if ( !/^\d+$/.test( raw ) ) return null;
	const index = Number( raw );
	if ( !Number.isInteger( index ) || index < 0 ) return null;
	const entry = entries[entries.length - 1 - index];
	if ( !entry ) return null;
	const guide = guideForChangelogEntry( entry );
	if ( !guide ) return null;
	const location = locateExperimentalRow( tabs, guide.key );
	return location ? { guide, location } : null;
}
