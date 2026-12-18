import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../models/event_model.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/empty_state.dart';
import '../../core/theme/app_typography.dart';

Widget buildRoleEmoji(EventRoleModel r, {double size = 15}) {
  final String? imgUrl = r.resolvedEmojiImageUrl;
  if (imgUrl != null && imgUrl.isNotEmpty) {
    return ClipRRect(
      borderRadius: BorderRadius.circular(3),
      child: Image.network(
        imgUrl,
        width: size,
        height: size,
        fit: BoxFit.cover,
        errorBuilder: (context, error, stackTrace) => Icon(
          Icons.star,
          size: size,
        ),
      ),
    );
  }
  return Text(
    (r.emoji != null && r.emoji!.isNotEmpty) ? r.emoji! : '',
    style: TextStyle(fontSize: size),
  );
}

class EventsPageHeader extends StatelessWidget {
  const EventsPageHeader({
    super.key,
    required this.allEvents,
    required this.uniqueServers,
    required this.upcomingCount,
    required this.registeredCount,
    required this.historyCount,
    required this.currentFilter,
    required this.selectedServerFilter,
    required this.canManageAnyEvent,
    required this.onFilterSelected,
    required this.onServerFilterChanged,
    required this.onCreate,
    required this.onRefresh,
    required this.selectedEventType,
    required this.onTypeSelected,
    this.createLabel = '+ Create event',
  });

  final List<EventModel> allEvents;
  final Map<String, String> uniqueServers;
  final int upcomingCount;
  final int registeredCount;
  final int historyCount;
  final String currentFilter;
  final String selectedServerFilter;
  final bool canManageAnyEvent;
  final ValueChanged<String> onFilterSelected;
  final ValueChanged<String> onServerFilterChanged;
  final VoidCallback onCreate;
  final VoidCallback onRefresh;
  final String selectedEventType;
  final ValueChanged<String> onTypeSelected;
  final String createLabel;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        LayoutBuilder(
          builder: (BuildContext context, BoxConstraints constraints) {
            final bool narrow = constraints.maxWidth < 600;
            final double serverWidth =
                constraints.maxWidth < 300 ? constraints.maxWidth : 300;
            final Widget serverSelect = SizedBox(
              width: serverWidth,
              child: _buildServerDropdown(),
            );
            final Widget? createButton = canManageAnyEvent
                ? FilledButton(
                    style: FilledButton.styleFrom(
                      backgroundColor: AppColors.gold,
                      foregroundColor: AppColors.onAccent,
                      padding: AppSpacing.h14v8,
                      minimumSize: const Size(0, 36),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(8),
                      ),
                    ),
                    onPressed: onCreate,
                    child: Text(
                      createLabel,
                      style: const TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  )
                : null;
            final Widget refreshButton = IconButton(
              icon: const Icon(Icons.refresh,
                  size: 18, color: AppColors.textSecondaryDark),
              tooltip: 'Refresh Events',
              visualDensity: VisualDensity.compact,
              onPressed: onRefresh,
            );

            if (narrow) {
              return Wrap(
                spacing: 8,
                runSpacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: <Widget>[
                  serverSelect,
                  if (createButton != null) createButton,
                  refreshButton,
                ],
              );
            }
            return Row(
              children: <Widget>[
                Expanded(
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: serverSelect,
                  ),
                ),
                if (createButton != null) createButton,
                const SizedBox(width: 4),
                refreshButton,
              ],
            );
          },
        ),
        const SizedBox(height: 10),
        Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 12,
          runSpacing: 8,
          children: <Widget>[
            Wrap(
              spacing: 2,
              runSpacing: 4,
              children: <Widget>[
                _filterTab(
                  label: 'Upcoming ($upcomingCount)',
                  isActive: currentFilter == 'all',
                  onTap: () => onFilterSelected('all'),
                ),
                _filterTab(
                  label: 'My signups ($registeredCount)',
                  isActive: currentFilter == 'registered',
                  onTap: () => onFilterSelected('registered'),
                ),
                _filterTab(
                  label: 'History ($historyCount)',
                  isActive: currentFilter == 'history',
                  onTap: () => onFilterSelected('history'),
                ),
              ],
            ),
            EventsTypeBar(
              allEvents: allEvents,
              selectedEventType: selectedEventType,
              onTypeSelected: onTypeSelected,
            ),
          ],
        ),
      ],
    );
  }

  Widget _filterTab({
    required String label,
    required bool isActive,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(6),
      child: Container(
        padding: AppSpacing.h10v8,
        decoration: BoxDecoration(
          border: Border(
            bottom: BorderSide(
              color: isActive ? AppColors.gold : Colors.transparent,
              width: 2,
            ),
          ),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 13,
            fontWeight: isActive ? FontWeight.w700 : FontWeight.w500,
            color: isActive ? AppColors.gold : AppColors.textSecondaryDark,
          ),
        ),
      ),
    );
  }

  Widget _buildServerDropdown() {
    final String dropdownValue =
        selectedServerFilter != 'all' &&
                uniqueServers.containsKey(selectedServerFilter)
            ? selectedServerFilter
            : 'all';
    return Container(
      height: 36,
      padding: AppSpacing.h12,
      decoration: BoxDecoration(
        color: AppColors.darkCard,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppColors.darkBorder),
      ),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<String>(
          value: dropdownValue,
          isExpanded: true,
          dropdownColor: AppColors.darkCard,
          icon: const Icon(Icons.arrow_drop_down,
              color: AppColors.textSecondaryDark, size: 20),
          style: const TextStyle(
            fontSize: 13,
            color: AppColors.textPrimaryDark,
            fontWeight: FontWeight.w600,
          ),
          items: <DropdownMenuItem<String>>[
            DropdownMenuItem<String>(
              value: 'all',
              child: Text('All servers (${allEvents.length})'),
            ),
            ...uniqueServers.entries.map((entry) {
              final int count = allEvents
                  .where((e) => e.guildId == entry.key)
                  .length;
              return DropdownMenuItem<String>(
                value: entry.key,
                child: Text('${entry.value} ($count)'),
              );
            }),
          ],
          onChanged: uniqueServers.length > 1
              ? (val) {
                  if (val != null) onServerFilterChanged(val);
                }
              : null,
        ),
      ),
    );
  }
}

