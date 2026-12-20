import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/api/api_client.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/tournament_model.dart';
import '../../widgets/app_badge.dart';
import '../events/events_dialogs.dart';
import 'tournament_logic.dart';
import '../../core/theme/app_typography.dart';

class TournamentDirectoryView extends StatelessWidget {
  const TournamentDirectoryView({
    super.key,
    required this.availableTournaments,
    required this.directoryFilter,
    required this.searchController,
    required this.onFilterSelected,
    required this.onSearchChanged,
    required this.onSwitch,
    required this.onRefresh,
  });

  final List<TournamentModel> availableTournaments;
  final String directoryFilter;
  final TextEditingController searchController;
  final ValueChanged<String> onFilterSelected;
  final VoidCallback onSearchChanged;
  final ValueChanged<String> onSwitch;
  final Future<void> Function() onRefresh;

  @override
  Widget build(BuildContext context) {
    final String query = searchController.text.trim().toLowerCase();
    final List<TournamentModel> filtered = filteredTournamentsFor(
      availableTournaments: availableTournaments,
      directoryFilter: directoryFilter,
      query: query,
    );
    final int activeCount = availableTournaments.where((t) {
      final String st = t.status.toLowerCase();
      return st == 'in_progress' || st == 'open' || st == 'published';
    }).length;
    final int completedCount = availableTournaments.where((t) {
      final String st = t.status.toLowerCase();
      return st == 'completed' || st == 'ended' || st == 'archived';
    }).length;

    return RefreshIndicator(
      onRefresh: onRefresh,
      child: SingleChildScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: AppSpacing.h24v20,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 1180),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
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
                            children: const [
                              Icon(Icons.emoji_events,
                                  color: AppColors.gold, size: 28),
                              SizedBox(width: 10),
                              Text(
                                'Tournaments',
                                style: TextStyle(
                                  fontSize: 26,
                                  fontWeight: FontWeight.w800,
                                  color: AppColors.textPrimaryDark,
                                  letterSpacing: -0.5,
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 6),
                          const Text(
                            'Browse live brackets, competitive standings, and historical tournament matches.',
                            style: TextStyle(
                              fontSize: 14,
                              color: AppColors.textSecondaryDark,
                            ),
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      icon: const Icon(Icons.refresh,
                          color: AppColors.textSecondaryDark),
                      tooltip: 'Refresh Tournaments',
                      onPressed: onRefresh,
                    ),
                  ],
                ),
                const SizedBox(height: 24),


                LayoutBuilder(
                  builder: (context, constraints) {
                    final bool isNarrow = constraints.maxWidth < 640;
                    final Widget filterTabs = Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        _buildFilterButton('all',
                            'All Tournaments (${availableTournaments.length})'),
                        _buildFilterButton(
                            'active', 'Active-Upcoming ($activeCount)'),
                        _buildFilterButton(
                            'completed', 'Completed ($completedCount)'),
                      ],
                    );

                    final Widget searchBar = SizedBox(
                      width: isNarrow ? double.infinity : 300,
                      child: TextField(
                        controller: searchController,
                        onChanged: (_) => onSearchChanged(),
                        style: AppTypography.body13Primary,
                        decoration: InputDecoration(
                          hintText: 'Search tournaments...',
                          hintStyle: const TextStyle(
                              fontSize: 13, color: AppColors.textMutedDark),
                          prefixIcon: const Icon(Icons.search,
                              size: 18, color: AppColors.textMutedDark),
                          suffixIcon: searchController.text.isNotEmpty
                              ? IconButton(
                                  icon: const Icon(Icons.clear,
                                      size: 16, color: AppColors.textMutedDark),
                                  onPressed: () {
                                    searchController.clear();
                                    onSearchChanged();
                                  },
                                )
                              : null,
                          filled: true,
                          fillColor: AppColors.panelInk,
                          contentPadding: AppSpacing.h14v10,
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(10),
                            borderSide:
                                const BorderSide(color: AppColors.darkBorder),
                          ),
                          enabledBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(10),
                            borderSide:
                                const BorderSide(color: AppColors.darkBorder),
                          ),
                          focusedBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(10),
                            borderSide: const BorderSide(color: AppColors.gold),
                          ),
                        ),
                      ),
                    );

                    if (isNarrow) {
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          filterTabs,
                          const SizedBox(height: 12),
                          searchBar,
                        ],
                      );
                    }

                    return Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Expanded(child: filterTabs),
                        const SizedBox(width: 12),
                        searchBar,
                      ],
                    );
                  },
                ),
                const SizedBox(height: 20),


                if (filtered.isEmpty)
                  Container(
                    padding: const EdgeInsets.symmetric(
                        vertical: 60, horizontal: 24),
                    decoration: BoxDecoration(
                      color: AppColors.darkCard,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: AppColors.darkBorder),
                    ),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.emoji_events_outlined,
                            size: 48,
                            color:
                                AppColors.textMutedDark.withValues(alpha: 0.5)),
                        const SizedBox(height: 16),
                        const Text(
                          'No tournaments found',
                          style: TextStyle(
                              fontSize: 18,
                              fontWeight: FontWeight.w700,
                              color: AppColors.textPrimaryDark),
                        ),
                        const SizedBox(height: 8),
                        Text(
                          searchController.text.isNotEmpty
                              ? 'No tournaments match your current search query.'
                              : 'There are currently no tournaments in this category.',
                          textAlign: TextAlign.center,
                          style: const TextStyle(
                              fontSize: 14, color: AppColors.textSecondaryDark),
                        ),
                      ],
                    ),
                  )
                else
                  LayoutBuilder(
                    builder: (context, constraints) {
                      final double width = constraints.maxWidth;
                      final int crossAxisCount =
                          width > 900 ? 3 : (width > 580 ? 2 : 1);
                      final double itemWidth =
                          (width - (crossAxisCount - 1) * 16) / crossAxisCount;

                      return Wrap(
                        spacing: 16,
                        runSpacing: 16,
                        children: filtered.map((t) {
                          return SizedBox(
                            width: itemWidth,
                            child: _buildTournamentDirectoryCard(context, t),
                          );
                        }).toList(),
                      );
                    },
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildFilterButton(String filterKey, String label) {
    final bool isSelected = directoryFilter == filterKey;
    return InkWell(
      onTap: () => onFilterSelected(filterKey),
      borderRadius: BorderRadius.circular(8),
      child: Container(
        padding: AppSpacing.h14v8,
        decoration: BoxDecoration(
          color: isSelected ? AppColors.gold : AppColors.panelInk,
          borderRadius: BorderRadius.circular(8),
          border: Border.all(
              color: isSelected ? AppColors.gold : AppColors.darkBorder),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 13,
            fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
            color: isSelected ? Colors.black : AppColors.textSecondaryDark,
          ),
        ),
      ),
    );
  }

  Widget _buildTournamentDirectoryCard(BuildContext context, TournamentModel t) {
    final String status = t.status.toLowerCase();
    final bool isLive =
        status == 'in_progress' || status == 'live' || status == 'active';
    final bool isRegistrationOpen = status == 'published' ||
        status == 'open' ||
        status == 'upcoming' ||
        status == 'scheduled';
    final bool isDone = status == 'completed' ||
        status == 'ended' ||
        status == 'archived';
    final bool isPaused = status == 'paused';
    final bool isCancelled = status == 'cancelled';
    final String statusLabel = isLive
        ? 'LIVE'
        : (isDone
            ? 'COMPLETED'
            : (isPaused
                ? 'PAUSED'
                : (isCancelled
                    ? 'CANCELLED'
                    : (isRegistrationOpen
                        ? 'REGISTRATION OPEN'
                        : (t.status.isNotEmpty
                            ? t.status.toUpperCase()
                            : 'UPCOMING')))));
    final AppBadgeVariant badgeVariant = isLive
        ? AppBadgeVariant.jade
        : (isDone
            ? AppBadgeVariant.muted
            : (isRegistrationOpen
                ? AppBadgeVariant.gold
                : AppBadgeVariant.muted));

    return InkWell(
      onTap: () => onSwitch(t.eventId),
      borderRadius: BorderRadius.circular(14),
      child: Container(
        decoration: BoxDecoration(
          color: AppColors.darkCard,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: AppColors.darkBorder),
        ),
        clipBehavior: Clip.antiAlias,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [

            Container(
              height: 120,
              decoration: BoxDecoration(
                gradient: const LinearGradient(
                  colors: [AppColors.tournamentAccent, AppColors.bracketInk],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
                image: t.bannerUrl != null && t.bannerUrl!.isNotEmpty
                    ? DecorationImage(
                        image: NetworkImage(t.bannerUrl!), fit: BoxFit.cover)
                    : null,
              ),
              child: Stack(
                children: [
                  Container(
                    decoration: BoxDecoration(
                      gradient: LinearGradient(
                        colors: [
                          Colors.black.withValues(alpha: 0.25),
                          AppColors.scrimInk.withValues(alpha: 0.9),
                        ],
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                      ),
                    ),
                  ),
                  Positioned(
                    top: 10,
                    right: 12,
                    child: AppBadge(
                      label: statusLabel,
                      variant: badgeVariant,
                    ),
                  ),
                  Positioned(
                    bottom: 12,
                    left: 14,
                    right: 14,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${(t.format.isNotEmpty ? t.format : '1v1').toUpperCase()} TOURNAMENT',
                          style: const TextStyle(
                            fontSize: 10,
                            fontWeight: FontWeight.w700,
                            letterSpacing: 1,
                            color: AppColors.textMutedDark,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          t.title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w800,
                            color: Colors.white,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),


            Padding(
              padding: AppSpacing.all14,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (t.description.isNotEmpty) ...[
                    Text(
                      t.description,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 12,
                        color: AppColors.textSecondaryDark,
                        height: 1.4,
                      ),
                    ),
                    const SizedBox(height: 12),
                  ],


                  Container(
                    padding: AppSpacing.all10,
                    decoration: BoxDecoration(
                      color: AppColors.panelInk,
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(
                          color: AppColors.darkBorder.withValues(alpha: 0.5)),
                    ),
                    child: Column(
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: _buildCardStatItem(
                                Icons.group,
                                '${t.totalParticipants} Participants',
                                AppColors.cyan,
                              ),
                            ),
                            Expanded(
                              child: _buildCardStatItem(
                                Icons.sports_kabaddi,
                                '${t.totalMatches} Matches',
                                AppColors.gold,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        Row(
                          children: [
                            Expanded(
                              child: _buildCardStatItem(
                                Icons.favorite,
                                '${t.maxLives} Lives Mode',
                                AppColors.coral,
                              ),
                            ),
                            Expanded(
                              child: _buildCardStatItem(
                                Icons.schedule,
                                formatTournamentDate(t.startTime),
                                AppColors.textMutedDark,
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),


                  if (t.reward != null && t.reward!.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    Container(
                      padding: AppSpacing.h10v6,
                      decoration: BoxDecoration(
                        color: AppColors.gold.withValues(alpha: 0.08),
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(
                            color: AppColors.gold.withValues(alpha: 0.25)),
                      ),
                      child: Row(
                        children: [
                          const Icon(Icons.card_giftcard,
                              size: 14, color: AppColors.gold),
                          const SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              'Reward: ${t.reward}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: AppColors.gold,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],


                  if (t.firstPlace != null && t.firstPlace!.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    Container(
                      padding: AppSpacing.h10v6,
                      decoration: BoxDecoration(
                        color: AppColors.jade.withValues(alpha: 0.1),
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(
                            color: AppColors.jade.withValues(alpha: 0.25)),
                      ),
                      child: Row(
                        children: [
                          const Icon(Icons.emoji_events, size: 16, color: AppColors.gold),
                          const SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              'Champion: ${t.firstPlace}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: AppColors.jade,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],

                  if (isRegistrationOpen) ...[
                    const SizedBox(height: 14),
                    SizedBox(
                      width: double.infinity,
                      child: ElevatedButton.icon(
                        icon: const Icon(Icons.how_to_reg_outlined, size: 16),
                        label: const Text('Register',
                            style: TextStyle(
                                fontSize: 13, fontWeight: FontWeight.w700)),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: AppColors.gold,
                          foregroundColor: Colors.black,
                          padding: AppSpacing.v10,
                          shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(8)),
                        ),
                        onPressed: () => openEventRegistrationById(
                          context,
                          t.eventId,
                          onRegistered: onRefresh,
                        ),
                      ),
                    ),
                  ],

                  const SizedBox(height: 14),

                  Row(
                    children: <Widget>[
                      Expanded(
                        child: ElevatedButton.icon(
                          icon: const Icon(Icons.account_tree_outlined,
                              size: 15),
                          label: const Text('View bracket',
                              style: TextStyle(
                                  fontSize: 13, fontWeight: FontWeight.w700)),
                          style: ElevatedButton.styleFrom(
                            backgroundColor: AppColors.gold,
                            foregroundColor: Colors.black,
                            padding: AppSpacing.v10,
                            shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(8)),
                          ),
                          onPressed: () => onSwitch(t.eventId),
                        ),
                      ),
                      const SizedBox(width: 8),
                      OutlinedButton.icon(
                        icon: const Icon(Icons.copy, size: 15),
                        label: const Text('Copy link',
                            style: TextStyle(fontSize: 12)),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: AppColors.textSecondaryDark,
                          side: const BorderSide(color: AppColors.darkBorder),
                          padding: AppSpacing.h12v8,
                          shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(8)),
                        ),
                        onPressed: () => _copyLink(context, t),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _copyLink(BuildContext context, TournamentModel t) async {
    final String url =
        '${ApiClient.instance.baseUrl}/tournament/${t.eventId}';
    await Clipboard.setData(ClipboardData(text: url));
    if (!context.mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text('Link copied for ${t.title}.')),
    );
  }

  Widget _buildCardStatItem(IconData icon, String text, Color iconColor) {
    return Row(
      children: [
        Icon(icon, size: 14, color: iconColor),
        const SizedBox(width: 5),
        Expanded(
          child: Text(
            text,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
                fontSize: 11, color: AppColors.textSecondaryDark),
          ),
        ),
      ],
    );
  }
}
