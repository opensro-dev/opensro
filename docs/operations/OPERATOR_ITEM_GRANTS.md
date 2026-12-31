# Live item grants

The GameWorld's existing private player-operations endpoint accepts an
`action: "grant-items"` request. It adds authored items through the running
inventory authority, persists the complete batch and sends normal item
reference and inventory receipts to a connected character. Grants require
neither a service restart nor GM privileges on the recipient.

Installing a server version with this operation, or initially enabling its
operator credential, requires the normal GameWorld rollout. Subsequent grants
use the running service. Never edit the live SQLite inventory directly.

Send `POST /internal/operations/player` to the GameWorld's loopback control
listener, with `Authorization: Bearer <operator-token>`,
`X-SRO-Local-Diagnostics: 1`, and `Content-Type: application/json`:

```json
{
  "id": "unique-request-id-at-least-16-characters",
  "operator": "local-operator",
  "character": "CodexProbe",
  "action": "grant-items",
  "reason": "Inspect Star, Moon and Sun item visuals",
  "items": [
    { "codename": "ITEM_CH_BOW_02_A_RARE", "count": 1 },
    { "codename": "ITEM_CH_BOW_02_B_RARE", "count": 1 },
    { "codename": "ITEM_CH_BOW_02_C_RARE", "count": 1 }
  ]
}
```

The token is read from `operator-token` in the shard authority directory at
startup. Keep it private; browser origins and forwarded requests are refused.
The existing observatory gateway can forward the operation, but its recovery
form remains a rescue form; this change adds no grant UI.

Each batch contains 1–32 rows, each with an authored codename and a count of
1–65,535. Items use their authored stack limits and initial durability;
equipment has +0 and no fabricated magic attributes. Unknown items, deletion
pending on the character, insufficient bag capacity, and an open exchange or
stall refuse the batch without partial inventory changes.

The request ID is consumed by a durable audit intent before mutation. Reusing
it returns HTTP 409, including after a restart. A timeout or persistence error
must be inspected with `GET /internal/operations/player?character=CodexProbe`
and the shard's `operator-audit.jsonl` before submitting a new ID. The response
includes the character's inventory and storage health. This is at-most-once
admission, not a promise that a failed HTTP response means no items were added.

## Restoring a lost item exactly

A grant makes a +0 item with no blues. To give back one specific item, use
`action: "restore-item"`: it puts back the exact row, with its plus, stats and
blues.

**Where the row comes from.** Whenever a character loses a single item with
a plus, or any Seal item (Star, Moon, Sun), the item ledger saves the whole
row in `item_row_ledger`. That covers any door: an NPC sale, a drop, a
destroy, a trade, a deposit or an operator removal. The table is in the
shard's `state.db`. Rows are kept for 7 days. A +0 item with random blues and
item stacks only get the usual codename count in `item_ledger`. Read the rows
without writing to the database:

```sh
sqlite3 -readonly state.db "SELECT r.seq, datetime(r.at_ms/1000,'unixepoch'), r.door, r.item, r.row
FROM item_row_ledger r JOIN characters c ON c.id = r.char_id AND c.division = r.division
WHERE c.name_lower = 'bambukiller' ORDER BY r.seq"
```

**The request.** Paste the `row` column as it is:

```json
{
  "id": "unique-request-id-at-least-16-characters",
  "operator": "local-operator",
  "character": "Bambukiller",
  "action": "restore-item",
  "reason": "Give back the ring a bot sold to the NPC",
  "row": { "slot": 14, "refObjId": 42373, "codename": "ITEM_CH_RING_10_A_RARE", "typeFlags": 6828, "plus": 10, "varianceBits": "825", "durability": 1, "stackCount": 1, "magicOptions": [4294967493] }
}
```

**What happens.**
- The item lands in the first free bag slot, which the response names.
- The restore goes on the item ledger under `operator-restore-item`.
- A row with an unknown field, with no plus and not a Seal item, a stack,
  or a codename that doesn't match its reference ID is refused, and nothing
  changes.
- A full bag, an open exchange or a stall is refused the same way.

Each restore takes one row, so restore two items with two requests.

## Checking upgrade attempts

Every elixir and stone attempt a character makes is a row in
`alchemy_attempts` (`state.db`, kept for 7 days): the item, the materials,
the plus before and after, the chance the server used (0 to 100, every bonus
included) and the result (`success`, `fail`, `destroyed`, `immortal-saved`,
`proof-saved`). A refused request is not an attempt. This compares the odds
players got with the odds the server set:

```sh
sqlite3 -readonly state.db "SELECT kind, plus_from, chance, count(*) AS tries,
round(100.0*sum(result='success')/count(*),1) AS got
FROM alchemy_attempts GROUP BY kind, plus_from, chance ORDER BY kind, plus_from, chance"
```
