import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/services/user_resolver_service.dart';
import '../../core/theme/app_colors.dart';
import '../../core/utils/formatters.dart';
import '../../models/event_model.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/empty_state.dart';
import '../../widgets/markdown_viewer.dart';
import '../../widgets/media_view.dart';
import '../../widgets/skeleton_loader.dart';
import 'event_editor_dialog.dart';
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
  String _selectedHistoryType =
      'all';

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
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
                content: Text('Failed to delete event: $e'),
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
      selectedHistoryType: _selectedHistoryType,
      now: now,
    );
    final Map<String, String> uniqueServers = uniqueServersFor(_allEvents);

    return RefreshIndicator(
      onRefresh: _fetchEvents,
      child: SingleChildScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 20),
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


                if (_currentFilter == 'history') ...[
                  EventsHistorySubBar(
                    allEvents: _allEvents,
                    now: now,
                    selectedHistoryType: _selectedHistoryType,
                    onTypeSelected: (type) =>
                        setState(() => _selectedHistoryType = type),
                  ),
                  const SizedBox(height: 16),
                ],


                if (displayEvents.isEmpty)
                  EventsEmptyState(currentFilter: _currentFilter)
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
                    onCancelRegistration: _confirmCancelRegistration,
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  void _openEventDetailsModal(EventModel ev) {
    showDialog(
      context: context,
      builder: (ctx) {
        return Dialog(
          backgroundColor: AppColors.darkBackground,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
            side: const BorderSide(color: AppColors.darkBorder),
          ),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 640, maxHeight: 720),
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: [

                  if (ev.bannerUrl != null && ev.bannerUrl!.isNotEmpty) ...[
                    ClipRRect(
                      borderRadius: BorderRadius.circular(10),
                      child: MediaImageView(
                          imageUrl: ev.bannerUrl!, maxHeight: 180),
                    ),
                    const SizedBox(height: 16),
                  ],


                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              ev.title,
                              style: const TextStyle(
                                  fontSize: 20,
                                  fontWeight: FontWeight.w800,
                                  color: AppColors.textPrimaryDark),
                            ),
                            const SizedBox(height: 6),
                            Row(
                              children: [
                                const Text('🏰 ',
                                    style: TextStyle(fontSize: 13)),
                                Text(
                                  ev.guildName,
                                  style: const TextStyle(
                                      fontSize: 13,
                                      color: AppColors.azure,
                                      fontWeight: FontWeight.w600),
                                ),
                                const SizedBox(width: 12),
                                AppBadge(
                                  label: ev.isTournament
                                      ? '⚔️ TOURNAMENT'
                                      : (ev.eventType == 'giveaway'
                                          ? '🎉 GIVEAWAY'
                                          : '📅 EVENT'),
                                  variant: ev.isTournament
                                      ? AppBadgeVariant.crimson
                                      : AppBadgeVariant.gold,
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                      IconButton(
                        icon: const Icon(Icons.close, size: 20),
                        onPressed: () => Navigator.pop(ctx),
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
                  const Divider(height: 1),
                  const SizedBox(height: 16),


                  Row(
                    children: [
                      const Icon(Icons.schedule,
                          size: 16, color: AppColors.gold),
                      const SizedBox(width: 8),
                      Text(
                        ev.startTime != null
                            ? Formatters.formatEventDate(ev.startTime!)
                            : 'Date TBA',
                        style: const TextStyle(
                            fontSize: 13.5, fontWeight: FontWeight.w600),
                      ),
                      const Spacer(),
                      const Icon(Icons.people_outline,
                          size: 16, color: AppColors.cyan),
                      const SizedBox(width: 8),
                      Text(
                        '${ev.participantCount} / ${ev.maxParticipants > 0 ? ev.maxParticipants : "Unlimited"}',
                        style: const TextStyle(
                            fontSize: 13.5, fontWeight: FontWeight.w600),
                      ),
                    ],
                  ),


                  if (ev.recurrenceType != null &&
                      ev.recurrenceType != 'none') ...[
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        const Icon(Icons.sync,
                            size: 16, color: AppColors.azure),
                        const SizedBox(width: 8),
                        Text(
                          'Recurs ${ev.recurrenceType} ${ev.recurrenceWeeks > 0 ? "for ${ev.recurrenceWeeks} weeks" : "(Indefinitely)"}',
                          style: const TextStyle(
                              fontSize: 13,
                              color: AppColors.azure,
                              fontWeight: FontWeight.w500),
                        ),
                      ],
                    ),
                  ],


                  const SizedBox(height: 18),
                  const Text('Event Description & Details',
                      style: TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w700,
                          color: AppColors.goldLight)),
                  const SizedBox(height: 8),
                  Container(
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: AppColors.darkSurface,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: AppColors.darkBorder),
                    ),
                    child: MarkdownViewer(
                      markdown: ev.description.isNotEmpty
                          ? ev.description
                          : 'No additional briefing provided for this event.',
                    ),
                  ),


                  if (ev.eventRoles.isNotEmpty) ...[
                    const SizedBox(height: 18),
                    const Text('Role Allocation',
                        style: TextStyle(
                            fontSize: 14, fontWeight: FontWeight.w700)),
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: ev.eventRoles.map((r) {
                        return Container(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 10, vertical: 5),
                          decoration: BoxDecoration(
                            color: Colors.white.withValues(alpha: 0.05),
                            borderRadius: BorderRadius.circular(6),
                            border: Border.all(
                                color: Colors.white.withValues(alpha: 0.1)),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              buildRoleEmoji(r, size: 14),
                              const SizedBox(width: 6),
                              Text(
                                '${r.name}: ${r.currentSlots}/${r.maxSlots > 0 ? r.maxSlots : "∞"} slots',
                                style: const TextStyle(
                                    fontSize: 12, fontWeight: FontWeight.w600),
                              ),
                            ],
                          ),
                        );
                      }).toList(),
                    ),
                  ],

                  const SizedBox(height: 24),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      AppButton(
                        label: 'View Roster',
                        icon: Icons.format_list_bulleted,
                        variant: AppButtonVariant.secondary,
                        onPressed: () {
                          Navigator.pop(ctx);
                          _openRosterModal(ev);
                        },
                      ),
                      const SizedBox(width: 12),
                      if (!ev.isPaused)
                        AppButton(
                          label: ev.isRegistered
                              ? 'Edit Registration'
                              : 'Register Now',
                          icon: Icons.how_to_reg,
                          variant: AppButtonVariant.primary,
                          onPressed: () {
                            Navigator.pop(ctx);
                            _openRegistrationModal(ev);
                          },
                        ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  void _openRegistrationModal(EventModel ev) {
    String selectedRole = ev.myRole ??
        (ev.eventRoles.isNotEmpty ? ev.eventRoles.first.name : 'DPS');
    String selectedStatus = ev.myStatus ?? 'accepted';
    bool isSubmitting = false;

    showDialog(
      context: context,
      builder: (ctx) {
        return StatefulBuilder(
          builder: (context, setDialogState) {
            return Dialog(
              backgroundColor: AppColors.darkBackground,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(16),
                side: const BorderSide(color: AppColors.darkBorder),
              ),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 540),
                child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Expanded(
                            child: Text(
                              ev.isRegistered
                                  ? 'Edit Registration'
                                  : 'Register for Event',
                              style: const TextStyle(
                                  fontSize: 18, fontWeight: FontWeight.bold),
                            ),
                          ),
                          IconButton(
                            icon: const Icon(Icons.close, size: 20),
                            onPressed: () => Navigator.pop(ctx),
                          ),
                        ],
                      ),
                      Text(
                        ev.title,
                        style: const TextStyle(
                            fontSize: 13,
                            color: AppColors.gold,
                            fontWeight: FontWeight.w600),
                      ),
                      const SizedBox(height: 16),
                      const Divider(),
                      const SizedBox(height: 14),

                      const Text('Choose Your Role',
                          style: TextStyle(
                              fontSize: 13, fontWeight: FontWeight.w700)),
                      const SizedBox(height: 8),


                      if (ev.eventRoles.isNotEmpty)
                        ...ev.eventRoles.map((r) {
                          final bool isSelected = selectedRole == r.name;
                          return Padding(
                            padding: const EdgeInsets.only(bottom: 8),
                            child: InkWell(
                              onTap: () =>
                                  setDialogState(() => selectedRole = r.name),
                              borderRadius: BorderRadius.circular(8),
                              child: Container(
                                padding: const EdgeInsets.symmetric(
                                    horizontal: 14, vertical: 10),
                                decoration: BoxDecoration(
                                  color: isSelected
                                      ? AppColors.gold.withValues(alpha: 0.15)
                                      : AppColors.darkCard,
                                  borderRadius: BorderRadius.circular(8),
                                  border: Border.all(
                                    color: isSelected
                                        ? AppColors.gold
                                        : AppColors.darkBorder,
                                    width: isSelected ? 1.5 : 1,
                                  ),
                                ),
                                child: Row(
                                  children: [
                                    buildRoleEmoji(r, size: 18),
                                    const SizedBox(width: 10),
                                    Expanded(
                                      child: Text(
                                        r.name,
                                        style: TextStyle(
                                          fontWeight: isSelected
                                              ? FontWeight.w700
                                              : FontWeight.w500,
                                          color: isSelected
                                              ? Colors.white
                                              : AppColors.textPrimaryDark,
                                        ),
                                      ),
                                    ),
                                    Text(
                                      '${r.currentSlots}/${r.maxSlots > 0 ? r.maxSlots : "∞"} slots',
                                      style: TextStyle(
                                        fontSize: 12,
                                        color: r.isFull
                                            ? AppColors.crimson
                                            : AppColors.textSecondaryDark,
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          );
                        })
                      else ...[
                        _buildDefaultRoleOption(
                            'Tank',
                            '🛡️ Tank (Defense & Crowd Control)',
                            selectedRole == 'Tank',
                            () => setDialogState(() => selectedRole = 'Tank')),
                        const SizedBox(height: 8),
                        _buildDefaultRoleOption(
                            'Healer',
                            '🌿 Healer (Support & Sustenance)',
                            selectedRole == 'Healer',
                            () =>
                                setDialogState(() => selectedRole = 'Healer')),
                        const SizedBox(height: 8),
                        _buildDefaultRoleOption(
                            'DPS',
                            '⚔️ DPS (Offense & Martial Combos)',
                            selectedRole == 'DPS',
                            () => setDialogState(() => selectedRole = 'DPS')),
                        const SizedBox(height: 8),
                        _buildDefaultRoleOption(
                            'Sub',
                            '🔄 Substitute / Flex Reserve',
                            selectedRole == 'Sub',
                            () => setDialogState(() => selectedRole = 'Sub')),
                      ],

                      const SizedBox(height: 16),
                      const Text('Commitment Status',
                          style: TextStyle(
                              fontSize: 13, fontWeight: FontWeight.w700)),
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          Expanded(
                            child: _buildStatusRadio(
                              label: 'Confirmed',
                              value: 'accepted',
                              selectedValue: selectedStatus,
                              onTap: () => setDialogState(
                                  () => selectedStatus = 'accepted'),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: _buildStatusRadio(
                              label: 'Tentative (Maybe)',
                              value: 'tentative',
                              selectedValue: selectedStatus,
                              onTap: () => setDialogState(
                                  () => selectedStatus = 'tentative'),
                            ),
                          ),
                        ],
                      ),

                      const SizedBox(height: 24),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.end,
                        children: [
                          TextButton(
                            onPressed: () => Navigator.pop(ctx),
                            child: const Text('Cancel'),
                          ),
                          const SizedBox(width: 12),
                          AppButton(
                            label: ev.isRegistered
                                ? 'Save Registration'
                                : 'Confirm Registration',
                            isLoading: isSubmitting,
                            onPressed: () async {
                              setDialogState(() => isSubmitting = true);
                              final ScaffoldMessengerState messenger =
                                  ScaffoldMessenger.of(context);
                              final NavigatorState navigator =
                                  Navigator.of(ctx);

                              try {
                                await ApiClient.instance.post(
                                  ApiEndpoints.eventRegister(ev.id),
                                  body: <String, dynamic>{
                                    'role_selected': selectedRole,
                                    'status': selectedStatus,
                                  },
                                );
                                navigator.pop();
                                messenger.showSnackBar(
                                  SnackBar(
                                      content: Text(
                                          'Successfully registered as $selectedRole!')),
                                );
                                await _fetchEvents();
                              } catch (e) {
                                setDialogState(() => isSubmitting = false);
                                messenger.showSnackBar(
                                  SnackBar(
                                      content: Text('Registration failed: $e')),
                                );
                              }
                            },
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            );
          },
        );
      },
    );
  }

  Widget _buildDefaultRoleOption(
      String role, String label, bool isSelected, VoidCallback onTap) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(8),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(
          color: isSelected
              ? AppColors.gold.withValues(alpha: 0.15)
              : AppColors.darkCard,
          borderRadius: BorderRadius.circular(8),
          border: Border.all(
            color: isSelected ? AppColors.gold : AppColors.darkBorder,
            width: isSelected ? 1.5 : 1,
          ),
        ),
        child: Row(
          children: [
            Icon(
              isSelected ? Icons.radio_button_checked : Icons.radio_button_off,
              color: isSelected ? AppColors.gold : AppColors.textSecondaryDark,
              size: 18,
            ),
            const SizedBox(width: 10),
            Text(
              label,
              style: TextStyle(
                fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
                color: isSelected ? Colors.white : AppColors.textPrimaryDark,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildStatusRadio({
    required String label,
    required String value,
    required String selectedValue,
    required VoidCallback onTap,
  }) {
    final bool isSelected = value == selectedValue;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(8),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
        decoration: BoxDecoration(
          color: isSelected
              ? AppColors.azure.withValues(alpha: 0.15)
              : AppColors.darkCard,
          borderRadius: BorderRadius.circular(8),
          border: Border.all(
            color: isSelected ? AppColors.azure : AppColors.darkBorder,
            width: isSelected ? 1.5 : 1,
          ),
        ),
        child: Row(
          children: [
            Icon(
              isSelected ? Icons.radio_button_checked : Icons.radio_button_off,
              color: isSelected ? AppColors.azure : AppColors.textSecondaryDark,
              size: 16,
            ),
            const SizedBox(width: 8),
            Text(
              label,
              style: TextStyle(
                fontSize: 12.5,
                fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
                color: isSelected ? Colors.white : AppColors.textPrimaryDark,
              ),
            ),
          ],
        ),
      ),
    );
  }

  void _openRosterModal(EventModel ev) {
    showDialog(
      context: context,
      builder: (ctx) {
        return FutureBuilder<dynamic>(
          future: ApiClient.instance.get(ApiEndpoints.eventRoster(ev.id)),
          builder: (context, snapshot) {
            final Map<String, dynamic>? data =
                snapshot.data is Map<String, dynamic>
                    ? snapshot.data as Map<String, dynamic>
                    : null;
            final List<dynamic> participants =
                (data?['participants'] as List<dynamic>?) ??
                    ev.participants
                        .map((p) => {
                              'username': p.username,
                              'role': p.role,
                              'status': 'accepted',
                            })
                        .toList();

            final int accepted =
                participants.where((p) => p['status'] == 'accepted').length;
            final int waitlist =
                participants.where((p) => p['status'] == 'waitlist').length;
            final int tentative =
                participants.where((p) => p['status'] == 'tentative').length;

            return Dialog(
              backgroundColor: AppColors.darkBackground,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(16),
                side: const BorderSide(color: AppColors.darkBorder),
              ),
              child: ConstrainedBox(
                constraints:
                    const BoxConstraints(maxWidth: 640, maxHeight: 650),
                child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Expanded(
                            child: Text(
                              '📋 Event Roster: ${ev.title}',
                              style: const TextStyle(
                                  fontSize: 18, fontWeight: FontWeight.bold),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          IconButton(
                            icon: const Icon(Icons.close, size: 20),
                            onPressed: () => Navigator.pop(ctx),
                          ),
                        ],
                      ),
                      Text(
                        'Server: ${ev.guildName}',
                        style: const TextStyle(
                            fontSize: 13, color: AppColors.textSecondaryDark),
                      ),
                      const SizedBox(height: 16),


                      Row(
                        children: [
                          Expanded(
                            child: EventRosterStatCard(
                              label: 'ACCEPTED',
                              count: accepted,
                              color: AppColors.jade,
                              bg: AppColors.eventAcceptedBg,
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: EventRosterStatCard(
                              label: 'WAITLIST',
                              count: waitlist,
                              color: AppColors.gold,
                              bg: AppColors.eventOngoingBg,
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: EventRosterStatCard(
                              label: 'TENTATIVE',
                              count: tentative,
                              color: AppColors.cyan,
                              bg: AppColors.eventScheduledBg,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 16),
                      const Divider(),
                      const SizedBox(height: 10),


                      Expanded(
                        child: snapshot.connectionState ==
                                ConnectionState.waiting
                            ? const Center(child: CircularProgressIndicator())
                            : participants.isEmpty
                                ? const Center(
                                    child: Text(
                                      'No wanderers registered yet.',
                                      style: TextStyle(
                                          color: AppColors.textMutedDark,
                                          fontStyle: FontStyle.italic),
                                    ),
                                  )
                                : ListView.separated(
                                    itemCount: participants.length,
                                    separatorBuilder: (_, __) =>
                                        const Divider(height: 1),
                                    itemBuilder: (context, idx) {
                                      final dynamic p = participants[idx];
                                      final String rawName =
                                          p['game_username']?.toString() ??
                                              p['username']?.toString() ??
                                              p['user_id']?.toString() ??
                                              'Wanderer';
                                      final String name =
                                          UserResolverService.resolve(rawName,
                                              fallback: 'Wanderer');
                                      final String role =
                                          p['role']?.toString() ??
                                              p['role_selected']?.toString() ??
                                              'DPS';
                                      final String status =
                                          p['status']?.toString() ?? 'accepted';

                                      Color roleColor = AppColors.azure;
                                      if (role.toLowerCase() == 'tank')
                                        roleColor = AppColors.azure;
                                      if (role.toLowerCase() == 'healer')
                                        roleColor = AppColors.jade;
                                      if (role.toLowerCase() == 'dps')
                                        roleColor = AppColors.crimson;
                                      if (role.toLowerCase() == 'sub')
                                        roleColor = AppColors.violet;

                                      return ListTile(
                                        contentPadding:
                                            const EdgeInsets.symmetric(
                                                horizontal: 4, vertical: 2),
                                        leading: CircleAvatar(
                                          radius: 16,
                                          backgroundColor:
                                              roleColor.withValues(alpha: 0.2),
                                          child: Text(
                                            name.isNotEmpty
                                                ? name[0].toUpperCase()
                                                : 'W',
                                            style: TextStyle(
                                                fontWeight: FontWeight.bold,
                                                color: roleColor),
                                          ),
                                        ),
                                        title: Text(
                                          name,
                                          style: const TextStyle(
                                              fontWeight: FontWeight.w600,
                                              fontSize: 13.5),
                                        ),
                                        subtitle: Text(
                                          status.toUpperCase(),
                                          style: TextStyle(
                                            fontSize: 11,
                                            fontWeight: FontWeight.w700,
                                            color: status == 'accepted'
                                                ? AppColors.jade
                                                : (status == 'waitlist'
                                                    ? AppColors.gold
                                                    : AppColors.cyan),
                                          ),
                                        ),
                                        trailing: Container(
                                          padding: const EdgeInsets.symmetric(
                                              horizontal: 8, vertical: 3),
                                          decoration: BoxDecoration(
                                            color: roleColor.withValues(
                                                alpha: 0.15),
                                            borderRadius:
                                                BorderRadius.circular(6),
                                            border: Border.all(
                                                color: roleColor.withValues(
                                                    alpha: 0.3)),
                                          ),
                                          child: Text(
                                            role.toUpperCase(),
                                            style: TextStyle(
                                                fontSize: 11,
                                                fontWeight: FontWeight.w700,
                                                color: roleColor),
                                          ),
                                        ),
                                      );
                                    },
                                  ),
                      ),
                      const SizedBox(height: 12),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.end,
                        children: [
                          AppButton(
                            label: 'Close',
                            variant: AppButtonVariant.secondary,
                            onPressed: () => Navigator.pop(ctx),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            );
          },
        );
      },
    );
  }

  Future<void> _confirmCancelRegistration(EventModel ev) async {
    final bool? confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppColors.darkBackground,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: const BorderSide(color: AppColors.darkBorder),
        ),
        title: const Text('Cancel Registration?'),
        content: Text(
            'Are you sure you want to withdraw your signup for "${ev.title}"?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Keep Registration'),
          ),
          AppButton(
            label: 'Cancel Signup',
            variant: AppButtonVariant.danger,
            onPressed: () => Navigator.pop(ctx, true),
          ),
        ],
      ),
    );

    if (confirmed == true && mounted) {
      final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
      try {
        await ApiClient.instance.post(ApiEndpoints.eventCancel(ev.id));
        messenger.showSnackBar(
            const SnackBar(content: Text('Registration cancelled.')));
        await _fetchEvents();
      } catch (e) {
        messenger.showSnackBar(
            SnackBar(content: Text('Failed to cancel registration: $e')));
      }
    }
  }
}
