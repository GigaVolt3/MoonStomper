import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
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

  bool _isUpcomingEvent(EventModel e, DateTime now) {
    if (e.status == 'completed' ||
        e.status == 'cancelled' ||
        e.status == 'deleted') return false;
    final bool isPast = e.startTime != null && e.startTime!.isBefore(now);
    if (!isPast || e.status == 'paused') return true;
    return false;
  }

  List<EventModel> _getFilteredEvents() {
    final DateTime now = DateTime.now();
    List<EventModel> filtered = List<EventModel>.from(_allEvents);


    if (_selectedServerFilter != 'all') {
      filtered =
          filtered.where((e) => e.guildId == _selectedServerFilter).toList();
    }


    if (_currentFilter == 'history') {
      filtered = filtered.where((e) {
        final bool isPast = e.startTime != null && e.startTime!.isBefore(now);
        final bool isHistorical = (isPast && e.status != 'paused') ||
            e.status == 'completed' ||
            e.status == 'cancelled' ||
            e.status == 'deleted';
        if (!isHistorical) return false;
        if (_selectedHistoryType != 'all') {
          return e.eventType == _selectedHistoryType;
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
    } else if (_currentFilter == 'registered') {
      filtered = filtered.where((e) => e.isRegistered).toList();
      filtered.sort((a, b) {
        final DateTime tA =
            a.startTime ?? DateTime.fromMillisecondsSinceEpoch(0);
        final DateTime tB =
            b.startTime ?? DateTime.fromMillisecondsSinceEpoch(0);
        return tA.compareTo(tB);
      });
    } else {

      filtered = filtered.where((e) => _isUpcomingEvent(e, now)).toList();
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

  Map<String, String> _getUniqueServers() {
    final Map<String, String> servers = <String, String>{};
    for (final EventModel e in _allEvents) {
      if (e.guildId.isNotEmpty && !servers.containsKey(e.guildId)) {
        servers[e.guildId] = e.guildName.isNotEmpty
            ? e.guildName
            : 'Server #${e.guildId.length > 4 ? e.guildId.substring(e.guildId.length - 4) : e.guildId}';
      }
    }
    return servers;
  }

  bool get _canManageAnyEvent {
    final user = AuthController.instance.user;
    if (user == null) return false;
    return user.isAdmin || user.isOwner || user.managedGuilds.isNotEmpty;
  }

  bool _canManageEvent(EventModel ev) {
    final user = AuthController.instance.user;
    if (user == null) return false;
    if (user.isOwner) return true;
    if (user.userId == ev.hostUserId) return true;
    if (user.isAdmin || user.managedGuilds.contains(ev.guildId)) return true;
    return false;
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
        _allEvents.where((e) => _isUpcomingEvent(e, now)).length;
    final int registeredCount = _allEvents.where((e) => e.isRegistered).length;
    final int historyCount = _allEvents.where((e) {
      final bool isPast = e.startTime != null && e.startTime!.isBefore(now);
      return (isPast && e.status != 'paused') ||
          e.status == 'completed' ||
          e.status == 'cancelled';
    }).length;

    final List<EventModel> displayEvents = _getFilteredEvents();
    final Map<String, String> uniqueServers = _getUniqueServers();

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

                _buildPageHeader(uniqueServers, upcomingCount, registeredCount,
                    historyCount),
                const SizedBox(height: 16),


                if (_currentFilter == 'history') ...[
                  _buildHistorySubBar(now),
                  const SizedBox(height: 16),
                ],


                if (displayEvents.isEmpty)
                  _buildEmptyState()
                else
                  _buildEventsGrid(displayEvents),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildPageHeader(
    Map<String, String> uniqueServers,
    int upcomingCount,
    int registeredCount,
    int historyCount,
  ) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Text(
                        '📅 Community Events & Signups',
                        style: TextStyle(
                          fontSize: 22,
                          fontWeight: FontWeight.w800,
                          letterSpacing: -0.2,
                          color: AppColors.textPrimaryDark,
                        ),
                      ),
                      const SizedBox(width: 12),
                      Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 8, vertical: 3),
                        decoration: BoxDecoration(
                          color: AppColors.gold.withValues(alpha: 0.15),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                              color: AppColors.gold.withValues(alpha: 0.3)),
                        ),
                        child: Text(
                          '${_allEvents.length} TOTAL',
                          style: const TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w800,
                            color: AppColors.gold,
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    'Browse upcoming server events, register with your preferred role, and manage your signups.',
                    style: TextStyle(
                        fontSize: 13.5, color: AppColors.textSecondaryDark),
                  ),
                ],
              ),
            ),
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (_canManageAnyEvent)
                  FilledButton.icon(
                    icon: const Icon(Icons.add, size: 16),
                    label: const Text('Create Event',
                        style: TextStyle(
                            fontWeight: FontWeight.bold, fontSize: 13)),
                    style: FilledButton.styleFrom(
                      backgroundColor: AppColors.gold,
                      foregroundColor: Colors.black,
                      padding: const EdgeInsets.symmetric(
                          horizontal: 14, vertical: 10),
                      shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(8)),
                    ),
                    onPressed: () => _openEventEditorModal(),
                  ),
                const SizedBox(width: 8),
                IconButton(
                  icon: const Icon(Icons.refresh,
                      color: AppColors.textSecondaryDark),
                  tooltip: 'Refresh Events',
                  onPressed: _fetchEvents,
                ),
              ],
            ),
          ],
        ),
        const SizedBox(height: 16),


        Wrap(
          spacing: 10,
          runSpacing: 10,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [

            if (uniqueServers.length > 1) ...[
              Container(
                height: 38,
                padding: const EdgeInsets.symmetric(horizontal: 12),
                decoration: BoxDecoration(
                  color: AppColors.darkCard,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: AppColors.darkBorder),
                ),
                child: DropdownButtonHideUnderline(
                  child: DropdownButton<String>(
                    value: _selectedServerFilter,
                    dropdownColor: AppColors.darkCard,
                    icon: const Icon(Icons.arrow_drop_down,
                        color: AppColors.textSecondaryDark, size: 20),
                    style: const TextStyle(
                        fontSize: 13,
                        color: AppColors.textPrimaryDark,
                        fontWeight: FontWeight.w600),
                    items: [
                      DropdownMenuItem(
                        value: 'all',
                        child: Text('🏰 All Servers (${_allEvents.length})'),
                      ),
                      ...uniqueServers.entries.map((entry) {
                        final int count = _allEvents
                            .where((e) => e.guildId == entry.key)
                            .length;
                        return DropdownMenuItem(
                          value: entry.key,
                          child: Text('🏰 ${entry.value} ($count)'),
                        );
                      }),
                    ],
                    onChanged: (val) {
                      if (val != null)
                        setState(() => _selectedServerFilter = val);
                    },
                  ),
                ),
              ),
            ],


            _buildFilterButton(
              id: 'all',
              label: 'Upcoming Events ($upcomingCount)',
              isActive: _currentFilter == 'all',
            ),
            _buildFilterButton(
              id: 'registered',
              label: 'My Signups ($registeredCount)',
              isActive: _currentFilter == 'registered',
            ),
            _buildFilterButton(
              id: 'history',
              label: '📜 Event History ($historyCount)',
              isActive: _currentFilter == 'history',
            ),
          ],
        ),
      ],
    );
  }

  Widget _buildFilterButton({
    required String id,
    required String label,
    required bool isActive,
  }) {
    return InkWell(
      onTap: () => setState(() => _currentFilter = id),
      borderRadius: BorderRadius.circular(8),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 180),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
        decoration: BoxDecoration(
          color: isActive ? AppColors.gold : AppColors.darkCard,
          borderRadius: BorderRadius.circular(8),
          border: Border.all(
            color: isActive ? AppColors.gold : AppColors.darkBorder,
          ),
          boxShadow: isActive
              ? [
                  BoxShadow(
                    color: AppColors.gold.withValues(alpha: 0.25),
                    blurRadius: 8,
                    offset: const Offset(0, 2),
                  ),
                ]
              : null,
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 13,
            fontWeight: FontWeight.w700,
            color: isActive ? Colors.black : AppColors.textPrimaryDark,
          ),
        ),
      ),
    );
  }

  Widget _buildHistorySubBar(DateTime now) {
    final List<EventModel> hist = _allEvents.where((e) {
      final bool isPast = e.startTime != null && e.startTime!.isBefore(now);
      return (isPast && e.status != 'paused') ||
          e.status == 'completed' ||
          e.status == 'cancelled';
    }).toList();

    final int standardCount =
        hist.where((e) => e.eventType == 'standard').length;
    final int giveawayCount =
        hist.where((e) => e.eventType == 'giveaway').length;
    final int tourneyCount =
        hist.where((e) => e.eventType == 'tournament').length;

    return Container(
      padding: const EdgeInsets.all(6),
      decoration: BoxDecoration(
        color: AppColors.darkCard.withValues(alpha: 0.6),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppColors.darkBorder.withValues(alpha: 0.6)),
      ),
      child: Wrap(
        spacing: 8,
        runSpacing: 6,
        children: [
          _buildSubFilterChip('all', 'All History (${hist.length})'),
          _buildSubFilterChip('standard', '📅 Standard ($standardCount)'),
          _buildSubFilterChip('giveaway', '🎉 Giveaway ($giveawayCount)'),
          _buildSubFilterChip('tournament', '⚔️ Tournament ($tourneyCount)'),
        ],
      ),
    );
  }

  Widget _buildSubFilterChip(String type, String label) {
    final bool isSelected = _selectedHistoryType == type;
    return InkWell(
      onTap: () => setState(() => _selectedHistoryType = type),
      borderRadius: BorderRadius.circular(6),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        decoration: BoxDecoration(
          color: isSelected
              ? AppColors.gold.withValues(alpha: 0.2)
              : Colors.transparent,
          borderRadius: BorderRadius.circular(6),
          border: Border.all(
            color: isSelected ? AppColors.gold : Colors.transparent,
          ),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 12,
            fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
            color: isSelected ? AppColors.gold : AppColors.textSecondaryDark,
          ),
        ),
      ),
    );
  }

  Widget _buildEmptyState() {
    final String emptyTitle;
    final String emptyDesc;

    if (_currentFilter == 'history') {
      emptyTitle = 'No Past Event History';
      emptyDesc = 'No past community event records match the active filters.';
    } else if (_currentFilter == 'registered') {
      emptyTitle = 'No Active Event Signups';
      emptyDesc =
          'You have not registered for any upcoming events yet. Browse the Upcoming Events tab to join!';
    } else {
      emptyTitle = 'No Upcoming Events';
      emptyDesc =
          'There are currently no active community events scheduled for this server.';
    }

    return Container(
      padding: const EdgeInsets.all(48),
      alignment: Alignment.center,
      child: EmptyState(
        icon: Icons.event_available,
        title: emptyTitle,
        message: emptyDesc,
      ),
    );
  }

  Widget _buildEventsGrid(List<EventModel> events) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final double width = constraints.maxWidth;
        final int crossAxisCount = width > 840 ? 2 : 1;

        if (crossAxisCount == 1) {
          return Column(
            children: events
                .map((ev) => Padding(
                      padding: const EdgeInsets.only(bottom: 16),
                      child: _buildEventCard(ev),
                    ))
                .toList(),
          );
        }


        final List<Widget> leftCol = <Widget>[];
        final List<Widget> rightCol = <Widget>[];

        for (int i = 0; i < events.length; i++) {
          if (i % 2 == 0) {
            leftCol.add(Padding(
                padding: const EdgeInsets.only(bottom: 16),
                child: _buildEventCard(events[i])));
          } else {
            rightCol.add(Padding(
                padding: const EdgeInsets.only(bottom: 16),
                child: _buildEventCard(events[i])));
          }
        }

        return Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(child: Column(children: leftCol)),
            const SizedBox(width: 16),
            Expanded(child: Column(children: rightCol)),
          ],
        );
      },
    );
  }

  Widget _buildEventCard(EventModel ev) {
    final bool isPaused = ev.isPaused;
    final bool isAccepted = ev.isAccepted;
    final bool isHistory = _currentFilter == 'history';


    Color cardBg = AppColors.darkCard;
    Color cardBorder = AppColors.darkBorder;

    if (isPaused) {
      cardBg = AppColors.eventPausedBg;
      cardBorder = AppColors.crimson.withValues(alpha: 0.5);
    } else if (isAccepted) {
      cardBg = AppColors.eventAcceptedBg;
      cardBorder = AppColors.jade.withValues(alpha: 0.5);
    } else if (isHistory && !ev.isRegistered) {
      cardBg = AppColors.eventHistoryBg;
      cardBorder = AppColors.gold.withValues(alpha: 0.4);
    }


    Widget statusBadge;
    if (isPaused) {
      statusBadge = const AppBadge(
          label: '⏸️ SUSPENDED / PAUSED', variant: AppBadgeVariant.crimson);
    } else if (isAccepted) {
      if (ev.approvalStatus == 'pending') {
        statusBadge = const AppBadge(
            label: '⏳ PENDING APPROVAL', variant: AppBadgeVariant.gold);
      } else {
        final String roleLabel = ev.myRole != null ? ': ${ev.myRole}' : '';
        statusBadge = AppBadge(
            label: '✅ SIGNED UP$roleLabel', variant: AppBadgeVariant.jade);
      }
    } else if (isHistory) {
      statusBadge = const AppBadge(
          label: '⚠️ MISSED EVENT', variant: AppBadgeVariant.gold);
    } else if (ev.myStatus == 'waitlist') {
      statusBadge =
          const AppBadge(label: '⏳ ON WAITLIST', variant: AppBadgeVariant.gold);
    } else if (ev.myStatus == 'tentative') {
      statusBadge = const AppBadge(
          label: '❓ TENTATIVE (MAYBE)', variant: AppBadgeVariant.cyan);
    } else {
      statusBadge = const AppBadge(
          label: 'NOT REGISTERED', variant: AppBadgeVariant.muted);
    }

    final String capacityStr = ev.maxParticipants > 0
        ? '${ev.participantCount}/${ev.maxParticipants}'
        : '${ev.participantCount} (Unlimited)';

    return Container(
      decoration: BoxDecoration(
        color: cardBg,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: cardBorder, width: 1.2),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.35),
            blurRadius: 12,
            offset: const Offset(0, 4),
          ),
        ],
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [

          InkWell(
            onTap: () => _openEventDetailsModal(ev),
            child: Container(
              height: 120,
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  colors: [
                    ev.isTournament
                        ? AppColors.tournamentAccent
                        : AppColors.eventNeutralBg,
                    ev.isTournament
                        ? AppColors.tournamentAccentDeep
                        : AppColors.eventNeutralDeep,
                  ],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
                image: ev.bannerUrl != null && ev.bannerUrl!.isNotEmpty
                    ? DecorationImage(
                        image: NetworkImage(ev.bannerUrl!),
                        fit: BoxFit.cover,
                      )
                    : null,
              ),
              child: Stack(
                children: [
                  Positioned(
                    top: 10,
                    left: 10,
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 8, vertical: 4),
                      decoration: BoxDecoration(
                        color: Colors.black.withValues(alpha: 0.65),
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(
                            color: Colors.white.withValues(alpha: 0.15)),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            ev.isTournament
                                ? '⚔️ TOURNAMENT'
                                : (ev.eventType == 'giveaway'
                                    ? '🎉 GIVEAWAY'
                                    : '📅 EVENT'),
                            style: TextStyle(
                              fontSize: 10.5,
                              fontWeight: FontWeight.w800,
                              letterSpacing: 0.5,
                              color: ev.isTournament
                                  ? AppColors.coral
                                  : AppColors.gold,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),


          Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [

                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: Colors.white.withValues(alpha: 0.08),
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Text('🏰 ', style: TextStyle(fontSize: 12)),
                          ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 160),
                            child: Text(
                              ev.guildName,
                              style: const TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w600,
                                  color: AppColors.textPrimaryDark),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ],
                      ),
                    ),
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (_canManageEvent(ev)) ...[
                          IconButton(
                            icon: const Icon(Icons.edit_note,
                                size: 18, color: AppColors.gold),
                            tooltip: 'Edit Event',
                            padding: EdgeInsets.zero,
                            constraints: const BoxConstraints(
                                minWidth: 28, minHeight: 28),
                            onPressed: () =>
                                _openEventEditorModal(editEvent: ev),
                          ),
                          IconButton(
                            icon: const Icon(Icons.delete_outline,
                                size: 18, color: AppColors.crimson),
                            tooltip: 'Cancel / Delete Event',
                            padding: EdgeInsets.zero,
                            constraints: const BoxConstraints(
                                minWidth: 28, minHeight: 28),
                            onPressed: () => _confirmDeleteEvent(ev),
                          ),
                          const SizedBox(width: 4),
                        ],
                        statusBadge,
                      ],
                    ),
                  ],
                ),
                const SizedBox(height: 10),


                InkWell(
                  onTap: () => _openEventDetailsModal(ev),
                  borderRadius: BorderRadius.circular(4),
                  child: Text(
                    ev.title,
                    style: const TextStyle(
                      fontSize: 17,
                      fontWeight: FontWeight.w700,
                      letterSpacing: -0.2,
                      color: AppColors.textPrimaryDark,
                    ),
                  ),
                ),
                const SizedBox(height: 6),


                if (ev.recurrenceType != null &&
                    ev.recurrenceType != 'none') ...[
                  Row(
                    children: [
                      const Icon(Icons.sync, size: 14, color: AppColors.azure),
                      const SizedBox(width: 4),
                      Text(
                        'Repeats ${ev.recurrenceType} ${ev.recurrenceWeeks > 0 ? "for ${ev.recurrenceWeeks} weeks" : "(Indefinitely)"}',
                        style: const TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: AppColors.azure),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                ],


                Row(
                  children: [
                    const Icon(Icons.schedule,
                        size: 14, color: AppColors.textSecondaryDark),
                    const SizedBox(width: 5),
                    Text(
                      ev.startTime != null
                          ? Formatters.formatEventDate(ev.startTime!)
                          : 'TBD',
                      style: const TextStyle(
                          fontSize: 12.5,
                          color: AppColors.textSecondaryDark,
                          fontWeight: FontWeight.w500),
                    ),
                    const Spacer(),
                    const Icon(Icons.people_outline,
                        size: 14, color: AppColors.textSecondaryDark),
                    const SizedBox(width: 5),
                    Text(
                      capacityStr,
                      style: const TextStyle(
                          fontSize: 12.5,
                          color: AppColors.textSecondaryDark,
                          fontWeight: FontWeight.w500),
                    ),
                    if (ev.isFull) ...[
                      const SizedBox(width: 4),
                      const Text('(FULL)',
                          style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w800,
                              color: AppColors.crimson)),
                    ],
                  ],
                ),


                if (ev.description.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  InkWell(
                    onTap: () => _openEventDetailsModal(ev),
                    child: Text(
                      ev.description,
                      style: const TextStyle(
                          fontSize: 13,
                          color: AppColors.textSecondaryDark,
                          height: 1.4),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ],


                if (ev.eventRoles.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: ev.eventRoles.map((r) {
                      final bool isMyRole = ev.myRole == r.name;
                      return Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 8, vertical: 4),
                        decoration: BoxDecoration(
                          color: isMyRole
                              ? AppColors.gold.withValues(alpha: 0.18)
                              : Colors.white.withValues(alpha: 0.05),
                          borderRadius: BorderRadius.circular(6),
                          border: Border.all(
                            color: isMyRole
                                ? AppColors.gold
                                : Colors.white.withValues(alpha: 0.1),
                          ),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            _buildRoleEmoji(r, size: 14),
                            const SizedBox(width: 5),
                            Flexible(
                              child: Text(
                                r.name,
                                style: TextStyle(
                                  fontSize: 11.5,
                                  fontWeight: isMyRole
                                      ? FontWeight.w700
                                      : FontWeight.w600,
                                  color: isMyRole
                                      ? AppColors.gold
                                      : AppColors.textPrimaryDark,
                                ),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                            const SizedBox(width: 4),
                            Text(
                              '(${r.currentSlots}/${r.maxSlots > 0 ? r.maxSlots : "∞"})',
                              style: TextStyle(
                                fontSize: 10.5,
                                fontWeight: FontWeight.w500,
                                color: r.isFull
                                    ? AppColors.crimson
                                    : (isMyRole
                                        ? AppColors.goldLight
                                        : AppColors.textSecondaryDark),
                              ),
                            ),
                          ],
                        ),
                      );
                    }).toList(),
                  ),
                ],

                const SizedBox(height: 16),
                const Divider(height: 1),
                const SizedBox(height: 12),


                Row(
                  children: [

                    Expanded(
                      flex: 2,
                      child: isPaused
                          ? const AppButton(
                              label: 'Signups On Hold',
                              variant: AppButtonVariant.secondary,
                            )
                          : AppButton(
                              label: ev.isRegistered
                                  ? 'Edit Signup'
                                  : 'Register Now',
                              icon: ev.isRegistered
                                  ? Icons.edit
                                  : Icons.how_to_reg,
                              variant: AppButtonVariant.primary,
                              onPressed: () => _openRegistrationModal(ev),
                            ),
                    ),
                    const SizedBox(width: 8),


                    if (ev.isTournament) ...[
                      AppButton(
                        label: 'Bracket',
                        icon: Icons.emoji_events,
                        variant: AppButtonVariant.danger,
                        onPressed: () {
                          context.go('/tournaments?eventId=${ev.id}');
                        },
                      ),
                      const SizedBox(width: 8),
                    ],


                    AppButton(
                      label: 'Roster',
                      icon: Icons.format_list_bulleted,
                      variant: AppButtonVariant.secondary,
                      onPressed: () => _openRosterModal(ev),
                    ),


                    if (ev.isRegistered) ...[
                      const SizedBox(width: 8),
                      IconButton(
                        icon: const Icon(Icons.exit_to_app,
                            color: AppColors.crimson, size: 20),
                        tooltip: 'Cancel Registration',
                        style: IconButton.styleFrom(
                          backgroundColor:
                              AppColors.crimson.withValues(alpha: 0.15),
                          shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(8)),
                        ),
                        onPressed: () => _confirmCancelRegistration(ev),
                      ),
                    ],
                  ],
                ),
              ],
            ),
          ),
        ],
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
                              _buildRoleEmoji(r, size: 14),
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
                                    _buildRoleEmoji(r, size: 18),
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

  Widget _buildRoleEmoji(EventRoleModel r, {double size = 15}) {
    final String? imgUrl = r.resolvedEmojiImageUrl;
    if (imgUrl != null && imgUrl.isNotEmpty) {
      return ClipRRect(
        borderRadius: BorderRadius.circular(3),
        child: Image.network(
          imgUrl,
          width: size,
          height: size,
          fit: BoxFit.cover,
          errorBuilder: (context, error, stackTrace) => Text(
            '🎭',
            style: TextStyle(fontSize: size),
          ),
        ),
      );
    }
    return Text(
      (r.emoji != null && r.emoji!.isNotEmpty) ? r.emoji! : '🎭',
      style: TextStyle(fontSize: size),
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
                            child: _buildRosterStatCard(
                              label: 'ACCEPTED',
                              count: accepted,
                              color: AppColors.jade,
                              bg: AppColors.eventAcceptedBg,
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: _buildRosterStatCard(
                              label: 'WAITLIST',
                              count: waitlist,
                              color: AppColors.gold,
                              bg: AppColors.eventOngoingBg,
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: _buildRosterStatCard(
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

  Widget _buildRosterStatCard({
    required String label,
    required int count,
    required Color color,
    required Color bg,
  }) {
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 12),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: color.withValues(alpha: 0.4)),
      ),
      child: Column(
        children: [
          Text(
            '$count',
            style: TextStyle(
                fontSize: 22, fontWeight: FontWeight.w800, color: color),
          ),
          const SizedBox(height: 2),
          Text(
            label,
            style: TextStyle(
                fontSize: 10,
                fontWeight: FontWeight.w700,
                letterSpacing: 0.8,
                color: color),
          ),
        ],
      ),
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
