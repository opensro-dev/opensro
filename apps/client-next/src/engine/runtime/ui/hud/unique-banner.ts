/*
===========================================================================

unique-banner.ts - the warning and notice banners' one current line

Each banner shows one line at a time. The latest notice replaces the
current one at once and restarts its timer (CIFNoticeWindow_LayoutAndShow
6B3180 arms 7000 ms; 6B30F0 fades over the final 2000 ms). The port-only
Experimental "Short notices" row shortens the notice banner to 5000 ms with
a 1000 ms fade. Port-only: a seal drop never cuts off a louder seal drop
still on screen, so a Star cannot erase a Sun, and neither a drop nor a
lower or failed reinforcement cuts off a "LEGENDARY!" one. A reinforcement success
wears the later client's centre plate (#3260) while its art is published.

Port-only, custom (SRO_SERVER_MISSIONS, Enraged Unique Hunt; owner
2026-12-12): the event's uniques appear in one tick, so their appearance
lines (UIIT_PORT_ENRAGED_UNIQUE_APPEAR) wait their turn instead of
replacing each other: first in, first shown, each for its whole native
time and fade. Only an Enraged line waits, and only behind another one;
every other line still replaces the current one at once. The chat and
the message log are not this banner's and stay immediate.

Port-only, custom (SRO_SERVER_MISSIONS; owner 2026-12-14): the Server
Mission lines one engine step sends (a reward event's start and its
bonus line) reach the client together, so the later would erase the
earlier before it was read. A mission line that comes within one step
of the mission line on screen waits its turn the same way; a later
mission line still replaces the current one.

===========================================================================
*/
import {
	SEAL_NOTICE_COLOR_MOON,
	type SystemNotice,
	legendaryPlus,
	outshoneByPlus,
	reinforceSuccessNotice,
	sealDropTierFromText
} from "@/engine/foundation/gameplay/system-notices";
import { noticeText } from "@/engine/foundation/ui/notice-text";
import { ENRAGED_APPEAR_KEY } from "@/engine/foundation/gameplay/unique-notices";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { BannerPlateStyle } from "@/engine/foundation/ui/unique-banner";
import type { UiTuning } from "@/engine/foundation/ui/ui-tuning";

export const uniqueBannerPaths = [ "corner", "edge", "edge2" ].map( part =>
	nativeImage( `Media/interface/ifcommon/com_warning_${part}.ddj` )
);
// 67d030 targets warning id 35, not the red notice sibling.
export const notificationBannerPaths = [ "corner", "edge", "edge2" ].map( part =>
	nativeImage( `Media/interface/ifcommon/com_notice_${part}.ddj` )
);
// The later client's centre plate family (#3260), published from the
// pinned v1.696 archive by scripts/vsro/import_v1696_centre_banner.py; the
// build without that archive never publishes it, and the row then
// keeps the native notice plate above.
export const centreBannerPaths = [ "corner", "edge", "edge2" ].map( part =>
	nativeImage( `Media/interface/ifcommon/com_center_${part}.ddj` )
);

/*
================
NoticeTiming

How long a banner line shows and how much of that time is its fade.
================
*/
export interface NoticeTiming {
	readonly showMs: number;
	readonly fadeMs: number;
}

// 6B3180's 0x1B58 and 6B30F0's final fade.
export const NATIVE_NOTICE_TIMING: NoticeTiming = { showMs: 7000, fadeMs: 2000 };
// Port-only, not native: the Experimental "Short notices" row (the balance
// advisor's ask, owner-approved 2026-10-15).
export const SHORT_NOTICE_TIMING: NoticeTiming = { showMs: 5000, fadeMs: 1000 };

/*
================
SealBannerStyle

A seal drop's banner weight (port-only, #1976): how loud the line is, so
the tiers read at a glance. Every tier wears the game's own banner art.
================
*/
export interface SealBannerStyle {
	readonly plate: readonly [number, number, number];
	readonly textRgb: readonly [number, number, number];
	readonly frame: BannerPlateStyle;
	readonly paths: readonly string[];
	readonly timing: NoticeTiming;
}

