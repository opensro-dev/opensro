# Fellow pet equipment, skills, and evolution

This reference covers the v1.696 behavior needed for #4797, #4798, and #4799. The current OpenSRO port represents Fellows as v1.150 growth pets. It already imports their innate chains (#4801), supports the Fellow riding model (#5979), and allows Fellows to use the expansion's three training-gear slots and Wolf profile (#6230). Those features are separate from the later client's equipment and skill systems.

## Source versions

- Binary Ninja addresses refer to `archive/reference/isro1696-client/sro_client.exe`, SHA-256 `8af7afc2a7c8c940133d0755b75a4b511cf95978536f97c57c2c348fdb95277a`, and its `sro_client_1696.bndb`. The executable under `clients/v1.696` has a different hash and opcode numbering at these locations. Verify addresses against the matched executable.
- The table counts and names below come from `clients/v1.696/Media.pk2`, through `later_tables.Archive` and `skilldata_enc.client_skill_rows`. The item and character column numbers are zero-based, matching the importer's indexes.
- Transaction evidence comes from the SQL procedure text in the archived `SILKROAD_R_SHARD202507231313.bak`. This is a later iSRO-R backup. It corroborates database behavior, with client version differences still possible. No running shard or live save data was changed.

## Equipment (#4797)

The v1.696 item table contains 129 service-enabled codenames containing `PET2_EQUIP_`: 87 `ITEM_PET2_*`, 21 `ITEM_MALL_PET2_*`, and 21 `ITEM_PRE_MALL_PET2_*`. Their item type is `3.5.<slot>.0`.

| Slot | English tooltip label | Rows |
| --- | --- | ---: |
| 1 | Claw | 15 |
| 2 | Talisman | 27 |
| 3 | Saddle | 15 |
| 4 | Scale | 27 |
| 5 | Amulet | 15 |
| 6 | Necklace | 6 |
| 7 | Tattoo | 24 |

`CNIFCOS2` switches among Basic Info, Item, and Skill tabs (`0xd43620`, `0xd449b0`). Its item drag validation (`0x6e2430`) checks the item's Fellow role against the active Fellow and checks its level requirement. The gear branch checks durability eligibility and mounted state. `0xd43330` and `0xd43f30` select the target by item subtype and handle two candidate controls for subtype 7. The item drop path uses UI container `0x7c` and calls the shared inventory mover (`0xd42f30`, `0xd44730`, `0x7fff70`), which uses the later client's `0x7034` inventory request. `COS2InfoData` receives positioned inventory entries (`0x6e3b70`). The archived database names `_EquipInvCOS` separately from the Fellow's record and has a foreign key to `_Items`.

The later summon scroll lists starter gear in paired parameters beginning at column 120. The three evolution scrolls each list default claw, talisman, saddle, scale, and amulet items in this range. The existing growth-scroll adaptation replaces these fields with the v1.150 flute tail. The current three expansion slots cannot represent the later item family, its stats, or its starter equipment. Exact equipment stat formulas and the full inventory-move subformat still need a native read.

## Role skills and specials (#4798)

The 676 `P2SKILL_*` rows comprise 358 innate rows, 102 rows each for ASS, PRO, and ENC, nine `SOCKET` rows, and three `SPECIAL` rows. The role IDs are 3, 4, and 5, respectively (`0x6e2ee0`, and characterdata column 58). The v1.150 layout uses the same column for a different field.

All 306 role-tree skills have a corresponding service-enabled item of type `3.3.16.1`. Its item column 119 names the skill, and its level requirement distinguishes the tiers. The v1.696 Skill tab admits these items and checks the Fellow's role and level (`0x6e2430`, `0x6e3610`). The installation confirmation (`0xd42f30`) describes learning the skill and removal with a Removal Rondo. The client reads six skill positions starting at inventory position 8, applies a level gate based on `level / 30`, and uses bits 6 onward to determine which installed skills to register (`0x6e3980`). A copy of the archived evolution procedure initializes `_EquipInvCOS` positions 0 through 13. Together these establish eight equipment positions and six skill positions, and an item-based learning path. The current Wolf training points and workbook are a separate mechanic.

The nine `P2SKILL_SOCKET_*` rows have no direct item-parameter reference in the v1.696 item table. They include role-specific level 30, 60, and 90 effects. Their presence does not establish how the server selects or grants them. The 306 role installation items do not resolve that question.

The three special rows have direct equipment references. Mall and preview amulets refer to `SP_SAVE` and `SP_GET`, which the English descriptions identify as storing SP from hunting and transferring stored SP back to the owner. Mall and preview necklaces refer to `HWAN_ACTIVE`, which makes the Fellow enter Berserk when the owner does. Server-side SP accounting, the socket awards, and effect behavior still need verification before those skills can ship.

## Growth pet evolution (#4799)

The matched client has a separate evolution dialog, `CNIFCOS2Evolution`. In `0x6e1b80`, the input checks distinguish the `3.3.16.5` evolution potion from the growth summoner and reject dead or still-summoned growth pets, non-growth kinds, and a pet above the owner's level. `0xd46e90` reads up to three candidate scrolls from the potion's reference row. `0xd473b0` records the selected candidate. The confirmation states that the result has the same name and level and starts at zero EXP.

