/*
===========================================================================

craft-copy.ts - the craft windows' own words (#4575)

Port-only, behind the server's SRO_CRAFTING. The windows speak the later
client's own lines, which the build imports with the recipes; these are the
few the port words itself.

===========================================================================
*/

// Port key -> its English template. tooltipFormat fills the arguments in order.
export const CRAFT_COPY = {
	UIIT_PORT_CRAFT_ELEMENT: "Any one element (level %d)",
	UIIT_PORT_CRAFT_SIEGE: "Siege weapons",
	UIIT_PORT_CRAFT_KNOWN: "Learned",
	UIIT_PORT_CRAFT_COUNT: "How many to craft"
} as const;