/*
================
argbTextRgb

A SEAL_NOTICE_COLOR_* word as a caption colour.
================
*/
function argbTextRgb( argb: number ): readonly [number, number, number] {
	return [ ((argb >>> 16) & 255) / 255, ((argb >>> 8) & 255) / 255, (argb & 255) / 255 ];
}

// The native notice's and warning's plates and caption (uniqueBannerQuads).
const NOTICE_PLATE = [ 128, 45, 67 ] as const;
export const WARNING_PLATE = [ 0, 52, 92 ] as const;
// The centre plate's own violet (0x540066), read off the v1.696 art's
// bytes the way the two plates above match their families' art.
const CENTRE_PLATE = [ 84, 0, 102 ] as const;
export const NOTICE_TEXT_RGB = [ 1, 1, 1 ] as const;
// Port-only, custom (SRO_SERVER_MISSIONS): a Server Mission notice wears
// the blue warning sibling's plate and art, white caption, on the notice
// row (owner: "la notice bleue au milieu de l'écran").
const MISSION_PLATE = WARNING_PLATE;
// Star is a plain native notice that leaves sooner. Moon takes the blue
// warning sibling, which its pale colour sits on. Sun stays on the red
// notice, larger and more solid, with a warm white: yellow fights the red.
const SEAL_SUN_PLATE = [ 112, 24, 40 ] as const;
const SEAL_SUN_TEXT_RGB = [ 1, 238 / 255, 200 / 255 ] as const;
const SEAL_BANNER_STYLES: readonly SealBannerStyle[] = [
	{
		plate: NOTICE_PLATE,
		textRgb: NOTICE_TEXT_RGB,
		frame: {},
		paths: notificationBannerPaths,
		timing: { showMs: 4000, fadeMs: 1000 }
	},
	{
		plate: WARNING_PLATE,
		textRgb: argbTextRgb( SEAL_NOTICE_COLOR_MOON ),
		frame: { padX: 8, padY: 2, plateAlpha: 0.7 },
		paths: uniqueBannerPaths,
		timing: { showMs: 5500, fadeMs: 1500 }
	},
	{
		plate: SEAL_SUN_PLATE,
		textRgb: SEAL_SUN_TEXT_RGB,
		frame: { padX: 24, padY: 6, plateAlpha: 0.9 },
		paths: notificationBannerPaths,
		timing: NATIVE_NOTICE_TIMING
	}
];

/*
================
sealBannerStyle

The banner weight for a seal tier (0 Star, 1 Moon, 2 Sun).
================
*/
export function sealBannerStyle( tier: 0 | 1 | 2 ): SealBannerStyle {
	return SEAL_BANNER_STYLES[tier]!;
}

/*
================
noticeSealTier

The seal tier a notice announces, if any.
================
*/
function noticeSealTier( notice: SystemNotice ) {
	if ( notice.sunDrop ) return 2;
	return notice.text ? sealDropTierFromText( notice.text ) : undefined;
}

/*
================
shownTiming

A seal line's own timing, never longer than the player's setting: the
Experimental "Short notices" row still shortens a Sun line.
================
*/
function shownTiming( notice: SystemNotice | null, timing: NoticeTiming ): NoticeTiming {
	const tier = notice ? noticeSealTier( notice ) : undefined;
	if ( tier === undefined ) return timing;
	const own = sealBannerStyle( tier ).timing;
	return { showMs: Math.min( own.showMs, timing.showMs ), fadeMs: Math.min( own.fadeMs, timing.fadeMs ) };
}

// The notification row's native origin: 100 px from the top, above the
// unique row (130) and the quest row (160).
export const NOTICE_ROW_Y = 100;

