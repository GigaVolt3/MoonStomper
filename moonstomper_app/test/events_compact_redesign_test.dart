import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/events/event_editor_dialog.dart';
import 'package:moonstomper_app/features/events/events_section_tabs.dart';
import 'package:moonstomper_app/features/events/events_widgets.dart';
import 'package:moonstomper_app/features/tournaments/organizer_tools_sheet.dart';
import 'package:moonstomper_app/models/event_model.dart';
import 'package:moonstomper_app/models/tournament_model.dart';

EventModel _event(String id, {DateTime? start, String type = 'standard'}) {
  return EventModel(
    id: id,
    guildId: 'g1',
    guildName: 'Guild One',
    title: 'Event $id',
    startTime: start ?? DateTime.now().add(const Duration(days: 1)),
    eventType: type,
  );
}

Widget _wrap(Widget child) {
  return MaterialApp(
    theme: AppTheme.darkTheme,
    home: Scaffold(body: child),
  );
}

void main() {
  group('Compact events redesign', () {
    testWidgets('editor title and title hint follow type', (tester) async {
      await tester.pumpWidget(_wrap(EventEditorDialog(
        key: const ValueKey<String>('tournament'),
        initialType: 'tournament',
      )));
      expect(find.text('Create tournament'), findsOneWidget);
      expect(find.text('Weekly 3v3 Cup'), findsOneWidget);

      await tester.pumpWidget(_wrap(EventEditorDialog(
        key: const ValueKey<String>('giveaway'),
        initialType: 'giveaway',
      )));
      expect(find.text('Create giveaway'), findsOneWidget);
      expect(find.text('Weekend Gold Giveaway'), findsOneWidget);

      await tester.pumpWidget(_wrap(EventEditorDialog(
        key: const ValueKey<String>('standard'),
      )));
      expect(find.text('Create event'), findsOneWidget);
    });

    testWidgets('edit mode uses Edit <type> title', (tester) async {
      await tester.pumpWidget(_wrap(EventEditorDialog(
        editEvent: _event('t1', type: 'tournament'),
      )));
      expect(find.text('Edit tournament'), findsOneWidget);
    });

    testWidgets('edit mode prefills current event values and end time',
        (tester) async {
      final EventModel ev = EventModel(
        id: 'e1',
        guildId: 'g1',
        title: 'Raid Night',
        description: 'Bring snacks',
        startTime: DateTime(2026, 12, 25, 20, 0),
        endTime: DateTime(2026, 12, 25, 22, 30),
        eventType: 'tournament',
        tournamentFormat: '3v3',
        maxLives: 2,
        reward: 'Gold Crown',
        recurrenceType: 'weekly',
        eventRoles: const <EventRoleModel>[
          EventRoleModel(
            id: 'r1',
            name: 'DPS',
            emoji: '⚔️',
            maxSlots: 5,
            guildRoleId: 'discord-role-1',
          ),
        ],
      );
      await tester.pumpWidget(_wrap(EventEditorDialog(editEvent: ev)));
      await tester.pump();
      expect(find.text('Raid Night'), findsOneWidget);
      expect(find.text('Bring snacks'), findsOneWidget);
      expect(find.text('2026-12-25'), findsNWidgets(2));
      expect(find.text('20:00'), findsOneWidget);
      expect(find.text('22:30'), findsOneWidget);
      expect(find.text('Gold Crown'), findsOneWidget);
      expect(find.textContaining('2 Lives'), findsOneWidget);
    });

    testWidgets('organizer tools sheet offers Edit event', (tester) async {
      String? action;
      await tester.pumpWidget(_wrap(
        SingleChildScrollView(
          child: OrganizerToolsSheet(
            tourney: const TournamentModel(
              eventId: 't1',
              guildId: 'g1',
              title: 'Cup',
            ),
            onAction: (String value) => action = value,
          ),
        ),
      ));
      await tester.tap(find.text('Edit event'));
      expect(action, 'edit');
    });

    test('EventModel parses editable schedule and settings fields', () {
      final EventModel ev = EventModel.fromJson(<String, dynamic>{
        'id': 'e1',
        'guild_id': 'g1',
        'title': 'Night Raid',
        'start_time': '2026-12-25T20:00:00.000Z',
        'end_time': '2026-12-25T22:30:00.000Z',
        'max_lives': 2,
        'placement_mode': 'none',
        'channel_id': 'chan-1',
        'auto_role_id': 'role-1',
        'allow_waitlist': 0,
        'require_approval': 1,
        'ping_everyone': 1,
        'event_roles': <dynamic>[
          <String, dynamic>{
            'id': 'er1',
            'name': 'DPS',
            'emoji': '⚔️',
            'max_slots': 4,
            'guild_role_id': 'discord-role-1',
          },
        ],
      });
      expect(ev.endTime, isNotNull);
      expect(ev.maxLives, 2);
      expect(ev.placementMode, 'none');
      expect(ev.channelId, 'chan-1');
      expect(ev.autoRoleId, 'role-1');
      expect(ev.allowWaitlist, isFalse);
      expect(ev.requireApproval, isTrue);
      expect(ev.pingEveryone, isTrue);
      expect(ev.eventRoles.single.guildRoleId, 'discord-role-1');
    });

    testWidgets('toolbar shows + Create event with zero events',
        (tester) async {
      await tester.pumpWidget(_wrap(
        SingleChildScrollView(
          child: EventsPageHeader(
            allEvents: const <EventModel>[],
            uniqueServers: const <String, String>{},
            upcomingCount: 0,
            registeredCount: 0,
            historyCount: 0,
            currentFilter: 'all',
            selectedServerFilter: 'all',
            canManageAnyEvent: true,
            onFilterSelected: (_) {},
            onServerFilterChanged: (_) {},
            onCreate: () {},
            onRefresh: () {},
            selectedEventType: 'all',
            onTypeSelected: (_) {},
          ),
        ),
      ));
      expect(find.text('+ Create event'), findsOneWidget);
      expect(find.text('All (0)'), findsOneWidget);
      expect(find.textContaining('Upcoming'), findsOneWidget);
    });

    testWidgets('toolbar hides + Create event for non-managers',
        (tester) async {
      await tester.pumpWidget(_wrap(
        SingleChildScrollView(
          child: EventsPageHeader(
            allEvents: const <EventModel>[],
            uniqueServers: const <String, String>{},
            upcomingCount: 0,
            registeredCount: 0,
            historyCount: 0,
            currentFilter: 'all',
            selectedServerFilter: 'all',
            canManageAnyEvent: false,
            onFilterSelected: (_) {},
            onServerFilterChanged: (_) {},
            onCreate: () {},
            onRefresh: () {},
            selectedEventType: 'all',
            onTypeSelected: (_) {},
          ),
        ),
      ));
      expect(find.text('+ Create event'), findsNothing);
    });

    testWidgets('section tabs list Events, Tournaments and Guild Rewards',
        (tester) async {
      await tester.pumpWidget(_wrap(
        const EventsSectionTabs(activeSegment: 'events'),
      ));
      expect(find.text('Events'), findsOneWidget);
      expect(find.text('Tournaments'), findsOneWidget);
      expect(find.text('Guild Rewards'), findsOneWidget);
    });

    testWidgets('event grid switches 1 / 2 / 3 columns at 700 and 1200',
        (tester) async {
      tester.view.physicalSize = const Size(1400, 2000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final List<EventModel> events = <EventModel>[
        _event('a'),
        _event('b'),
        _event('c'),
      ];

      Widget grid(double width) {
        return _wrap(
          SingleChildScrollView(
            child: SizedBox(
              width: width,
              child: EventsGrid(
                events: events,
                isHistory: false,
                canManageFor: (_) => false,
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
      }

      await tester.pumpWidget(grid(600));
      List<EventCard> cards =
          tester.widgetList<EventCard>(find.byType(EventCard)).toList();
      expect(cards, hasLength(3));
      Offset p0 = tester.getTopLeft(find.byType(EventCard).at(0));
      Offset p1 = tester.getTopLeft(find.byType(EventCard).at(1));
      expect(p1.dy, greaterThan(p0.dy));
      expect(p1.dx, equals(p0.dx));

      await tester.pumpWidget(grid(700));
      p0 = tester.getTopLeft(find.byType(EventCard).at(0));
      p1 = tester.getTopLeft(find.byType(EventCard).at(1));
      Offset p2 = tester.getTopLeft(find.byType(EventCard).at(2));
      expect(p1.dy, equals(p0.dy));
      expect(p1.dx, greaterThan(p0.dx));
      expect(p2.dy, greaterThan(p0.dy));

      await tester.pumpWidget(grid(1200));
      p0 = tester.getTopLeft(find.byType(EventCard).at(0));
      p1 = tester.getTopLeft(find.byType(EventCard).at(1));
      p2 = tester.getTopLeft(find.byType(EventCard).at(2));
      expect(p1.dy, equals(p0.dy));
      expect(p2.dy, equals(p0.dy));
      expect(p2.dx, greaterThan(p1.dx));
    });
  });
}
