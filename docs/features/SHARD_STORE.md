# A shard's own store

Port-only, custom. Hooks for a shard that runs its own Item Mall selection or credits Silk from a program of its own.
That program, its prices and its rates stay outside this repository. All of them are off by default.

| Setting                         | Off     | On                                                               | Code                                |
| ------------------------------- | ------- | ---------------------------------------------------------------- | ----------------------------------- |
| `SRO_MALL_OVERRIDES`            | (empty) | path of a file that removes or reprices mall packages            | `item/commerce/malloverrides.go`    |
| `SRO_WALLET_CREDITS_URL`        | (empty) | address the GameWorld reads Silk credits from                    | `game/walletcredits`                |
| `SRO_WALLET_CREDITS_TOKEN_FILE` | (empty) | path of the file that holds that address's token                 | `game/walletcredits`                |
| `SRO_STORE_PAGE`                | (empty) | address of the shard's own store page; F10 opens it              | `enterworld`, `runtime/platform/store-frame.ts` |
| `SRO_STORE_URL`                 | (empty) | address of the program that page may ask                         | `game/storecall`, `action/storecall.go` |
| `SRO_FREE_GOODS_URL`            | (empty) | address the GameWorld reads the accounts with free goods from     | `game/freegoods`, `action/itemmall_free.go` |
| `SRO_PAID_SILK`                 | `off`   | Silk is only bought; all free Silk becomes Bonus Silk            | `data/store/paidsilk.go`            |
| `SRO_STARTER_GIFTS`             | `off`   | a new character starts with a Monkey and 11 Reverse Return Scrolls | `enterworld/startergifts.go`      |
| `SRO_PICKUP_PETS_PERMANENT`     | `off`   | pickup pets never expire                                         | `action/pickuplease.go`             |
| `SRO_MARKET_GOLD_ONLY`          | `off`   | the market makes no Silk deals                                   | `game/market`, `data/store/market.go` |

The settings are read when the GameWorld starts. The public rules page lists each of them only while it is on.

## Free and paid Silk

`SRO_PAID_SILK=on` leaves two balances:

| Balance    | Holds                                                                                       | Buys                               |
| ---------- | ------------------------------------------------------------------------------------------- | ---------------------------------- |
| Silk       | outside credits (`wallet_credits`) and nothing else                                         | goods priced in Silk               |
| Bonus Silk | all Silk, Earned Silk and Bonus Silk held at the first start, and every later gift of Silk | goods priced in Bonus Silk         |

- The first start moves the balances in one transaction, all accounts or none. It happens once and cannot be undone: a
  store that has done it refuses to start with the setting off. It also refuses if credits were already paid.
- From then on an older server build refuses the store instead of mixing the balances. To go back past the start, restore
  a backup from before it.
- The setting needs a mall file that prices at least one good in `bonusSilk`; without one the start is refused.
- Later hourly Silk, starter Silk, referral rewards and staff grants are Bonus Silk.
- Goods bought with either are account-bound: no trade, but a merchant takes them for 0 gold. The market trades for
  gold only.

## The store page

With `SRO_STORE_PAGE` F10 opens a web page of the shard's own in place of the native mall windows. The page and its
design are not part of this repository. It needs `SRO_PAID_SILK=on`. The address is `https`, a path on the client's own
site, or `http` on the same machine.

The client shows it in a frame over the whole game. The two talk by `postMessage`; the messages are in
`contracts/store-page.ts`, and the client checks each one the page sends (`foundation/ui/store-page.ts`).

- The game tells the page the mall's list, the balances, the history and, on request, the item icons. It draws the
  mannequin where the page leaves a hole.
- It also tells the character's sex, where each avatar is worn, and which ammunition the character's trained skills
  shoot, so a page can sort and suggest.
- The piece tried on last is always the one seen. Two avatars that hide each other in the game, such as a winged dress
  and a pair of wings, are not shown together; the page is told which one came off.
- The page asks the game to buy, to try something on, or to close. A purchase takes the native mall's own path, so every
  rule of the mall holds, here and on the server. The page has no basket.
- The history names each good bought since this version and which Silk paid (`silk_history_good`). Older movements have
  no name, and those before the split count as Bonus Silk.
- A browser counts typing in a frame as being elsewhere, so time in the store does not count as activity.
- The messages go to and come from the origin of that address alone, so the page must not redirect to another site.
- Only name a page you run. It appears over the game and players will trust it like the game.

## The page's questions

