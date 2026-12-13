import '../../models/event_model.dart';


bool isUpcomingEvent(EventModel e, DateTime now) {
  if (e.status == 'completed' ||
      e.status == 'cancelled' ||
      e.status == 'deleted') return false;
  final bool isPast = e.startTime != null && e.startTime!.isBefore(now);
  if (!isPast || e.status == 'paused') return true;
  return false;
}

String eventTypeLabelFor(EventModel e) {
  if (e.eventType.toLowerCase() == 'giveaway') return 'Giveaway';
  if (e.eventType.toLowerCase() == 'tournament') return 'Tournament';
  return 'Standard';
}

/// Status sent when restoring a cancelled signup via Undo. The server
/// re-derives waitlist when the event/role is still full.
String restoreStatusFor(String? myStatus) {
  if (myStatus == 'waitlist') return 'accepted';
  return myStatus ?? 'accepted';
}

/// Shared register payload (web parity): status/role_selected/form_responses
/// plus the additive optional note.
Map<String, dynamic> registrationBodyFor({
  required String status,
  required String? roleSelected,
  required Map<String, String> formResponses,
  required String note,
}) {
  return <String, dynamic>{
    'status': status,
    'role_selected': roleSelected,
    'form_responses': formResponses,
    'note': note,
  };
}

List<EventModel> filteredEventsFor({
  required List<EventModel> allEvents,
  required String currentFilter,
  required String selectedServerFilter,
  required String selectedHistoryType,
  required DateTime now,
  String selectedEventType = 'all',
}) {
  List<EventModel> filtered = List<EventModel>.from(allEvents);


  if (selectedServerFilter != 'all') {
    filtered =
        filtered.where((e) => e.guildId == selectedServerFilter).toList();
  }

  if (selectedEventType != 'all') {
    filtered = filtered
        .where((e) => e.eventType.toLowerCase() == selectedEventType)
        .toList();
  }


  if (currentFilter == 'history') {
    filtered = filtered.where((e) {
      final bool isPast = e.startTime != null && e.startTime!.isBefore(now);
      final bool isHistorical = (isPast && e.status != 'paused') ||
          e.status == 'completed' ||
          e.status == 'cancelled' ||
          e.status == 'deleted';
      if (!isHistorical) return false;
      if (selectedHistoryType != 'all') {
        return e.eventType == selectedHistoryType;
      }
      return true;
    }).toList();


    filtered.sort((a, b) {
      final DateTime tA =
          a.startTime ?? DateTime.fromMillisecondsSinceEpoch(0);
      final DateTime tB =
          b.startTime ?? DateTime.fromMillisecondsSinceEpoch(0);
      return tB.compareTo(tA);
    });
  } else if (currentFilter == 'registered') {
    filtered = filtered.where((e) => e.isRegistered).toList();
    filtered.sort((a, b) {
      final DateTime tA =
          a.startTime ?? DateTime.fromMillisecondsSinceEpoch(0);
      final DateTime tB =
          b.startTime ?? DateTime.fromMillisecondsSinceEpoch(0);
      return tA.compareTo(tB);
    });
  } else {

    filtered = filtered.where((e) => isUpcomingEvent(e, now)).toList();
    filtered.sort((a, b) {
      final DateTime tA =
          a.startTime ?? DateTime.fromMillisecondsSinceEpoch(0);
      final DateTime tB =
          b.startTime ?? DateTime.fromMillisecondsSinceEpoch(0);
      return tA.compareTo(tB);
    });
  }

  return filtered;
}

Map<String, String> uniqueServersFor(List<EventModel> allEvents) {
  final Map<String, String> servers = <String, String>{};
  for (final EventModel e in allEvents) {
    if (e.guildId.isNotEmpty && !servers.containsKey(e.guildId)) {
      servers[e.guildId] = e.guildName.isNotEmpty
          ? e.guildName
          : 'Server #${e.guildId.length > 4 ? e.guildId.substring(e.guildId.length - 4) : e.guildId}';
    }
  }
  return servers;
}

bool canManageAnyEvent(dynamic user) {
  if (user == null) return false;
  return user.isAdmin || user.isOwner || user.managedGuilds.isNotEmpty;
}

bool canManageEvent(dynamic user, EventModel ev) {
  if (user == null) return false;
  if (user.isOwner) return true;
  if (user.userId == ev.hostUserId) return true;
  if (ev.leaderId.isNotEmpty && user.userId == ev.leaderId) return true;
  if (user.isAdmin || user.managedGuilds.contains(ev.guildId)) return true;
  return false;
}
