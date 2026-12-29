/*
===========================================================================

features-menu.ts - the Features button beside the minimap and its dropdown

Port-only, not native (#5856): one gilded button in the page shell's tool
row (index.html #fps-chip) opens a dropdown of the port's own windows, so
the row never grows a button per feature and the Escape menu stays the
original's. The UI decides the entries (foundation/ui/feature-menu.ts,
UiSemantics.featureMenu); this module only draws them, and hands a chosen
entry's id back as an ordinary activate.

The dropdown is a menu in the WAI-ARIA sense: the button carries
aria-haspopup and aria-expanded, arrows and Home/End move between entries,
Escape closes it and returns focus to the button, a click outside or a
choice closes it.

===========================================================================
*/
import type { UiFeatureMenuEntry, UiFeatureMenuIcon } from "@/engine/contracts/ui";

const LABEL = "Features";
const DUE_LABEL = "Features - something is waiting";
const ICON_SIZE = 14; // px, an entry's glyph
const BUTTON_ICON_SIZE = 12; // px, the button's glyph

// One 16x16 glyph per entry kind, drawn in currentColor.
const ICON_PATHS: Readonly<Record<UiFeatureMenuIcon, string>> = {
	// A calendar page with a check mark.
	attendance: '<path d="M2 4h12v10H2z" fill="none" stroke="currentColor" stroke-width="1.5"/>' +
		'<path d="M2 4h12v3H2z" fill="currentColor"/><path d="M5 2v3M11 2v3" stroke="currentColor" stroke-width="1.5"/>' +
		'<path d="m5.5 10.5 1.8 1.8 3.4-3.6" fill="none" stroke="currentColor" stroke-width="1.4"/>',
	// A market stall: a striped awning over a counter.
	market: '<path d="M2 6 3 2h10l1 4z" fill="currentColor"/>' +
		'<path d="M3 7h10v7H3z" fill="none" stroke="currentColor" stroke-width="1.5"/>' +
		'<path d="M6 14v-4h4v4" fill="currentColor"/>',
	// A calendar page with a grid of days.
	calendar: '<path d="M2 4h12v10H2z" fill="none" stroke="currentColor" stroke-width="1.5"/>' +
		'<path d="M2 4h12v3H2z" fill="currentColor"/><path d="M5 2v3M11 2v3" stroke="currentColor" stroke-width="1.5"/>' +
		'<path d="M5 9h1.5v1.5H5zM7.25 9h1.5v1.5h-1.5zM9.5 9H11v1.5H9.5zM5 11.5h1.5V13H5z" fill="currentColor"/>',
	// A horned skull: the uniques.
	unique: '<path d="M8 3c-3 0-4.5 2-4.5 4.5 0 1.6.8 2.6 1.8 3.2V13h5.4v-2.3c1-.6 1.8-1.6 1.8-3.2C12.5 5 11 3 8 3z" ' +
		'fill="none" stroke="currentColor" stroke-width="1.4"/>' +
		'<path d="M3.5 5 1.5 2.5 4 3.5M12.5 5l2-2.5L12 3.5" fill="none" stroke="currentColor" stroke-width="1.2"/>' +
		'<circle cx="6.3" cy="8" r="1" fill="currentColor"/><circle cx="9.7" cy="8" r="1" fill="currentColor"/>',
	// A scroll: the history of kills.
	history: '<path d="M4 2.5h8v11H4z" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
		'<path d="M6 5.5h4M6 8h4M6 10.5h3" stroke="currentColor" stroke-width="1.2"/>',
	// Three podium bars.
	ranking: '<path d="M2 9h4v5H2zM6 4h4v10H6zM10 7h4v7h-4z" fill="none" stroke="currentColor" stroke-width="1.4"/>',
	// Two crossed swords: the PvP Kings board.
	pvp: '<path d="M3 2.5l9 9M13 2.5l-9 9" fill="none" stroke="currentColor" stroke-width="1.5"/>' +
		'<path d="M10 12.5l2.5-2.5M6 12.5L3.5 10M12 13.5l1.5-1.5M4 13.5L2.5 12" ' +
		'fill="none" stroke="currentColor" stroke-width="1.3"/>',
	// A temple pylon with its sun disc: the temple area points.
	temple: '<path d="M3 14V6l5-3 5 3v8" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
		'<path d="M1.5 14h13M5 14V9h6v5" fill="none" stroke="currentColor" stroke-width="1.3"/>' +
		'<circle cx="8" cy="6.2" r="1.4" fill="currentColor"/>',
	// A hammer on an anvil: crafting.
	crafting:
		'<path d="M3 9h10v2l-3 .5V13h1.5v1.5h-7V13H6v-1.5L3 11z" fill="none" stroke="currentColor" stroke-width="1.3"/>' +
		'<path d="M5 2h5v2.6H5zM10 3.3h4" fill="none" stroke="currentColor" stroke-width="1.4"/>',
	// A ribbon medal.
	honor: '<path d="M5 1.5h2.2L8 4l.8-2.5H11L9.3 6.2" fill="none" stroke="currentColor" stroke-width="1.2"/>' +
		'<circle cx="8" cy="10" r="3.8" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
		'<path d="m8 8 .6 1.3 1.4.1-1.1.9.4 1.4L8 10.9l-1.3.8.4-1.4-1.1-.9 1.4-.1z" fill="currentColor"/>',
	// A trophy cup.
	achievements: '<path d="M4.5 2h7v4a3.5 3.5 0 0 1-7 0z" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
		'<path d="M4.5 3.5H2.5c0 2 .8 3 2.2 3.3M11.5 3.5h2c0 2-.8 3-2.2 3.3M8 9.5V12M5 14h6" ' +
		'fill="none" stroke="currentColor" stroke-width="1.4"/>',
	// A page with a folded corner and lines.
	changelog: '<path d="M3.5 1.5h6l3 3v10h-9z" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
		'<path d="M9.5 1.5v3h3M5.5 8h5M5.5 10.5h5M5.5 13h3" fill="none" stroke="currentColor" stroke-width="1.2"/>',
	// An open book.
	collection:
		'<path d="M8 4c-1.5-1-3.5-1.5-6-1.5v10c2.5 0 4.5.5 6 1.5 1.5-1 3.5-1.5 6-1.5v-10C11.5 2.5 9.5 3 8 4z" ' +
		'fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 4v10" stroke="currentColor" stroke-width="1.2"/>',
	// A laurel crown: a worn title.
	title: '<path d="M2 12h12l-1-7-3 3-2-4-2 4-3-3z" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
		'<path d="M2.5 14h11" stroke="currentColor" stroke-width="1.4"/>'
};
// The button's glyph: four tiles, a menu of windows.
const BUTTON_ICON = '<path d="M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z" fill="currentColor"/>';

