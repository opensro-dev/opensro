# Socket alchemy

Later-native content behind one switch (#3911): the v1.188 server's rules with the v1.696 client's items.
v1.150 has no sockets, so off is native. **Leave the switch off for now**: the client cannot read an item
with a socket yet, and a filled socket grants nothing.

| Switch | Where | Default | Effect |
| --- | --- | --- | --- |
| `SRO_SOCKET_ALCHEMY` | Build and server | off | The build stages the 54 socket stones with the skills they name, the Magic Stone of Sockets and the Destruction Rondo from the v1.696 client. The server makes, fills and clears sockets. A server switched on over a build without the stones refuses to start |

## Rules

- Weapons and chest pieces have up to three sockets. A row that names no count follows the v1.696 table:
  three, except on starter gear and fortress weapons, which have none.
- A Magic Stone of Sockets makes one socket. A Destruction Rondo clears one and destroys its stone. Both
  work at once.
- A socket stone fills a made, empty socket after the same wait as a strengthening. Moving either item,
  cancelling, dying or leaving stops it with nothing used.
- The stone's level is the lowest of three even picks among the levels its group has (three or five).
- A stone names the kind of item and the lowest degree it fits. An item cannot hold the same stone twice.
- Every step succeeds and costs no gold. The item must be in the bag, outside any stall or exchange.

## Storage and wire

A socket is saved in the item's own row (`sockets`, store schema 101), so it follows the item through drops,
storage, trades, the Market and the buyback list. An older server cannot open a schema 101 store. An item body carries its sockets only when it
has one, marked by bit 27 of the reference word; every other body is unchanged.

## Not ported yet

Lending a stone's skill to its wearer (the rows are staged), the client's Socket page and item tooltip, and the Alexandria packages that sell
the stones (`PENDING_USE` in `scripts/content/alexandria_npc_services.py`).