class EventsFilterButton extends StatelessWidget {
  const EventsFilterButton({
    super.key,
    required this.label,
    required this.isActive,
    required this.onTap,
  });

  final String label;
  final bool isActive;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(999),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 180),
        constraints: const BoxConstraints(minHeight: 32),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(
          color: isActive ? AppColors.gold : AppColors.panelInk,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(
            color: isActive ? AppColors.gold : AppColors.darkBorder,
          ),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 12,
            fontWeight: isActive ? FontWeight.w700 : FontWeight.w600,
            color: isActive ? AppColors.onAccent : AppColors.textSecondaryDark,
          ),
        ),
      ),
    );
  }
}

class EventsHistorySubBar extends StatelessWidget {
  const EventsHistorySubBar({
    super.key,
    required this.allEvents,
    required this.now,
    required this.selectedHistoryType,
    required this.onTypeSelected,
  });

  final List<EventModel> allEvents;
  final DateTime now;
  final String selectedHistoryType;
  final ValueChanged<String> onTypeSelected;

  @override
  Widget build(BuildContext context) {
    final List<EventModel> hist = allEvents.where((e) {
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
      padding: AppSpacing.all6,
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
          _buildSubFilterChip('standard', 'Standard ($standardCount)'),
          _buildSubFilterChip('giveaway', 'Giveaway ($giveawayCount)'),
          _buildSubFilterChip('tournament', 'Tournament ($tourneyCount)'),
        ],
      ),
    );
  }

  Widget _buildSubFilterChip(String type, String label) {
    final bool isSelected = selectedHistoryType == type;
    return InkWell(
      onTap: () => onTypeSelected(type),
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
}

class EventsTypeBar extends StatelessWidget {
  const EventsTypeBar({
    super.key,
    required this.allEvents,
    required this.selectedEventType,
    required this.onTypeSelected,
  });

  final List<EventModel> allEvents;
  final String selectedEventType;
  final ValueChanged<String> onTypeSelected;

  int _countFor(String type) => type == 'all'
      ? allEvents.length
      : allEvents.where((e) => e.eventType.toLowerCase() == type).length;

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: 8,
      runSpacing: 6,
      children: [
        EventsFilterButton(
          label: 'All (${_countFor('all')})',
          isActive: selectedEventType == 'all',
          onTap: () => onTypeSelected('all'),
        ),
        EventsFilterButton(
          label: 'Standard (${_countFor('standard')})',
          isActive: selectedEventType == 'standard',
          onTap: () => onTypeSelected('standard'),
        ),
        EventsFilterButton(
          label: 'Giveaway (${_countFor('giveaway')})',
          isActive: selectedEventType == 'giveaway',
          onTap: () => onTypeSelected('giveaway'),
        ),
        EventsFilterButton(
          label: 'Tournament (${_countFor('tournament')})',
          isActive: selectedEventType == 'tournament',
          onTap: () => onTypeSelected('tournament'),
        ),
      ],
    );
  }
}

