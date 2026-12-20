import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/tournament_model.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/markdown_viewer.dart';
import 'tournament_logic.dart';

class TournamentSwitcherBar extends StatelessWidget {
  const TournamentSwitcherBar({
    super.key,
    required this.current,
    required this.availableTournaments,
    required this.canAdmin,
    required this.onBackToList,
    required this.onSwitch,
    required this.onOpenOrganizerTools,
    required this.onRefresh,
  });

  final TournamentModel current;
  final List<TournamentModel> availableTournaments;
  final bool canAdmin;
  final VoidCallback onBackToList;
  final ValueChanged<String> onSwitch;
  final VoidCallback onOpenOrganizerTools;
  final VoidCallback onRefresh;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: AppSpacing.h14v8,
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
                      AppSpacing.h10v6,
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
                            Text('${t.title} (${tournamentStatusLabel(t.status)})'),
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
              if (canAdmin)
                OutlinedButton.icon(
                  icon: const Icon(Icons.shield_outlined,
                      size: 15, color: AppColors.gold),
                  label: const Text('Organizer tools',
                      style: TextStyle(fontSize: 12, color: AppColors.gold)),
                  style: OutlinedButton.styleFrom(
                    side: const BorderSide(color: AppColors.gold),
                    padding: AppSpacing.h10v6,
                    minimumSize: const Size(0, 44),
                  ),
                  onPressed: onOpenOrganizerTools,
                ),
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

class TournamentHeroHeader extends StatelessWidget {
  const TournamentHeroHeader({
    super.key,
    required this.tourney,
    this.onRegister,
  });

  final TournamentModel tourney;
  final VoidCallback? onRegister;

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
            padding: AppSpacing.all24,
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
                      label: tournamentStatusLabel(tourney.status),
                      variant: (tourney.status.toLowerCase() == 'completed' ||
                              tourney.status.toLowerCase() == 'ended' ||
                              tourney.status.toLowerCase() == 'archived')
                          ? AppBadgeVariant.jade
                          : (isTournamentLive(tourney.status)
                              ? AppBadgeVariant.crimson
                              : (tourney.status.toLowerCase() == 'paused'
                                  ? AppBadgeVariant.gold
                                  : (tourney.status.toLowerCase() == 'cancelled'
                                      ? AppBadgeVariant.muted
                                      : AppBadgeVariant.azure))),
                    ),
                  ],
                ),
                if (isTournamentRegistrationOpen(tourney.status) &&
                    onRegister != null) ...[
                  const SizedBox(height: 12),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: ElevatedButton.icon(
                      icon: const Icon(Icons.how_to_reg_outlined, size: 16),
                      label: const Text('Register / Edit registration',
                          style: TextStyle(
                              fontSize: 12.5, fontWeight: FontWeight.w700)),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: AppColors.gold,
                        foregroundColor: Colors.black,
                        padding: AppSpacing.h14v10,
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(8)),
                      ),
                      onPressed: onRegister,
                    ),
                  ),
                ],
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
                  padding: AppSpacing.all16,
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
                        _buildMetaItem(
                            'STATUS',
                            tournamentStatusLabel(tourney.status),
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
          _buildPodiumCard('1', '1ST PLACE CHAMPION', first,
              AppColors.podiumGold, AppColors.podiumGoldDeep),
          _buildPodiumCard('2', '2ND PLACE RUNNER-UP', second,
              AppColors.podiumSilver, AppColors.podiumSilverDeep),
          _buildPodiumCard('3', '3RD PLACE BRONZE', third,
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
      padding: AppSpacing.all20,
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
              text: 'Bracket map'),
          Tab(
              icon: Icon(Icons.format_list_numbered, size: 18),
              text: 'Rounds'),
          Tab(
              icon: Icon(Icons.leaderboard_outlined, size: 18),
              text: 'Standings'),
          Tab(
              icon: Icon(Icons.rule_outlined, size: 18),
              text: 'Rules'),
        ],
        onTap: (index) => onTabChanged(),
      ),
    );
  }
}

class TournamentRulesView extends StatelessWidget {
  const TournamentRulesView({super.key});

  static const List<List<String>> _rules = <List<String>>[
    <String>[
      'BYE',
      'With an odd number of teams the lowest seed gets a BYE, advances without a match and keeps all lives. The BYE is shown on the bracket, never hidden.'
    ],
    <String>[
      'Rotation',
      'Teams rotate who plays first in each 3v3 set. The player who sat out last set starts the next set. Captains confirm rotation before the match starts.'
    ],
    <String>[
      'Rematch avoidance',
      'Teams that just played each other are not paired again in the next round if another opponent is available. If unavoidable, the bracket shows Rematch.'
    ],
    <String>[
      '3v3 role rule',
      'Each team of 3 needs 1 healer. A team with no healer cannot start until the organiser confirms an imbalance or a substitute joins.'
    ],
    <String>[
      'Lives',
      'Each team starts with the lives shown on its card. Losing a match costs 1 life. At 0 lives the team is Out and drops to the losers or placement bracket.'
    ],
    <String>[
      'Cooldowns',
      'Breaks between rounds are 5 min after Quarter-finals, 10 min after Semi-finals and 5 min before the Grand Final. Organisers can skip a cooldown.'
    ],
    <String>[
      'Tie-break order',
      '1) Wins. 2) Win percent. 3) Head-to-head result. 4) Lives left. 5) Furthest round reached. 6) Earlier check-in time. Why on the standings shows which rule decided a rank.'
    ],
  ];

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: AppSpacing.all20,
      decoration: BoxDecoration(
        color: AppColors.darkCard,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.darkBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          const Text(
            'How this tournament works',
            style: TextStyle(
              fontSize: 18,
              fontWeight: FontWeight.w800,
              color: AppColors.textPrimaryDark,
            ),
          ),
          const SizedBox(height: 8),
          const Text(
            'Rules organisers apply to every match. If a rule is unclear, ask a judge before the round starts.',
            style: TextStyle(
                fontSize: 13, color: AppColors.textSecondaryDark, height: 1.45),
          ),
          const SizedBox(height: 16),
          ...TournamentRulesView._rules.map(
            (List<String> rule) => Padding(
              padding: const EdgeInsets.only(bottom: 14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(
                    rule[0],
                    style: const TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w700,
                      color: AppColors.textPrimaryDark,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    rule[1],
                    style: const TextStyle(
                      fontSize: 12.5,
                      color: AppColors.textSecondaryDark,
                      height: 1.5,
                    ),
                  ),
                ],
              ),
            ),
          ),
          Container(
            padding: AppSpacing.all12,
            decoration: BoxDecoration(
              color: AppColors.panelInk,
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: AppColors.darkBorder),
            ),
            child: const Text(
              'If a match cannot be played, a team that does not check in loses by No contest and loses 1 life. The match stays on the bracket with its reason.',
              style: TextStyle(
                  fontSize: 12,
                  color: AppColors.textSecondaryDark,
                  height: 1.45),
            ),
          ),
        ],
      ),
    );
  }
}