/*
================
FeaturesMenu
================
*/
export interface FeaturesMenu {
	readonly button: HTMLButtonElement;
	present( entries: readonly UiFeatureMenuEntry[] | undefined ): void;
	close(): void;
}

/*
================
glyph
================
*/
function glyph( paths: string, size: number ): string {
	return `<svg viewBox="0 0 16 16" width="${size}" height="${size}" aria-hidden="true">${paths}</svg>`;
}

/*
================
entriesKey

The entries as one comparable string, so present() rebuilds the list
only when something a player sees changed.
================
*/
function entriesKey( entries: readonly UiFeatureMenuEntry[] ): string {
	return entries.map( e => `${e.id}|${e.label}|${e.icon}|${e.due ? 1 : 0}|${e.open ? 1 : 0}` ).join( "\n" );
}

/*
================
entryElement
================
*/
function entryElement( entry: UiFeatureMenuEntry ): HTMLButtonElement {
	const item = document.createElement( "button" );
	item.type = "button";
	item.className = "sro-features-menu__item";
	item.setAttribute( "role", "menuitem" );
	item.dataset.id = entry.id;
	if ( entry.open ) item.dataset.open = "true";
	item.innerHTML = `<span class="sro-features-menu__icon">${glyph( ICON_PATHS[entry.icon], ICON_SIZE )}</span>`;
	const label = document.createElement( "span" );
	label.className = "sro-features-menu__label";
	label.textContent = entry.label;
	item.append( label );
	if ( entry.due ) {
		const dot = document.createElement( "span" );
		dot.className = "sro-features-menu__dot";
		dot.setAttribute( "aria-label", "waiting" );
		item.append( dot );
	}
	return item;
}

/*
================
moveFocus

Arrow keys walk the entries, wrapping; Home and End jump to the ends.
================
*/
function moveFocus( list: HTMLElement, key: string ) {
	const items = Array.from( list.querySelectorAll<HTMLButtonElement>( ".sro-features-menu__item" ) );
	if ( !items.length ) return;
	const at = items.indexOf( document.activeElement as HTMLButtonElement );
	const next = key === "Home" ? 0 : key === "End" ?
		items.length - 1 :
		key === "ArrowDown" ?
		(at + 1) % items.length :
		(at - 1 + items.length) % items.length;
	items[next]!.focus();
}

