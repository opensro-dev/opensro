/*
===========================================================================

item-mall-catalog.ts - bounded decoding of the authoritative mall projection

Only validated scalar fields enter gameplay state. Delivery item bodies remain
owned by the shared inventory decoder, including item-family validation.

===========================================================================
*/
import type { MallBadge, MallGender, MallOffer, MallState, MallTab } from "@/engine/contracts/item-mall";
import { commerceInteger, commerceJson } from "./commerce";

const MAX_MALL_OFFERS = 65536;
const MAX_MALL_TABS = 256;
const MAX_PACKAGE_ITEMS = 96;
const MAX_MALL_TEXT = 256;

/*
================
record
================
*/
function record( value: unknown ): Record<string, unknown> {
	if ( !value || typeof value !== "object" || Array.isArray( value ) ) throw Error( "Invalid mall row" );
	return value as Record<string, unknown>;
}

/*
================
caption
================
*/
function caption( value: unknown ): string {
	if ( typeof value !== "string" || value.length > MAX_MALL_TEXT ) throw Error( "Invalid mall caption" );
	return value;
}

/*
================
badge

The N/H/R mark is cosmetic (mallcategories.go): an unknown or absent
mark decodes as none, so a badge can never brick the catalogue.
================
*/
function badge( value: unknown ): MallBadge | undefined {
	return value === "new" || value === "hot" || value === "recommended" ? value : undefined;
}

/*
================
gender

The package's wearer sex (issue #4480): an unknown or absent sex
decodes as none, so a gender can never brick the catalogue, and a
server predating the field leaves every package ungendered.
================
*/
function gender( value: unknown ): MallGender | undefined {
	return value === "male" || value === "female" ? value : undefined;
}

/*
================
packCount

How many of its one item a package delivers when more than one (the
"_11" packs). Absent, malformed or 1 decodes as none: the count only
names the goods, so it can never brick the catalogue, and a server
predating the field shows every title as before.
================
*/
function packCount( value: unknown ): number | undefined {
	return Number.isInteger( value ) && (value as number) > 1 && (value as number) <= 65535 ?
		value as number :
		undefined;
}

/*
================
rentDays

The rental days a package names (issue #4240): absent, zero or out of
range decodes as none, so a term can never brick the catalogue, and a
server predating the field shows every title as before.
================
*/
function rentDays( value: unknown ): number | undefined {
	return Number.isInteger( value ) && (value as number) > 0 && (value as number) <= 65535 ?
		value as number :
		undefined;
}

