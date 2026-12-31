# Native UI cookbook

Read this before you build or change a window, whether it copies the original or is port-only. The original's layouts,
art, fonts and colours are all in the published game files, so a window should look right on the first try.

The numbers in "Token tables" are the output of `scripts/analysis/uiLayoutTokens.mjs`. What this guide says about the
original's code (paint order, rings, tiles, gauges, message boxes) is repeated from the banners of the helpers named
beside it, which cite the client. It was not read again in the binary for this guide, so check it before you rest a
change on it ([native evidence](native-evidence.md)).

## Four rules

1. **Never invent what the layout defines.** Position, size, text inset, alignment, font and colour come from the
   window's layout file. A hand-typed rect or colour needs a reason.
2. **Draw through the shared helpers** in `runtime/ui/frame/frame.ts` and `foundation/ui/` (paths below are under
   `apps/client-next/src/engine/`). A window that needs a new control adds a helper, not a private copy.
   A window in its own module takes `( frame, draw, … )` and names the helpers it needs from `frame-contract.ts`.
   `ui.ts` draws through the same painters (`winDraw`); it has no drawing helpers of its own.
3. **Fixed art keeps its natural size.** Of the 375 in-game buttons whose art size is known, 361 do. Rings, tiles, bars
   and tracks are the kinds made to be resized.
4. **A port-only window starts from the closest original window,** or from the later client's (v1.696) one through
   `runtime/ui/res-layout/res-layout.ts`.

## Where each fact comes from

| Fact | Source |
| --- | --- |
| Position, size, inset, alignment, font, colour, picture, text key | The layout: `assets/cif/layouts/<name>.json`, decoded from `resinfo/<name>.txt` |
| Which sections of a file one window creates | `foundation/ui/native-window-sections.ts` |
| Paint order | `authoredPaintOrder`: the reverse of the layout's order, not the control ID |
| A picture's natural size | `assets/cif/cif-sprite-catalog.json`, or `resources.size( path )` at run time |
| Words | The text tables, through `frame.copy( key )` or `hudCopy( key )` |
| What the code adds after the layout | The control's `OnCreate` in the original |
| A window only the later client has | `assets/cif/layouts-v1696/` and `res-layout.ts` |

A width and height of 0 in a layout mean "the picture's own size"; `authoredRect` resolves them.

## Text placement

This is the mistake reviewers catch most. A caption is placed in the control's `ClientRect` with its `HAlign` and
`VAlign`, not centred in the whole control. The four numbers of `ClientRect` are insets from the left, top, right and
bottom (`authoredClientRect`). Of the 315 captioned buttons, 171 have `VAlign` 0, most of them with the text 6 pixels
down. `authoredText` and `authoredLabeledButton` do all of this from the node.

Font 0 is the normal face (12 pixels), 1 the narrow one (11) and 2 the large one (16); 3 is 15 and 4 is 20. Three controls of `ifchatbubblewindow` name font 7,
which our font atlas does not have.

## Design languages

These are the only looks the client may use. Anything else is a defect.

| Language | Windows | Own art and colours | Approved by |
| --- | --- | --- | --- |
| In-game | Most `if*` layouts. The default | `interface/ifcommon`, `interface/frame` | Original |
| Item mall | `ifitemmall*`, `ifmallnotifywnd`, `ifspecialtydeal` | Adds `interface/mall`; text also in 141,233,238 and 61,34,0. Shares the common buttons and tiles | Original |
| Title and login | `ps*` layouts | `interface/outer`, with its own buttons; text also in 255,249,212 and 255,239,153 | Original |
| Magic Pang | `ifghacha` | Frames `frame/mgame_wnd_` and `frame/game_window_`, pictures in `interface/game` | Original |
| v1.696 skin and renewal mall | `runtime/ui/hud/v1696-*`, `renewal-mall-*`, behind their switches | The later client's `res_ui` layouts and art | Owner, with each switch |
| Modern | Browser controls outside the game's own UI | The tokens below | Owner (#5856 for the Features button) |
| **Receipt card** | The trade tax card, beside the trade goods window and the Sell All question | No art: its own dark card and number colours (below) | The owner, 2026-12-27 |

The outer arrows `server_up` and `server_down` also appear in two in-game boxes (`ifmessagebox`,
`ifitemmallconfirmbuy`). That is the original's own mix, not a precedent.

### Modern tokens

