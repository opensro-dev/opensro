/*
===========================================================================

selectTerrainTileTextureId.mjs - the texture a terrain tile takes from its corners

Native CMapLoader_LoadMapAndO2ForNavMeshBuilder at 0x440b64 reads the tile's
four corner texture ids in this order and the callers must keep it. This fold
does not choose the SWorld near-terrain diffuse association;
SWorldCell_BuildTerrainMeshLOD owns that draw path.

  [0] = vertex(tileZ,     tileX)     @ [edi - 0x77]  (0x00440b64)
  [1] = vertex(tileZ + 1, tileX)     @ [edi]         (0x00440ba5)
  [2] = vertex(tileZ + 1, tileX + 1) @ [edi + 0x07]  (0x00440bee)
  [3] = vertex(tileZ,     tileX + 1) @ [edi - 0x70]  (0x00440c38)

===========================================================================
*/

/*
================
selectTerrainTileTextureId

The first id the corners repeat, or the first corner when all four differ.
The all-distinct fallback is verified at instruction level: 0x00440c91
presets ecx to corner [0] before any pair test, and the no-pair exit
(jne 0x00440cbd -> 0x00440cc7) never writes ecx again.
================
*/
export function selectTerrainTileTextureId( cornerTextureIds ) {
	for ( let leftIndex = 0; leftIndex < cornerTextureIds.length - 1; leftIndex += 1 ) {
		for ( let rightIndex = leftIndex + 1; rightIndex < cornerTextureIds.length; rightIndex += 1 ) {
			if ( cornerTextureIds[leftIndex] === cornerTextureIds[rightIndex] ) {
				return cornerTextureIds[leftIndex];
			}
		}
	}
	return cornerTextureIds[0];
}
