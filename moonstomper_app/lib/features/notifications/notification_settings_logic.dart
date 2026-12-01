// Notification settings parsing and payload building.
//
// PRJ-87 slice 3: pure functions and the category metadata moved verbatim
// from notifications_screen.dart. Coercion order, fallbacks and payload
// shapes are unchanged.

/// Category keys and their default enabled state.
const Map<String, bool> defaultNotificationCategories = <String, bool>{
  'events': true,
  'tournaments': true,
  'announcement': true,
  'wiki': true,
  'membership_requests': true,
  'join_request_decisions': true,
  'mention': true,
  'dm': true,
  'system': true,
  'app_updates': true,
};

/// Display metadata for each notification category.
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

/// Parsed notification settings values.
class NotificationSettingsValues {
  const NotificationSettingsValues({
    required this.masterEnabled,
    required this.inAppEnabled,
    required this.pushEnabled,
    required this.soundEnabled,
    required this.dnd,
    required this.quietHoursEnabled,
    required this.categories,
  });

  final bool masterEnabled;
  final bool inAppEnabled;
  final bool pushEnabled;
  final bool soundEnabled;
  final bool dnd;
  final bool quietHoursEnabled;
  final Map<String, bool> categories;
}

/// Coerces the notification-settings API payload into values.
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
  final dynamic sr = s['smartRules'];
  if (sr is Map) {
    dnd = sr['dnd'] == true;
    if (sr['quietHours'] is Map) {
      quietHours = sr['quietHours']['enabled'] == true;
    }
  } else {
    dnd = s['dnd_enabled'] == true;
  }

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
  );
}

/// Builds the POST body for the notification settings endpoint.
Map<String, dynamic> buildNotificationSettingsPayload({
  required bool masterEnabled,
  required bool inAppEnabled,
  required bool pushEnabled,
  required bool soundEnabled,
  required bool dnd,
  required bool quietHoursEnabled,
  required Map<String, bool> categorySettings,
}) {
  return <String, dynamic>{
    'masterEnabled': masterEnabled,
    'inAppEnabled': inAppEnabled,
    'mobilePushEnabled': pushEnabled,
    'soundEnabled': soundEnabled,
    'smartRules': <String, dynamic>{
      'dnd': dnd,
      'quietHours': <String, dynamic>{'enabled': quietHoursEnabled},
    },
    'categories': <String, dynamic>{
      for (final entry in categorySettings.entries)
        entry.key: <String, dynamic>{'enabled': entry.value}
    }
  };
}

/// Parsed per-server notification preferences.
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

/// Coerces the server preferences payload into values.
ServerNotificationPreferences parseServerPreferences(Map<String, dynamic> p) {
  return ServerNotificationPreferences(
    muted: p['isMuted'] == true,
    events: p['eventsEnabled'] != false,
    tournaments: p['tournamentsEnabled'] != false,
    mentions: p['mentionsEnabled'] != false,
  );
}

/// Builds the PUT body for the per-server notification preferences endpoint.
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