The modern language is for things the original has no counterpart for: the Features button and menu, the FPS chip, the
attendance and update notices, the bug reporter, and the startup screens. It lives in `runtime/platform/loading.css` and
`runtime/bug-report/bug-report.css`.

| Token | Value |
| --- | --- |
| Tool button | `--hud-tools-height` (18px) high, radius 3px, border `rgba(202, 165, 82, 0.38)`, fill `rgba(6, 10, 14, 0.62)`, glyph `#cba85e` |
| Prominent button | Border `rgba(252, 210, 100, 0.85)`, fill `#5a4316` to `#2a1d07`, text `#fcd264`; hover `#7a5a1c` to `#3c2a0a` with `#fff2c4` |
| Panel | Border `rgba(202, 165, 82, 0.7)`, radius 4px, fill `rgba(34, 26, 14, 0.96)` to `rgba(14, 11, 7, 0.96)`, text `#e8d9b0` |
| Panel text | `12px/1.2 "Segoe UI", Tahoma, Verdana, sans-serif`; headings 10px bold in `#cba85e` |
| Tool text | `10px ui-monospace, "Cascadia Mono", Consolas, monospace` |
| Icons | SVG in `currentColor` on a 16x16 grid, drawn at 12px in the button and 14px in the menu |
| Attention dot | 6px, `#ff4a3a` |
| Keyboard | Focus outline 2px `#f0dca8`, offset 2px. Menus follow the WAI-ARIA menu pattern, as `features-menu.ts` does |

### Receipt card tokens

A small card that explains the money of a trade the original shows as one sum. It stands beside the original window,
never inside it, and takes no clicks. The native message box has no row of label and number, and the modern language is
for the browser shell, so neither fits. Approved by the owner on 2026-12-27 for the trade tax card (`tradeTaxCard`); it
lives in `runtime/ui/hud/trade-receipt-card.ts`. Another use needs the owner's approval.

| Token | Value |
| --- | --- |
| Place | Under its window, else beside it, else over it; never on the window. Where the whole card has no room the short one is drawn, and where that has none, no card |
| Card | 240 wide, radius 10, padding 14, 6 from its window; fill `[0.11, 0.11, 0.118, 0.95]`, rim white at 0.18 |
| Short card | At least 132 wide, padding 8, rows 17, result 22: the tax and what is left in short words, without the price, the hairline and the small print |
| Title and small print | `[0.72, 0.72, 0.76]` in the small face |
| Row | 20 high: the label on the left in white, its number on the right |
| Result | Under a white hairline at 0.16; its number in the large face (font 2) |
| Number colours | Tax `[1, 0.7, 0.25]`, gain `[0.38, 0.87, 0.5]`, loss `[1, 0.47, 0.43]`; always with a sign or a label that says the same |

### Rules for the register

- **Native first.** Anything the original has uses its native language.
- **Modern only for the browser shell.**
- **Never mix.** Pieces of one language never appear in another.
- **A new language needs a row here and the owner's approval first.** The row gives its tokens, where it may be used,
  and why no existing language fits. Until it has both, it is not used.

Use the shared `--sro-shell-*` properties in `platform/loading.css` for the DOM tools and bug reporter.
Both the game and the gallery load that sheet first.

For a programmatic window with no authored body, pass `portWindowTile()` as the `tile` in
`WindowBoxSpec`. The frame leaves the title exposed and draws the body in a single tiled quad.
Keep row highlights and cards above it. Omit the tile when the window draws its own body.

## Recipes

Each row names an original layout to look at and the helper to call. "None" means every window still draws its own; the
issue is in the audit table.

