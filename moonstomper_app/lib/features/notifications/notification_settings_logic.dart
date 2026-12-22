
const Map<String, bool> defaultNotificationCategories = <String, bool>{
  'events': true,
  'tournaments': true,
  'announcement': true,
  'wiki': true,
  'membership_requests': true,
  'join_request_decisions': true,
  'mention': true,
  'dm': true,
  'message': true,
  'reply': true,
  'reaction': true,
  'vc_call': true,
  'vc_activity': true,
  'friend_request': true,
  'system': true,
  'app_updates': true,
};

const Map<String, Map<String, String>> notificationCategoryMeta =
    <String, Map<String, String>>{
  'events': {
    'title': 'Event Announcements & Reminders',
    'desc':
        'Raid schedules, session start warnings, and event RSVP confirmations.',
  },
  'tournaments': {
    'title': 'Tournaments & Brackets',
    'desc':
        'Match pairings, bracket advancements, and tournament result announcements.',
  },
  'announcement': {
    'title': 'Server & Community Announcements',
    'desc': 'Broadcast news and important community announcements.',
  },
  'wiki': {
    'title': 'Wiki Articles & Updates',
    'desc': 'New wiki pages, major edits, and community knowledge updates.',
  },
  'membership_requests': {
    'title': 'Server Membership Requests',
    'desc':
        'Alerts for server leaders when a user requests to join their guild.',
  },
  'join_request_decisions': {
    'title': 'Join Request Approvals & Invites',
    'desc':
        'Notifications when your membership request is approved or rejected.',
  },
  'mention': {
    'title': 'Mentions & Direct Pings',
    'desc':
        'When someone @mentions you or your role directly in text channels.',
  },
  'dm': {
    'title': 'Direct Messages & Whispers',
    'desc': 'Private 1-on-1 communications and direct whispers.',
  },
  'message': {
    'title': 'Channel Messages',
    'desc':
        'A notification for every message in channels you have not muted (per-channel levels still apply).',
  },
  'reply': {
    'title': 'Replies to You',
    'desc': 'When someone replies directly to one of your messages.',
  },
  'reaction': {
    'title': 'Reactions',
    'desc': 'Reactions added to your messages.',
  },
  'vc_call': {
    'title': 'Voice Call Invites',
    'desc': 'Incoming voice channel call invites.',
  },
  'vc_activity': {
    'title': 'Voice Activity',
    'desc': 'Members joining or leaving voice channels.',
  },
  'friend_request': {
    'title': 'Friend Requests',
    'desc': 'New friend requests and accepted requests.',
  },
  'system': {
    'title': 'System & Security Alerts',
    'desc':
        'Critical infrastructure notices, account security alerts, and error reports.',
  },
  'app_updates': {
    'title': 'Application & Client Updates',
    'desc': 'New MoonStomper releases, version rollouts, and patch notes.',
  },
};

class NotificationSettingsValues {
  const NotificationSettingsValues({
    required this.masterEnabled,
    required this.inAppEnabled,
    required this.pushEnabled,
    required this.soundEnabled,
    required this.dnd,
    required this.quietHoursEnabled,
    required this.categories,
    this.desktopNativeEnabled = true,
    this.badgeEnabled = true,
    this.previewEnabled = true,
    this.soundVolume = 0.8,
    this.durationSeconds = 5,
    this.quietHoursStart = '22:00',
    this.quietHoursEnd = '08:00',
  });

  final bool masterEnabled;
  final bool inAppEnabled;
  final bool pushEnabled;
  final bool soundEnabled;
  final bool dnd;
  final bool quietHoursEnabled;
  final Map<String, bool> categories;
  final bool desktopNativeEnabled;
  final bool badgeEnabled;
  final bool previewEnabled;
  final double soundVolume;
  final int durationSeconds;
  final String quietHoursStart;
  final String quietHoursEnd;
}

bool _isTimeString(String value) =>
    RegExp(r'^([01]\d|2[0-3]):[0-5]\d$').hasMatch(value);

