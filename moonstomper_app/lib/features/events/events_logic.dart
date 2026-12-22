import '../../models/event_model.dart';
import 'date_sort.dart';

bool isUpcomingEvent(EventModel e, DateTime now) {
  if (e.status == 'completed' ||
      e.status == 'cancelled' ||
      e.status == 'deleted') {
    return false;
  }
  final bool isPast = e.startTime != null && e.startTime!.isBefore(now);
  if (!isPast || e.status == 'paused') return true;
  return false;
}

/// Signing up stops making sense once an event is closed or well under way.
/// Late joiners keep the button for the first three hours.
bool isEventOver(EventModel e, DateTime now) {
  if (e.status == 'paused') return false;
  if (e.status == 'completed' ||
      e.status == 'cancelled' ||
      e.status == 'deleted') {
    return true;
  }
  final DateTime? start = e.startTime;
  return start != null && now.difference(start) > const Duration(hours: 3);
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
  String? teamId,
  bool? isHealer,
}) {
  return <String, dynamic>{
    'status': status,
    'role_selected': roleSelected,
    'form_responses': formResponses,
    'note': note,
    if (teamId != null) 'team_id': teamId,
    if (isHealer != null) 'is_healer': isHealer,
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

    sortByDate<EventModel>(
      filtered,
      dateOf: (EventModel e) => e.startTime,
      idOf: (EventModel e) => e.id,
      newestFirst: true,
    );
  } else if (currentFilter == 'registered') {
    filtered = filtered.where((e) => e.isRegistered).toList();
    sortMixedByDate<EventModel>(
      filtered,
      dateOf: (EventModel e) => e.startTime,
      isPast: (EventModel e) => !isUpcomingEvent(e, now),
      idOf: (EventModel e) => e.id,
    );
  } else {
    filtered = filtered.where((e) => isUpcomingEvent(e, now)).toList();
    sortByDate<EventModel>(
      filtered,
      dateOf: (EventModel e) => e.startTime,
      idOf: (EventModel e) => e.id,
    );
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

/// True only when the profile fetch succeeded and no in-game name is set.
/// A failed fetch (null) must not block event details.
bool ignGateBlocks(String? ign) => ign != null && ign.trim().isEmpty;

/// First required custom field with an empty value, or null when valid.
String? missingRequiredFieldLabel(
  List<EventCustomFieldModel> fields,
  Map<String, String> values,
) {
  for (final EventCustomFieldModel f in fields) {
    if (f.required && (values[f.id] ?? '').trim().isEmpty) return f.label;
  }
  return null;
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
