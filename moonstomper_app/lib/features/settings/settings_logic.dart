
class QuickNotificationSettings {
  const QuickNotificationSettings({
    required this.master,
    required this.inApp,
    required this.sound,
    required this.dnd,
  });

  final bool master;
  final bool inApp;
  final bool sound;
  final bool dnd;
}

QuickNotificationSettings parseQuickNotificationSettings(
    Map<String, dynamic> res) {
  final Map<String, dynamic> s =
      (res['settings'] as Map<String, dynamic>?) ?? res;
  final bool master = s['masterEnabled'] ?? s['enabled'] ?? true;
  final bool inApp = s['inAppEnabled'] ?? s['in_app_enabled'] ?? true;
  final bool sound = s['soundEnabled'] ?? s['sound_enabled'] ?? true;
  final dynamic sr = s['smartRules'];
  final bool dnd;
  if (sr is Map) {
    dnd = sr['dnd'] == true;
  } else {
    dnd = s['dnd_enabled'] == true;
  }
  return QuickNotificationSettings(
      master: master, inApp: inApp, sound: sound, dnd: dnd);
}

Map<String, dynamic> buildQuickNotificationPayload({
  required bool master,
  required bool inApp,
  required bool sound,
  required bool dnd,
}) {
  return <String, dynamic>{
    'masterEnabled': master,
    'inAppEnabled': inApp,
    'soundEnabled': sound,
    'smartRules': <String, dynamic>{'dnd': dnd},
  };
}
