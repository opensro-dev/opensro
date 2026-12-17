/*
===========================================================================

quest-info.ts - the level-up quest notice's lifetime: icon, then window

Owns the state the native CIFQuestInfoGuide (icon, child 0x2E) and
CIFQuestInfo (window, child 0x2D) keep between them (issue #2310): which
quests the last level gain opened, whether the blinking icon shows, and
whether the window is open. The filter, geometry and blink live in the
pure model (foundation/ui/quest-info.ts); ui.ts feeds the current view
facts to observe() every frame, draws what shows, and routes the two
clicks. Nothing here sends: opening the window is presentation only.

Native lifecycle copied: the icon appears only on a level gain with at
least one newly opened quest; with none, the section is destroyed
(69CCA0). Clicking the icon opens the window and hides the icon
(62DFB0); closing the window retires the notice until the next gain
(62C420 destroys the icon once its window is gone).

===========================================================================
*/
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import {
	questInfoEntries,
	questInfoPulseAlpha,
	type QuestInfoEntry,
	type QuestInfoRecord
} from "@/engine/foundation/ui/quest-info";

export const questInfoIconPaths = [ 1, 2 ].map( n => nativeImage( `Media/icon/etc/qstinfoic_${n}.ddj` ) );

const WHITE = [ 1, 1, 1, 1 ] as const;

type IconRect = readonly [number, number, number, number];
type DrawRect = ( r: IconRect, color: readonly [number, number, number, number], textureId: string ) => unknown;

/*
================
createQuestInfo
================
*/
export function createQuestInfo() {
	// The last level observed; undefined until the first in-world view
	// sets the baseline, so entering at a level never shows the icon.
	let lastLevel: number | undefined;
	// A gain whose catalog had not loaded yet: the walk runs on the
	// first observe that brings records, at this level.
	let pendingLevel: number | undefined;
	let entries: readonly QuestInfoEntry[] = [];
	let open = false;
	// When the icon armed, and its overlay opacity as of the last observe.
	let armedAt = 0;
	let alpha = 0;
	return {
		/*
================
observe

Feed the current level, the local player's country byte, the held quest
ids and the quest table (undefined while any of them is unknown). A
level increase runs the walk; a decrease silently re-baselines; an
unchanged level only settles a pending gain. Returns true when what
the HUD shows may have changed.
================
		*/
		observe(
			level: number | undefined,
			country: number | undefined,
			held: readonly number[] | undefined,
			records: Readonly<Record<number, QuestInfoRecord>> | undefined,
			now: number
		): boolean {
			const nextAlpha = questInfoPulseAlpha( now - armedAt );
			if ( nextAlpha !== alpha ) {
				alpha = nextAlpha;
				if ( !open && entries.length ) return true;
			}
			if ( level === undefined ) return false;
			if ( lastLevel === undefined ) {
				lastLevel = level;
				return false;
			}
			let changed = false;
			if ( level !== lastLevel ) {
				pendingLevel = level > lastLevel ? level : undefined;
				lastLevel = level;
				entries = [];
				open = false;
				changed = true;
			}
			if ( pendingLevel !== undefined && records !== undefined && country !== undefined ) {
				entries = questInfoEntries( records, pendingLevel, country, new Set( held ?? [] ) );
				pendingLevel = undefined;
				armedAt = now;
				alpha = 0;
				if ( !entries.length ) open = false;
				changed = true;
			}
			return changed;
		},
		/*
================
iconVisible

The icon shows only while its window has never been opened.
================
		*/
		iconVisible(): boolean {
			return !open && entries.length > 0;
		},
		/*
================
iconPath

The base image, which sizes the icon; the pulse draws over it.
================
		*/
		iconPath(): string {
			return questInfoIconPaths[0]!;
		},
		/*
================
demandIcons

While the icon shows, both images are demanded. Asking only for the drawn
one let the UI cache evict the other at the next demand change, and the
icon vanished until it reloaded (BR-261216-2300-389D).
================
		*/
		demandIcons( paths: string[] ): void {
			if ( !open && entries.length ) paths.push( ...questInfoIconPaths );
		},
		/*
================
drawIcon

51FAE0 mode 2: the base at full opacity, then the overlay at the pulse's
opacity, once it has loaded.
================
		*/
		drawIcon( draw: DrawRect, r: IconRect, loaded: ( path: string ) => boolean ): void {
			draw( r, WHITE, questInfoIconPaths[0]! );
			if ( alpha > 0 && loaded( questInfoIconPaths[1]! ) ) draw( r, [ 1, 1, 1, alpha ], questInfoIconPaths[1]! );
		},
		/*
================
openWindow

62DFB0: the click shows the window and hides the icon.
================
		*/
		openWindow(): void {
			if ( entries.length ) open = true;
		},
		/*
================
closeWindow

62C420: once the window is gone the notice is retired - the icon does
not come back until the next level gain.
================
		*/
		closeWindow(): void {
			open = false;
			entries = [];
		},
		windowOpen(): boolean {
			return open;
		},
		entries(): readonly QuestInfoEntry[] {
			return entries;
		},
		/*
================
reset

World exit: the native sections die with the interface.
================
		*/
		reset(): void {
			lastLevel = undefined;
			pendingLevel = undefined;
			entries = [];
			open = false;
			armedAt = 0;
			alpha = 0;
		}
	};
}
