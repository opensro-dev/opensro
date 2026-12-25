/*
===========================================================================

store-page-hud.ts - the game's side of a shard's own store page

Port-only, custom (SRO_STORE_PAGE, off by default). On such a shard F10 opens
the shard's page (runtime/platform/store-frame.ts) instead of the native mall.
This module turns the gameplay publication into what the page is told and the
page's wishes into the mall's own commands, so a purchase keeps every check the
mall has (item-mall.ts). It never retries a purchase.

===========================================================================
*/
import type { GameplayCommand } from "@/engine/contracts/gameplay";
import type { MallGender, MallOffer, MallState } from "@/engine/contracts/item-mall";
import type {
	StorePageAction,
	StorePageAmmunition,
	StorePageState,
	StorePageView
} from "@/engine/contracts/store-page";
import type { UiTexture } from "@/engine/contracts/texture";
import type { UiQuad, UiRect, UiView } from "@/engine/contracts/ui";
import type { MallPurchase } from "@/engine/foundation/gameplay/item-mall-wire";
import { MAGIC_CUBE_COPY } from "@/engine/foundation/gameplay/magic-cube";
import { skillMetadataById } from "@/engine/foundation/gameplay/skill-catalog";
import { storePageGoodId, storePageList } from "@/engine/foundation/ui/store-page";
import type { createMallDoll } from "./mall-doll";

// The world behind the page, and the mannequin's own ground.
const VEIL: UiQuad["color"] = [ 0, 0, 0, 0.55 ];
const STAGE: UiQuad["color"] = [ 0.11, 0.11, 0.12, 1 ];
const WHOLE: UiQuad["uv"] = [ 0, 0, 1, 1 ];
// How long the mall's list may take before it is asked for again.
const ASK_AGAIN_MS = 3000;
// What each shooting weapon's skills use, by the weapon's kind.
const AMMUNITION: readonly (readonly [number, StorePageAmmunition])[] = [ [ 6, "arrow" ], [ 12, "bolt" ] ];

// The character's sex, by its model's selector.
const GENDERS: readonly MallGender[] = [ "female", "male" ];

/*
================
StorePageMall

The mall's own rules, as item-mall.ts keeps them for every mall window.
================
*/
export interface StorePageMall {
	isOpen(): boolean;
	close(): void;
	choose( offer: MallOffer ): void;
	edit( quantity: number, points: number, state: MallState ): void;
	purchase( state: MallState, explain: boolean ): MallPurchase | null;
	cancel(): void;
	problem(): string;
	dismissProblem(): void;
	wear( offer: MallOffer, state: MallState ): void;
	takeOff(): void;
	dressable( offer: MallOffer ): boolean;
	wearableItems(): readonly number[];
	avatarSockets(): Readonly<Record<number, number>> | undefined;
	clash(): number | undefined;
	previewRequest(): readonly number[] | null;
	previewGid(): number | undefined;
}

/*
================
StorePagePictures

The loader of the page's icons (resources.ts createUiAssets).
================
*/
export interface StorePagePictures {
	step( paths: readonly string[], now: number ): boolean;
	dispose(): void;
}

/*
================
StorePageHudDeps
================
*/
export interface StorePageHudDeps {
	readonly itemMall: StorePageMall;
	readonly doll: ReturnType<typeof createMallDoll>;
	readonly pictures: ( publish: ( path: string, image: UiTexture | null ) => void ) => StorePagePictures;
	readonly strings: () => Readonly<Record<string, string>> | undefined;
	readonly send: ( command: GameplayCommand ) => void;
}

/*
================
sameJson

Whether two small plain values are the same; the publication may be a copy.
================
*/
function sameJson( a: unknown, b: unknown ): boolean {
	return a === b || JSON.stringify( a ) === JSON.stringify( b );
}

/*
================
ammunitionOf

What the character's trained skills shoot. The plain shot says nothing: every
character of the race knows it, at mastery level 0.
================
*/
function ammunitionOf( game: NonNullable<UiView["gameplay"]> ): readonly StorePageAmmunition[] {
	const kinds = new Set(
		(game.skills ?? []).map( id => skillMetadataById( game, id ) )
			.filter( skill => skill?.masteries.some( row => row.Level > 0 ) )
			.flatMap( skill => skill!.admit?.weaponKinds ?? [] )
	);
	return AMMUNITION.filter( row => kinds.has( row[0] ) ).map( row => row[1] );
}

