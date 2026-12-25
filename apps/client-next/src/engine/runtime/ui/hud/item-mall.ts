/*
===========================================================================

item-mall.ts - native mall navigation and confirmation lifetime

Owns browsing choices only. The gameplay publication owns catalogue, balances
and purchase completion. Closing a dialog never retries a purchase.

===========================================================================
*/

import { mallEarnedOnly } from "@/engine/foundation/gameplay/item-mall-catalog";
import type { MallGender, MallOffer, MallSilkList, MallState, MallPreviewState } from "@/engine/contracts/item-mall";
import {
	mallCategoriesLater,
	mallHotTabBadge,
	mallPurchaseOutcomeText,
	MALL_PAGE_SIZE_LIMIT,
	MALL_ROWS_PER_PAGE
} from "@/engine/foundation/ui/item-mall-layout";
import { renewalGoodsCells } from "@/engine/foundation/ui/renewal-mall";
import { mallCurrencyGroup, mallShelfHolds, mallShelves } from "@/engine/foundation/ui/mall-shelves";
import type { MallPurchase } from "@/engine/foundation/gameplay/item-mall-wire";
import { MAGIC_CUBE_COPY } from "@/engine/foundation/gameplay/magic-cube";

// The avatar shop (refshoptab MALL_AVATAR_GROUP1: booth 0, hat 1, dress 2,
// attach 3, then the boards); the booth tab sells stall looks, not garments.
const AVATAR_SHOP = "MALL_AVATAR";
const AVATAR_BOOTH_TAB = 0;