/*
================
mallOffer

One offer row: its address unique and on a listed tab, its package and
artwork, and its price. A silk offer authors its currency bits (1..22,
points exactly when allowed); an honor offer (honor true) has none and
no silk, and carries its Activity Honor and gold instead.
================
*/
function mallOffer(
	row: Record<string, unknown>,
	tabKeys: ReadonlySet<string>,
	addresses: Set<string>,
	honor: boolean,
	goldOnly = false
): MallOffer {
	const group = commerceInteger( row.group, 65535, 1 ),
		shop = commerceInteger( row.shop, 255 ),
		tab = commerceInteger( row.tab, 255 ),
		slot = commerceInteger( row.slot, 255 );
	const key = group + ":" + shop + ":" + tab + ":" + slot;
	if ( addresses.has( key ) || !tabKeys.has( shop + ":" + tab ) ) throw Error( "Invalid mall address" );
	addresses.add( key );
	if (
		typeof row.allowsPoints !== "boolean" || !Array.isArray( row.itemIds ) || row.itemIds.length === 0 ||
		row.itemIds.length > MAX_PACKAGE_ITEMS
	) throw Error( "Invalid mall package" );
	const currencyMask = mallCurrencyMask( row, honor );
	const silk = commerceInteger( row.silk ), giftSilk = commerceInteger( row.giftSilk );
	if (
		row.styleBound !== undefined && (row.styleBound !== true || !silk || giftSilk || currencyMask !== 2 ||
			row.allowsPoints || row.earnedDays !== undefined || row.itemIds.length !== 1)
	) {
		throw Error( "Invalid bound style offer" );
	}
	if ( row.accountBound !== undefined && (row.accountBound !== true || !silk) ) {
		throw Error( "Invalid account-bound offer" );
	}
	if ( silk !== 0 && !(currencyMask & 2) || giftSilk !== 0 && !(currencyMask & 4) ) {
		throw Error( "Mall price has no matching currency" );
	}
	const worth = row.worth === undefined ? undefined : commerceInteger( row.worth, 0xffffffff, 1 );
	if ( worth !== undefined && (silk !== 0 || giftSilk !== 0 || honor) ) throw Error( "Invalid free mall offer" );
	return {
		group,
		shop,
		tab,
		slot,
		currencyMask,
		...(worth === undefined ? {} : { worth }),
		packageId: commerceInteger( row.packageId, 0xffffffff, 1 ),
		name: caption( row.name ),
		description: caption( row.description ),
		icon: mallIcon( row.icon ),
		silk,
		giftSilk,
		allowsPoints: row.allowsPoints,
		// The server sends both on an account-bound offer, the style mark
		// for tabs older than accountBound.
		...(row.accountBound ? { accountBound: true as const } : row.styleBound ? { styleBound: true as const } : {}),
		purchaseLimit: commerceInteger( row.purchaseLimit, 65535, 1 ),
		itemIds: row.itemIds.map( id => commerceInteger( id, 0xffffffff, 1 ) ),
		badge: badge( row.badge ),
		gender: gender( row.gender ),
		count: packCount( row.count ),
		rentDays: rentDays( row.rentDays ),
		...(row.petScroll === undefined ? {} : { petScroll: caption( row.petScroll ) }),
		...(goldOnly ?
			{ honor: 0, gold: commerceInteger( row.gold, 0xffffffff, 1 ) } :
			honor ?
			mallHonorPrice( row ) :
			{}),
		...(goldOnly && row.accountSupply === true ? { accountSupply: true } : {}),
		...(honor && row.premiumFamily === true ? { premiumFamily: true } : {}),
		...(honor && row.prestige === true ? { prestige: true } : {})
	};
}

/*
================
mallCurrencyMask

A silk offer's authored currency bits; an honor offer's none, which
also admits no points.
================
*/
function mallCurrencyMask( row: Record<string, unknown>, honor: boolean ): number {
	if ( honor ) {
		if ( row.currencyMask !== 0 || row.allowsPoints !== false ) throw Error( "Invalid mall honor offer" );
		return 0;
	}
	const currencyMask = commerceInteger( row.currencyMask, 22, 1 );
	if ( (currencyMask & ~22) !== 0 || Boolean( currencyMask & 16 ) !== row.allowsPoints ) {
		throw Error( "Invalid mall currency mask" );
	}
	return currencyMask;
}

/*
================
mallHonorPrice

An honor offer's price: at least one Activity Honor, and its gold (an
honor-only good sends none).
================
*/
function mallHonorPrice( row: Record<string, unknown> ): { honor: number; gold: number; } {
	return {
		honor: commerceInteger( row.honor, 0xffffffff, 1 ),
		gold: row.gold === undefined ? 0 : commerceInteger( row.gold, 0xffffffff )
	};
}

