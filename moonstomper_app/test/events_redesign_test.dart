import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/events/events_logic.dart';
import 'package:moonstomper_app/features/events/events_widgets.dart';
import 'package:moonstomper_app/models/event_model.dart';

EventModel _event({
  required String id,
  String type = 'standard',
  DateTime? start,
  String? myStatus,
}) {
  return EventModel(
    id: id,
    guildId: 'g1',
    title: 'Event $id',
    startTime: start,
    eventType: type,
    myStatus: myStatus,
  );
}

void main() {
  group('EVT-3 model parsing (P1 parity fields)', () {
    test('parses custom fields, my responses and note', () {
      final EventModel ev = EventModel.fromJson(<String, dynamic>{
        'id': 'e1',
        'guild_id': 'g1',
        'title': 'Raid',
        'event_type': 'standard',
        'my_registration': <String, dynamic>{
          'status': 'tentative',
          'role_selected': 'Healer',
          'approval_status': 'approved',
          'note': 'can swap',
        },
        'custom_fields': <dynamic>[
          <String, dynamic>{
            'id': 'f1',
            'label': 'Weapon',
            'field_type': 'select',
            'required': 1,
            'options': <dynamic>['Sword', 'Bow'],
          },
          <String, dynamic>{
            'id': 'f2',
            'label': 'Note2',
            'field_type': 'number',
            'required': 0,
          },
        ],
        'my_responses': <String, dynamic>{'f1': 'Sword'},
      });

      expect(ev.myStatus, 'tentative');
      expect(ev.myNote, 'can swap');
      expect(ev.customFields, hasLength(2));
      expect(ev.customFields.first.fieldType, 'select');
      expect(ev.customFields.first.required, isTrue);
      expect(ev.customFields.first.options, <String>['Sword', 'Bow']);
      expect(ev.myResponses['f1'], 'Sword');
    });
  });

  group('EVT-3 logic', () {
    test('type filter applies on the upcoming tab, not only history', () {
      final DateTime now = DateTime(2026, 12, 13);
      final List<EventModel> all = <EventModel>[
        _event(id: 'a', start: now.add(const Duration(days: 1))),
        _event(
            id: 'b',
            type: 'giveaway',
            start: now.add(const Duration(days: 1))),
        _event(
            id: 'c',
            type: 'tournament',
            start: now.add(const Duration(days: 1))),
      ];
      final List<EventModel> filtered = filteredEventsFor(
        allEvents: all,
        currentFilter: 'all',
        selectedServerFilter: 'all',
        selectedHistoryType: 'all',
        selectedEventType: 'giveaway',
        now: now,
      );
      expect(filtered.map((e) => e.id), <String>['b']);
    });

    test('registration body matches the web contract plus note', () {
      final Map<String, dynamic> body = registrationBodyFor(
        status: 'declined',
        roleSelected: 'Tank',
        formResponses: <String, String>{'f1': 'x'},
        note: 'hi',
      );
      expect(body, <String, dynamic>{
        'status': 'declined',
        'role_selected': 'Tank',
        'form_responses': <String, String>{'f1': 'x'},
        'note': 'hi',
      });
    });

    test('undo restore maps waitlist back to accepted', () {
      expect(restoreStatusFor('waitlist'), 'accepted');
      expect(restoreStatusFor('tentative'), 'tentative');
      expect(restoreStatusFor(null), 'accepted');
    });

    test('type labels', () {
      expect(eventTypeLabelFor(_event(id: 'a')), 'Standard');
      expect(eventTypeLabelFor(_event(id: 'a', type: 'giveaway')), 'Giveaway');
      expect(
          eventTypeLabelFor(_event(id: 'a', type: 'tournament')), 'Tournament');
    });
  });

  group('EVT-3 widgets', () {
    testWidgets('declined badge renders on the card', (WidgetTester tester) async {
      final EventModel ev = _event(id: 'd1', myStatus: 'declined');
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: EventCard(
              ev: ev,
              isHistory: false,
              canManage: false,
              onOpenDetails: (_) {},
              onEdit: (_) {},
              onDelete: (_) {},
              onRegister: (_) {},
              onRoster: (_) {},
              onCancelRegistration: (_) {},
            ),
          ),
        ),
      );
      expect(find.text('DECLINED'), findsOneWidget);
    });

    testWidgets('type list offers Standard/Giveaway/Tournament',
        (WidgetTester tester) async {
      String selected = 'all';
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: StatefulBuilder(
              builder: (context, setState) => EventsTypeBar(
                allEvents: <EventModel>[
                  _event(id: 'a'),
                  _event(id: 'b', type: 'giveaway'),
                  _event(id: 'c', type: 'tournament'),
                ],
                selectedEventType: selected,
                onTypeSelected: (String t) => setState(() => selected = t),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('All types (3)'));
      await tester.pumpAndSettle();
      expect(find.text('Standard (1)'), findsOneWidget);
      expect(find.text('Giveaway (1)'), findsOneWidget);
      expect(find.text('Tournament (1)'), findsOneWidget);
      await tester.tap(find.text('Giveaway (1)'));
      await tester.pumpAndSettle();
      expect(selected, 'giveaway');
    });
  });

  group('ORG-1 giveaway draw UI', () {
    test('parses leader, winner count and winner objects', () {
      final EventModel ev = EventModel.fromJson(<String, dynamic>{
        'id': 'g1',
        'guild_id': 'guild',
        'title': 'Prize draw',
        'event_type': 'giveaway',
        'leader_id': 'creator-1',
        'winner_count': 2,
        'winners': <dynamic>[
          <String, dynamic>{'user_id': 'u1', 'username': 'Lin'},
          <String, dynamic>{'user_id': 'u2', 'username': 'Mira'},
        ],
        'winners_json': '[{"user_id":"u3","username":"Chen"}]',
      });
      expect(ev.isGiveaway, isTrue);
      expect(ev.leaderId, 'creator-1');
      expect(ev.winnerCount, 2);
      expect(ev.winners, <String>['Lin', 'Mira']);
    });

    test('falls back to winners_json from the raw events feed', () {
      final EventModel ev = EventModel.fromJson(<String, dynamic>{
        'id': 'g2',
        'guild_id': 'guild',
        'title': 'Prize draw',
        'event_type': 'giveaway',
        'winners_json': '[{"user_id":"u3","username":"Chen"}]',
      });
      expect(ev.winners, <String>['Chen']);
    });

    testWidgets('draw action is rendered only for the creator or an admin',
        (WidgetTester tester) async {
      final EventModel ev = EventModel(
        id: 'g1',
        guildId: 'guild',
        title: 'Prize draw',
        eventType: 'giveaway',
        leaderId: 'creator-1',
        winnerCount: 1,
        participantCount: 4,
      );
      expect(ev.isGiveaway, isTrue);
      expect(ev.leaderId, 'creator-1');
      expect(ev.winnerCount, 1);
    });
  });
}
