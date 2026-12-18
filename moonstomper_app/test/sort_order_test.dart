import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/events/date_sort.dart';
import 'package:moonstomper_app/features/events/event_admin_parsers.dart';
import 'package:moonstomper_app/features/events/events_logic.dart';
import 'package:moonstomper_app/features/tournaments/tournament_logic.dart';
import 'package:moonstomper_app/models/event_model.dart';
import 'package:moonstomper_app/models/tournament_model.dart';

EventModel _event({
  required String id,
  DateTime? start,
  String status = 'upcoming',
  String? myStatus,
}) {
  return EventModel(
    id: id,
    guildId: 'g1',
    title: 'Event $id',
    startTime: start,
    status: status,
    myStatus: myStatus,
  );
}

TournamentModel _tourney({
  required String id,
  DateTime? start,
  String status = 'published',
}) {
  return TournamentModel(
    eventId: id,
    title: 'Tournament $id',
    startTime: start,
    status: status,
  );
}

void main() {
  final DateTime now = DateTime(2026, 12, 18, 12);

  group('date sort helper', () {
    test('normalises milliseconds, seconds and ISO strings', () {
      final DateTime expected = DateTime.fromMillisecondsSinceEpoch(1790000000000);
      expect(parseSortDate(1790000000000), expected);
      expect(parseSortDate(1790000000), expected);
      expect(parseSortDate('1790000000'), expected);
      expect(parseSortDate(expected.toIso8601String()), expected);
      expect(parseSortDate(null), isNull);
      expect(parseSortDate(''), isNull);
    });

    test('sortByDate orders newest first and tie-breaks by id', () {
      final List<Map<String, dynamic>> rows = <Map<String, dynamic>>[
        <String, dynamic>{'id': 'b', 'start': 1000},
        <String, dynamic>{'id': 'c', 'start': 3000},
        <String, dynamic>{'id': 'a', 'start': 1000},
      ];
      sortByDate<Map<String, dynamic>>(
        rows,
        dateOf: (Map<String, dynamic> r) => parseSortDate(r['start']),
        idOf: (Map<String, dynamic> r) => r['id'] as String,
        newestFirst: true,
      );
      expect(rows.map((Map<String, dynamic> r) => r['id']),
          <String>['c', 'a', 'b']);
    });

    test('sortMixedByDate puts upcoming soonest first then past newest first',
        () {
      final List<Map<String, dynamic>> rows = <Map<String, dynamic>>[
        <String, dynamic>{'id': 'past-old', 'time': 1000, 'past': true},
        <String, dynamic>{'id': 'future-late', 'time': 9000, 'past': false},
        <String, dynamic>{'id': 'past-new', 'time': 5000, 'past': true},
        <String, dynamic>{'id': 'future-soon', 'time': 2000, 'past': false},
      ];
      sortMixedByDate<Map<String, dynamic>>(
        rows,
        dateOf: (Map<String, dynamic> r) => parseSortDate(r['time']),
        isPast: (Map<String, dynamic> r) => r['past'] as bool,
        idOf: (Map<String, dynamic> r) => r['id'] as String,
      );
      expect(rows.map((Map<String, dynamic> r) => r['id']),
          <String>['future-soon', 'future-late', 'past-new', 'past-old']);
    });
  });

  group('events lists', () {
    test('history is newest first (3v3 above older giveaway)', () {
      final List<EventModel> all = <EventModel>[
        _event(
          id: 'giveaway',
          start: now.subtract(const Duration(days: 30)),
          status: 'completed',
        ),
        _event(
          id: '3v3',
          start: now.subtract(const Duration(days: 2)),
          status: 'completed',
        ),
      ];
      final List<EventModel> history = filteredEventsFor(
        allEvents: all,
        currentFilter: 'history',
        selectedServerFilter: 'all',
        selectedHistoryType: 'all',
        now: now,
      );
      expect(history.map((EventModel e) => e.id), <String>['3v3', 'giveaway']);
    });

    test('upcoming is soonest first with id tie-break', () {
      final List<EventModel> all = <EventModel>[
        _event(id: 'b', start: now.add(const Duration(days: 2))),
        _event(id: 'a', start: now.add(const Duration(days: 2))),
        _event(id: 'soon', start: now.add(const Duration(hours: 1))),
      ];
      final List<EventModel> upcoming = filteredEventsFor(
        allEvents: all,
        currentFilter: 'all',
        selectedServerFilter: 'all',
        selectedHistoryType: 'all',
        now: now,
      );
      expect(upcoming.map((EventModel e) => e.id),
          <String>['soon', 'a', 'b']);
    });

    test('my signups mixes upcoming first then past newest first', () {
      final List<EventModel> all = <EventModel>[
        _event(
          id: 'past-old',
          start: now.subtract(const Duration(days: 20)),
          myStatus: 'accepted',
        ),
        _event(
          id: 'future-late',
          start: now.add(const Duration(days: 5)),
          myStatus: 'accepted',
        ),
        _event(
          id: 'past-new',
          start: now.subtract(const Duration(days: 1)),
          status: 'completed',
          myStatus: 'accepted',
        ),
        _event(
          id: 'future-soon',
          start: now.add(const Duration(hours: 3)),
          myStatus: 'accepted',
        ),
      ];
      final List<EventModel> mine = filteredEventsFor(
        allEvents: all,
        currentFilter: 'registered',
        selectedServerFilter: 'all',
        selectedHistoryType: 'all',
        now: now,
      );
      expect(mine.map((EventModel e) => e.id), <String>[
        'future-soon',
        'future-late',
        'past-new',
        'past-old',
      ]);
    });

    test('manage events rows mix upcoming first then past newest first', () {
      final List<Map<String, dynamic>> rows = <Map<String, dynamic>>[
        <String, dynamic>{
          'id': 'past-old',
          'status': 'completed',
          'start_time': '2026-10-01T12:00:00Z',
        },
        <String, dynamic>{
          'id': 'future-late',
          'status': 'published',
          'start_time': 1800000000000,
        },
        <String, dynamic>{
          'id': 'past-new',
          'status': 'published',
          'created_at': '2026-12-01T12:00:00Z',
        },
        <String, dynamic>{
          'id': 'future-soon',
          'status': 'upcoming',
          'start_time': '2026-12-19T12:00:00Z',
        },
      ];
      final List<Map<String, dynamic>> sorted =
          EventAdminParsers.sortedEvents(rows, now: now);
      expect(sorted.map((Map<String, dynamic> r) => r['id']),
          <String>['future-soon', 'future-late', 'past-new', 'past-old']);
    });
  });

  group('tournament lists', () {
    test('completed is newest first', () {
      final List<TournamentModel> all = <TournamentModel>[
        _tourney(
          id: 'old',
          start: now.subtract(const Duration(days: 40)),
          status: 'completed',
        ),
        _tourney(
          id: 'new',
          start: now.subtract(const Duration(days: 2)),
          status: 'ended',
        ),
      ];
      final List<TournamentModel> done = filteredTournamentsFor(
        availableTournaments: all,
        directoryFilter: 'completed',
        query: '',
      );
      expect(done.map((TournamentModel t) => t.eventId),
          <String>['new', 'old']);
    });

    test('active-upcoming is soonest first', () {
      final List<TournamentModel> all = <TournamentModel>[
        _tourney(id: 'late', start: now.add(const Duration(days: 9))),
        _tourney(
          id: 'soon',
          start: now.add(const Duration(days: 1)),
          status: 'open',
        ),
      ];
      final List<TournamentModel> active = filteredTournamentsFor(
        availableTournaments: all,
        directoryFilter: 'active',
        query: '',
      );
      expect(active.map((TournamentModel t) => t.eventId),
          <String>['soon', 'late']);
    });

    test('all mixes upcoming first then past newest first', () {
      final List<TournamentModel> all = <TournamentModel>[
        _tourney(
          id: 'past-old',
          start: now.subtract(const Duration(days: 30)),
          status: 'completed',
        ),
        _tourney(id: 'future-late', start: now.add(const Duration(days: 6))),
        _tourney(
          id: 'past-new',
          start: now.subtract(const Duration(days: 1)),
          status: 'archived',
        ),
        _tourney(id: 'future-soon', start: now.add(const Duration(days: 2))),
      ];
      final List<TournamentModel> view = filteredTournamentsFor(
        availableTournaments: all,
        directoryFilter: 'all',
        query: '',
      );
      expect(view.map((TournamentModel t) => t.eventId),
          <String>['future-soon', 'future-late', 'past-new', 'past-old']);
    });
  });
}
