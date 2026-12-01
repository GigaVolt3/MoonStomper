import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../models/tournament_model.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/markdown_viewer.dart';

/// Tournament switcher bar with admin tools (gated by the caller).
///
/// PRJ-87 slice 10: tree moved verbatim from
/// _TournamentScreenState._buildTournamentSwitcherBar. The admin gate is
/// evaluated by the screen State and arrives as [canAdmin]; every action
/// routes through a callback.
class TournamentSwitcherBar extends StatelessWidget {
  const TournamentSwitcherBar({
    super.key,
    required this.current,
    required this.availableTournaments,
    required this.canAdmin,
    required this.onBackToList,
    required this.onSwitch,
    required this.onGenerateMatches,
    required this.onRestartRound,
    required this.onAdminTool,
    required this.onRefresh,
  });

  final TournamentModel current;
  final List<TournamentModel> availableTournaments;
  final bool canAdmin;
  final VoidCallback onBackToList;
  final ValueChanged<String> onSwitch;
  final VoidCallback onGenerateMatches;
  final VoidCallback onRestartRound;
  final ValueChanged<String> onAdminTool;
  final VoidCallback onRefresh;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
      decoration: BoxDecoration(
        color: AppColors.panelInk,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.darkBorder),
      ),
      child: Wrap(
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.center,
        spacing: 12,
        runSpacing: 10,
        children: [
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [

              InkWell(
                onTap: onBackToList,
                borderRadius: BorderRadius.circular(8),
                child: Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  decoration: BoxDecoration(
                    color: Colors.white.withValues(alpha: 0.05),
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: AppColors.darkBorder),
                  ),
                  child: const Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(Icons.arrow_back, size: 15, color: AppColors.gold),
                      SizedBox(width: 6),
                      Text(
                        'All Tournaments',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                          color: AppColors.textPrimaryDark,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(width: 12),
              const Icon(Icons.emoji_events, color: AppColors.gold, size: 20),
              const SizedBox(width: 8),
              if (availableTournaments.length > 1)
                DropdownButtonHideUnderline(
                  child: DropdownButton<String>(
                    value: availableTournaments
                            .any((t) => t.eventId == current.eventId)
                        ? current.eventId
                        : availableTournaments.first.eventId,
                    dropdownColor: AppColors.darkCard,
                    icon: const Icon(Icons.arrow_drop_down,
                        color: AppColors.gold),
                    style: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w700,
                        color: AppColors.textPrimaryDark),
                    items: availableTournaments.map((t) {
                      return DropdownMenuItem<String>(
                        value: t.eventId,
                        child:
                            Text('⚔️ ${t.title} (${t.status.toUpperCase()})'),
                      );
                    }).toList(),
                    onChanged: (val) {
                      if (val != null) onSwitch(val);
                    },
                  ),
                )
              else
                Text(
                  current.title,
                  style: const TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w700,
                      color: AppColors.textPrimaryDark),
                ),
            ],
          ),
          Wrap(
            spacing: 8,
            children: [
              if (canAdmin) ...[
                OutlinedButton.icon(
                  icon: const Icon(Icons.play_arrow,
                      size: 15, color: AppColors.gold),
                  label: const Text('Generate Matches',
                      style: TextStyle(fontSize: 12, color: AppColors.gold)),
                  style: OutlinedButton.styleFrom(
                    side: const BorderSide(color: AppColors.gold),
                    padding:
                        const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  ),
                  onPressed: onGenerateMatches,
                ),
                OutlinedButton.icon(
                  icon: const Icon(Icons.restart_alt,
                      size: 15, color: AppColors.azure),
                  label: const Text('Restart Round',
                      style: TextStyle(fontSize: 12, color: AppColors.azure)),
                  style: OutlinedButton.styleFrom(
                    side: const BorderSide(color: AppColors.azure),
                    padding:
                        const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  ),
                  onPressed: onRestartRound,
                ),
                PopupMenuButton<String>(
                  tooltip: 'More admin tools',
                  icon: const Icon(Icons.more_horiz,
                      size: 18, color: AppColors.gold),
                  onSelected: onAdminTool,
                  itemBuilder: (BuildContext context) =>
                      const <PopupMenuEntry<String>>[
                    PopupMenuItem<String>(
                        value: 'confirmRoles', child: Text('Confirm 3v3 roles')),
                    PopupMenuItem<String>(
                        value: 'generateTeams', child: Text('Generate 3v3 teams')),
                    PopupMenuItem<String>(
                        value: 'skipCooldown', child: Text('Skip match cooldown')),
                    PopupMenuItem<String>(
                        value: 'cancelMatch', child: Text('Cancel match')),
                    PopupMenuItem<String>(
                        value: 'reopenMatch', child: Text('Change winner')),
                    PopupMenuItem<String>(
                        value: 'endTournament', child: Text('End tournament')),
                    PopupMenuItem<String>(
                        value: 'manageJudges', child: Text('Manage judges')),
                  ],
                ),
              ],
              IconButton(
                icon: const Icon(Icons.refresh,
                    size: 20, color: AppColors.textSecondaryDark),
                tooltip: 'Refresh Bracket',
                onPressed: onRefresh,
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// Esports hero header: banner, title, format/status badges and meta row.
///
/// PRJ-87 slice 10: trees moved verbatim from
/// _TournamentScreenState._buildEsportsHeroHeader (+ _buildMetaItem).
class TournamentHeroHeader extends StatelessWidget {
  const TournamentHeroHeader({
    super.key,
    required this.tourney,
  });

  final TournamentModel tourney;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          colors: [
            AppColors.bracketInkWarm,
            AppColors.bracketInk,
          ],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        border: Border.all(
            color: AppColors.alizarin.withValues(alpha: 0.35), width: 1.2),
        borderRadius: BorderRadius.circular(16),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.5),
            blurRadius: 30,
            offset: const Offset(0, 10),
          ),
        ],
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [

          Container(
            height: 140,
            decoration: BoxDecoration(
              gradient: const LinearGradient(
                colors: [AppColors.tournamentAccent, AppColors.tournamentMaroon],
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
              ),
              image: tourney.bannerUrl != null && tourney.bannerUrl!.isNotEmpty
                  ? DecorationImage(
                      image: NetworkImage(tourney.bannerUrl!),
                      fit: BoxFit.cover)
                  : null,
            ),
          ),


          Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [

                Wrap(
                  spacing: 12,
                  runSpacing: 8,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(
                      tourney.title,
                      style: const TextStyle(
                        fontSize: 24,
                        fontWeight: FontWeight.w800,
                        letterSpacing: -0.3,
                        color: Colors.white,
                      ),
                    ),

                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 12, vertical: 4),
                      decoration: BoxDecoration(
                        color: AppColors.alizarin.withValues(alpha: 0.25),
                        borderRadius: BorderRadius.circular(20),
                        border: Border.all(
                            color:
                                AppColors.alizarin.withValues(alpha: 0.5)),
                      ),
                      child: Text(
                        (tourney.format.isNotEmpty
                                ? tourney.format
                                : 'Single Elimination')
                            .toUpperCase(),
                        style: const TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w700,
                          letterSpacing: 1,
                          color: AppColors.coral,
                        ),
                      ),
                    ),

                    AppBadge(
                      label: tourney.status.toUpperCase(),
                      variant: tourney.status.toLowerCase() == 'completed'
                          ? AppBadgeVariant.jade
                          : (tourney.status.toLowerCase() == 'active'
                              ? AppBadgeVariant.gold
                              : AppBadgeVariant.cyan),
                    ),
                  ],
                ),
                const SizedBox(height: 10),


                MarkdownViewer(
                  markdown: tourney.description.isNotEmpty
                      ? tourney.description
                      : 'Competitive tournament bracket with live Jianghu martial combat and match progression.',
                  baseStyle: const TextStyle(
                      fontSize: 14,
                      color: AppColors.textSecondaryDark,
                      height: 1.5),
                ),
                const SizedBox(height: 18),


                Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: Colors.black.withValues(alpha: 0.35),
                    borderRadius: BorderRadius.circular(10),
                    border:
                        Border.all(color: Colors.white.withValues(alpha: 0.08)),
                  ),
                  child: LayoutBuilder(
                    builder: (context, constraints) {
                      final double width = constraints.maxWidth;
                      final bool isCompact = width < 600;

                      final List<Widget> stats = [
                        _buildMetaItem('STATUS', tourney.status.toUpperCase(),
                            AppColors.gold),
                        _buildMetaItem(
                            'FORMAT',
                            tourney.format.isNotEmpty
                                ? tourney.format
                                : 'Elimination',
                            AppColors.azure),
                        _buildMetaItem(
                            'REGISTERED',
                            '${tourney.participants.length} Fighters',
                            AppColors.jade),
                        _buildMetaItem(
                            'REWARD',
                            tourney.reward ?? '50,000 Coins',
                            AppColors.coral),
                        _buildMetaItem(
                            'LEADER / HOST',
                            tourney.leaderDisplay ?? 'Guild Master',
                            AppColors.cyan),
                      ];

                      if (isCompact) {
                        return Wrap(
                            spacing: 16, runSpacing: 12, children: stats);
                      }

                      return Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: stats.map((s) => Expanded(child: s)).toList(),
                      );
                    },
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildMetaItem(String label, String value, Color color) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: const TextStyle(
            fontSize: 10.5,
            fontWeight: FontWeight.w700,
            letterSpacing: 1,
            color: AppColors.textSecondaryDark,
          ),
        ),
        const SizedBox(height: 4),
        Text(
          value,
          style: TextStyle(
            fontSize: 13.5,
            fontWeight: FontWeight.w800,
            color: color,
          ),
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
      ],
    );
  }
}

