/*
===========================================================================

guild-war-list.ts - the drop-down lists of the guild war request

The request (ifguildwarrequest) sets the score to reach and how long the war
lasts through four selectors. Their open lists share one shape.

===========================================================================
*/

// The selectors by their control ids.
export const WAR_SCORE = 23;
export const WAR_DAYS = 24;
export const WAR_HOURS = 25;
export const WAR_MINUTES = 26;
export const WAR_CHOICE_HEIGHT = 18;
// The scroll bar's two arrows and its thumb.
export const WAR_SCROLL_PARTS = 48;
const SCORE_ROWS = 8;
const TIME_ROWS = 7;
// How many values each selector offers, in id order: the scores, up to 30
// days, 23 hours and 50 minutes in steps of ten. A time's last value is
// without limit.
const CHOICES = [ 8, 32, 25, 7 ] as const;

/*
================
warList

A selector's open list: its values, the rows it shows at once and how far
its scroll thumb travels.
================
*/
export function warList( selector: number ) {
	const visible = selector === WAR_SCORE ? SCORE_ROWS : TIME_ROWS;
	return {
		count: CHOICES[selector - WAR_SCORE] ?? 0,
		visible,
		travel: visible * WAR_CHOICE_HEIGHT - WAR_SCROLL_PARTS
	};
}
