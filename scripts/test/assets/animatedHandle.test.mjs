/*
===========================================================================

animatedHandle.test.mjs - which worn resources keep their own motion

A resource baked onto its wearer stops moving. The Demon Shaitan accessory
names no socket, so the old rule baked it and its wings froze, while the
Berserk suits, which name none either, are body models and must stay baked.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { isAnimatedHandle } from "../../build/char/equipmentSources.mjs";

const ITEM_SKELETON = "prim\\skel\\item\\etc\\avatar_saytan_attach.bsk";
const BODY_SKELETON = "prim\\skel\\char\\china\\chinaman_skel.bsk";
const CLIPS = [ "prim\\ani\\item\\etc\\avatar_saytan_attach_stand01.ban" ];

/*
================
resource

A parsed BSR with what the rule reads.
================
*/
function resource( skeletonPath, skeletonAttachBone, animationPaths ) {
	return { skeletonPath, skeletonAttachBone, animationPaths };
}

test("a worn resource with its own skeleton and motion is its own handle, socket or not", () => {
	assert.equal( isAnimatedHandle( resource( ITEM_SKELETON, "Bip01 Spine1", CLIPS ) ), true );
	assert.equal( isAnimatedHandle( resource( ITEM_SKELETON, "", CLIPS ) ), true );
});

test("a resource without its own motion or skeleton is baked onto the wearer", () => {
	assert.equal( isAnimatedHandle( resource( ITEM_SKELETON, "Bip01 Spine1", [] ) ), false );
	assert.equal( isAnimatedHandle( resource( "", "", CLIPS ) ), false );
});

test("a body model on a character's skeleton is moved by its wearer, whichever slash its path uses", () => {
	assert.equal( isAnimatedHandle( resource( BODY_SKELETON, "", CLIPS ) ), false );
	assert.equal( isAnimatedHandle( resource( BODY_SKELETON.replaceAll( "\\", "/" ), "", CLIPS ) ), false );
});