class EventsEmptyState extends StatelessWidget {
  const EventsEmptyState({
    super.key,
    required this.currentFilter,
    this.onSeeTournaments,
  });

  final String currentFilter;
  final VoidCallback? onSeeTournaments;

  @override
  Widget build(BuildContext context) {
    final String emptyTitle;
    final String emptyDesc;

    if (currentFilter == 'history') {
      emptyTitle = 'No Past Event History';
      emptyDesc = 'No past community event records match the active filters.';
    } else if (currentFilter == 'registered') {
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
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          EmptyState(
            icon: Icons.event_available,
            title: emptyTitle,
            message: emptyDesc,
          ),
          if (currentFilter == 'all' && onSeeTournaments != null) ...[
            const SizedBox(height: 12),
            TextButton(
              onPressed: onSeeTournaments,
              child: const Text('See tournaments'),
            ),
          ],
        ],
      ),
    );
  }
}

class EventRosterStatCard extends StatelessWidget {
  const EventRosterStatCard({
    super.key,
    required this.label,
    required this.count,
    required this.color,
    required this.bg,
  });

  final String label;
  final int count;
  final Color color;
  final Color bg;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: AppSpacing.v12,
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
}

class EventsGrid extends StatelessWidget {
  const EventsGrid({
    super.key,
    required this.events,
    required this.isHistory,
    required this.canManageFor,
    required this.onOpenDetails,
    required this.onEdit,
    required this.onDelete,
    required this.onRegister,
    required this.onRoster,
    required this.onCancelRegistration,
  });

  final List<EventModel> events;
  final bool isHistory;
  final bool Function(EventModel) canManageFor;
  final ValueChanged<EventModel> onOpenDetails;
  final ValueChanged<EventModel> onEdit;
  final ValueChanged<EventModel> onDelete;
  final ValueChanged<EventModel> onRegister;
  final ValueChanged<EventModel> onRoster;
  final ValueChanged<EventModel> onCancelRegistration;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final double width = constraints.maxWidth;
        final int crossAxisCount = width >= 1200
            ? 3
            : (width >= 700 ? 2 : 1);
        const double spacing = 12;
        final double itemWidth = crossAxisCount == 1
            ? width
            : (width - spacing * (crossAxisCount - 1)) / crossAxisCount;

        return Wrap(
          spacing: spacing,
          runSpacing: spacing,
          children: events
              .map((ev) => SizedBox(
                    width: itemWidth,
                    child: _card(ev),
                  ))
              .toList(),
        );
      },
    );
  }

  Widget _card(EventModel ev) {
    return EventCard(
      ev: ev,
      isHistory: isHistory,
      canManage: canManageFor(ev),
      onOpenDetails: onOpenDetails,
      onEdit: onEdit,
      onDelete: onDelete,
      onRegister: onRegister,
      onRoster: onRoster,
      onCancelRegistration: onCancelRegistration,
    );
  }
}

class EventCard extends StatelessWidget {
  const EventCard({
    super.key,
    required this.ev,
    required this.isHistory,
    required this.canManage,
    required this.onOpenDetails,
    required this.onEdit,
    required this.onDelete,
    required this.onRegister,
    required this.onRoster,
    required this.onCancelRegistration,
  });

  final EventModel ev;
  final bool isHistory;
  final bool canManage;
  final ValueChanged<EventModel> onOpenDetails;
  final ValueChanged<EventModel> onEdit;
  final ValueChanged<EventModel> onDelete;
  final ValueChanged<EventModel> onRegister;
  final ValueChanged<EventModel> onRoster;
  final ValueChanged<EventModel> onCancelRegistration;

