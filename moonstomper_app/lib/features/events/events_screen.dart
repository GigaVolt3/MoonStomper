import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/event_model.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_button.dart';
import '../../widgets/empty_state.dart';
import '../../widgets/skeleton_loader.dart';
import 'event_editor_dialog.dart';
import 'events_dialogs.dart';
import 'events_logic.dart';
import 'events_widgets.dart';

class EventsScreen extends StatefulWidget {
  const EventsScreen({super.key});

  @override
  State<EventsScreen> createState() => _EventsScreenState();
}

class _EventsScreenState extends State<EventsScreen> {
  List<EventModel> _allEvents = <EventModel>[];
  bool _isLoading = true;
  String? _errorMessage;


  String _currentFilter =
      'all';
  String _selectedServerFilter = 'all';
  String _selectedEventType = 'all';
  String _segment = 'events';

  @override
  void initState() {
    super.initState();
    _fetchEvents();
  }

  Future<void> _fetchEvents() async {
    setState(() {
      _isLoading = true;
      _errorMessage = null;
    });

    try {
      final dynamic res = await ApiClient.instance.get(ApiEndpoints.userEvents);
      if (res is List<dynamic> && mounted) {
        setState(() {
          _allEvents = res
              .map((e) => EventModel.fromJson(e as Map<String, dynamic>))
              .toList();
          _isLoading = false;
        });
      } else {
        if (mounted) {
          setState(() {
            _allEvents = <EventModel>[];
            _isLoading = false;
          });
        }
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _errorMessage = e.toString();
          _isLoading = false;
        });
      }
    }
  }

  Future<void> _openEventEditorModal({EventModel? editEvent}) async {
    final bool? changed = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => EventEditorDialog(editEvent: editEvent),
    );
    if (changed == true) {
      _fetchEvents();
    }
  }

  Future<void> _confirmDeleteEvent(EventModel ev) async {
    final bool? confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppColors.darkCard,
        title: const Text('Cancel or Delete Event?'),
        content: Text(
            'Are you sure you want to cancel "${ev.title}"? This will archive the event from active signups.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Keep Event'),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
                backgroundColor: AppColors.crimson,
                foregroundColor: Colors.white),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Cancel Event'),
          ),
        ],
      ),
    );

    if (confirm == true) {
      try {
        await ApiClient.instance
            .delete('/api/guild/${ev.guildId}/events/${ev.id}');
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
                content: Text('Event cancelled and archived.'),
                backgroundColor: AppColors.jade),
          );
        }
        _fetchEvents();
      } catch (e) {
                debugPrint(e.toString());
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
                content: Text('Failed to delete event. Try again.'),
                backgroundColor: AppColors.crimson),
          );
        }
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_isLoading) {
      return const Center(
        child: Padding(
          padding: EdgeInsets.all(32.0),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              SkeletonLoader(width: double.infinity, height: 32),
              SizedBox(height: 16),
              SkeletonLoader(width: double.infinity, height: 80),
              SizedBox(height: 16),
              SkeletonLoader(width: double.infinity, height: 80),
            ],
          ),
        ),
      );
    }

    if (_errorMessage != null && _allEvents.isEmpty) {
      return Center(
        child: EmptyState(
          icon: Icons.error_outline,
          title: 'Unable to Load Events',
          message: _errorMessage!,
          actionLabel: 'Retry',
          onAction: _fetchEvents,
        ),
      );
    }

    final DateTime now = DateTime.now();
    final int upcomingCount =
        _allEvents.where((e) => isUpcomingEvent(e, now)).length;
    final int registeredCount = _allEvents.where((e) => e.isRegistered).length;
    final int historyCount = _allEvents.where((e) {
      final bool isPast = e.startTime != null && e.startTime!.isBefore(now);
      return (isPast && e.status != 'paused') ||
          e.status == 'completed' ||
          e.status == 'cancelled';
    }).length;

    final List<EventModel> displayEvents = filteredEventsFor(
      allEvents: _allEvents,
      currentFilter: _currentFilter,
      selectedServerFilter: _selectedServerFilter,
      selectedHistoryType: _selectedEventType,
      selectedEventType: _selectedEventType,
      now: now,
    );
    final Map<String, String> uniqueServers = uniqueServersFor(_allEvents);

    return RefreshIndicator(
      onRefresh: _fetchEvents,
      child: SingleChildScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: AppSpacing.h24v20,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 1180),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [

                EventsPageHeader(
                  allEvents: _allEvents,
                  uniqueServers: uniqueServers,
                  upcomingCount: upcomingCount,
                  registeredCount: registeredCount,
                  historyCount: historyCount,
                  currentFilter: _currentFilter,
                  selectedServerFilter: _selectedServerFilter,
                  canManageAnyEvent:
                      canManageAnyEvent(AuthController.instance.user),
                  onFilterSelected: (id) =>
                      setState(() => _currentFilter = id),
                  onServerFilterChanged: (val) =>
                      setState(() => _selectedServerFilter = val),
                  onCreate: () => _openEventEditorModal(),
                  onRefresh: _fetchEvents,
                ),
                const SizedBox(height: 16),

                SegmentedButton<String>(
                  segments: const <ButtonSegment<String>>[
                    ButtonSegment<String>(
                        value: 'events', label: Text('Events')),
                    ButtonSegment<String>(
                        value: 'tournaments', label: Text('Tournaments')),
                  ],
                  selected: <String>{_segment},
                  onSelectionChanged: (Set<String> selection) =>
                      setState(() => _segment = selection.first),
                ),
                const SizedBox(height: 16),

                if (_segment == 'tournaments') ...[
                  Container(
                    padding: AppSpacing.all24,
                    decoration: BoxDecoration(
                      color: AppColors.darkCard,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: AppColors.darkBorder),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text('Tournaments',
                            style: TextStyle(
                                fontSize: 17, fontWeight: FontWeight.w700)),
                        const SizedBox(height: 8),
                        const Text(
                          'The tournament directory, bracket and standings live in the tournament area.',
                          style: TextStyle(
                              fontSize: 13.5,
                              color: AppColors.textSecondaryDark),
                        ),
                        const SizedBox(height: 16),
                        AppButton(
                          label: 'Open tournaments',
                          variant: AppButtonVariant.secondary,
                          onPressed: () => GoRouter.maybeOf(context)
                              ?.push('/events/tournaments'),
                        ),
                      ],
                    ),
                  ),
                ] else ...[
                  EventsTypeBar(
                    allEvents: _allEvents,
                    selectedEventType: _selectedEventType,
                    onTypeSelected: (type) =>
                        setState(() => _selectedEventType = type),
                  ),
                  const SizedBox(height: 16),
                  if (displayEvents.isEmpty)
                    EventsEmptyState(
                      currentFilter: _currentFilter,
                      onSeeTournaments: () =>
                          setState(() => _segment = 'tournaments'),
                    )
                  else
                    EventsGrid(
                      events: displayEvents,
                      isHistory: _currentFilter == 'history',
                      canManageFor: (ev) =>
                          canManageEvent(AuthController.instance.user, ev),
                      onOpenDetails: _openEventDetailsModal,
                      onEdit: (ev) =>
                          _openEventEditorModal(editEvent: ev),
                      onDelete: _confirmDeleteEvent,
                      onRegister: _openRegistrationModal,
                      onRoster: _openRosterModal,
                      onCancelRegistration: _cancelRegistrationWithUndo,
                    ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }

  void _openEventDetailsModal(EventModel ev) => showEventDetailsDialog(
        context,
        ev,
        onViewRoster: () => _openRosterModal(ev),
        onRegister: () => _openRegistrationModal(ev),
      );

  void _openRegistrationModal(EventModel ev) => showEventRegistrationDialog(
        context,
        ev,
        onRegistered: _fetchEvents,
        onCancelRegistration: _cancelRegistrationWithUndo,
      );

  void _openRosterModal(EventModel ev) => showEventRosterDialog(context, ev);

  Future<void> _cancelRegistrationWithUndo(EventModel ev) async {
    if (!mounted) return;
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    try {
      await ApiClient.instance.post(ApiEndpoints.eventCancel(ev.id));
      messenger.showSnackBar(
        SnackBar(
          content: Text('Registration cancelled for "${ev.title}".'),
          action: SnackBarAction(
            label: 'Undo',
            onPressed: () => _restoreRegistration(ev),
          ),
        ),
      );
      await _fetchEvents();
    } catch (e) {
      debugPrint(e.toString());
      if (mounted) {
        messenger.showSnackBar(
          const SnackBar(
              content: Text('Failed to cancel registration. Try again.')),
        );
      }
    }
  }

  Future<void> _restoreRegistration(EventModel ev) async {
    try {
      await ApiClient.instance.post(
        ApiEndpoints.eventRegister(ev.id),
        body: registrationBodyFor(
          status: restoreStatusFor(ev.myStatus),
          roleSelected: ev.myRole,
          formResponses: ev.myResponses,
          note: ev.myNote,
        ),
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Registration restored.')),
        );
      }
    } catch (e) {
      debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
              content: Text('Failed to restore registration. Try again.')),
        );
      }
    }
    await _fetchEvents();
  }
}