/// Podium section: top-three placement cards.
///
/// PRJ-87 slice 10: trees moved verbatim from
/// _TournamentScreenState._buildPodiumSection (+ _buildPodiumCard).
class TournamentPodiumSection extends StatelessWidget {
  const TournamentPodiumSection({
    super.key,
    required this.tourney,
  });

  final TournamentModel tourney;

  @override
  Widget build(BuildContext context) {
    String first = tourney.firstPlace ?? '';
    String second = tourney.secondPlace ?? '';
    String third = tourney.thirdPlace ?? '';


    if (first.isEmpty && tourney.participants.isNotEmpty) {
      final p1 =
          tourney.participants.where((p) => p.finalPlacement == 1).firstOrNull;
      if (p1 != null) first = p1.display;
    }
    if (second.isEmpty && tourney.participants.isNotEmpty) {
      final p2 =
          tourney.participants.where((p) => p.finalPlacement == 2).firstOrNull;
      if (p2 != null) second = p2.display;
    }
    if (third.isEmpty && tourney.participants.isNotEmpty) {
      final p3 =
          tourney.participants.where((p) => p.finalPlacement == 3).firstOrNull;
      if (p3 != null) third = p3.display;
    }

    if (first.isEmpty) first = 'TBD';
    if (second.isEmpty) second = 'TBD';
    if (third.isEmpty) third = 'TBD';

    return LayoutBuilder(
      builder: (context, constraints) {
        final bool isCompact = constraints.maxWidth < 650;

        final List<Widget> cards = [
          _buildPodiumCard('🥇', '1ST PLACE CHAMPION', first,
              AppColors.podiumGold, AppColors.podiumGoldDeep),
          _buildPodiumCard('🥈', '2ND PLACE RUNNER-UP', second,
              AppColors.podiumSilver, AppColors.podiumSilverDeep),
          _buildPodiumCard('🥉', '3RD PLACE BRONZE', third,
              AppColors.podiumBronze, AppColors.podiumBronzeDeep),
        ];

        if (isCompact) {
          return Column(
            children: cards
                .map((c) => Padding(
                    padding: const EdgeInsets.only(bottom: 12), child: c))
                .toList(),
          );
        }

        return Row(
          children: [
            Expanded(child: cards[0]),
            const SizedBox(width: 14),
            Expanded(child: cards[1]),
            const SizedBox(width: 14),
            Expanded(child: cards[2]),
          ],
        );
      },
    );
  }

