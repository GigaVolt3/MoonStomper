import '../../models/event_model.dart';

// Pure filtering, counting and permission helpers for the events screen.
//
// PRJ-87 slice 9: moved verbatim from events_screen.dart. Sort orders,
// historical rules and permission expressions are unchanged.

bool isUpcomingEvent(EventModel e, DateTime now) {
  if (e.status == 'completed' ||
      e.status == 'cancelled' ||
      e.status == 'deleted') return false;
  final bool isPast = e.startTime != null && e.startTime!.isBefore(now);
  if (!isPast || e.status == 'paused') return true;
  return false;
}

List<EventModel> filteredEventsFor({
  required List<EventModel> allEvents,
  required String currentFilter,
  required String selectedServerFilter,
  required String selectedHistoryType,
  required DateTime now,
}) {
  List<EventModel> filtered = List<EventModel>.from(allEvents);


  if (selectedServerFilter != 'all') {
    filtered =
        filtered.where((e) => e.guildId == selectedServerFilter).toList();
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
  if (user.isAdmin || user.managedGuilds.contains(ev.guildId)) return true;
  return false;
}
