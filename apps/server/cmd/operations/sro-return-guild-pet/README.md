# Returning a legacy guild pet

Use this offline command for an independently verified deposit stranded by the pet cargo trade restriction. Normal guild members cannot withdraw restricted cargo. Never clear the container, grant a replacement scroll or identify a pet by its runtime ID.

1. Establish the original depositor and the exact chest row from independent records. The item ledger proves a change in count for a codename. It does not record guild, slot or pet identity. Stop if ownership is ambiguous, including after a guild change. Check the complete stored cargo and its fingerprint against the incident record.
2. Build the command from the approved release with `go build ./cmd/operations/sro-return-guild-pet` in apps/server. Stop the authority and verify a restorable backup. Use a disposable copy first. Opening a store can perform schema upgrades and ordinary startup maintenance even in preview mode. Do not mix tool and shard versions.
3. Preview the transfer on the stopped, upgraded authority. Supply the numeric guild slot from storage and the exact item_ledger sequence of the latest single-scroll guild deposit by that character.

```sh
sro-return-guild-pet -authority-dir "$DIR" -division "$DIVISION" -guild "$GUILD" \
  -character "$NAME" -character-id "$ID" -scroll "$CODE" -slot "$SLOT" -deposit "$SEQ"
```

4. Review the printed guild, bag slot, recipient and cargo count. Repeat the command with the same identifiers and `-apply "$CONFIRMATION"` only after approval. The confirmation covers the request, entire stored row and selected free bag slot. A mismatch requires a fresh investigation.
5. Before reopening the shard, verify the guild slot is empty, the scroll and nested inventory slot agree, every cargo entry is unchanged and the guild-storage ledger contains one positive scroll entry. A failed operation requires checking both records before any retry.

The operation uses the exclusive store lock and one transaction for the character, guild and item ledger. It cannot swap into an occupied slot or deliver to a nonmember. It adds no network endpoint.