| Control | Look at | Call |
| --- | --- | --- |
| Whole page | `ifguildwarrequest` | `nativePage` (skip the ids you draw yourself) |
| Community list count | `iffriend`, `ifletter`, blocking lists | Skip `COMMUNITY_COUNT_IDS` when painting the page. Use `communityCount` in `runtime/ui/hud/community-count.ts` to reserve the count before fitting the label over the first action button. |
| Caption on an existing frame ring | Academy Matching, Game Guide | `frameCaption` with the full frame rectangle |
| Window frame from a layout node | `ifexchange` | `nativeFrame`: ring, title and close button |
| Port-only window frame | `if_npctalk` | `windowBox` with a `tile`, then `closeButton` at right - 26, top + 10 |
| Port-only window of draw operations | `hud/styria-view.ts` | `drawOpsWindow`: place, chrome when it has a title, close button and the view's `WindowOp` list |
| Window on a later client's `.2dt` layout | `title_main`, `making_item` | `createLayoutPainter` (`hud/layout-painter.ts`) lists its shapes and `v1696Resources.laterLayout` gives the layout on either interface; see `hud/craft-windows.ts` |
| Body tile, panel, ring, bar | `ifautopotion`, `ifparty` | `authoredChrome` draws `CIFFrame`, `CIFSubFrame`, `CIFStretchWnd`, `CIFBarWnd`, `CIFNormalTile` and `CIFLattice` |
| Button with a caption | `ifmessagebox` | `authoredLabeledButton`; `authoredButton` without a caption. A caption stays on one line: a 24-pixel button has no room for two. One that no face fits needs fewer words, in the caller's text or in `SHORT_CAPTIONS` (`foundation/ui/text-lines.ts`) |
| English words wider than their authored place | `iftaxmanagement`, `iffortressmap` | `createRelaidLayout` (`foundation/ui/authored-layout.ts`): name the controls that move, by number, in one table of the window |
| Button in a port-only window | `ifmessagebox` | `button`, always with a `width` that a button family has |
| Movable shortcut bar and its options box | `ifextquickslot`, `ifextquickslotoption` | `createQuickslotBarPaint` (`hud/quickslot-bar-paint.ts`), handed the bar's state; the extended bar and the Click bar share it |
| Tabs | `ifchatmodule` | `nativeTab` with the family `com_tab`, `com_short_tab` or `com_long_tab` |
| Check box, radio button | `iftaxmanagement`, `ifpartymatchauto` | `tickBox` for a line the port places itself: box, caption and control. At an authored control, still none: the art is `com_checkbutton` and `com_radiobutton`, 16x16 |
| One-line input | `ifmessagebox` | `textEdit` (`frame/text-edit.ts`): value, selection, caret and the `text` control. A `password` control still goes over the drawn field |
| Multiline input | `ifguildwarrequest` | `textBoard` (`frame/text-edit.ts`): the same, wrapped and scrolled by lines |
| Rich text | `ifgameguide` | `frame.text.guide`; `authoredText` handles markup by itself |
| Tooltip or helper bubble | Item tooltips | `tooltipBubble` (`foundation/ui/helper-bubble.ts`) places it, `drawBubble` (`hud/bubble.ts`) draws it |
| Mark, line or plate over a character's head | Names, guild lines, speech | `overheadPlate`, `overheadWords`, `overheadIcon` and `overheadBox` (`hud/overhead-parts.ts`): quads anchored to the character |
| Tabs, button and progress bar on a later client's page | `nifenchantwnd_re` | `drawTabs` (tabs that do not fit share the row by the length of their names), `drawButton` and `drawGauge` from `runtime/ui/hud/alchemy-parts.ts`. A new page of the Alchemy window gets its owner in `hud/alchemy-pages.ts`; see `hud/awaken-page.ts` |
| Drop-down | `ifguildwarrequest` | `comboBox`; the open list is `drawComboPopupList` in `hud/combo-popup-list.ts` |
| Page arrows | `ifcosinventory` | `nativeSpin`; up and down arrows are `verticalSpinChrome` |
| Slider | `ifchatoptionboard` | A control of kind `range` over the drawn track |
| Scrollbar | `ifchatmodule` | `chatScrollbar` |
| Page numbers | `ifpagemanager` | `drawPageManager` in `hud/page-manager.ts`: brackets, groups of four and both arrows |
| Item grid | `ifaction` | `latticeCells`, then `nativeItem`, `itemEffects` and `itemCount` from `runtime/ui/frame/item-slot.ts` |
| Item grid of a port-only window | `ifstorageroom` | `itemCell` and `drawItemCell`, then `nativeItem`; `drawMessageTile` for the body (`runtime/ui/hud/item-box.ts`) |
| Slot of a skill an item lends (Spirit strip, socket column) | `ifequipskillslotwnd` | `drawLentSkillPlate`, then `drawLentSkill` from `runtime/ui/hud/lent-skill-slot.ts` |
| Gauge | `ifplayerinfo` | `authoredGauge` in `runtime/ui/hud/hud-draw.ts`: it cuts the picture, never squeezes it |
| Tooltip | - | Build `TooltipRow` lines (`foundation/ui/tooltip-rows.ts`) |
| Question or notice | `ifmessagebox` | `simpleMessageBox`; over the world, `askBox` in `ui.ts`. `dragId` lets the player drag it by its title |
| Box in front of its own window | `ifmessagebox` | `modalWindow` from `runtime/ui/frame/admission.ts`: name the box and paint it; it keeps clicks from what is behind |
| Message box with its own rows | `ifmessagebox` | `messageChrome`: images, tile, frame ring and caption from a box layout; then draw the rows |
| Yes and No question | `MsgBoxINIF` | `drawQuestionBox` from `runtime/ui/hud/question-box.ts` (`questionBox` in `ui.ts`): name the caption, the question (`lines`, `wrapped` text, or a `heading` for the wide box with a plate) and the two answers |
| Three or more answers | `MsgBoxINIF` (the reverse return box) | `drawChoiceBox` from `runtime/ui/hud/choice-box.ts`: a question, one wide button per choice and the refusal under them. The caller opens and closes the window, or wraps it in `overWorld` in `ui.ts` |
| Card that explains a trade's sum | - | `drawGoodsReceipt` or `drawCargoReceipt` from `runtime/ui/hud/trade-receipt-card.ts`; the words and sums come from `foundation/ui/trade-receipt.ts` |
| Box to type one line into | `MsgBoxInsertMsg` | `drawInsertMessage` from `runtime/ui/hud/insert-message-window.ts` (`insertMessage` in `ui.ts`): name the input mode, the prompt, the text and the two buttons |

