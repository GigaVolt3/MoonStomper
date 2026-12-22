import '../../models/event_model.dart';
import '../../models/tournament_model.dart';
import '../events/date_sort.dart';
import '../../models/wiki_model.dart';

/// HOME-F: pure selection rules for the Home hub cards, shared by the
/// screen and its unit tests (no Flutter or network dependencies).

const Set<String> _deadEventStatuses = <String>{
  'cancelled',
  'deleted',
  'completed',
};

bool _isUsableEvent(EventModel ev, DateTime floor) {
  // Tournaments have their own Home card (right column); they never join
  // the events card carousel.
  if (ev.isTournament) return false;
  if (_deadEventStatuses.contains(ev.status.toLowerCase())) return false;
  final DateTime? start = ev.startTime;
  return start != null && start.isAfter(floor);
}

/// The next event the member is signed up for. A short grace window keeps
/// tonight's event visible while check-in is still open.
EventModel? pickNextSignup(
  List<EventModel> events, {
  DateTime? now,
  Duration grace = const Duration(hours: 6),
}) {
  final DateTime reference = now ?? DateTime.now();
  final DateTime floor = reference.subtract(grace);
  final List<EventModel> candidates = events
      .where((EventModel ev) => ev.isRegistered && _isUsableEvent(ev, floor))
      .toList();
  sortByDate<EventModel>(
    candidates,
    dateOf: (EventModel ev) => ev.startTime,
    idOf: (EventModel ev) => ev.id,
  );
  return candidates.isEmpty ? null : candidates.first;
}

/// Home events carousel order: signed-up events first (soonest first), then
/// upcoming events the member has not joined yet, so both kinds rotate
/// through the one small Home card.
List<EventModel> pickHomeEvents(
  List<EventModel> events, {
  DateTime? now,
  Duration grace = const Duration(hours: 6),
}) {
  final DateTime reference = now ?? DateTime.now();
  final DateTime floor = reference.subtract(grace);
  final List<EventModel> upcoming =
      events.where((EventModel ev) => _isUsableEvent(ev, floor)).toList();
  final List<EventModel> signedUp = upcoming
      .where((EventModel ev) => ev.isRegistered)
      .toList();
  sortByDate<EventModel>(
    signedUp,
    dateOf: (EventModel ev) => ev.startTime,
    idOf: (EventModel ev) => ev.id,
  );
  final List<EventModel> notJoined = upcoming
      .where((EventModel ev) => !ev.isRegistered)
      .toList();
  sortByDate<EventModel>(
    notJoined,
    dateOf: (EventModel ev) => ev.startTime,
    idOf: (EventModel ev) => ev.id,
  );
  return <EventModel>[...signedUp, ...notJoined];
}

int _tournamentRank(String status) {
  switch (status.toLowerCase()) {
    case 'in_progress':
    case 'live':
    case 'active':
      return 0;
    case 'open':
    case 'published':
      return 1;
    case 'upcoming':
    case 'scheduled':
      return 2;
    default:
      return 99;
  }
}

/// The tournament that needs attention: live first, then open/upcoming.
TournamentModel? pickLiveTournament(List<TournamentModel> tournaments) {
  final List<TournamentModel> usable = tournaments
      .where((TournamentModel t) => _tournamentRank(t.status) < 99)
      .toList()
    ..sort((TournamentModel a, TournamentModel b) {
      final int byRank =
          _tournamentRank(a.status).compareTo(_tournamentRank(b.status));
      if (byRank != 0) return byRank;
      final int byDate = compareSortDates(a.startTime, b.startTime);
      if (byDate != 0) return byDate;
      return a.eventId.compareTo(b.eventId);
    });
  return usable.isEmpty ? null : usable.first;
}

/// Four-step rewards progress shared with the web Home card.
class RewardsProgress {
  final int done;
  final int total;
  final bool due;
  final bool complete;

  const RewardsProgress({
    required this.done,
    required this.total,
    required this.due,
    required this.complete,
  });
}

/// True when a status row from the rewards API holds a score.
bool hasGuildScore(Map<dynamic, dynamic>? row) =>
    (row?['last_week_activity'] ?? row?['weekly_activity_table']) != null;

/// True for a screenshot from the last seven days that is still being read or
/// checked. Older ones belong to a finished week.
bool isReportWaiting(dynamic report, DateTime now) {
  if (report is! Map) return false;
  const Set<String> waiting = <String>{'queued', 'processing', 'flagged'};
  if (!waiting.contains(report['status']?.toString())) return false;
  final int raw = int.tryParse('${report['created_at']}') ?? 0;
  if (raw <= 0) return false;
  final int ms = raw < 100000000000 ? raw * 1000 : raw;
  return now.millisecondsSinceEpoch - ms < const Duration(days: 7).inMilliseconds;
}

RewardsProgress rewardsProgress({
  bool nameDone = false,
  bool approved = false,
  bool uploaded = false,
  bool claimed = false,
}) {
  final List<bool> steps = <bool>[nameDone, approved, uploaded, claimed];
  final int done = steps.where((bool step) => step).length;
  return RewardsProgress(
    done: done,
    total: steps.length,
    due: approved && !uploaded,
    complete: done == steps.length,
  );
}

/// A plain member with no accepted guild and no signups gets the
/// three-step onboarding instead of empty cards.
bool isNewMember({
  required String role,
  required bool hasApprovedGuild,
  required List<EventModel> events,
}) {
  if (role != 'user') return false;
  if (hasApprovedGuild) return false;
  return !events.any((EventModel ev) => ev.isRegistered);
}

/// Guest Home shows codes, wiki and sign-in only.
bool canShowMemberCards(bool isAuthenticated) => isAuthenticated;

/// The last changed guides that readers can see, newest first. Drafts stay
/// in the wiki itself.
List<WikiPageModel> newestGuides(Object? pages, {int limit = 3}) {
  if (pages is! List) return const <WikiPageModel>[];
  final List<WikiPageModel> guides = pages
      .whereType<Map<String, dynamic>>()
      .where((Map<String, dynamic> p) => p['status'] != 'draft')
      .map(WikiPageModel.fromJson)
      .toList();
  guides.sort((WikiPageModel a, WikiPageModel b) {
    if (a.updatedAt == null) return b.updatedAt == null ? 0 : 1;
    if (b.updatedAt == null) return -1;
    return b.updatedAt!.compareTo(a.updatedAt!);
  });
  return guides.take(limit).toList();
}