/*
================
mallIcon

A package's artwork path, refused when it could leave the icon tree.
================
*/
function mallIcon( value: unknown ): string {
	const icon = caption( value ).replaceAll( "\\", "/" );
	if (
		icon.startsWith( "/" ) || /[:%?#\u0000-\u001f\u007f]/.test( icon ) ||
		icon.split( "/" ).includes( ".." )
	) {
		throw Error( "Invalid mall artwork path" );
	}
	return icon;
}

/*
================
mallProjection
================
*/
export function mallProjection( payload: Uint8Array ) {
	const value = commerceJson( payload );
	// The server's entering refusal (ops #1455) is an answer too: the
	// balances and a reason, no catalogue. Surface it instead of
	// rejecting the frame for the catalogue it does not carry.
	if ( typeof value.error === "string" && value.error !== "" ) {
		const refused: MallState = {
			tabs: [],
			offers: [],
			silk: commerceInteger( value.silk ),
			// Absent against a server predating the split (#4133):
			// no earned balance, everything granted.
			earnedSilk: value.earnedSilk === undefined ? 0 : commerceInteger( value.earnedSilk ),
			earnedTradable: value.earnedTradable === true,
			...(value.paidSilk === true ? { paidSilk: true as const } : {}),
			giftSilk: commerceInteger( value.giftSilk ),
			points: commerceInteger( value.points ),
			pending: false,
			revision: 0
		};
		return { state: refused, items: undefined, error: caption( value.error ), pushed: false };
	}
	if (
		!Array.isArray( value.tabs ) || value.tabs.length > MAX_MALL_TABS || !Array.isArray( value.offers ) ||
		value.offers.length > MAX_MALL_OFFERS
	) throw Error( "Invalid mall catalogue" );
	const tabKeys = new Set<string>();
	const tabs: MallTab[] = value.tabs.map( value => {
		const row = record( value ),
			shop = commerceInteger( row.shop, 255 ),
			tab = commerceInteger( row.tab, 255 ),
			key = shop + ":" + tab;
		if ( tabKeys.has( key ) ) throw Error( "Duplicate mall tab" );
		tabKeys.add( key );
		return { shop, tab, category: caption( row.category ), label: caption( row.label ) };
	} );
	const addresses = new Set<string>();
	const offers: MallOffer[] = value.offers.map( row => mallOffer( record( row ), tabKeys, addresses, false ) );
	// Port-only (server itemmall_honor.go): the Honor Shop's goods back in
	// the mall ride their own list, which a client predating them ignores.
	const honorRows = value.honorOffers ?? [];
	if ( !Array.isArray( honorRows ) || offers.length + honorRows.length > MAX_MALL_OFFERS ) {
		throw Error( "Invalid mall honor offers" );
	}
	for ( const row of honorRows ) offers.push( mallOffer( record( row ), tabKeys, addresses, true ) );
	// Older clients skip this list entirely. Never reinterpret a missing
	// price as a free offer.
	const access = value.accessOffers ?? [];
	if ( !Array.isArray( access ) || offers.length + access.length > MAX_MALL_OFFERS ) {
		throw Error( "Invalid access offers" );
	}
	for ( const raw of access ) {
		const row = record( raw );
		if ( row.honor !== undefined || row.allowsPoints !== false || row.giftSilk !== 0 ) {
			throw Error( "Mixed access currencies" );
		}
		if ( row.starterSilk !== undefined && (typeof row.starterSilk !== "boolean" || row.earnedDays === undefined) ) {
			throw Error( "Invalid starter Silk offer" );
		}
		if ( row.earnedDays !== undefined ) {
			const days = commerceInteger( row.earnedDays, 28, 1 );
			if (
				![ 1, 7, 28 ].includes( days ) || row.gold !== undefined || row.purchaseLimit !== 1 ||
				row.currencyMask !== 2 || !commerceInteger( row.silk )
			) throw Error( "Invalid timed Silk package" );
			offers.push( {
				...mallOffer( row, tabKeys, addresses, false ),
				earnedDays: days,
				...(row.starterSilk === true ? { starterSilk: true } : {}),
				...(row.availableAt === undefined ?
					{} :
					{ availableAt: commerceInteger( row.availableAt, 0xffffffff, 1 ) })
			} );
		} else {
			offers.push( mallOffer( row, tabKeys, addresses, true, true ) );
		}
	}
	const progress = value.dailyProgress;
	if ( progress !== undefined && (!Array.isArray( progress ) || progress.length !== 3) ) {
		throw Error( "Invalid daily progress" );
	}
	const state: MallState = {
		...(progress === undefined ? {} : { dailyProgress: progress.map( n => commerceInteger( n ) ) }),
		tabs,
		offers,
		silk: commerceInteger( value.silk ),
		// Absent against a server predating the split (#4133):
		// no earned balance, everything granted.
		earnedSilk: value.earnedSilk === undefined ? 0 : commerceInteger( value.earnedSilk ),
		earnedTradable: value.earnedTradable === true,
		...(value.paidSilk === true ? { paidSilk: true as const } : {}),
		giftSilk: commerceInteger( value.giftSilk ),
		points: commerceInteger( value.points ),
		...(value.honor === undefined ? {} : { honor: commerceInteger( value.honor ) }),
		pending: false,
		revision: 0
	};
	return { state, items: value.items, error: undefined, pushed: value.pushed === true };
}

/*
================
mallEarnedOnly

Timed purchases remain character-bound even when regular Silk is allowed.
Older catalogues omit the exception and still require Earned Silk.
================
*/
export function mallEarnedOnly( offer: MallOffer ): boolean {
	return !!offer.earnedDays && !offer.starterSilk;
}