/*
================
createStorePageHud
================
*/
export function createStorePageHud( deps: StorePageHudDeps ) {
	const { itemMall, doll } = deps;
	const icons = new Map<string, UiTexture>();
	let iconRevision = 0;
	const resources = deps.pictures( ( path, image ) => {
		iconRevision++;
		if ( image ) icons.set( path, image );
		else icons.delete( path );
	} );
	let iconPaths: readonly string[] = [];
	let stage: UiRect | null = null;
	let problem = "", bought = 0;
	// The mall revision a purchase left at; its answer is a later one.
	let buying: number | null = null;
	let mall: MallState | undefined, offers = new Map<string, MallOffer>();
	let list: ReturnType<typeof storePageList> = { categories: [], goods: [] };
	let wearIds: readonly number[] | null = null, wearable: readonly string[] = [];
	let sockets: Readonly<Record<number, number>> | undefined;
	let view: StorePageView | undefined;
	let askAt = 0;

	/*
	================
	open

	Whether the shard's page is what F10 has open.
	================
	*/
	function open( next: UiView ): boolean {
		return itemMall.isOpen() && next.session?.phase === "world" && !!next.gameplay?.storePage;
	}

	/*
	================
	close

	Everything of one visit; loaded pictures stay for the next.
	================
	*/
	function close() {
		stage = null;
		problem = "";
		buying = null;
		view = undefined;
		itemMall.close();
	}

	/*
	================
	lookup
	================
	*/
	function lookup( key: string ): string {
		return deps.strings()?.[key] || MAGIC_CUBE_COPY[key] || key;
	}

	/*
	================
	settle

	The answer to the purchase on its way, once the mall has one.
	================
	*/
	function settle( next: MallState ) {
		if ( buying === null || next.pending || next.revision === buying ) return;
		buying = null;
		if ( next.error ) problem = next.error;
		else bought++;
	}

	/*
	================
	observe

	Takes over what changed in the publication. A credit moves the balances
	and leaves the revision alone, so the mall's state is always the last one.
	================
	*/
	function observe( game: NonNullable<UiView["gameplay"]> ) {
		const next = game.itemMall, listed = itemMall.avatarSockets();
		if ( !next || !deps.strings() ) return;
		if ( next.revision !== mall?.revision || next.pushes !== mall?.pushes || listed !== sockets ) {
			sockets = listed;
			list = storePageList( next, lookup, sockets );
			offers = new Map( next.offers.map( offer => [ storePageGoodId( offer ), offer ] ) );
			wearIds = null;
			settle( next );
		}
		mall = next;
		if ( itemMall.wearableItems() === wearIds ) return;
		wearIds = itemMall.wearableItems();
		wearable = [ ...offers ].filter( row => itemMall.dressable( row[1] ) ).map( row => row[0] );
	}

	/*
	================
	askForMall

	Opening asks for the mall's list, but not while the inventory is busy, as
	it is on entering the world. Without a list it is asked for again.
	================
	*/
	function askForMall( game: NonNullable<UiView["gameplay"]>, now: number ) {
		if ( !view ) askAt = now + ASK_AGAIN_MS;
		if ( game.itemMall || game.inventoryPending || now < askAt ) return;
		askAt = now + ASK_AGAIN_MS;
		deps.send( { kind: "mall-open" } );
	}

	/*
	================
	clashName

	What cannot be seen with the piece tried on last; undefined for nothing.
	================
	*/
	function clashName(): string | undefined {
		const item = itemMall.clash();
		if ( item === undefined ) return undefined;
		const offer = [ ...offers.values() ].find( row => row.itemIds.includes( item ) );
		return offer ? lookup( offer.name ) : "";
	}

	/*
	================
	present

	The view, the last one while nothing in it changed. A field that only came
	as a copy keeps its last value.
	================
	*/
	function present( next: UiView ): StorePageView {
		const game = next.gameplay!, last = view?.state;
		const kept = <T>( value: T, before: T | undefined ): T =>
			before !== undefined && sameJson( value, before ) ? before : value;
		const made: StorePageState = {
			character: next.session?.character ?? "",
			gender: GENDERS[game.localSex ?? -1],
			balances: mall &&
				kept( { silk: mall.silk, bonus: mall.giftSilk, honor: mall.honor ?? 0 }, last?.balances ),
			categories: list.categories,
			goods: list.goods,
			wearable,
			wearing: (itemMall.previewRequest()?.length ?? 0) > 0,
			clash: clashName(),
			ammunition: kept( ammunitionOf( game ), last?.ammunition ),
			problem,
			busy: buying !== null || !!mall?.pending || !!game.inventoryPending,
			bought,
			history: kept( game.itemMallSilkHistory, last?.history ),
			reply: game.storeReply?.order === last?.reply?.order ? last?.reply : game.storeReply
		};
		const same = last && (Object.keys( made ) as (keyof StorePageState)[]).every( key => made[key] === last[key] );
		if ( same && view!.iconRevision === iconRevision ) return view!;
		return { url: game.storePage!, state: same ? last : made, icons, iconRevision };
	}

	/*
	================
	buy
	================
	*/
	function buy( good: string, quantity: number ) {
		const offer = offers.get( good );
		if ( !offer || !mall || mall.pending || buying !== null || view?.state.busy ) return;
		itemMall.choose( offer );
		itemMall.edit( quantity, 0, mall );
		const request = itemMall.purchase( mall, true );
		problem = itemMall.problem();
		itemMall.cancel();
		if ( !request ) return;
		buying = mall.revision;
		deps.send( { kind: "mall-buy", request } );
	}

	/*
	================
	wear
	================
	*/
	function wear( good: string ) {
		const offer = offers.get( good );
		if ( offer && mall ) itemMall.wear( offer, mall );
	}

	return {
		open,
		view: () => view,
		/*
		================
		step

		Once a frame. True when the page has something new to hear, so the
		coordinator publishes even in a still world. A lost session closes the
		page: the native mall must not appear in its place.
		================
		*/
		step( next: UiView, now: number ): boolean {
			const last = view;
			if ( !open( next ) || !next.gameplay ) {
				if ( last || next.gameplay?.storePage ) close();
				view = undefined;
				return last !== undefined;
			}
			askForMall( next.gameplay, now );
			observe( next.gameplay );
			resources.step( iconPaths, now );
			view = present( next );
			// The page shows the refusal itself.
			itemMall.dismissProblem();
			return view !== last;
		},
		/*
		================
		action
		================
		*/
		action( event: StorePageAction ) {
			switch ( event.kind ) {
				case "close":
					return close();
				case "dismiss":
					problem = "";
					return;
				case "take-off":
					return itemMall.takeOff();
				case "wear":
					return wear( event.good );
				case "buy":
					return buy( event.good, event.quantity );
				case "history":
					return deps.send( {
						kind: "mall-silk-inquire",
						period: event.period,
						list: event.list,
						detail: true
					} );
				case "call":
					return deps.send( { kind: "store-call", id: event.id, body: event.body } );
				case "stage":
					stage = event.rect;
					return;
				case "turn":
					return doll.turn( event.by );
				case "zoom":
					return doll.zoom( event.by );
				case "pictures":
					iconPaths = event.paths;
			}
		},
		/*
		================
		draw

		The world's veil, and the mannequin in the page's hole for it.
		Drawn after the whole HUD: the guide icons and gear warnings come late, and
		would show through that hole.
		================
		*/
		draw( full: UiRect, localGid: number | undefined, quads: UiQuad[], blocks: UiRect[] ) {
			blocks.push( full );
			quads.push( { texture: "", rect: full, uv: WHOLE, color: VEIL, clip: full } );
			const gid = itemMall.previewGid() ?? localGid;
			if ( !stage || !gid ) return;
			quads.push( { texture: "", rect: stage, uv: WHOLE, color: STAGE, clip: full } );
			quads.push( doll.quad( stage, gid, full ) );
		},
		close,
		/*
		================
		dispose
		================
		*/
		dispose() {
			close();
			resources.dispose();
			icons.clear();
		}
	};
}
