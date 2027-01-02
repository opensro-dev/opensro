# Ferry boats

Experimental, port-only, not native. The server and browser both default to ordinary ferry travel.

## Try a trip

1. Start GameWorld with `SRO_FERRY_BOATS=1` and use the matching browser client.
2. In Experimental, enable **Ferry boats** and confirm.
3. Approach a ferry NPC on foot with at least 500 gold. Dismiss any trade transport.
4. At the four China ferries, buy a boat for 500 gold and pay 250 gold for each subsequent launch. Harbourmaster Lin on the Black Gull veranda hires a ship for 500 gold at a free berth. A ship expires after an hour when empty. When the harbour is full, an empty berth occupant may be reclaimed after five minutes to make room. Each berth allows one hour of continuous parking. When time runs out, the harbourmaster gives each person still aboard a separate spot on the dock near their berth. If the dock is full, the ship stays until everyone can get off safely. Time spent sailing does not count toward this parking limit.
5. Click the water to set a course. Click again to turn. Each click travels up to 990 world units and stops short of land.
6. Select **Walk on deck** for a closer view. Click the planks to move around the pavilion, mooring posts, masts and wheel. Click the lower deck to descend either stairway. The ship finishes its current course while you walk.
7. Select **Take the helm** to walk back and resume steering. **Cancel return** stops that walk.
8. Select **Return to ferry** to end the rental at the departure point. Returning is free within 1,550 world units of departure. Sail back into range before using the return action.

## Bring passengers

Another player on the same server can approach the ship or stand near the captain's departure point while the ship is still within launch range. Select **Board Kresko** (the button uses the captain's name). Passengers pay 100 gold each time they board and must meet the original ferry route conditions. Combat and casting prevent boarding and returning. Characters on deck cannot fight. The experimental checkbox controls hiring. Visibility and boarding use the server setting.

Click the planks to walk while the captain sails. Only the captain can set a course. **Leave ship** returns passengers to their boarding point while within return range. When the captain returns or stays offline for five seconds, passengers return automatically. Reconnecting on valid water resumes the trip if it is still active. Deck positions reset on re-entry.

## Implementation

The browser reads the entry value `boat` (absent when disabled, 1 for available, 2 for captain, 3 for passenger). Gate type 2 reserves targets `0xfffffffd` for boarding with the captain GID, `0xfffffffe` for hire with the selected ferry GID and `0xffffffff` for return with the local player GID. The server chooses both endpoints and records the departure point in `world.boatDock` and the origin gate in `world.boatSource`. Failed gate re-entry rolls back gold, location and rental together.

GameWorld sends changed binary ship and crew snapshots at up to 10 Hz on 0x3FEF. Gate kind 0xED carries a character's own deck offset, facing and walking flag. Deck positions are cosmetic. The server carries passengers at the captain's world position and binds each passenger to one voyage.

Steering uses normal destination requests. GameWorld samples water and terrain along the hull and its swept path, checks for raised piers, requires eight units of depth, and supplies the elevation. It checks the actual position again during movement. Unknown surface data prevents launching. The generated test world has a viable launch at 12 of 13 ferry NPCs. NPC_KT_FERRY has no clear launch within the search radius. Test a real pier, turns beside a bank, a region crossing, reconnect and return against generated world assets before enabling on a shared server.

## Building the treasure ship

Run `node apps/client-next/tools/treasure-ship/build.mjs` from the checkout with the same `SRO_GENERATED_ROOT` used for the local game. Set `BLENDER` and `GODOT` to the two executable paths if they are outside PATH. Tested with Blender 5.3.1 and Godot 4.8.

The Blender script authors the mesh, rig and animation, then bakes vertex colours and contact shadows. Godot assembles all six animated meshes into one looping scene. The script starts that scene headlessly and validates the SRO mesh and six-second wind loop.

- Open `intermediate/treasure-ship/Treasure.blend` under the generated root to edit the model. Rebuilding replaces this file, so save manual edits separately.
- Import `intermediate/treasure-ship/Godot/project.godot` to preview the animated scene.
- The browser streams `client-public/assets/treasure-ship.bin` when you board. A simple proxy is available while loading and when the optional asset is missing. Refresh the browser after rebuilding.

The wheel rotates separately in SRO. Blender simulates the five sails with wind and pinned battens. It exports 24 samples of a six-second loop with a blended seam. The client interpolates those offsets and animates the pennants independently. Wind is cosmetic and does not determine speed.

In SRO, the captain and helm share the hull’s roll, pitch and vertical movement. Sailing leaves a trail of foam in world coordinates that spreads and fades over 5.5 seconds. The standalone Godot preview shows the sail animation. Rocking and wake run in the game client. For changes to the deck profile, keep the planes and obstacles in `ship-deck.ts` aligned with the Blender model. The server retains a conservative clearance margin around the narrower hull.

## The Black Gull

With SRO_FERRY_BOATS enabled, the tavern stands at minimap X 4046, Y 771 (region 0x609C, local X 140, Z 30). From the helm, select **Dock at Black Gull** near the wooden pier. The ship sails into position alongside the landing. Use **Walk ashore** to walk down from the helm and across the gangplank, or click the pier in deck mode. The server changes between deck and world coordinates at the same spot without reloading the scene. The captain can use **Return to ship** outside the entrance to walk back and **Take the helm** to resume sailing. Passengers can board from the landing. Barman Bram stands behind the counter and Courtesan Kali stands by the tables. Both offer conversation. Select **Enter Black Gull** near the door, or walk through it. The cutaway view follows the active floor. Click to walk, use the stairs along the back wall, or use **Go upstairs**, **Go downstairs** and **Leave tavern** to walk the route. A new ground click cancels the route. The client and server both check the walls, landings and furniture. The hillside continues underneath the two elevated interior floors.

Run `node apps/client-next/tools/tavern/build.mjs` with the same Blender, Godot and generated asset settings as the ship. Blender exports the painted geometry to `client-public/assets/black-gull.bin` and its `-taproom` and `-loft` variants. The source model, glTF and Godot preview with lantern lights are generated under `intermediate/black-gull`. Reload the browser after rebuilding.


### Table voice

Sit at the eight-seat veranda table or a smaller table. Hold V or the talk button to transmit, and grant microphone access on HTTPS or localhost. Mute table disables speech and listening. The server relays speech to other players seated at that table. Standing up leaves voice chat.

### Black Gull darts

Open **Black Gull darts** in the taproom or on the veranda. Hold to draw and release as the marker passes through green. Track the moving sight. Solo ranks the highest completed 20-dart total per character. Challenge someone in the same room for 501 double-out, best of three legs. An accepted challenge replaces any solo run on that board. Invites expire after 30 seconds. After the first throw, resigning, leaving the room, or taking over 90 seconds to throw forfeits a duel. PvP ranks wins, then fewer losses. Both boards share the division's top ten in each mode.

Closing the panel returns to normal viewing. Choose **Watch / play darts** to reopen it. The game server distributes each throw to the room and stores best scores, records and private unlocks in the configured SRO_LOCAL_STATE_ROOT. Aim is sampled by the client. The server validates turns and timing and scores the reported coordinates.

The model build writes black-gull-surfaces.png. Deploy it alongside the three GUL2 meshes.