/*
================
noticeBannerRow

The notification row's plate choice (port-only, #1976): a line that
announces a seal drop wears its tier's weight. A reinforcement success
takes the later client's violet centre plate (#3260) - but only while
its art is published (centreArt); a build without the v1.696 import
keeps the native plate, as does every failure. Every plate sits on the
one notice row, NOTICE_ROW_Y, so a success pops up where a drop notice
does (owner, 2026-11-27). The v1.696 client gives its centre window a
row of its own at y 190 (0x7e51d0, below notice 100, warning 130 and
quest 160; sro_client.exe sha256 8af7afc2...95277a); there the success
and the drop notices appeared in two places. Drawn at screen centre it
sat on the player's own character (owner, BUG-100, 2026-11-25). Every other notice - academy, guild war, friends,
letters, plain server notices - keeps the native plate exactly:
crimson, hugging the caption, the shipped alpha.
================
*/
export function noticeBannerRow(
	banner: Pick<ReturnType<typeof createNoticeBanner>, "sealTier" | "centreSuccess" | "missionNotice">,
	centreArt = true
): {
	readonly color: readonly [number, number, number];
	readonly textRgb: readonly [number, number, number];
	readonly frame: BannerPlateStyle;
	readonly paths: readonly string[];
	readonly y: number;
} {
	if ( centreArt && banner.centreSuccess() ) {
		return {
			color: CENTRE_PLATE,
			textRgb: NOTICE_TEXT_RGB,
			frame: {},
			paths: centreBannerPaths,
			y: NOTICE_ROW_Y
		};
	}
	if ( banner.missionNotice() ) {
		return {
			color: MISSION_PLATE,
			textRgb: NOTICE_TEXT_RGB,
			frame: {},
			paths: uniqueBannerPaths,
			y: NOTICE_ROW_Y
		};
	}
	const tier = banner.sealTier();
	if ( tier !== undefined ) {
		const style = sealBannerStyle( tier );
		return { color: style.plate, textRgb: style.textRgb, frame: style.frame, paths: style.paths, y: NOTICE_ROW_Y };
	}
	return {
		color: NOTICE_PLATE,
		textRgb: NOTICE_TEXT_RGB,
		frame: {},
		paths: notificationBannerPaths,
		y: NOTICE_ROW_Y
	};
}

// The banner's alpha steps (the native quad alpha byte).
const ALPHA_STEPS = 255;
// The Server Mission engine's step (servermission stepIntervalMs): the
// mission lines that arrive within it of the one on screen are one
// step's lines and wait their turn.
const MISSION_STEP_MS = 1000;

/*
================
noticeTiming

The notice banner's timing for the Experimental "Short notices" setting,
with the shard's tuning of the short timing when it sends one.
================
*/
export function noticeTiming( short: boolean, tuning?: UiTuning ): NoticeTiming {
	if ( !short ) return NATIVE_NOTICE_TIMING;
	// Port-only: the shard may tune the short timing (ui-tuning.ts); the
	// native timing above is never tuned.
	return tuning ? { showMs: tuning.shortNoticeShowMs, fadeMs: tuning.shortNoticeFadeMs } : SHORT_NOTICE_TIMING;
}

