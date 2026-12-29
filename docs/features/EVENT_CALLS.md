# Event calls (chat sign-up links)

`SRO_EVENT_CALLS` (Nomad `event_calls`), off by default. Port-only, custom:
v1.150 signs players up for Capture the Flag, the Battle Arena and Styria Clash
at a town NPC only. Owner request 2026-12-17: the same chat call the ranked
duel queue posts ("... Click here to join!"), for every event that registers in
town, without having to be in town.

Off is native:
- the server sends no call;
- the join request (0x7FE2) gets no answer;
- Capture the Flag registers in town only, as before.

## Calls

Calls go out on a port-only chat channel (0x3667 channel 0x88). The client
shows the same invitation in All and in Event when that tab is enabled.
The underlined "Click here" registers you without opening an NPC dialog.
A call adds no extra banner. The usual countdown notices still run.
A browser refresh does not restore obsolete calls as dead links.

| Event | When it calls | Text |
| --- | --- | --- |
| Capture the Flag | at the native standby notices, 10, 5 and 1 minute before the start | "Capture the Flag starts in 10 minutes! Click here to join!" |
| Battle Arena | when a Random, Party or Job window opens, and 5 and 1 minute before it closes | "Battle Arena (Random, Score) is open! Click here to join!" |
| Styria Clash | daily schedule: when applications open; queue schedule: when the 60 s gathering countdown starts | "Styria Clash applications are open for 10 minutes! Click here to join!" |

While sign-up is open, one line per event shows the live count and the time left.
Capture the Flag with AI teammates (`SRO_FLAGWAR_AI`) and a minimum of one player
reads "Capture the Flag · 3 joined · AI fills both teams": there is no quorum to
wait for, so it never asks for one more.

A player's registration also posts a call to the whole shard:
- "Name registered for Capture the Flag! Click here to join!"
- "Name registered for Battle Arena (Random, Score)! Click here to join!"
- "Job alias registered for Styria Clash (Hunter side)! Click here to join!"

Suited players appear under their job alias or, if missing, their job role.
Each account posts at most one registration line a minute, so registering and
cancelling over and over can't flood the chat.

The Guild Battle Arena posts no call: only a guild master applies, for the whole
guild, at the manager. A Fortress War application is a guild master's
declaration of war and is not an event call either.

## The join link

A click sends `{u8 event, u8 option}` on 0x7FE2: event 1 is Capture the Flag,
2 the Battle Arena and 3 Styria Clash. The option is the arena window's mode.
The link runs the same checks the NPC runs, from anywhere in the world:

- **Capture the Flag:** level, sign-up window, alive, not mounted, not in an
  exchange.
  - With the switch on, the town rule is lifted for the link and the NPC alike.
  - The link only registers: a second click answers "you are already
    registered" and never cancels, as the NPC's toggle does.
- **Battle Arena:** the window must still be open, and for the mode the link
  names; a stale link from an earlier window is refused as closed.
  - The rule is the window's first: Score, then Flag, then Occupy.
  - A second click gets the native already-applied answer.
- **Styria Clash:** job suit, no party, the event open.
  - A second click answers "you have already applied".

The Capture the Flag notices follow the switch: with it on they name what still
stops an entry (a mount, a dungeon), off they say to be in town. The build picks
the wording from the deployed shard's `SRO_EVENT_CALLS`.

A player in the field joins from where they stand. Each event's entry already
records the return point at the player's position, so the match sends them back
there.

## Cancelling from chat

After you register through chat, a private line offers **Click here to cancel!**
Choosing it withdraws that registration and gives you a private link to rejoin.
If the line scrolled away, use a public join link again to get the cancel link.
A second join keeps your place. Old cancel links cannot withdraw a new signup.
The original NPC controls still work. In Party Arena the applicant withdraws
the party application. Guild Arena stays with the guild master at the NPC.

For a Random Arena that cannot form a match, the answer includes the eligible
count and the minimum for that group. When matches form but leave someone out,
the answer explains the equal-team requirement. The matcher is unchanged.

## Wire

| Direction | Opcode | Body |
| --- | --- | --- |
| S->C | 0x3667, channel 0x88 | `u8 0x88, u8 event, u8 option, u16 units, UTF-16 text` (at most 100 units; a longer call is dropped, never cut) |
| S->C | 0x3667, channel 0x89 | Private cancel link with event, option and u32 registration before the text length |
| C->S | 0x7FE2 | Two bytes for join (event, option) or six for cancel (event, option, nonzero u32 registration, little-endian) |

## Code

- Server:
  - `action/eventcall.go`: the calls, the per-account cooldown and the join;
  - `action/eventcancel.go`: application lookup and withdrawal;
  - `item/wire/eventcall.go`: the frames;
  - the hooks sit in `flagwar.go`, `battlearena.go`, `styria.go` and
    `styria_queue.go`.
- Client:
  - `foundation/gameplay/event-calls.ts`: the link id and the 0x7FE2 frame;
  - `chat.ts` decodes channels 0x88 and 0x89;
  - `chat-layout.ts` links "Click here".
- Tests: `action/eventcall_test.go`, `tests/runtime/chat-layout.test.mjs`.
