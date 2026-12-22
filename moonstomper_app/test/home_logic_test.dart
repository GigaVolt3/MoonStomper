import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/home/home_logic.dart';
import 'package:moonstomper_app/models/event_model.dart';
import 'package:moonstomper_app/models/tournament_model.dart';

EventModel _event({
  String id = 'e1',
  DateTime? start,
  String status = 'upcoming',
  String? myStatus,
  String eventType = 'standard',
}) {
  return EventModel(
    id: id,
    guildId: 'g1',
    title: 'Event $id',
    startTime: start,
    status: status,
    myStatus: myStatus,
    myRole: myStatus == null ? null : 'Healer',
    eventType: eventType,
  );
}

TournamentModel _tournament({
  String id = 't1',
  String status = 'upcoming',
  DateTime? start,
}) {
  return TournamentModel(
    eventId: id,
    title: 'Tournament $id',
    status: status,
    startTime: start,
  );
}

void main() {
  final DateTime now = DateTime.utc(2026, 12, 13, 12);

  group('HOME-F next signup', () {
    test('picks the earliest upcoming registration', () {
      final EventModel? picked = pickNextSignup(
        <EventModel>[
          _event(
            id: 'late',
            start: now.add(const Duration(days: 2)),
            myStatus: 'accepted',
          ),
          _event(
            id: 'soon',
            start: now.add(const Duration(hours: 2)),
            myStatus: 'waitlist',
          ),
        ],
        now: now,
      );
      expect(picked?.id, 'soon');
    });

    test('ignores unregistered, declined and dead events', () {
      final List<EventModel> events = <EventModel>[
        _event(start: now.add(const Duration(days: 1))),
        _event(
          id: 'declined',
          start: now.add(const Duration(days: 1)),
          myStatus: 'declined',
        ),
        _event(
          id: 'cancelled',
          status: 'cancelled',
          start: now.add(const Duration(days: 1)),
          myStatus: 'accepted',
        ),
        _event(
          id: 'done',
          status: 'completed',
          start: now.add(const Duration(days: 1)),
          myStatus: 'accepted',
        ),
      ];
      expect(pickNextSignup(events, now: now), isNull);
    });

    test('keeps tonight\'s event during the check-in grace window', () {
      final EventModel? picked = pickNextSignup(
        <EventModel>[
          _event(
            start: now.subtract(const Duration(hours: 2)),
            myStatus: 'accepted',
          ),
        ],
        now: now,
      );
      expect(picked?.id, 'e1');
    });
  });

  group('HOME-F events carousel', () {
    test('orders signed-up events first, then upcoming, soonest first', () {
      final List<EventModel> picked = pickHomeEvents(
        <EventModel>[
          _event(
            id: 'open-late',
            start: now.add(const Duration(days: 4)),
          ),
          _event(
            id: 'mine-late',
            start: now.add(const Duration(days: 3)),
            myStatus: 'accepted',
          ),
          _event(
            id: 'open-soon',
            start: now.add(const Duration(hours: 3)),
          ),
          _event(
            id: 'mine-soon',
            start: now.add(const Duration(hours: 2)),
            myStatus: 'waitlist',
          ),
        ],
        now: now,
      );
      expect(
        picked.map((EventModel ev) => ev.id).toList(),
        <String>['mine-soon', 'mine-late', 'open-soon', 'open-late'],
      );
    });

    test('keeps tournaments out of the events card (they have their own card)', () {
      final List<EventModel> picked = pickHomeEvents(
        <EventModel>[
          _event(
            id: 'tourny',
            start: now.add(const Duration(hours: 1)),
            myStatus: 'accepted',
            eventType: 'tournament',
          ),
          _event(id: 'raid', start: now.add(const Duration(hours: 2))),
        ],
        now: now,
      );
      expect(picked.map((EventModel ev) => ev.id).toList(), <String>['raid']);
      expect(
        pickNextSignup(
          <EventModel>[
            _event(
              id: 'tourny',
              start: now.add(const Duration(hours: 1)),
              myStatus: 'accepted',
              eventType: 'tournament',
            ),
          ],
          now: now,
        ),
        isNull,
      );
    });

    test('skips dead events but keeps not-yet-joined ones', () {
      final List<EventModel> picked = pickHomeEvents(
        <EventModel>[
          _event(
            id: 'done',
            status: 'completed',
            start: now.add(const Duration(days: 1)),
            myStatus: 'accepted',
          ),
          _event(id: 'open', start: now.add(const Duration(days: 2))),
        ],
        now: now,
      );
      expect(picked.map((EventModel ev) => ev.id).toList(), <String>['open']);
    });
  });

  group('HOME-F tournament card', () {
    test('prefers in-progress over open and ignores completed', () {
      final TournamentModel? picked = pickLiveTournament(<TournamentModel>[
        _tournament(id: 'open', status: 'open'),
        _tournament(id: 'live', status: 'in_progress'),
        _tournament(id: 'done', status: 'completed'),
      ]);
      expect(picked?.eventId, 'live');
      expect(
        pickLiveTournament(<TournamentModel>[
          _tournament(status: 'completed'),
        ]),
        isNull,
      );
    });
  });

  group('HOME-F rewards progress', () {
    test('only an approved guild without an upload is due', () {
      expect(rewardsProgress(approved: true).due, isTrue);
      expect(rewardsProgress(approved: true, uploaded: true).due, isFalse);
      expect(rewardsProgress(approved: false).due, isFalse);
    });

    test('counts the four steps and reports completion', () {
      final RewardsProgress partial = rewardsProgress(
        nameDone: true,
        approved: true,
      );
      expect(partial.done, 2);
      expect(partial.total, 4);
      expect(partial.complete, isFalse);
      expect(
        rewardsProgress(
          nameDone: true,
          approved: true,
          uploaded: true,
          claimed: true,
        ).complete,
        isTrue,
      );
    });
  });

  group('HOME-F new member state', () {
    test('only a plain member with no guild and no signup is new', () {
      expect(
        isNewMember(
          role: 'user',
          hasApprovedGuild: false,
          events: <EventModel>[],
        ),
        isTrue,
      );
      expect(
        isNewMember(
          role: 'user',
          hasApprovedGuild: true,
          events: <EventModel>[],
        ),
        isFalse,
      );
      expect(
        isNewMember(
          role: 'user',
          hasApprovedGuild: false,
          events: <EventModel>[_event(myStatus: 'accepted')],
        ),
        isFalse,
      );
      expect(
        isNewMember(
          role: 'server_admin',
          hasApprovedGuild: false,
          events: <EventModel>[],
        ),
        isFalse,
      );
    });
  });

  test('new guides are newest first, without drafts', () {
    final List<String> titles = newestGuides(<Map<String, dynamic>>[
      <String, dynamic>{'title': 'Old', 'updated_at': 1782662349211},
      <String, dynamic>{'title': 'No date'},
      <String, dynamic>{'title': 'New', 'updated_at': 1783334936191},
      <String, dynamic>{
        'title': 'Draft',
        'status': 'draft',
        'updated_at': 1789334936191,
      },
    ]).map((p) => p.title).toList();
    expect(titles, <String>['New', 'Old', 'No date']);
    expect(newestGuides(<String, dynamic>{}), isEmpty);
  });
}
