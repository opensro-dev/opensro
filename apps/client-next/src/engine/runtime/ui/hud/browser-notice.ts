/*
===========================================================================

browser-notice.ts - the browser's own notifications, and its permission

Port-only, not native (#3531). The one owner of the Notification API: what
the browser has answered, the question itself, and the notice. A browser
may block notifications or lack them; the caller shows that answer
instead of staying silent.

===========================================================================
*/

/*
================
BrowserNoticeState

The browser's answer. "default" is no answer yet: never asked, or the
question was closed. "missing" is a browser without the API.
================
*/
export type BrowserNoticeState = NotificationPermission | "missing";

/*
================
browserNoticeState
================
*/
export function browserNoticeState(): BrowserNoticeState {
	return typeof Notification === "undefined" ? "missing" : Notification.permission;
}

/*
================
showBrowserNotice

Quiet unless the browser allows it.
================
*/
export function showBrowserNotice( title: string, body: string ): void {
	if ( browserNoticeState() !== "granted" ) return;
	try {
		new Notification( title, { body } );
	} catch {
		// A refused notification is the browser's business, not a frame's.
	}
}

/*
================
askBrowserNotice

Asks for permission, then shows the given notice, so the player sees at
once whether notifications reach them. answered runs when the browser
has replied. A granted or blocked permission is answered without a
question.
================
*/
export function askBrowserNotice( title: string, body: string, answered: () => void ): void {
	if ( browserNoticeState() === "missing" ) return;
	void Notification.requestPermission().then( () => {
		showBrowserNotice( title, body );
		answered();
	}, answered );
}