  Widget _buildPodiumCard(
      String medal, String rankLabel, String name, Color accent, Color bg) {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: accent, width: 1.5),
        boxShadow: [
          BoxShadow(
            color: accent.withValues(alpha: 0.15),
            blurRadius: 16,
            offset: const Offset(0, 4),
          ),
        ],
      ),
      child: Column(
        children: [
          Text(medal, style: const TextStyle(fontSize: 34)),
          const SizedBox(height: 6),
          Text(
            rankLabel,
            style: TextStyle(
                fontSize: 11,
                fontWeight: FontWeight.w800,
                letterSpacing: 1,
                color: accent),
          ),
          const SizedBox(height: 6),
          Text(
            name,
            style: const TextStyle(
                fontSize: 16, fontWeight: FontWeight.w800, color: Colors.white),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            textAlign: TextAlign.center,
          ),
        ],
      ),
    );
  }
}

/// Tab bar for bracket/matches/standings/archive.
///
/// PRJ-87 slice 10: tree moved verbatim from
/// _TournamentScreenState._buildTabsBar. The controller stays owned by the
/// screen State.
class TournamentTabsBar extends StatelessWidget {
  const TournamentTabsBar({
    super.key,
    required this.controller,
    required this.onTabChanged,
  });

  final TabController controller;
  final VoidCallback onTabChanged;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: AppColors.darkCard,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.darkBorder),
      ),
      child: TabBar(
        controller: controller,
        isScrollable: true,
        tabAlignment: TabAlignment.start,
        indicatorColor: AppColors.gold,
        indicatorWeight: 3,
        labelColor: AppColors.gold,
        unselectedLabelColor: AppColors.textSecondaryDark,
        labelStyle:
            const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5),
        tabs: const [
          Tab(
              icon: Icon(Icons.account_tree_outlined, size: 18),
              text: 'Interactive Bracket'),
          Tab(
              icon: Icon(Icons.sports_esports_outlined, size: 18),
              text: 'Matches & Rounds'),
          Tab(
              icon: Icon(Icons.leaderboard_outlined, size: 18),
              text: 'Standings & Leaderboard'),
          Tab(
              icon: Icon(Icons.history_edu_outlined, size: 18),
              text: 'Championship Archive'),
        ],
        onTap: (index) => onTabChanged(),
      ),
    );
  }
}