**Input.** Every window pushes its rect to `frame.blocks`, or clicks reach the world behind it. Every clickable thing
pushes a control: `button`, `text`, `password`, `range` or `region`. The click sound plays by itself for a `button`, so
use `region` for something that should stay silent, such as a drag area. Wrap the window in `beginWindow` and
`endWindow`, so that it appears only when all its pictures have loaded.

**Keys of a question.** Enter and Escape name no control, so they belong to the question in front. A question captures its box without
an owner, or ends it with a `modal:` owner; its input handler asks `accepts( prefix )` in `ui.ts`, or `gameWindows.inFront` when the
handler lives in its own module (`party-form-hud.ts`). `modalKeeps` keeps the rest of the input from the windows behind it.

## Building a port-only window

1. Find the closest original window in `assets/cif/layouts/`, then in `layouts-v1696/`. Open it in the UI gallery
   (`apps/client-next/tools/ui-gallery/README.md`).
2. Take its frame, body tile, inner panels, button family, font and caption colour.
3. Put the state in `hud/<name>-hud.ts` and the drawing in `hud/<name>-window.ts`. `ui.ts` only calls them.
4. Place the window with `windowOrigin`, so that it can be dragged and remembers its place.
   When the mouse wheel works anywhere on the window, lay `panelBody` (`foundation/ui/panels.ts`) under its controls and test the pointer against it: it is fitted and moved with them.
5. Give every word a text key. Use the original's key where one says the same. Otherwise add a `UIIT_PORT_*` key with
   its English in one table, as `foundation/ui/server-mission.ts` does.
6. Compare it with the original window in the gallery at the same UI scale, and put both pictures in the PR.

## Review checklist

- [ ] It uses one language from the register, and no piece of another.
- [ ] A new language or a new modern control has its register row and the owner's approval.
- [ ] Rects, insets, fonts and colours come from a layout, or the PR says why not.
- [ ] Captions sit in `ClientRect` with the layout's alignment.
- [ ] Buttons have a native family's size. No fixed picture is stretched.
- [ ] The body has a background tile.
- [ ] No private copy of a control that has a helper.
- [ ] Every word has a text key.
- [ ] The gallery's `text-audit.mjs` lists no text of the window.
- [ ] The window blocks clicks to the world, and loads as one piece.
- [ ] The PR updated this guide if it added a native window, a control kind, a shared helper or a modern control, and
      removed the audit row it fixed.

## Audit: what breaks the design today

Read from the source on 2026-12-22 at `7dd8f1e4f`, covering every file under `runtime/ui/` and `foundation/ui/` and the
two style sheets above. It was not compared picture by picture with the original, so a wrong offset inside a window
would not show here. A PR that fixes a row deletes it.

