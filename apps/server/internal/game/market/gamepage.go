/*
===========================================================================

gamepage.go - the market account page as one character sees it in the game

The website page (Service.Account) keeps the whole account; the game
window shows one character's own listings, offers and buys, plus what the
account shares, under the wire's row limit. The cap the store enforces is
the account's, so the page also carries the account's active-listing
count (OwnMarketResponse.ActiveListings). The checks that a character
may work a listing or an offer live here too.

===========================================================================
*/
package market

import (
	"opensro.online/server/internal/agent/publicstats"
	"opensro.online/server/internal/domain"
)

/*
================
Service::GameAccount

The account page as one character sees it in the game: its own
listings, the offers on them and the offers and buys it made. A
character's bag listing, its gold and its offers are that character's
(the gold of a sale goes to the listing character), so a second
character of the account neither sees nor works them. What the account
shares stays shared: warehouse listings and website buys (character 0),
the Silk balance and the rules. The website page (Account) keeps the
whole account.
================
*/
func (s *Service) GameAccount(c *domain.Character) (publicstats.OwnMarketResponse, error) {
	out, err := s.Account(c.AccountID)
	if err != nil {
		return out, err
	}
	out.Listings = kept(out.Listings, func(v publicstats.MarketListingView) bool { return heldBy(v.SellerChar, c) })
	out.Purchases = kept(out.Purchases, func(v publicstats.MarketSaleView) bool { return heldBy(v.BuyerChar, c) })
	out.OffersIn = kept(out.OffersIn, func(v publicstats.MarketOfferView) bool { return heldBy(v.SellerChar, c) })
	out.OffersOut = kept(out.OffersOut, func(v publicstats.MarketOfferView) bool { return heldBy(v.BuyerChar, c) })
	out.Listings = boundWireRows(out.Listings, func(v publicstats.MarketListingView) bool {
		return v.State == domain.MarketOpen || v.State == domain.MarketHeld
	})
	out.Purchases = boundWireRows(out.Purchases, func(publicstats.MarketSaleView) bool { return false })
	out.OffersIn = boundWireRows(out.OffersIn, func(v publicstats.MarketOfferView) bool {
		return v.State == domain.MarketOpen
	})
	out.OffersOut = boundWireRows(out.OffersOut, func(v publicstats.MarketOfferView) bool {
		return v.State == domain.MarketOpen
	})
	return out, nil
}

/*
================
boundWireRows

One list of the mine answer under the wire limit: the active rows
first, then the history, each side in the order it arrived (the
store's newest first), at most WireRowLimit rows. An ordinary page
keeps every row it had; only an account whose rows pass the limit
loses the oldest history.
================
*/
func boundWireRows[T any](rows []T, active func(T) bool) []T {
	out := make([]T, 0, min(len(rows), WireRowLimit))
	for _, row := range rows {
		if len(out) == WireRowLimit {
			return out
		}
		if active(row) {
			out = append(out, row)
		}
	}
	for _, row := range rows {
		if len(out) == WireRowLimit {
			return out
		}
		if !active(row) {
			out = append(out, row)
		}
	}
	return out
}

/*
================
heldBy

Whether a record of character id is c's to see and work in the game:
its own, or the account's shared one (0, made on the website).
================
*/
func heldBy(id int64, c *domain.Character) bool {
	return id == 0 || id == c.ID
}

/*
================
kept

The rows keep accepts, in order.
================
*/
func kept[T any](rows []T, keep func(T) bool) []T {
	out := rows[:0]
	for _, row := range rows {
		if keep(row) {
			out = append(out, row)
		}
	}
	return out
}

/*
================
Service::characterListing

A game write on listing id by c: another character's listing is no
such listing, as the page never showed it.
================
*/
func (s *Service) characterListing(c *domain.Character, id int64) error {
	listing, err := s.Store.MarketListingByID(id)
	if err != nil {
		return err
	}
	if !heldBy(listing.SellerChar, c) {
		return domain.ErrMarketNotFound
	}
	return nil
}

/*
================
Service::characterOffer

A game answer on offer id by c: the seller's side (seller true) is the
listing character's, the withdraw side the offering character's.
Another character's offer is gone, as the page never showed it.
================
*/
func (s *Service) characterOffer(c *domain.Character, id int64, seller bool) error {
	offer, err := s.Store.MarketOfferByID(id)
	if err != nil {
		return err
	}
	if !seller {
		if offer.BuyerChar != c.ID {
			return domain.ErrMarketOfferGone
		}
		return nil
	}
	if err := s.characterListing(c, offer.ListingID); err != nil {
		return domain.ErrMarketOfferGone
	}
	return nil
}
