import '../../models/notification_model.dart';

/// Where tapping a notification opens. Pure: same input, same route.
/// Returns null when there is nothing exact to open.
String? notificationRoute(NotificationModel notif) {
  final Map<String, dynamic> deep = notif.deepLink ?? const <String, dynamic>{};
  String pick(List<dynamic> values) {
    for (final dynamic v in values) {
      final String s = v?.toString() ?? '';
      if (s.isNotEmpty && s != 'null') return s;
    }
    return '';
  }

  final String type = notif.type.toLowerCase();
  final String subType = pick(<dynamic>[deep['subType'], deep['type']]).toLowerCase();
  final String view = pick(<dynamic>[deep['view'], deep['target']]).toLowerCase();
  final String kind = '$type $subType $view';

  final String conversationId = pick(<dynamic>[
    deep['conversationId'],
    notif.deepLink?['conversation_id'],
  ]);
  final String slug = pick(<dynamic>[notif.pageSlug, deep['slug'], deep['pageSlug'], deep['page']]);
  final String eventId = pick(<dynamic>[notif.eventId, deep['eventId'], deep['event_id']]);

  bool has(String needle) => kind.contains(needle);

  // Chat / DM with a conversation: open that conversation.
  if (conversationId.isNotEmpty) {
    return '/chat?dm=1&conversationId=${Uri.encodeComponent(conversationId)}';
  }

  // Invitations.
  if (has('invitation') || has('invite')) return '/me/invitations';

  // Rewards.
  if (has('reward')) return '/guild';

  // A new request waits for a decision: that is on the admin page.
  if (has('membership_requests') || has('server_join_request')) {
    return '/me/guild-admin';
  }

  // Guild membership / join requests.
  if (has('membership') || has('join_request') || has('join-request') || has('guild_join')) {
    return '/guild/mine';
  }

  // Wiki with a slug in the data.
  if (slug.isNotEmpty && (has('wiki') || type.isEmpty || notif.pageSlug != null)) {
    return '/wiki?page=${Uri.encodeComponent(slug)}';
  }

  // Events: tournament events open the tournament, other events the list.
  if (has('tournament')) {
    if (eventId.isNotEmpty) {
      return '/events/tournaments?eventId=${Uri.encodeComponent(eventId)}';
    }
    return '/events/tournaments';
  }
  if (has('event')) return '/events';

  if (type == 'vacation' || has('vacation')) return '/profile';

  // Chat channel mention without a conversation id: open chat.
  if (notif.channelId != null && notif.channelId!.isNotEmpty) return '/community-chat';

  return null;
}
