import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/events/event_editor_dialog.dart';
import 'package:moonstomper_app/features/events/events_section_tabs.dart';
import 'package:moonstomper_app/features/events/events_widgets.dart';
import 'package:moonstomper_app/models/event_model.dart';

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

    testWidgets('toolbar shows + Create event with zero events', (tester) async {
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

    testWidgets('toolbar hides + Create event for non-managers', (tester) async {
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