The checked client sends `0x7427` from `0xd47530` with a four-byte context value followed by operation byte 1, the potion inventory slot, the original scroll inventory slot, and the zero-based candidate index. The inventory slot bytes include the later client's 13-slot equipment offset. Rizin disassembly at `0xd47628`–`0xd476ae` confirms the slot reads and serialization order. OpenSRO's v1.150 `0x7427` belongs to stall-network leave, so a port needs a separate compatible interaction and must keep the existing packet handler.

For example, the physical evolution potion `38900` lists Dinosaur, Tribal Bear, and Ostrich destinations. The magical potion `40623` lists Bird, Dog, and Cat. The special scrolls `38369`–`38371` name evolution forms `38712`–`38714`. Their English descriptions distinguish those forms from the corresponding normal Fellows. The three rows therefore do not describe the whole destination table. The precise conditions where the server substitutes an evolution form for a normal destination still need verification.

The archived `[dbo].[_NewPet_Evolution]` procedure checks gold and the potion quantity, then changes the existing scroll's `RefItemID` and existing `_CharCOS.RefCharID` in a transaction. It clears `SkillSlot`, resets `ExpOffset`, keeps hunger up to the destination's cap, and decrements or removes the potion. It leaves the original pet record, name, and level in place. The archived procedure passes the gold charge in as `@NeedGold`; it does not calculate the amount. The exact fee rule and destination substitution remain unresolved.

## OpenSRO evolution

With `SRO_FELLOW_EVOLUTION=on` in the data build and shard config, the Activity Honor shop offers the four evolution potions for **5 Activity Honor** each. The conversion costs **50,000 gold** and one potion. The gold fee matches a basic stable revival. A new Fellow costs 30 Activity Honor plus four hours of benchmark gold, so evolution is priced as an upgrade for someone who already owns a pet.

Select a nearby stable keeper, then use an evolution potion on a living, dismissed growth pet's scroll and pick one of its three displayed destinations. The server validates the selected stable and resolves the chosen destination from the potion reference. Bear, Bird, and Cat choices use the linked rebirth forms. The other choices use the potion's matching species. That mapping is an OpenSRO rule inferred from the three dedicated rows and their base-species references. The transaction preserves the existing scroll slot, record, name, and level, clears XP and trained skills, and keeps any separately equipped OpenSRO training gear. With the loadout enabled, the evolved Fellow receives its authored starter equipment.

The v1.150 port sends the source scroll slot and choice on its usual item-use opcode. The retail service guide independently confirms the stable-keeper interaction and experience reset. [Official Turkish Silkroad Fellow guide](https://silkroad.gamegami.com/guide.php?catid=89).

## OpenSRO socket grant decision

Grant the nine effects through Fellow level milestones at **30, 60, and 90**, one effect per role at each milestone. These milestones follow the spacing of the client's readied-slot unlocks and the socket skill names. They should leave the six role-item slots available. The readied skills themselves come from hunting and quests, with role and minimum-level requirements. [Fellow readied skills and gear reference](https://sroway.com/threads/silkroad-online-fellow-skills-and-fellow-gear-full-tables-for-all-three-types.1376/).

Binary Ninja confirms that `0x6e3980` registers readied skills by item reference and enabled slot. The archived database and both server images yielded no native grant call site for the nine effects. The milestone grant is an OpenSRO balance rule. Use the existing companion world and job-suit guard for the new effects. The level-30 `resu` rows use the `mdie` trigger, which indicates the master's death. That effect needs the server's existing resurrection admission and reuse rules. The level-60 and 90 rows carry their own conditional triggers, including `mhp`, `mhpp`, `php`, and `phpp`. Preserve them as conditional effects when implementing combat behavior.


## OpenSRO Fellow loadout

`SRO_FELLOW_LOADOUT` stages 108 equipment rows, excluding premium-mall duplicates, and the 306 readied skill books and 318 corresponding role, milestone and special skill rows. The compact v1.150 tags are `3.1.15.<category>` for equipment and `3.3.15.31` for books. The port's owned-companion command carries the position and bag slot. The Fellow Loadout window shows eight equipment positions and six readied positions. Each pet-level milestone at a multiple of 30 opens another readied position. The five starter gear references on the scroll are applied once. Starting pieces are character-bound. Role equipment, including the later Mall variants, and books enter the economy as an extra 10% roll on a kill that offers an admitted equipment drop. The pool uses the monster's level to select a nearby item bracket.

The combat projection uses the authored gear values, with the upper base value for fixed-tier gear and a 1% increase per pet level above 1 on unbracketed gear. Tattoos with empty base stat rows add small role-specific support values from their tier. An equipped saddle is needed for Fellow riding when both switches are enabled. These equipment formulas and the loot rate are OpenSRO balance decisions. The Turkish service guide corroborates the scalable equipment categories. [Official Turkish Silkroad Fellow guide](https://silkroad.gamegami.com/guide.php?catid=89).

Installed books may be disabled or removed. Removal spends an existing Destruction Rondo at a selected nearby stable keeper. Readied effects keep their reuse by role-tree family when moved to a different position. Assault actions use the companion combat path against monsters. The other actions use their authored heal, buff and duration values and the role-specific triggers. The level-30 milestone can revive a monster-killed owner at 30% health, with a ten-minute owner-wide reuse. The amulet escrows up to 80% of the final hunting skill-EXP award, capped at 400,000 skill EXP, and its recovery action credits the stored amount. Its overflow remains in the normal hunting award. The necklace shares the owner's Berserk. The loadout's combat effects use the existing companion world and job-suit rules.
