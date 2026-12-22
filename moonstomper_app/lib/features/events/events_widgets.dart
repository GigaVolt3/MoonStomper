import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../models/event_model.dart';
import '../../widgets/app_button.dart';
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
    // One server means there is nothing to choose, so the list is left out.
    final bool manyServers = uniqueServers.length > 1;
    final Widget typeSelect = EventsTypeBar(
      allEvents: allEvents,
      selectedEventType: selectedEventType,
      onTypeSelected: onTypeSelected,
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        Wrap(
          spacing: 8,
          runSpacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: <Widget>[
            _filterChip('all', 'Upcoming ($upcomingCount)'),
            _filterChip('registered', 'My signups ($registeredCount)'),
            _filterChip('history', 'History ($historyCount)'),
          ],
        ),
        const SizedBox(height: 12),
        LayoutBuilder(
          builder: (BuildContext context, BoxConstraints constraints) {
            final Widget? createButton = canManageAnyEvent
                ? AppButton(label: createLabel, onPressed: onCreate)
                : null;
            final Widget refreshButton = IconButton(
              icon: const Icon(Icons.refresh),
              tooltip: 'Refresh events',
              onPressed: onRefresh,
            );
            if (constraints.maxWidth < 600) {
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  Row(
                    children: <Widget>[
                      Expanded(child: typeSelect),
                      if (manyServers) ...<Widget>[
                        const SizedBox(width: 8),
                        Expanded(child: _serverSelect()),
                      ],
                    ],
                  ),
                  if (createButton != null) ...<Widget>[
                    const SizedBox(height: 12),
                    createButton,
                  ],
                ],
              );
            }
            return Row(
              children: <Widget>[
                SizedBox(width: 200, child: typeSelect),
                if (manyServers) ...<Widget>[
                  const SizedBox(width: 8),
                  Flexible(
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 260),
                      child: _serverSelect(),
                    ),
                  ),
                ],
                const Spacer(),
                refreshButton,
                if (createButton != null) ...<Widget>[
                  const SizedBox(width: 8),
                  createButton,
                ],
              ],
            );
          },
        ),
      ],
    );
  }

  Widget _filterChip(String id, String label) => ChoiceChip(
        label: Text(label),
        selected: currentFilter == id,
        onSelected: (_) => onFilterSelected(id),
      );

  Widget _serverSelect() => _FilterSelect(
        label: 'Server',
        value: uniqueServers.containsKey(selectedServerFilter)
            ? selectedServerFilter
            : 'all',
        options: <String, String>{
          'all': 'All servers',
          for (final MapEntry<String, String> e in uniqueServers.entries)
            e.key:
                '${e.value} (${allEvents.where((EventModel ev) => ev.guildId == e.key).length})',
        },
        onChanged: onServerFilterChanged,
      );
}

class _FilterSelect extends StatelessWidget {
  const _FilterSelect({
    required this.label,
    required this.value,
    required this.options,
    required this.onChanged,
  });