`SRO_STORE_URL` lets the page ask a program of the shard's. It needs `SRO_STORE_PAGE` and the credit feed, whose token
it uses. The browser never sees that address or the token: the page asks the game, the game asks the GameWorld
(control 26), and the GameWorld posts:

```json
{ "account_id": "the player's account id", "request": { "whatever": "the page asked" } }
```

- The GameWorld names the account, so a page cannot ask for someone else's. It reads neither question nor answer.
- A question is JSON of at most 1,024 bytes; an answer is a 200 with JSON of at most 64 KiB within a minute. Anything
  else reaches the page as `unavailable`.
- An account has one question at a time and the shard 32; more are `busy`. A slow or broken program costs a message in
  the page, never the session.
- An answer adds no Silk. Silk comes only through the credit feed.

## Free goods

`SRO_FREE_GOODS_URL` names a program that says which accounts may take goods for nothing. It uses the credit feed's
token and the same address rules. The GameWorld asks it every ten seconds; the answer is a JSON array of account ids:

```json
["abc", "def"]
```

- Such an account sees every good sold for Silk alone at no price, once each (`mall_free_goods`), then at its price
  again. Goods with a day limit or a second price are not among them. The offer's `worth` is the Silk it saves.
- A good taken for nothing is bound to the account under every other rule: it cannot be traded, sold, dropped or put in
  guild storage. The account's own characters can hand it on through their storage.
- An open store gets the new list at once when an account comes or goes. A free listing has a package id of its own, so
  one that is confirmed too late is refused and never charged.
- An answer that cannot be read changes nothing: the last good one stays until the GameWorld restarts.

## The mall file

```json
{
  "offers": {
    "PACKAGE_ITEM_A": { "silk": 100 },
    "PACKAGE_ITEM_B": { "gold": 1000000 },
    "PACKAGE_ITEM_C": { "remove": true },
    "PACKAGE_ITEM_D": { "gold": 1000000, "bonusSilk": 10 },
    "PACKAGE_ITEM_E": { "gold": 2000000, "honor": 1, "alsoSilk": 50 }
  }
}
```

- Keys are package codes (`refpackageitem`). Each has one of `silk`, `gold` and `remove`, or `bonusSilk`, alone or
  beside `silk` or `gold`. A good with two prices is listed twice.
- `alsoSilk` alone leaves the good its own listing, such as an Honor one, and also sells it for that much Silk.
  Beside `gold` the good is sold for either.
- `honor` stands beside `gold`: the good costs both, and `alsoSilk` may give it a Silk listing as well. Only a package
  of one item without a daily Honor cap takes it; any other keeps its price and is logged.
- It is applied after every other mall switch. A package listed twice keeps its first listing, at the file's price.
- Goods bought for gold are bound to the buyer. A good that was sold for gold or Honor and now costs Silk is
  account-bound. Gold prices need `SRO_ACTIVITY_HONOR`.
- A file that cannot be read exactly stops the start. A package the mall does not hold is logged and skipped, and so is
  a Silk price for a gold or Honor bundle of several items.
- `SRO_MALL_OVERRIDES` is a path on the server. `sro-catalogue` reads the same file: where it is built on another
  machine, `SRO_CATALOGUE_MALL_OVERRIDES` names the copy there, and without a readable one the build stops. It
  publishes the new prices, not the removals or Bonus Silk prices.
- A repriced package's id follows its price, so a confirmation left open across a price change is refused.

## The credit feed

The GameWorld asks every ten seconds: `GET <url>?after=<last id>` with `Authorization: Bearer <token>`. The answer is a
JSON array, oldest first, empty when there is nothing new:

```json
[{ "id": 7, "account_id": "the account's id", "silk": 1000 }]
```

- `id` rises with every credit and is never reused. A credit must become visible before any later one.
- `silk` is a whole number from 1 to 4,294,967,295, the most a wallet holds. Other fields are ignored.
- The credit's row (`wallet_credits`) and its Silk are one transaction, so each id is paid once, also after a crash.
- A credit that cannot be paid (no account, another amount, a full wallet) is recorded with `paid = 0` and its `reason`
  and logged as an error. Later credits go on. An operator settles it by hand.
- A page whose ids do not rise, or whose rows have no `silk` field, is not this feed. It pays nothing and is asked for
  again; the log repeats the error every ten minutes.
- A credit to an account without a character is paid, since a player may buy before playing, and logged as an error.
- The address is `https`, or `http` on the same machine. Redirects are refused.
- **One shard per feed.** Each shard has its own wallets, so a second one would pay every credit again.
- If the feed's own database is ever replaced, its ids must continue above the last one paid here.