  @override
  Widget build(BuildContext context) {
    final bool isPaused = ev.isPaused;
    final bool isAccepted = ev.isAccepted;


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
          label: 'PAUSED', variant: AppBadgeVariant.crimson);
    } else if (isAccepted) {
      if (ev.approvalStatus == 'pending') {
        statusBadge = const AppBadge(
            label: 'PENDING APPROVAL', variant: AppBadgeVariant.gold);
      } else {
        final String roleLabel = ev.myRole != null ? ': ${ev.myRole}' : '';
        statusBadge = AppBadge(
            label: 'SIGNED UP$roleLabel', variant: AppBadgeVariant.jade);
      }
    } else if (ev.myStatus == 'waitlist') {
      statusBadge =
          const AppBadge(label: 'WAITLIST', variant: AppBadgeVariant.gold);
    } else if (ev.myStatus == 'tentative') {
      statusBadge = const AppBadge(
          label: 'TENTATIVE', variant: AppBadgeVariant.cyan);
    } else if (ev.myStatus == 'declined') {
      statusBadge = const AppBadge(
          label: 'DECLINED', variant: AppBadgeVariant.muted);
    } else if (isHistory) {
      statusBadge = const AppBadge(
          label: 'MISSED EVENT', variant: AppBadgeVariant.gold);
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
            color: AppColors.onAccent.withValues(alpha: 0.35),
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
            onTap: () => onOpenDetails(ev),
            child: Container(
              height: 100,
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
                      padding: AppSpacing.h8v4,
                      decoration: BoxDecoration(
                        color: AppColors.onAccent.withValues(alpha: 0.65),
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(
                            color: AppColors.onAccentLight.withValues(alpha: 0.15)),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            ev.isTournament
                                ? 'TOURNAMENT'
                                : (ev.eventType == 'giveaway'
                                    ? 'GIVEAWAY'
                                    : 'EVENT'),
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
            padding: AppSpacing.all16,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [

                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Container(
                      padding: AppSpacing.h8v3,
                      decoration: BoxDecoration(
                        color: AppColors.onAccentLight.withValues(alpha: 0.08),
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Icon(Icons.castle,
                              size: 14, color: AppColors.textPrimaryDark),
                          const SizedBox(width: 4),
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
                    if (canManage) ...[
                      IconButton(
                        icon: const Icon(Icons.edit_note,
                            size: 18, color: AppColors.gold),
                        tooltip: 'Edit Event',
                        padding: EdgeInsets.zero,
                        constraints: const BoxConstraints(
                            minWidth: 28, minHeight: 28),
                        onPressed: () => onEdit(ev),
                      ),
                      IconButton(
                        icon: const Icon(Icons.delete_outline,
                            size: 18, color: AppColors.crimson),
                        tooltip: 'Cancel / Delete Event',
                        padding: EdgeInsets.zero,
                        constraints: const BoxConstraints(
                            minWidth: 28, minHeight: 28),
                        onPressed: () => onDelete(ev),
                      ),
                    ],
                    statusBadge,
                  ],
                ),
                const SizedBox(height: 8),


                InkWell(
                  onTap: () => onOpenDetails(ev),
                  borderRadius: BorderRadius.circular(4),
                  child: Text(
                    ev.title,
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                      letterSpacing: -0.2,
                      color: AppColors.textPrimaryDark,
                    ),
                  ),
                ),
                const SizedBox(height: 4),


                if (ev.recurrenceType != null &&
                    ev.recurrenceType != 'none') ...[
                  Row(
                    children: [
                      const Icon(Icons.sync, size: 14, color: AppColors.azure),
                      const SizedBox(width: 4),
                      Expanded(
                        child: Text(
                          'Repeats ${ev.recurrenceType} ${ev.recurrenceWeeks > 0 ? "for ${ev.recurrenceWeeks} weeks" : "(Indefinitely)"}',
                          style: const TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                              color: AppColors.azure),
                          overflow: TextOverflow.ellipsis,
                        ),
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
                    Expanded(
                      flex: 3,
                      child: Text(
                        ev.startTime != null
                            ? Formatters.formatEventDate(ev.startTime!)
                            : 'TBD',
                        style: const TextStyle(
                            fontSize: 12.5,
                            color: AppColors.textSecondaryDark,
                            fontWeight: FontWeight.w500),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    const SizedBox(width: 8),
                    const Icon(Icons.people_outline,
                        size: 14, color: AppColors.textSecondaryDark),
                    const SizedBox(width: 5),
                    Flexible(
                      flex: 2,
                      child: Text(
                        capacityStr,
                        style: const TextStyle(
                            fontSize: 12.5,
                            color: AppColors.textSecondaryDark,
                            fontWeight: FontWeight.w500),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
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
                  const SizedBox(height: 6),
                  InkWell(
                    onTap: () => onOpenDetails(ev),
                    child: Text(
                      ev.description,
                      style: AppTypography.body13SecondaryHeight,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ],


                if (ev.eventRoles.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  LayoutBuilder(
                    builder: (context, constraints) {
                      const double gap = 6;
                      final double itemWidth =
                          (constraints.maxWidth - gap) / 2;
                      return Wrap(
                        spacing: gap,
                        runSpacing: gap,
                        children: ev.eventRoles.map((r) {
                          final bool isMyRole = ev.myRole == r.name;
                          return SizedBox(
                            width: itemWidth,
                            height: 32,
                            child: Container(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 8, vertical: 3),
                              decoration: BoxDecoration(
                                color: isMyRole
                                    ? AppColors.gold.withValues(alpha: 0.18)
                                    : AppColors.onAccentLight.withValues(alpha: 0.05),
                                borderRadius: BorderRadius.circular(6),
                                border: Border.all(
                                  color: isMyRole
                                      ? AppColors.gold
                                      : AppColors.onAccentLight.withValues(alpha: 0.1),
                                ),
                              ),
                              child: Row(
                                children: [
                                  buildRoleEmoji(r, size: 14),
                                  const SizedBox(width: 4),
                                  Expanded(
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
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                  const SizedBox(width: 3),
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
                            ),
                          );
                        }).toList(),
                      );
                    },
                  ),
                ],

                const SizedBox(height: 12),
                const Divider(height: 1),
                const SizedBox(height: 10),


                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    if (isPaused)
                      _CompactCardButton(
                        label: 'Signups On Hold',
                        icon: null,
                        background: AppColors.darkCardHover,
                        foreground: AppColors.textSecondaryDark,
                        onPressed: null,
                      )
                    else
                      _CompactCardButton(
                        label: ev.isRegistered
                            ? 'Edit Signup'
                            : 'Register Now',
                        icon: ev.isRegistered
                            ? Icons.edit
                            : Icons.how_to_reg,
                        background: AppColors.gold,
                        foreground: AppColors.onAccent,
                        onPressed: () => onRegister(ev),
                      ),
                    if (ev.isTournament)
                      _CompactCardButton(
                        label: 'Bracket',
                        icon: Icons.emoji_events,
                        background: AppColors.crimson,
                        foreground: AppColors.onAccentLight,
                        onPressed: () {
                          context.go('/tournaments?eventId=${ev.id}');
                        },
                      ),
                    _CompactCardButton(
                      label: 'Roster',
                      icon: Icons.format_list_bulleted,
                      background: AppColors.darkCardHover,
                      foreground: AppColors.textPrimaryDark,
                      onPressed: () => onRoster(ev),
                    ),
                    if (ev.isRegistered)
                      IconButton(
                        icon: const Icon(Icons.exit_to_app,
                            color: AppColors.crimson, size: 18),
                        tooltip: 'Cancel Registration',
                        padding: EdgeInsets.zero,
                        constraints: const BoxConstraints(
                            minWidth: 32, minHeight: 32),
                        style: IconButton.styleFrom(
                          backgroundColor:
                              AppColors.crimson.withValues(alpha: 0.15),
                          shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(8)),
                        ),
                        onPressed: () => onCancelRegistration(ev),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _CompactCardButton extends StatelessWidget {
  const _CompactCardButton({
    required this.label,
    required this.icon,
    required this.background,
    required this.foreground,
    required this.onPressed,
  });

  final String label;
  final IconData? icon;
  final Color background;
  final Color foreground;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    return ElevatedButton(
      onPressed: onPressed,
      style: ElevatedButton.styleFrom(
        backgroundColor: background,
        foregroundColor: foreground,
        disabledBackgroundColor: background,
        disabledForegroundColor: foreground,
        elevation: 0,
        minimumSize: const Size(0, 32),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        textStyle: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: 15),
            const SizedBox(width: 5),
          ],
          Flexible(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ),
        ],
      ),
    );
  }
}
