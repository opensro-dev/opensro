# Magic POP equipment and the gold Market

This beta rule gives the winner a way to turn a duplicate into gold and lets
a player who missed the draw buy that item. Each successful transfer removes
one saleable copy from circulation. Unlimited resale would keep past wins
competing with fresh prizes every time a buyer upgraded. The cost to buyers
is real. They can reuse the purchase across their account but cannot cash out.

## What changes hands

| Stage | Rule and failure behavior |
| --- | --- |
| Ground card | With earned cards enabled, bind to the actual recipient after party rotation. A player or pet pickup uses the same conversion. |
| Draw | Bind the result ticket, even for an old unmarked card. A draw must consume exactly one valid card. Reject forged or malformed stacks without rolling. |
| Gori | Validate the result card, prize ID and quantity against the active catalogue. A verified Star, Moon or Sun event equipment prize can carry the sale mark. The voucher itself cannot. |
| Stats | A prize has the base stats of the normal item of the same name, seal and degree. Its plus, stat percentages, blues, marks and item ID are its own. The content build copies the stats (`magic_pop_import.py`), so prizes already won follow. |
| Wearing and upgrading | The mark follows the equipment. A repair, plus, blue or gender change does not constitute a sale. Destruction does not refund a right. |
| Listing | List from the earning character's bag in gold. Both the mark and reward checks apply. A cancelled, expired or held listing keeps its mark and owner. No personal storage listing, Silk sale, stall, drop or pet transfer shortcut. |
| Payment | Buy and offer acceptance use the same transaction. Recheck eligibility, reject a self-purchase, charge the buyer, account for the configured fee and replace the mark with the buyer's account lock. A retry cannot sell the same listing twice. |
| Buyer | Personal storage allows sharing across the buyer's characters. The account lock survives withdrawal. Neither the buyer nor an alt gets another sale. |

No changes to ordinary equipment, Unique drops, odds, prices, Honor eligibility
or Market fees. Other prizes retain the existing earned-reward rules. The
binding warning is visible before a purchase or an offer. Older clients
already understand the mark but may show the former wording.

## Private transfers

With SRO_MAGIC_POP_CHOICE enabled, the later machine lets players choose
China or Europe before picking a category. Switching clears the current
selection. The server still owns the prize pool, level cap and odds.
Equipment requirements still apply.

One marked Star, Moon or Sun prize has **one transfer across all routes**.
Sun prizes won under the account-bound rule below carry no mark.

| Route | What the recipient can do |
| --- | --- |
| Market sale | Share on the buyer's account. The Market charges the configured fee. |
| Exchange with SRO_MAGIC_POP_DIRECT_TRADE | Give it away, accept gold or swap gear with another account. Both participants lock their offers and choose Bind. Every marked prize in the trade becomes account-bound. Ordinary exchange fees are unchanged. |
| Personal storage with SRO_MAGIC_POP_TRANSFER | Another character on the same account confirms withdrawal. Only that character can use the claimed item. The original owner can withdraw without consuming the transfer. |

Old clients cannot authorize a final exchange. Cancelling, changing an
offered item, a failed payment or a full bag leaves both players' assets
unchanged. Offering a prize to a character on the same account is refused at
once, and the refusal names personal storage while that route is open. A
direct exchange has no Market escrow or listing fee. Confirm
the complete payment in the same window. Cards, vouchers, pets and Honor
goods cannot use the seal exception.

The weekly report counts outgoing marked items in trade history. Two
seals swapped count as two items. It reports gifts, single-item gold
payments and mixed trades separately. The median excludes bundles,
swaps and gifts. The sibling claim count comes from the item ledger.
A zero before tracking was enabled cannot establish historical volume.
No receipt can prove two accounts belong to the same person or reveal
payments made outside this transaction.

## Account-bound Seal of Sun

With SRO_MAGIC_POP_SUN_ACCOUNT_BOUND on, a Seal of Sun won from Magic POP
is account-bound: the state a Market buyer's copy already has. Characters of
the account share it through personal storage. It has no transfer, so the
Market, Exchange, stall and guild storage refuse it. Players chose this over
character binding and over the one transfer in the vote of 2026-12-24.