| Window or control | File | What breaks the design | Issue |
| --- | --- | --- | --- |
| 45 plain buttons, among them guild, friends, large chat, Survival Arena, Magic Pang, party summon | `ui.ts` | Width no family has, 3 of them the default 120 | #6679 |
| Caravan hire, Job standings buttons | `hud/caravan-hire-window.ts`, `job-standings.ts` | `com_button` stretched to 40, 88, 100 and 110 | #6679 |
| Every plain button | `frame.ts` `button` | Caption always 254,251,216 | #6679 |
| Check boxes and radio buttons at authored controls | The files listed in the issue, without the macro, market and pet gear windows | Not on a shared helper | #6681 |
| Scrollbars | `chat-scrollbar.ts`, `vertical-scroll.ts`, `map-guide-tree.ts`, `v1696-macro-pages.ts` | Several owners | #6682 |
| Block list, row bars | `ui.ts`, `frame.ts` `authoredChrome` | A `CIFWnd` with bar art is skipped, so the window copies the drawing | #6684 |
| Attendance, Battle Arena, Job Honor, Styria and the v1.696 windows | `hud/*-view.ts`, `hud/v1696-*.ts` | Each defines its own `button` | #6685 |

Overhead speech uses `createSpeech`, and `hud/speech-boards.ts` draws it in the default bitmap face (slot 0). The unused
`ifchatbubblewindow` controls have empty text and specify font 7, which the atlas lacks. If a new
window ever binds text to them, check the original face before wiring it up.

## Open questions

- What the bits of `Style` mean. 64 and 512 appear almost only on labels, buttons and window classes; no code reads
  them yet.
- Whether the original stretches the 14 in-game buttons whose layout size differs from their picture (for example
  `GDR_WM_BTN_AUTO_MOVE`, 96x28 on 88x24 art), or draws the picture at its own size.

## Keeping it current

- A PR that adds a native window, a control kind, a shared helper, a design language or a modern control updates this
  guide in the same PR.
- After a rebuild or a new variant changes the layouts, run the script and replace the tables below with its output.
  The diff shows which numbers moved.

```
node scripts/analysis/uiLayoutTokens.mjs <generated root>/client-public/assets/cif/layouts
```

## Token tables

3347 controls in 218 layouts; 846 carry a text, 315 of them buttons.

### Control types

| Type | Controls | Layouts |
| --- | --- | --- |
| CIFStatic | 1347 | 182 |
| CIFButton | 472 | 129 |
| CIFSlotWithHelp | 228 | 23 |
| CIFNormalTile | 218 | 85 |
| CIFStretchWnd | 102 | 56 |
| CIFFrame | 90 | 51 |
| CIFGauge | 63 | 23 |
| CIFEdit | 58 | 28 |
| CIFBarWnd | 52 | 14 |
| CIFCheckBox | 48 | 17 |
| CIFTextBox | 41 | 19 |
| CIFExtQuickSlotSlot | 40 | 1 |
| 190 more | 588 | |

### Fonts of controls with a text

| `fontIndex` | Controls | Layouts |
| --- | --- | --- |
| 0 | 773 | 120 |
| 2 | 69 | 9 |
| 1 | 4 | 2 |

### Text colours

| RGB | Controls | Layouts |
| --- | --- | --- |
| 255,255,255 | 430 | 95 |
| 239,218,164 | 115 | 37 |
| 255,245,218 | 78 | 38 |
| 254,251,216 | 51 | 12 |
| 255,247,202 | 38 | 14 |
| 255,249,212 | 24 | 4 |
| 255,239,153 | 15 | 2 |
| 230,218,161 | 9 | 3 |
| 255,217,83 | 9 | 6 |
| 255,250,221 | 9 | 4 |
| 255,254,215 | 8 | 3 |
| 240,217,168 | 7 | 1 |
| 21 more | 53 | |

### Text alignment

| Across, down | Controls | Layouts |
| --- | --- | --- |
| centre, top | 286 | 80 |
| left, top | 229 | 62 |
| centre, centre | 210 | 47 |
| right, top | 58 | 25 |
| left, centre | 52 | 18 |
| right, centre | 11 | 7 |

### Button caption alignment

| Across, down | Controls | Layouts |
| --- | --- | --- |
| centre, top | 168 | 60 |
| centre, centre | 144 | 39 |
| right, top | 3 | 1 |

### Button caption `ClientRect`