  final String label;
  final String value;
  final Map<String, String> options;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    return InputDecorator(
      decoration: InputDecoration(
        labelText: label,
        contentPadding: const EdgeInsets.symmetric(horizontal: 12),
      ),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<String>(
          value: value,
          isExpanded: true,
          items: <DropdownMenuItem<String>>[
            for (final MapEntry<String, String> e in options.entries)
              DropdownMenuItem<String>(
                value: e.key,
                child: Text(e.value, overflow: TextOverflow.ellipsis),
              ),
          ],
          onChanged: (String? v) {
            if (v != null) onChanged(v);
          },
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
  Widget build(BuildContext context) => _FilterSelect(
        label: 'Type',
        value: selectedEventType,
        options: <String, String>{
          'all': 'All types (${_countFor('all')})',
          'standard': 'Standard (${_countFor('standard')})',
          'giveaway': 'Giveaway (${_countFor('giveaway')})',
          'tournament': 'Tournament (${_countFor('tournament')})',
        },
        onChanged: onTypeSelected,
      );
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
                fontSize: 20, fontWeight: FontWeight.w800, color: color),
          ),
          const SizedBox(height: 2),
          Text(
            label,
            style: TextStyle(
                fontSize: 12,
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
        final int crossAxisCount = width >= 1200 ? 3 : (width >= 700 ? 2 : 1);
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

    Color cardBg = AppColors.card;
    Color cardBorder = AppColors.border;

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
      statusBadge =
          const AppBadge(label: 'PAUSED', variant: AppBadgeVariant.crimson);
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
      statusBadge =
          const AppBadge(label: 'TENTATIVE', variant: AppBadgeVariant.cyan);
    } else if (ev.myStatus == 'declined') {
      statusBadge =
          const AppBadge(label: 'DECLINED', variant: AppBadgeVariant.muted);
    } else if (isHistory) {
      statusBadge =
          const AppBadge(label: 'MISSED EVENT', variant: AppBadgeVariant.gold);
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
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (ev.bannerUrl != null && ev.bannerUrl!.isNotEmpty)
            InkWell(
              onTap: () => onOpenDetails(ev),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(12),
                child: Image.network(ev.bannerUrl!,
                    height: 140,
                    width: double.infinity,
                    fit: BoxFit.cover,
                    errorBuilder: (context, error, stackTrace) =>
                        const SizedBox.shrink()),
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
                          Icon(Icons.castle, size: 14, color: AppColors.text),
                          const SizedBox(width: 4),
                          ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 160),
                            child: Text(
                              ev.guildName,
                              style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w600,
                                  color: AppColors.text),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ],
                      ),
                    ),
                    if (canManage) ...[
                      IconButton(
                        icon: Icon(Icons.edit_outlined,
                            size: 22, color: AppColors.gold),
                        tooltip: 'Edit event',
                        padding: EdgeInsets.zero,
                        constraints:
                            const BoxConstraints(minWidth: 48, minHeight: 48),
                        onPressed: () => onEdit(ev),
                      ),
                      IconButton(
                        icon: Icon(Icons.delete_outline,
                            size: 22, color: AppColors.crimson),
                        tooltip: 'Delete event',
                        padding: EdgeInsets.zero,
                        constraints:
                            const BoxConstraints(minWidth: 48, minHeight: 48),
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
                    style: TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                      letterSpacing: -0.2,
                      color: AppColors.text,
                    ),
                  ),
                ),
                const SizedBox(height: 4),
                if (ev.recurrenceType != null &&
                    ev.recurrenceType != 'none') ...[
                  Row(
                    children: [
                      Icon(Icons.sync, size: 14, color: AppColors.azure),
                      const SizedBox(width: 4),
                      Expanded(
                        child: Text(
                          'Repeats ${ev.recurrenceType} ${ev.recurrenceWeeks > 0 ? "for ${ev.recurrenceWeeks} weeks" : "(Indefinitely)"}',
                          style: TextStyle(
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
                    Icon(Icons.schedule,
                        size: 14, color: AppColors.textSecondary),
                    const SizedBox(width: 5),
                    Expanded(
                      flex: 3,
                      child: Text(
                        ev.startTime != null
                            ? Formatters.formatEventDate(ev.startTime!)
                            : 'TBD',
                        style: TextStyle(
                            fontSize: 14,
                            color: AppColors.textSecondary,
                            fontWeight: FontWeight.w500),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    const SizedBox(width: 8),
                    Icon(Icons.people_outline,
                        size: 14, color: AppColors.textSecondary),
                    const SizedBox(width: 5),
                    Flexible(
                      flex: 2,
                      child: Text(
                        capacityStr,
                        style: TextStyle(
                            fontSize: 14,
                            color: AppColors.textSecondary,
                            fontWeight: FontWeight.w500),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    if (ev.isFull) ...[
                      const SizedBox(width: 4),
                      Text('Full',
                          style: TextStyle(
                              fontSize: 12,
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
                      // Two columns only where a role name still fits.
                      final double itemWidth = constraints.maxWidth < 420
                          ? constraints.maxWidth
                          : (constraints.maxWidth - gap) / 2;
                      return Wrap(
                        spacing: gap,
                        runSpacing: gap,
                        children: ev.eventRoles.map((r) {
                          final bool isMyRole = ev.myRole == r.name;
                          return ConstrainedBox(
                            constraints: BoxConstraints(
                              minWidth: itemWidth,
                              maxWidth: itemWidth,
                              minHeight: 32,
                            ),
                            child: Container(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 8, vertical: 3),
                              decoration: BoxDecoration(
                                color: isMyRole
                                    ? AppColors.gold.withValues(alpha: 0.18)
                                    : AppColors.onAccentLight
                                        .withValues(alpha: 0.05),
                                borderRadius: BorderRadius.circular(6),
                                border: Border.all(
                                  color: isMyRole
                                      ? AppColors.gold
                                      : AppColors.onAccentLight
                                          .withValues(alpha: 0.1),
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
                                        fontSize: 12,
                                        fontWeight: isMyRole
                                            ? FontWeight.w700
                                            : FontWeight.w600,
                                        color: isMyRole
                                            ? AppColors.gold
                                            : AppColors.text,
                                      ),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                  const SizedBox(width: 3),
                                  Text(
                                    '(${r.currentSlots}/${r.maxSlots > 0 ? r.maxSlots : "∞"})',
                                    style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w500,
                                      color: r.isFull
                                          ? AppColors.crimson
                                          : (isMyRole
                                              ? AppColors.goldLight
                                              : AppColors.textSecondary),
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
                        label: 'Signups on hold',
                        icon: null,
                        background: AppColors.cardHover,
                        foreground: AppColors.textSecondary,
                        onPressed: null,
                      )
                    else
                      _CompactCardButton(
                        label: ev.isRegistered ? 'Edit signup' : 'Sign up',
                        icon: ev.isRegistered ? Icons.edit : Icons.how_to_reg,
                        background: AppColors.gold,
                        foreground: AppColors.onAccent,
                        onPressed: () => onRegister(ev),
                      ),
                    if (ev.isTournament)
                      _CompactCardButton(
                        label: 'Bracket',
                        icon: Icons.emoji_events,
                        background: AppColors.cardHover,
                        foreground: AppColors.text,
                        onPressed: () {
                          context.go('/events/tournaments?eventId=${ev.id}');
                        },
                      ),
                    _CompactCardButton(
                      label: 'Roster',
                      icon: Icons.format_list_bulleted,
                      background: AppColors.cardHover,
                      foreground: AppColors.text,
                      onPressed: () => onRoster(ev),
                    ),
                    if (ev.isRegistered)
                      IconButton(
                        icon: Icon(Icons.exit_to_app,
                            color: AppColors.crimson, size: 18),
                        tooltip: 'Cancel signup',
                        padding: EdgeInsets.zero,
                        constraints:
                            const BoxConstraints(minWidth: 48, minHeight: 48),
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
        minimumSize: const Size(0, 48),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
        tapTargetSize: MaterialTapTargetSize.padded,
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
