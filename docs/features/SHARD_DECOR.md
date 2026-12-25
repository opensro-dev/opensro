# A shard's own decorations

Port-only, custom. A hook for a shard whose own program decorates characters: words before a name, a mark in chat, and
pictures around a name, a speech or a weapon. That program, its pictures and who gets them stay outside this repository.
Off by default: without the settings no address is contacted and every character looks as it always did.

| Setting          | Off     | On                                                            | Code                               |
| ---------------- | ------- | ------------------------------------------------------------- | ---------------------------------- |
| `SRO_DECOR_URL`  | (empty) | address the GameWorld asks who wears what                     | `game/decor`                       |
| `SRO_DECOR_BOOK` | (empty) | public address of the book of pictures, told to every client  | `game/decor`, `runtime/decor`      |

The GameWorld reads both when it starts. The first needs the token of `SRO_WALLET_CREDITS_TOKEN_FILE`, which it sends as
a bearer header and never to a client. Both are `https`, or `http` on the same machine. The public rules page does not
list them: a decoration changes no rule.

A decoration is looks only. It gives no strength, and a player who turns titles off sees none of the parts around a name.

## Who wears what

Every 10 seconds the GameWorld asks `SRO_DECOR_URL`. The answer is a JSON array of every account that has something now:

```json
[
	{
		"account_id": "abc",
		"decor": {
			"lead": { "text": "Hello", "color": 16763904, "end": 16711680 },
			"tag": { "text": "Host", "color": 65280 },
			"plate": { "sheet": "one", "tint": 16777215, "strength": 100 },
			"badge": { "sheet": "two" },
			"board": { "sheet": "three", "tint": 255 },
			"weapon": { "sheet": "four" }
		}
	}
]
```

| Part     | Where                                                                              |
| -------- | ---------------------------------------------------------------------------------- |
| `lead`   | words before the name; with `end` their colour runs from `color` to `end`          |
| `tag`    | a mark in brackets before the name in chat                                         |
| `plate`  | a panel around the name and the rows that belong to it                             |
| `badge`  | a small picture left of the name                                                   |
| `board`  | the panel behind the character's speech                                            |
| `weapon` | the light along the weapon, in place of the native glow, from the book's plus on   |

- Every part may be missing. Words are printed ASCII, 32 letters at most. Colours are numbers, `0xRRGGBB`.
- `strength` is a percentage from 0 to 200.
- An account that is not listed wears nothing. One decoration is at most 768 bytes of compact JSON; a longer one is
  dropped and logged.
- An answer that cannot be read changes nothing: the last good one stays. A restart starts from none.
- The GameWorld does not read what a decoration says. Clients do, and leave out a part they cannot read.

Frame `0x3FDD` carries the book's address and what the online characters wear (`game/decor/wire.go`).

## The book

`SRO_DECOR_BOOK` answers a JSON object. The files it names lie beside it, are `webp` or `png`, and have plain names.
Another origin than the client's must allow it (`Access-Control-Allow-Origin`).

A file is a sheet: `frames` pictures of one size, `columns` in a row, played in `seconds` and then again. Neighbouring
pictures blend, so 12 a second are smooth.

| Section  | An entry                                                                                                 |
| -------- | -------------------------------------------------------------------------------------------------------- |
| `plate`  | `tinted`, `gain`, and `sizes`: each a sheet with `x` and `y`. The size nearest the name's is drawn        |
| `words`  | one sheet for `board`, with `x`, `y`, `pad`, `tinted` and `gain`                                          |
| `side`   | one sheet for `badge`, with its `size` on the screen                                                      |
| `weapon` | `frames`, `columns`, `seconds`, `plus`, and the files `end` and `middle`                                  |
| `blade`  | the measures all weapon sheets were drawn with: `length`, `edge`, `guard`, `tip`, `side`                  |

- `x` and `y` cut a panel into parts. A positive part keeps its size; a negative one stretches. Of a `plate` the outer
  parts lie outside the name.
- The alpha of `plate`, `words` and `side` is stored at a quarter, so that a `gain` up to 2 and a `strength` up to 200
  have room.
- A `tinted` sheet holds shares in place of colours: red of white, green of the tint, and blue of the tint with its
  channels turned.
- A weapon file holds two runs of `frames`: the light behind the metal, then the light in front of it. The first file is for a weapon of
  `plus`, each next for one more, and the last for all above. `end` is for weapons held at one end, `middle` for those
  held in the middle. Its light is added to the scene; it has no alpha.

A client loads a sheet when someone in sight wears it, and asks again a minute after a failure. It holds at most 24 MB of
sheets for the interface and 8 weapon lights. Until a sheet is here the native look stays.