| x, y, width, height | Controls | Layouts |
| --- | --- | --- |
| 0,0,0,0 | 125 | 32 |
| 0,6,0,0 | 120 | 45 |
| 9,7,8,0 | 14 | 6 |
| 0,8,0,6 | 7 | 3 |
| 0,3,0,0 | 6 | 4 |
| 0,7,0,0 | 6 | 2 |
| 3,6,4,0 | 5 | 1 |
| 0,5,4,0 | 4 | 4 |
| 0,6,0,6 | 4 | 2 |
| 4,11,4,8 | 3 | 1 |
| 0,0,20,0 | 2 | 2 |
| 0,4,3,0 | 2 | 1 |
| 11 more | 17 | |

### Button art and sizes

| Image: sizes (uses) | Controls | Layouts |
| --- | --- | --- |
| `ifcommon/com_button.ddj`: 0x0 (98), 76x24 (34), 76x22 (2), 66x22 (1) | 135 | 57 |
| `ifcommon/com_mid_button.ddj`: 0x0 (41), 55x18 (1), 96x28 (1) | 43 | 12 |
| `outer/button_europe.ddj`: 92x41 (16), 91x40 (4), 91x41 (3) | 23 | 5 |
| `outer/warning_button.ddj`: 76x32 (14) | 14 | 4 |
| `guild/gil_subj_button04.ddj`: 0x0 (10) | 10 | 7 |
| `guild/gil_subj_button08.ddj`: 0x0 (10) | 10 | 6 |
| `ifcommon/com_m_button02.ddj`: 56x24 (5), 0x0 (2) | 7 | 2 |
| `guild/gil_subj_button10.ddj`: 0x0 (5), 205x24 (1) | 6 | 4 |
| `outer/overlap.ddj`: 0x0 (2), 75x25 (2), 76x32 (2) | 6 | 4 |
| `outer/server_down.ddj`: 20x20 (4), 22x12 (2) | 6 | 4 |
| `outer/server_up.ddj`: 20x20 (4), 22x12 (2) | 6 | 4 |
| `system/sys_button.ddj`: 0x0 (6) | 6 | 2 |
| 96 more | 190 | |

### CIFFrame art

| Image prefix | Controls | Layouts |
| --- | --- | --- |
| `inventory/int_window_` | 31 | 22 |
| `frame/frameg01_wnd_` | 16 | 14 |
| `option/opt_inner_box_` | 14 | 10 |
| `frame/frameg_wnd_` | 12 | 12 |
| `frame/frame_msg_` | 8 | 6 |
| `equipment/equip_window_` | 7 | 5 |
| `frame/game_window_` | 2 | 1 |

### CIFSubFrame art

| Image prefix | Controls | Layouts |
| --- | --- | --- |
| `frame/sframe_wnd_` | 13 | 9 |
| `option/opt_inner_box_` | 1 | 1 |

### CIFStretchWnd art

| Image prefix | Controls | Layouts |
| --- | --- | --- |
| `ifcommon/com_blacksquare_` | 86 | 47 |
| `ifcommon/lattice_window/com_lattice_outline_` | 14 | 9 |
| `frame/frame_msg_` | 1 | 1 |
| `ifcommon/com_square_` | 1 | 1 |

### CIFBarWnd art

| Image prefix | Controls | Layouts |
| --- | --- | --- |
| `ifcommon/com_bar01_` | 42 | 9 |
| `ifcommon/com_bar02_` | 10 | 7 |

### Body tiles

| Image | Controls | Layouts |
| --- | --- | --- |
| `ifcommon/bg_tile/com_bg_tile_b.ddj` | 108 | 73 |
| `ifcommon/bg_tile/com_bg_tile_e.ddj` | 77 | 34 |
| `ifcommon/bg_tile/com_bg_tile_c.ddj` | 16 | 4 |
| `ifcommon/bg_tile/com_bg_tile_d.ddj` | 11 | 10 |
| `ifcommon/bg_tile/com_bg_tile_a.ddj` | 4 | 4 |
| `ifcommon/bg_tile/com_bg_tile_k.ddj` | 2 | 1 |

### `Style` values

| Value | Controls | Layouts |
| --- | --- | --- |
| 0 | 3167 | 218 |
| 1 | 88 | 12 |
| 64 | 86 | 21 |
| 512 | 5 | 3 |
| 50 | 1 | 1 |