/*
================
createFeaturesMenu

The button goes first in the chip; the dropdown hangs below it, right
aligned with the button so it opens leftward. choose receives an entry's activate id.
================
*/
export function createFeaturesMenu(
	chip: HTMLElement | null,
	choose: ( id: string ) => void,
	signal: AbortSignal
): FeaturesMenu {
	const wrap = document.createElement( "div" );
	wrap.className = "sro-features-menu";
	wrap.hidden = true;
	const button = document.createElement( "button" );
	button.id = "features-toggle";
	button.className = "sro-fps-chip__toggle sro-features-menu__toggle";
	button.type = "button";
	button.title = LABEL;
	button.setAttribute( "aria-label", LABEL );
	button.setAttribute( "aria-haspopup", "menu" );
	button.setAttribute( "aria-expanded", "false" );
	button.setAttribute( "aria-controls", "features-menu-list" );
	button.innerHTML = glyph( BUTTON_ICON, BUTTON_ICON_SIZE ) + '<span class="sro-features-menu__badge" hidden></span>';
	const list = document.createElement( "div" );
	list.id = "features-menu-list";
	list.className = "sro-features-menu__list";
	list.setAttribute( "role", "menu" );
	list.setAttribute( "aria-label", LABEL );
	list.hidden = true;
	list.innerHTML = '<div class="sro-features-menu__heading" aria-hidden="true">Features</div>';
	const items = document.createElement( "div" );
	items.className = "sro-features-menu__items";
	list.append( items );
	wrap.append( button, list );
	if ( chip ) chip.insertBefore( wrap, chip.firstChild );
	else document.body.append( wrap );
	let key = "";

	const setOpen = ( open: boolean, focusFirst = false ) => {
		list.hidden = !open;
		button.setAttribute( "aria-expanded", String( open ) );
		wrap.dataset.open = String( open );
		if ( open && focusFirst ) items.querySelector<HTMLButtonElement>( ".sro-features-menu__item" )?.focus();
	};
	button.addEventListener( "click", () => setOpen( list.hidden, false ), { signal } );
	button.addEventListener( "keydown", event => {
		if ( event.key !== "ArrowDown" && event.key !== "Enter" && event.key !== " " ) return;
		event.preventDefault();
		setOpen( true, true );
	}, { signal } );
	items.addEventListener( "click", event => {
		const item = (event.target as HTMLElement).closest<HTMLButtonElement>( ".sro-features-menu__item" );
		if ( !item?.dataset.id ) return;
		setOpen( false );
		choose( item.dataset.id );
	}, { signal } );
	list.addEventListener( "keydown", event => {
		// The game listens on the window: keys meant for the menu stop here.
		event.stopPropagation();
		if ( event.key === "Escape" ) {
			setOpen( false );
			button.focus();
		} else if ( [ "ArrowDown", "ArrowUp", "Home", "End" ].includes( event.key ) ) {
			event.preventDefault();
			moveFocus( items, event.key );
		}
	}, { signal } );
	window.addEventListener( "pointerdown", event => {
		if ( !list.hidden && !wrap.contains( event.target as Node ) ) setOpen( false );
	}, { signal, capture: true } );

	return {
		button,
		close: () => setOpen( false ),
		/*
		================
		present

		Shows the button while there is anything to offer, badges it while
		an entry waits, and rebuilds the entries only when they changed.
		================
		*/
		present( entries ) {
			const shown = !!entries?.length;
			if ( wrap.hidden === shown ) wrap.hidden = !shown;
			if ( !shown ) {
				if ( !list.hidden ) setOpen( false );
				return;
			}
			const next = entriesKey( entries! );
			if ( next === key ) return;
			key = next;
			const due = entries!.some( entry => entry.due );
			const badge = button.querySelector<HTMLElement>( ".sro-features-menu__badge" );
			if ( badge ) badge.hidden = !due;
			button.title = due ? DUE_LABEL : LABEL;
			button.setAttribute( "aria-label", button.title );
			const focused = (document.activeElement as HTMLElement | null)?.dataset?.id;
			items.replaceChildren( ...entries!.map( entryElement ) );
			if ( focused ) items.querySelector<HTMLButtonElement>( `[data-id="${CSS.escape( focused )}"]` )?.focus();
		}
	};
}
