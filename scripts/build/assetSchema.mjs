/*
===========================================================================

assetSchema.mjs - the format version of the published asset data

A published asset tree is readable only by clients built for its formats.
The pack index (assets/packs/manifest.json) records the schema it was built
with; the client build refuses data of any other schema, and release
admission compares both with compatibility.json. A partial publish never
merges into an index of another schema: it would mix formats.

History:
  1  crowd dress, weapon and cosmetic tables (roster catalog version 2)
  2  one per-item catalog keyed by RefItemID with codes (catalog version 3)
  3  character GLBs can embed original BC1/BC2/BC3 mip resources
  4  SROPACK2 packs: members stored gzip-compressed when that saves a tenth;
     no gzip transports or delivery.json (pack index version 2)
     Later additive, without a bump: the lazy texture-variants-astc group
     (ASTC re-encodings at /assets/texture-variants/astc/, NTX code "AS44").
     Older clients never ask for those paths; newer ones read the original
     when a variant is absent.
     Later additive, without a bump: the lazy texture-variants-bc7 group
     (BC7 re-encodings of the BC2 textures at
     /assets/texture-variants/bc7/, NTX code "BC7U", #2060). Only a client
     with the Experimental "BC7 textures" row on asks for those paths;
     every other client reads the original. A build publishes the group
     only when it opted into the set (SRO_BC7_TEXTURES, #5459); where no
     variant is published the row's reader falls back to the original,
     as with any absent variant.
     Later additive, without a bump: the lazy v1696-interface group (the
     off-by-default v1.696 interface option's art, layouts and text,
     #5148). Older clients never ask for those paths.
  5  EasyFX effect programs as one file per effect and per BMS mesh under
     /assets/effects/programs/ and /assets/effects/meshes/ (#3951); the
     single effects/programs.json is no longer published
  6  archive images publish as their NTX containers (.texture), never PNG:
     every "<Archive>_extracted/<path>.png" from a client archive is now
     "<path>.texture"; images the build draws (portraits, stitched pages,
     masks, crests, pet icons, the cursor) stay PNG (#5301, #5302)
  7  an outdoor region's terrain blocks leave out their heights where the
     region's navmesh height grid holds the same values (#6782)

===========================================================================
*/

export const ASSET_SCHEMA = 7;