NotificationSettingsValues parseNotificationSettings(
    Map<String, dynamic> res) {
  final Map<String, dynamic> s =
      (res['settings'] as Map<String, dynamic>?) ?? res;
  final bool master = s['masterEnabled'] ?? s['enabled'] ?? true;
  final bool inApp = s['inAppEnabled'] ?? s['in_app_enabled'] ?? true;
  final bool push = s['mobilePushEnabled'] ?? s['push_enabled'] ?? true;
  final bool sound = s['soundEnabled'] ?? s['sound_enabled'] ?? true;

  bool dnd = false;
  bool quietHours = false;
  String quietStart = '22:00';
  String quietEnd = '08:00';
  final dynamic sr = s['smartRules'];
  if (sr is Map) {
    dnd = sr['dnd'] == true;
    if (sr['quietHours'] is Map) {
      quietHours = sr['quietHours']['enabled'] == true;
      final String st = sr['quietHours']['start']?.toString() ?? '';
      final String en = sr['quietHours']['end']?.toString() ?? '';
      if (_isTimeString(st)) quietStart = st;
      if (_isTimeString(en)) quietEnd = en;
    }
  } else {
    dnd = s['dnd_enabled'] == true;
  }

  final bool desktopNative =
      s['desktopNativeEnabled'] ?? s['desktop_native_enabled'] ?? true;
  final bool badge = s['badgeEnabled'] ?? s['badge_enabled'] ?? true;
  final bool preview = s['previewEnabled'] ?? s['preview_enabled'] ?? true;
  final double volumeRaw =
      s['soundVolume'] is num ? (s['soundVolume'] as num).toDouble() : 0.8;
  final double volume = volumeRaw.clamp(0.0, 1.0);
  final int durationRaw =
      s['durationSeconds'] is num ? (s['durationSeconds'] as num).toInt() : 5;
  final int duration = durationRaw.clamp(1, 60);

  final Map<String, bool> categories =
      Map<String, bool>.from(defaultNotificationCategories);
  final dynamic cats = s['categories'];
  if (cats is Map) {
    for (final String k in categories.keys) {
      if (cats[k] is Map) {
        categories[k] = cats[k]['enabled'] != false;
      } else if (cats[k] is bool) {
        categories[k] = cats[k];
      }
    }
  }

  return NotificationSettingsValues(
    masterEnabled: master,
    inAppEnabled: inApp,
    pushEnabled: push,
    soundEnabled: sound,
    dnd: dnd,
    quietHoursEnabled: quietHours,
    categories: categories,
    desktopNativeEnabled: desktopNative,
    badgeEnabled: badge,
    previewEnabled: preview,
    soundVolume: volume,
    durationSeconds: duration,
    quietHoursStart: quietStart,
    quietHoursEnd: quietEnd,
  );
}

Map<String, dynamic> buildNotificationSettingsPayload({
  required bool masterEnabled,
  required bool inAppEnabled,
  required bool pushEnabled,
  required bool soundEnabled,
  required bool dnd,
  required bool quietHoursEnabled,
  required Map<String, bool> categorySettings,
  bool desktopNativeEnabled = true,
  bool badgeEnabled = true,
  bool previewEnabled = true,
  double soundVolume = 0.8,
  int durationSeconds = 5,
  String quietHoursStart = '22:00',
  String quietHoursEnd = '08:00',
}) {
  return <String, dynamic>{
    'masterEnabled': masterEnabled,
    'inAppEnabled': inAppEnabled,
    'mobilePushEnabled': pushEnabled,
    'desktopNativeEnabled': desktopNativeEnabled,
    'badgeEnabled': badgeEnabled,
    'previewEnabled': previewEnabled,
    'soundVolume': soundVolume.clamp(0.0, 1.0),
    'durationSeconds': durationSeconds.clamp(1, 60),
    'soundEnabled': soundEnabled,
    'smartRules': <String, dynamic>{
      'dnd': dnd,
      'quietHours': <String, dynamic>{
        'enabled': quietHoursEnabled,
        'start': _isTimeString(quietHoursStart) ? quietHoursStart : '22:00',
        'end': _isTimeString(quietHoursEnd) ? quietHoursEnd : '08:00',
        // Quiet hours follow this person's clock; the server runs in UTC.
        'utcOffsetMinutes': DateTime.now().timeZoneOffset.inMinutes,
      },
    },
    'categories': <String, dynamic>{
      for (final entry in categorySettings.entries)
        entry.key: <String, dynamic>{'enabled': entry.value}
    }
  };
}

class ServerNotificationPreferences {
  const ServerNotificationPreferences({
    required this.muted,
    required this.events,
    required this.tournaments,
    required this.mentions,
  });

  final bool muted;
  final bool events;
  final bool tournaments;
  final bool mentions;
}

ServerNotificationPreferences parseServerPreferences(Map<String, dynamic> p) {
  return ServerNotificationPreferences(
    muted: p['isMuted'] == true,
    events: p['eventsEnabled'] != false,
    tournaments: p['tournamentsEnabled'] != false,
    mentions: p['mentionsEnabled'] != false,
  );
}

Map<String, dynamic> buildServerPreferencesPayload({
  required bool muted,
  required bool events,
  required bool tournaments,
  required bool mentions,
}) {
  return <String, dynamic>{
    'isMuted': muted,
    'eventsEnabled': events,
    'tournamentsEnabled': tournaments,
    'mentionsEnabled': mentions,
  };
}