The play decides, not the redemption. A play that lands on a Seal of Sun
writes an account-bound voucher, and Gori pays the prize in the same state.
A voucher or prize from before the rule keeps its one transfer. A voucher won
under the rule stays account-bound if the setting is turned off again. Star,
Moon, other prizes and monster drops do not change. Off is the default.

## Existing equipment

On the first eligible GameWorld boot with the Market, Activity Honor and
earned cards enabled, check the active prize catalogue and the signed ledger.
Only a single matching copy, a single matching redemption by its owner and
complete, alternating personal storage transfers qualify. Ignore previously
marked or buyer-bound rows. Refuse ambiguous copies, prior listings, unrelated
grants, bulk item histories, incompatible rows and missing owner evidence.
An item name alone never proves provenance. The repair preserves options and
plus. The per-division receipt commits with changed inventory and storage
before players enter. If item history is unavailable the repair rolls back, warns and defers
to a later boot. A failed state write still stops startup and can retry.
Check the Magic POP sale recovery counts in the boot log. Preserve the receipt
across a rollback. Never reset it to retry a disputed item.

## Seven-day review

Run `python scripts/analysis/gacha_week.py /path/to/state.db --until YYYY-MM-DD`
against a recent single-shard backup. The end date is exclusive at 04:00 UTC.
Omit it for the most recent seven complete game days. Use a snapshot from
after seven full days of the patch to avoid mixing rule sets.

Compare D9 and D10 redemption counts with actual settled gold sales. Report ordinary
and marked prices separately. Compare the number of sales and the daily
median together. For D9, review sustained Sun prices below 350M or Moon below 50M,
one-gold transfers, repeated pairs and concentration of draws, redemptions
and ground card pickups. These are review signals only. A pickup does not
prove a Unique kill, a redemption does not prove a listing and repeated
counterparties do not prove collusion. Different accounts can have a common
operator. Cross-check the economy and Honor reports before changing rates.

## Which cards funded the wins?

The weekly report includes an aggregate `attribution` section. It contains
no account, character or ticket IDs. For the last 24 complete UTC hours,
add `--hours 24` and read `attribution.seal_funding.d10_Sun`. This groups
attempts, expected wins, actual wins and redeemed units by card source.
Missing counters are zero. For an individual D10 Sun question, filter
`rolls` by the exact target or its `_10_..._C_RARE` suffix and group by
source. Divide wins by attempts for that target. Compare with `chance`,
the server probability captured at play, which accounts for the native
random draw distribution. Keep different chances separate.

- `unique_cards_dropped` counts spawned tickets, including uncollected ones.
- `issued` counts newly received cards by source. Unique tickets count
  on successful collection by a player or pickup pet. A player dropping
  an old card or moving it through storage earns no new source.
- `rolls` counts the selected target, including losses, in the play window.
  The source follows that exact ticket, even if it was earned earlier.
- `redemptions` counts vouchers and delivered units separately, including
  consolation rewards. `earlier_roll` counts plays before the window.
  `missing_roll` counts vouchers without a recorded play. Investigate
  any `mismatches` between voucher creation and delivery.
- `unknown` means the ticket has no verified issuance. Pre-patch cards,
  uninstrumented custom grants and legacy vouchers can appear here.
  Never allocate them to the last box opened or purchase on that character.
- `untracked_rolls` and `untracked_seals` compare the item ledger with the
  recorded plays and payouts. Positive values mean missing history and
  negative values indicate excess audit records. Investigate any nonzero
  difference after the first complete week. Old backups return
  `available=false`. Historical aggregate counts cannot identify the card.

`attribution.unique_cards_by_monster` counts guaranteed cards dropped during
the report window, including cards left on the ground. A boss can drop more
than one card. Earlier drops with no recorded monster appear as `unknown`.
Only on `stage='drop'` do `target_ref` and `target` identify the defeated
monster and its codename. On a roll those fields identify the requested item.

For individual reconciliation on a restricted backup, `gacha_card_history`
joins issuance, play and redemption on division and persistent card ID.
A missing redemption means no recorded payout yet. The receipt ends at
delivery and does not establish a later sale.