/*
================
createNoticeBanner
================
*/
export function createNoticeBanner( kind: "banner" | "notificationBanner" = "banner" ) {
	let sequence = 0, current: SystemNotice | null = null, started: number | null = null, alpha = 0;
	// The Enraged appearance and same-step mission lines waiting behind
	// the current one.
	const waiting: SystemNotice[] = [];

	/*
	================
	enragedOnScreen

	Whether an Enraged appearance line holds the banner: shown and not
	yet faded out, or adopted and not yet started.
	================
	*/
	function enragedOnScreen(): boolean {
		return current?.key === ENRAGED_APPEAR_KEY && (alpha > 0 || started === null);
	}

	/*
	================
	waitsTurn

	Whether notice queues behind the current line instead of replacing
	it: an Enraged line behind another, or a mission line behind the
	same step's mission line (adopted and not started, or started less
	than a step ago). Anything already waiting keeps its place.
	================
	*/
	function waitsTurn( notice: SystemNotice, now: number ): boolean {
		if ( notice.key === ENRAGED_APPEAR_KEY ) return waiting.length > 0 || enragedOnScreen();
		if ( !notice.missionNotice ) return false;
		if ( waiting.length > 0 ) return true;
		return Boolean( current?.missionNotice ) && (started === null || now - started < MISSION_STEP_MS);
	}

	/*
	================
	alphaAt

	The current line's opacity at now, in ALPHA_STEPS steps.
	================
	*/
	function alphaAt( now: number, timing: NoticeTiming ): number {
		if ( !current || started === null ) return 0;
		const shown = shownTiming( current, timing );
		const steps = (shown.showMs - (now - started)) * ALPHA_STEPS / shown.fadeMs;
		return Math.floor( Math.max( 0, Math.min( ALPHA_STEPS, steps ) ) ) / ALPHA_STEPS;
	}

	return {
		/*
		================
		reset
		================
		*/
		reset() {
			sequence = 0;
			waiting.length = 0;
			current = null;
			started = null;
			alpha = 0;
		},
		/*
		================
		step

		Takes the newest notice of this banner's kind and advances its fade;
		true when what the banner shows changed.
		================
		*/
		step(
			notices: readonly SystemNotice[],
			now: number,
			ready: boolean,
			copy?: ( key: string ) => string,
			timing: NoticeTiming = NATIVE_NOTICE_TIMING
		) {
			let changed = false;
			for ( const notice of notices ) {
				if ( !notice[kind] || notice.sequence === undefined || notice.sequence <= sequence ) continue;
				// 67D034 returns on empty text without replacing the active warning.
				// Wait for localization admission before deciding whether text is empty.
				if ( copy && !ready ) continue;
				sequence = notice.sequence;
				if ( copy && !noticeText( copy, notice, "banner" ) ) continue;
				if ( waitsTurn( notice, now ) ) {
					waiting.push( notice );
					continue;
				}
				// A line adopted in this batch has not started yet, and still counts.
				// Ask the clock, not the last drawn alpha: a tab in the background
				// draws nothing while the line runs out.
				const shown = current && (started === null || alphaAt( now, timing ) > 0) ? current : null;
				const legendary = shown ? legendaryPlus( shown ) : undefined;
				if ( legendary !== undefined && outshoneByPlus( notice, legendary ) ) continue;
				const louder = shown ? noticeSealTier( shown ) : undefined, incoming = noticeSealTier( notice );
				if ( louder !== undefined && incoming !== undefined && incoming < louder ) continue;
				current = notice;
				started = null;
				changed = true;
			}
			if ( current && ready && started === null ) {
				started = now;
				changed = true;
			}
			let next = alphaAt( now, timing );
			// The current line has faded out: the next waiting line takes the
			// banner for its own whole time.
			if ( next === 0 && started !== null && ready && waiting.length > 0 ) {
				current = waiting.shift()!;
				started = now;
				changed = true;
				next = alphaAt( now, timing );
			}
			if ( next !== alpha ) {
				alpha = next;
				changed = true;
			}
			return changed;
		},
		/*
		================
		show

		Adopts a line the UI raises itself, outside the gameplay notice
		stream (the fortress revive count, fortress-revive.ts); it replaces
		the current line as 67D030 does and starts on the next step.
		================
		*/
		show( notice: SystemNotice ) {
			current = notice;
			started = null;
		},
		/*
		================
		value
		================
		*/
		value: ( copy: ( key: string ) => string ) => current ? noticeText( copy, current, "banner" ) : "",
		/*
		================
		alpha
		================
		*/
		alpha: () => alpha,
		/*
		================
		sunDrop
		================
		*/
		sunDrop: () => Boolean( current?.sunDrop ),
		/*
		================
		missionNotice

		Whether the current line is a Server Mission notice (port-only,
		custom), which wears the blue plate (noticeBannerRow).
		================
		*/
		missionNotice: () => Boolean( current?.missionNotice ),
		/*
		================
		sealTier

		The current line's seal tier (0 Star, 1 Moon, 2 Sun) when it
		announces a seal drop, so the banner can set its weight (#1976).
		================
		*/
		sealTier: () => current ? noticeSealTier( current ) : undefined,
		/*
		================
		centreSuccess

		Whether the current line is a reinforcement success, so the
		banner wears the later client's centre plate (#3260).
		================
		*/
		centreSuccess: () => current ? reinforceSuccessNotice( current ) : false
	};
}

export const createUniqueBanner = createNoticeBanner;