/*
================
createItemMall
================
*/
export function createItemMall() {
	let visible = false;
	let problem = "";
	function reject( reason: string, explain: boolean ) {
		if ( explain ) problem = reason;
		return null;
	}
	let category = -1;
	let tab = 0;
	let page = 0;
	// Whether the renewal rail shows the selected category open, its
	// sub-categories listed under it (v1.696 CIFNewItemMall 00B0AC30:
	// one category open at a time, a second click closes it).
	let railOpen = false;
	// The later category rail (issue #3257) is the mall's standing rail
	// (#3916: the v1.696 client's own layout, HOT shop included), and
	// the item search text its search field edits.
	let search = "";
	// The renewal mall's gender filter (issue #4480, port-only): the
	// chosen wearer sex, matched against each package's own gender (its
	// items' ReqGender, published by the server). Unlike the search it
	// survives category switches; reset() restores "all".
	let gender: "all" | MallGender = "all";
	// The later client's renewal mall window, the desktop default when
	// its import is published (owner 2026-11-20). It browses the later
	// rail, opens a popup per goods card (popup is its index on the page,
	// -1 none) and its main page lists the badged goods. Off is the
	// classic window.
	let renewal = false;
	let popup = -1;
	// The renewal window's search field edits a draft; its Search button
	// (or Enter) applies it as the search above.
	let searchDraft = "";
	// The client's text table: offer names are text keys, and a search
	// matches what the player reads, never the key.
	let names: Readonly<Record<string, string>> = {};
	let pageSize = MALL_ROWS_PER_PAGE;
	let selected: MallOffer | null = null;
	let quantity = 1;
	let points = 0;
	let revision = 0;
	let pointDialog = false;
	let pointDraft = 0;
	let bagPage = 0;
	let compactView: "shop" | "bag" | "preview" = "shop";
	let compactBagPage = 0;
	const basket = new Set<number>();
	// The offers tried on, the newest last.
	let worn: readonly MallOffer[] = [];
	let preview: MallPreviewState = { wearable: [] };
	// The avatar sockets an offer fills; its tab stands in for an unknown one.
	const places = ( offer: MallOffer ) => offer.itemIds.map( id => preview.sockets?.[id] ?? "tab:" + offer.tab );
	// Whether the mannequin can dress in every item of the offer.
	const dressable = ( offer: MallOffer ) =>
		offer.itemIds.length > 0 && offer.itemIds.every( id => preview.wearable.includes( id ) );
	let question: { kind: "reserve" | "remove" | "worn" | "basket"; offers: readonly MallOffer[]; } | null = null;
	let queue: readonly (MallOffer & MallPurchase)[] = [];
	let awaiting: { revision: number; offer: MallOffer; } | null = null;
	// The silk list pages (native CIFSilkBuyList; the Obtained list is
	// its later-client sibling, #3916): open, which list is open, the
	// period combo's selection (0..3) and whether its dropdown is open.
	// The rows themselves are the worker's MallSilkHistoryState
	// publication, never local state.
	let silkOpen = false;
	let silkList: MallSilkList = "buy";
	let silkPeriod = 0;
	let silkComboOpen = false;

	/*
	================
	currentOffer
	================
	*/
	function currentOffer( offer: MallOffer, state: MallState ) {
		return state.offers.find( current =>
			current.packageId === offer.packageId &&
			current.group === offer.group && current.shop === offer.shop && current.tab === offer.tab &&
			current.slot === offer.slot && current.silk === offer.silk && current.giftSilk === offer.giftSilk &&
			current.allowsPoints === offer.allowsPoints && current.honor === offer.honor &&
			current.gold === offer.gold && current.availableAt === offer.availableAt &&
			current.earnedDays === offer.earnedDays && current.starterSilk === offer.starterSilk &&
			current.styleBound === offer.styleBound && current.accountBound === offer.accountBound &&
			current.purchaseLimit === offer.purchaseLimit
		);
	}

	/*
	================
	pointLimit
	================
	*/
	function pointLimit() {
		if ( selected ) return selected.allowsPoints ? selected.silk * quantity : 0;
		return question?.offers.reduce( ( sum, offer ) => sum + (offer.allowsPoints ? offer.silk : 0), 0 ) ?? 0;
	}

	/*
	================
	questionReady

	Validate the whole quote before sending its first element. Every subsequent
	purchase is also checked against its fresh authoritative balance.
	================
	*/
	function questionReady( state: MallState ) {
		if ( !question || state.pending || awaiting || queue.length ) return false;
		if ( question.kind === "reserve" || question.kind === "remove" ) return true;
		if ( question.offers.some( offer => !currentOffer( offer, state ) ) ) return false;
		// Ordinary offers consume earned Silk first, even in a mixed cart.
		let available = state.earnedSilk;
		let left = points;
		for ( const offer of question.offers ) {
			const contribution = offer.allowsPoints ? Math.min( left, offer.silk ) : 0;
			left -= contribution;
			if ( mallEarnedOnly( offer ) && offer.silk > available ) return false;
			available = Math.max( 0, available - offer.silk + contribution );
		}
		const silk = question.offers.reduce( ( sum, offer ) => sum + offer.silk, 0 );
		const gift = question.offers.reduce( ( sum, offer ) => sum + offer.giftSilk, 0 );
		return points <= state.points && points <= pointLimit() && silk - points <= state.silk + state.earnedSilk &&
			gift <= state.giftSilk;
	}

	/*
	================
	reset
	================
	*/
	/*
	================
	categories

	The rail list in force: the later client's rail, always (#3916).
	================
	*/
	function categories() {
		return mallCategoriesLater();
	}

	function reset() {
		problem = "";
		visible = false;
		gender = "all";
		category = -1;
		tab = 0;
		railOpen = false;
		page = 0;
		search = "";
		searchDraft = "";
		renewal = false;
		popup = -1;
		pageSize = MALL_ROWS_PER_PAGE;
		selected = null;
		pointDialog = false;
		quantity = 1;
		points = 0;
		pointDraft = 0;
		bagPage = 0;
		compactView = "shop";
		compactBagPage = 0;
		silkOpen = false;
		silkList = "buy";
		silkPeriod = 0;
		silkComboOpen = false;
		revision = 0;
		basket.clear();
		worn = [];
		preview = { wearable: [] };
		question = null;
		queue = [];
		awaiting = null;
	}

	/*
	================
	browseTo

	Shows category index (-1 the main page) at tab nextTab, from its
	first page, with no search and no dialog open.
	================
	*/
	function browseTo( index: number, nextTab: number ) {
		category = index;
		compactView = "shop";
		tab = nextTab;
		page = 0;
		search = "";
		searchDraft = "";
		selected = null;
		popup = -1;
		pointDialog = false;
		silkOpen = false;
		silkComboOpen = false;
	}

	/*
	================
	openRailCategory

	Opens category index on the renewal rail and selects its first
	sub-category, as v1.696 00B0AC30 does on a main slot click.
	================
	*/
	function openRailCategory( index: number ) {
		browseTo( index, 0 );
		railOpen = true;
	}

	return {
		/*
		================
		open

		The renewal window opens on its first category, open on the
		rail with its first sub-category selected (owner 2026-12-09,
		as the later client shows it).
		================
		*/
		open() {
			visible = true;
			if ( renewal ) openRailCategory( 0 );
		},
		/*
		================
		close
		================
		*/
		dismissProblem() {
			problem = "";
		},
		problem: () => problem,
		outcome: ( state: MallState ) =>
			selected ? mallPurchaseOutcomeText( state, [ selected ], quantity, points, false ) : "",
		errorBox() {
			return {
				title: "Item Mall",
				lines: problem.split( "\n" ),
				yes: "item-mall-error-close",
				no: "item-mall-error-close",
				single: "confirm",
				colors: [ [ 1, 0.44, 0.44, 1 ] ]
			} as const;
		},
		escapeAction() {
			if ( problem ) return "item-mall-error-close";
			if ( pointDialog ) return "item-mall-points-close";
			if ( question ) return "item-mall-question-cancel";
			if ( selected ) return "item-mall-cancel";
			if ( silkOpen ) return "item-mall-silk-close";
			return popup >= 0 ? "item-mall-popup-close" : "item-mall-close";
		},
		close() {
			problem = "";
			visible = false;
			compactView = "shop";
			selected = null;
			popup = -1;
			pointDialog = false;
			silkOpen = false;
			silkComboOpen = false;
			worn = [];
			question = null;
			queue = [];
		},
		/*
		================
		observe
		================
		*/
		observe( state: MallState | undefined ) {
			if ( !state || state.revision === revision ) return false;
			revision = state.revision;
			if ( visible && !state.pending && state.error ) problem = state.error;
			if ( awaiting && state.revision !== awaiting.revision && !state.pending ) {
				if ( state.error ) queue = [];
				else {
					basket.delete( awaiting.offer.packageId );
					queue = queue.slice( 1 );
				}
				awaiting = null;
			}
			if ( !state.pending && !state.error ) selected = null;
			pointDialog = false;
			return true;
		},
		/*
		================
		browse
		================
		*/
		browse( index: number, nextTab = 0 ) {
			if ( !Number.isInteger( index ) || index < -1 || index >= categories().length ) return;
			if ( !Number.isInteger( nextTab ) || nextTab < 0 ) return;
			// The main page closes the rail: no category is selected.
			if ( index === -1 ) railOpen = false;
			browseTo( index, nextTab );
		},
		/*
		================
		toggleRailCategory

		A click on the renewal rail's category index (v1.696 00B0AC30):
		the open category closes and its goods stay listed; any other
		opens, closing the open one, and lists its first sub-category's
		goods, however it was last left.
		================
		*/
		toggleRailCategory( index: number ) {
			if ( !Number.isInteger( index ) || index < 0 || index >= categories().length ) return;
			if ( index === category && railOpen ) {
				railOpen = false;
				return;
			}
			openRailCategory( index );
		},
		/*
		================
		setRenewal

		Whether the renewal window is the one drawn, as the renderer decides
		it each frame. The renewal window always browses the later rail, so a
		switch restarts browsing at its main page, as a rail switch does.
		================
		*/
		setRenewal( on: boolean ) {
			if ( on === renewal ) return;
			renewal = on;
			category = -1;
			tab = 0;
			railOpen = false;
			page = 0;
			search = "";
			searchDraft = "";
			selected = null;
			popup = -1;
			// The renewal window drawn while the mall is open starts as
			// opening it does.
			if ( on && visible ) openRailCategory( 0 );
		},
		/*
		================
		openPopup

		A renewal goods card's popup (buy, preview, basket); index is the
		card's place on the current page. A second click on the same card
		closes it.
		================
		*/
		openPopup( index: number ) {
			if ( !Number.isInteger( index ) || index < 0 || index >= pageSize ) return;
			popup = popup === index ? -1 : index;
		},
		/*
		================
		closePopup
		================
		*/
		closePopup() {
			popup = -1;
		},
		/*
		================
		setSearch

		The item search text: at most 32 characters (the field's own
		cap), and any edit returns to the first page.
		================
		*/
		setSearch( text: string ) {
			if ( typeof text !== "string" ) return;
			search = text.slice( 0, 32 );
			page = 0;
			popup = -1;
		},
		/*
		================
		setGender

		The renewal mall's gender filter (issue #4480): "all", "male" or
		"female". A change returns to the first page, as a search edit
		does.
		================
		*/
		setGender( value: string ) {
			if ( value !== "all" && value !== "male" && value !== "female" ) return;
			gender = value;
			page = 0;
			popup = -1;
		},
		/*
		================
		setNames

		The client's text table, as the renderer holds it; search and the
		renewal grid's pairing read offer names through it.
		================
		*/
		setNames( table: Readonly<Record<string, string>> ) {
			names = table;
		},
		/*
		================
		setSearchDraft

		The renewal search field's text, at most 32 characters; the list
		changes only when applySearch takes it.
		================
		*/
		setSearchDraft( text: string ) {
			if ( typeof text !== "string" ) return;
			searchDraft = text.slice( 0, 32 );
		},
		/*
		================
		applySearch

		The renewal Search button (and Enter in its field): the draft
		becomes the search, from the first page. An empty draft clears the
		search and returns the list to the category (or the main page).
		================
		*/
		applySearch() {
			search = searchDraft.trim();
			page = 0;
			popup = -1;
		},
		/*
		================
		openSilk

		The frame's Buying List and Obtained List buttons (children 6 and
		7; the renewal window's BTN03/BTN04). The v1.150 retail buttons
		are born disabled (0x6BC17E), but both lists are the later
		client's own pages (#3916), so opening is unconditional: "buy"
		lists recorded uses, "receive" recorded silk credits.
		================
		*/
		openSilk( list: MallSilkList = "buy" ) {
			silkList = list;
			silkOpen = true;
			silkComboOpen = false;
		},
		closeSilk() {
			silkOpen = false;
			silkComboOpen = false;
		},
		/*
		================
		selectSilkPeriod
		================
		*/
		selectSilkPeriod( index: number ) {
			if ( !Number.isInteger( index ) || index < 0 || index > 3 ) return;
			silkPeriod = index;
			silkComboOpen = false;
		},
		/*
		================
		toggleSilkCombo
		================
		*/
		toggleSilkCombo() {
			silkComboOpen = !silkComboOpen;
		},
		/*
		================
		paginate
		================
		*/
		paginate( next: number, count: number ) {
			if ( !Number.isInteger( next ) || !Number.isInteger( count ) || count < 0 ) return;
			page = Math.max( 0, Math.min( Math.ceil( count / pageSize ) - 1, next ) );
			popup = -1;
		},
		/*
		================
		setPageSize

		Presentation only: keep the first visible offer on rotation. Action indices
		continue to address read().offers, including purchases and basket changes.
		The classic window shows six rows; the renewal grid shows ten cards.
		================
		*/
		setPageSize( count: number ) {
			if ( !Number.isInteger( count ) || count < 1 || count > MALL_PAGE_SIZE_LIMIT ) return;
			if ( count === pageSize ) return;
			page = Math.floor( page * pageSize / count );
			popup = -1;
			pageSize = count;
		},
		/*
		================
		compactAction

		Port-only secondary-view navigation. Never touches purchase state or
		server commands; the ordinary catalogue action IDs retain their meaning.
		================
		*/
		compactAction( id: string ) {
			if ( id === "item-mall-view:bag" || id === "item-mall-view:preview" ) {
				compactView = id === "item-mall-view:bag" ? "bag" : "preview";
				return true;
			}
			if ( id.startsWith( "item-mall-bag-slice:" ) ) {
				const next = Number( id.slice( "item-mall-bag-slice:".length ) );
				if ( Number.isSafeInteger( next ) && next >= 0 ) compactBagPage = next;
				return true;
			}
			return false;
		},
		/*
		================
		choose
		================
		*/
		choose( offer: MallOffer ) {
			if ( awaiting || queue.length || question ) return;
			popup = -1;
			selected = offer;
			pointDialog = false;
			quantity = 1;
			points = 0;
		},
		/*
		================
		cancel
		================
		*/
		cancel() {
			selected = null;
			pointDialog = false;
		},
		/*
		================
		edit

		6C0100 caps ordinary package counts at five; single loose stackables use
		their native stack limit. The server supplies the resolved package limit.
		================
		*/
		edit( value: number, contribution: number, state: MallState ) {
			if (
				(!selected && !question) || state.pending || !Number.isSafeInteger( value ) ||
				!Number.isSafeInteger( contribution )
			) {
				return;
			}
			quantity = selected ? Math.max( 1, Math.min( selected.purchaseLimit, value ) ) : 1;
			points = Math.max( 0, Math.min( contribution, state.points, pointLimit() ) );
		},
		/*
		================
		reserve
		================
		*/
		reserve( offer: MallOffer ) {
			if ( basket.has( offer.packageId ) ) basket.delete( offer.packageId );
			else basket.add( offer.packageId );
		},
		/*
		================
		emptyBasket

		The basket window's Empty button (UIIT_CTL_SILKMALL_DELETE_BASKET_ALL,
		the Lump Buy button's pair in the later client, #3916). The basket
		is this session's own list, so emptying it is local: no server
		state exists to clear. A buy-all question still open referred to
		the list as it stood, so it goes with the list.
		================
		*/
		emptyBasket() {
			basket.clear();
			popup = -1;
			if ( question?.kind === "basket" ) question = null;
		},
		/*
		================
		purchase
		================
		*/
		purchase( state: MallState, explain = false ): MallPurchase | null {
			if ( !selected || state.pending || awaiting || queue.length || question ) return null;
			const current = currentOffer( selected, state );
			if (
				!current || quantity > current.purchaseLimit || points > state.points ||
				points > current.silk * quantity || points !== 0 && !current.allowsPoints
			) return reject( "The offer changed. Select it again.", explain );
			const cost = selected.silk * quantity - points;
			if ( mallEarnedOnly( selected ) && selected.silk * quantity > state.earnedSilk ) {
				return reject(
					`Need ${
						selected.silk * quantity
					} Earned Silk. You have ${state.earnedSilk}.\nEarn it through active play. Starter Silk cannot be used.`,
					explain
				);
			}
			if ( cost > state.silk + state.earnedSilk ) {
				return reject( state.paidSilk ? "Not enough Silk." : "Not enough Silk or Earned Silk.", explain );
			}
			if ( selected.giftSilk * quantity > state.giftSilk ) return reject( "Not enough Bonus Silk.", explain );
			return { ...selected, quantity, points };
		},
		/*
		================
		isOpen

		Whether the mall window is open. The frame's gates (auto-potions,
		the quick-slot bar, travel) ask only this; read() builds the whole
		window model, offer lists included, and costs a kilobyte a frame
		when asked for one flag.
		================
		*/
		isOpen(): boolean {
			return visible;
		},
		/*
		================
		read
		================
		*/
		read( state?: MallState ) {
			const list = categories();
			const key = list[category]?.key;
			const tabs = mallShelves( state?.tabs.filter( entry => entry.category === key ) ?? [] );
			const current = tabs[tab];
			// The HOT shop's tabs are the native client's flag filters
			// (issue #6102): New item, Best item and Recommend list the
			// offers whose package mark matches, across every shop.
			const hotBadge = current ? mallHotTabBadge( current.category, current.label ) : undefined;
			// The renewal main page (no category, no search) lists every
			// badged offer: the later mall's front page shows its new, hot
			// and recommended goods. INFERENCE: no v1.188 binary is at hand;
			// the badges are the catalogue's own (SRO_MALL_CATEGORIES).
			const front = renewal && category === -1 && search === "";
			const offers = state?.offers.filter( offer =>
				front ?
					offer.badge !== undefined :
					key === "basket" ?
					basket.has( offer.packageId ) :
					search !== "" ?
					(names[offer.name] || MAGIC_CUBE_COPY[offer.name] || offer.name).toLowerCase().includes(
						search.toLowerCase()
					) :
					current && hotBadge ?
					offer.badge === hotBadge :
					current && mallShelfHolds( current, offer )
			) ?? [];
			// Sort the filtered copy before paging. The cart retains purchase
			// order because regular goods spend Earned Silk first.
			if ( key !== "basket" ) offers.sort( ( a, b ) => mallCurrencyGroup( a ) - mallCurrencyGroup( b ) );
			// The gender filter (#4480) narrows whatever list the tabs,
			// the search or the basket chose: a gendered package must
			// match the chosen sex, an ungendered one lists under every
			// choice. gendered says the list behind the filter holds a
			// gendered package at all (the control's reason to be).
			const gendered = offers.some( offer => offer.gender !== undefined );
			const listed = gender === "all" ?
				offers :
				offers.filter( offer => offer.gender === undefined || offer.gender === gender );
			// The renewal grid pages by its cells (gendered pairs keep their
			// rows, so a cell may stand empty); the classic window by offers.
			// One sex chosen lists no pairs, so its offers flow two to a row.
			const cells = renewal ? renewalGoodsCells( listed, names, gender === "all" ) : null;
			const total = cells ? cells.length : listed.length;
			const currentPage = Math.min( page, Math.max( 0, Math.ceil( total / pageSize ) - 1 ) );
			const pageCells = cells?.slice( currentPage * pageSize, (currentPage + 1) * pageSize );
			const pageOffers = pageCells ?
				pageCells.filter( index => index >= 0 ).map( index => listed[index]! ) :
				listed.slice( currentPage * pageSize, (currentPage + 1) * pageSize );
			// grid[cell] is the cell's index into the page's offers, or -1.
			let next = 0;
			const grid = pageCells ? pageCells.map( index => index >= 0 ? next++ : -1 ) : null;
			return {
				question,
				silk: { open: silkOpen, list: silkList, period: silkPeriod, comboOpen: silkComboOpen },
				batchPending: queue.length > 0 || awaiting !== null,
				questionReady: state ? questionReady( state ) : false,
				pointLimit: pointLimit(),
				previewGid: preview.gid,
				worn,
				bagPage,
				compactView,
				compactBagPage,
				pointDialog,
				pointDraft,
				visible,
				categories: list,
				categoriesLater: true,
				renewal,
				popup,
				search,
				searchDraft,
				category,
				tab,
				railOpen,
				page: currentPage,
				pageSize,
				selected,
				quantity,
				points,
				tabs,
				count: total,
				offers: pageOffers,
				gender,
				gendered,
				grid
			};
		},
		/*
        ================
        showPoints
        ================
        */
		showPoints() {
			if ( pointLimit() > 0 ) {
				pointDraft = points;
				pointDialog = true;
			}
		},
		/*
        ================
        closePoints
        ================
        */
		closePoints() {
			pointDialog = false;
		},
		/*
        ================
        editPointDraft
        ================
        */
		editPointDraft( value: number, state: MallState ) {
			if ( !pointDialog || (!selected && !question) || state.pending || !Number.isSafeInteger( value ) ) return;
			pointDraft = Math.max( 0, Math.min( value, state.points, pointLimit() ) );
		},
		/*
		================
		selectBagPage
		================
		*/
		selectBagPage( value: number, pages: number ) {
			if ( !Number.isInteger( value ) || !Number.isInteger( pages ) || pages < 1 ) return;
			bagPage = Math.max( 0, Math.min( value, pages - 1 ) );
		},
		/*
		================
		canWear

		The mannequin can dress in every item of the offer: the shared
		visual catalogue holds it as an avatar for the character's body.
		================
		*/
		canWear( offer: MallOffer, state: MallState ) {
			return this.wearEnabled( offer, state ) && dressable( offer );
		},
		// Whether the mannequin can dress in it, and the item ids it can
		// dress in, the same array until they change (store-page-hud.ts).
		dressable,
		wearableItems: () => preview.wearable,
		avatarSockets: () => preview.sockets,
		clash: () => preview.clash,
		/*
		================
		wearEnabled

		6C2390 enables native Wear only on the avatar dress and hat tabs.
		Port-only (owner 2026-12-11: "always greyed out"): every avatar tab
		but the booth one enables it, and so does any offer the mannequin
		can dress in, wherever it lists (the HOT shop's Models, the board
		tabs). 6CA770 still rejects an avatar tab's garment for another
		body with the ordinary equipment error message.
		================
		*/
		wearEnabled( offer: MallOffer, state: MallState ) {
			const entry = state.tabs.find( row => row.shop === offer.shop && row.tab === offer.tab );
			return (entry?.category === AVATAR_SHOP && entry.tab !== AVATAR_BOOTH_TAB) || dressable( offer );
		},
		/*
		================
		wear
		================
		*/
		wear( offer: MallOffer, state: MallState ) {
			if ( !this.canWear( offer, state ) ) return;
			popup = -1;
			const taken = places( offer );
			worn = [ ...worn.filter( other => !places( other ).some( place => taken.includes( place ) ) ), offer ];
		},
		/*
		================
		takeOff
		================
		*/
		takeOff() {
			worn = [];
		},
		/*
		================
		previewRequest
		================
		*/
		previewRequest(): readonly number[] | null {
			return visible ? worn.flatMap( offer => [ ...offer.itemIds ] ) : null;
		},
		/*
		================
		previewGid

		The mannequin's actor once it is built; the skin change window shows
		the same mannequin.
		================
		*/
		previewGid(): number | undefined {
			return preview.gid;
		},
		/*
		================
		previewState
		================
		*/
		previewState( value: MallPreviewState ) {
			if ( value === preview ) return false;
			preview = value;
			worn = worn.filter( dressable );
			return true;
		},
		/*
		================
		askReserve
		================
		*/
		askReserve( offer: MallOffer ) {
			if ( awaiting || queue.length ) return;
			popup = -1;
			selected = null;
			points = 0;
			pointDialog = false;
			question = { kind: basket.has( offer.packageId ) ? "remove" : "reserve", offers: [ offer ] };
		},
		/*
		================
		askBatch
		================
		*/
		askBatch( kind: "worn" | "basket", state: MallState ) {
			if ( state.pending || awaiting || queue.length ) return;
			const offers = kind === "worn" ?
				worn :
				state.offers.filter( offer => basket.has( offer.packageId ) );
			if ( offers.length ) {
				selected = null;
				points = 0;
				pointDialog = false;
				question = { kind, offers };
			}
		},
		/*
		================
		cancelQuestion
		================
		*/
		cancelQuestion() {
			pointDialog = false;
			question = null;
		},
		/*
		================
		confirmQuestion

		6BBAB0 admits the sequence only after affirmative confirmation. Reserve
		and delete are local selections; purchases remain native single requests.
		================
		*/
		confirmQuestion( state: MallState ) {
			if ( !question ) return;
			if ( !questionReady( state ) ) {
				if ( !state.pending && !awaiting && !queue.length ) {
					problem = "Check your balances and the current basket prices.";
				}
				return;
			}
			if ( question.kind === "reserve" ) {
				for ( const offer of question.offers ) basket.add( offer.packageId );
			} else if ( question.kind === "remove" ) {
				for ( const offer of question.offers ) basket.delete( offer.packageId );
			} else {
				let remaining = points;
				queue = question.offers.map( offer => {
					const contribution = offer.allowsPoints ? Math.min( remaining, offer.silk ) : 0;
					remaining -= contribution;
					return { ...offer, quantity: 1, points: contribution };
				} );
			}
			question = null;
		},
		/*
		================
		takeNextPurchase

		One receipt advances one element. A rejection, close or session reset
		cancels unsent elements. A lost receipt is never retried automatically.
		================
		*/
		takeNextPurchase( state: MallState ): MallPurchase | null {
			if ( !visible || awaiting || state.pending || !queue.length ) return null;
			const next = queue[0]!;
			const current = currentOffer( next, state );
			if (
				!current || current.silk !== next.silk || current.giftSilk !== next.giftSilk ||
				mallEarnedOnly( current ) && current.silk > state.earnedSilk ||
				current.silk - next.points > state.silk + state.earnedSilk || current.giftSilk > state.giftSilk ||
				next.points > state.points
			) {
				queue = [];
				problem = "Basket stopped. Review your balance and the remaining offers.";
				return null;
			}
			awaiting = { revision: state.revision, offer: current };
			return { ...current, quantity: 1, points: next.points };
		},
		questionReady,
		reset
	};
}
