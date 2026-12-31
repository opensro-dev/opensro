/*
===========================================================================

notices.go - wire operator notices to the existing in-world fanout

The public chat owner orders delivery against admission in this shard. The native item-wire
notification encoder already owns the text/banner packet used by the client.

===========================================================================
*/
package main

import (
	agentapi "opensro.online/server/internal/agent/api"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/social/chatfeed"
)

/*
================
installOperatorNotices
================
*/
func installOperatorNotices(api *agentapi.API, public *chat.Runtime, shardID string, feed *chatfeed.Feed) {

	api.InstallNoticePublisher(func(message string) {
		frame := wire.NotificationFrame(message)
		public.PublishAnnouncement(shardID, frame.Payload)
		// The website's chat feed shows the announcement too (port-only).
		feed.Record(shardID, chatfeed.KindNotice, "", "", message)
	})
}
