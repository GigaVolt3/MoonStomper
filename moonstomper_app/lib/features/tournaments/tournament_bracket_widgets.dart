import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../models/tournament_model.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/empty_state.dart';
import 'tournament_logic.dart';

/// Horizontal bracket tab: rounds as columns with match cards.
///
/// PRJ-87 slice 10: trees moved verbatim from
/// _TournamentScreenState._buildInteractiveBracketView (+ _buildMatchCard,
/// _buildPlayerSlot). The admin gate is evaluated by the screen State and
/// arrives as [canDeclare]; winner declarations route through the callback.
class TournamentBracketView extends StatelessWidget {
  const TournamentBracketView({
    super.key,
    required this.tourney,
    required this.canDeclare,
    required this.onDeclareWinner,
  });

  final TournamentModel tourney;
  final bool canDeclare;
  final void Function(String eventId, String matchId, String winnerKey)
      onDeclareWinner;

  @override
  Widget build(BuildContext context) {
    if (tourney.matches.isEmpty) {
      return Container(
        padding: const EdgeInsets.all(40),
        alignment: Alignment.center,
        child: EmptyState(
          icon: Icons.account_tree_outlined,
          title: 'Tournament Roster Forming',
          message:
              'This tournament currently has ${tourney.participants.length} registered wanderers.\nMatch brackets and seedings will be generated once registrations conclude.',
        ),
      );
    }


    final Map<int, List<TournamentMatchModel>> roundMap =
        <int, List<TournamentMatchModel>>{};
    for (final TournamentMatchModel m in tourney.matches) {
      roundMap.putIfAbsent(m.round, () => <TournamentMatchModel>[]).add(m);
    }

    final List<int> sortedRounds = roundMap.keys.toList()..sort();
    final int maxRound = sortedRounds.isNotEmpty ? sortedRounds.last : 1;

    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      physics: const BouncingScrollPhysics(),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: sortedRounds.map((round) {
            final List<TournamentMatchModel> matches = roundMap[round]!;
            final String roundLabel;
            Color roundColor = AppColors.azure;

            if (round == maxRound && maxRound > 1) {
              roundLabel = '🏆 GRAND FINALS';
              roundColor = AppColors.gold;
            } else if (round == maxRound - 1 && maxRound > 2) {
              roundLabel = '⚔️ SEMIFINALS';
              roundColor = AppColors.coral;
            } else if (round == maxRound - 2 && maxRound > 3) {
              roundLabel = 'QUARTERFINALS';
              roundColor = AppColors.cyan;
            } else {
              roundLabel = 'ROUND $round';
              roundColor = AppColors.textSecondaryDark;
            }

            return Container(
              width: 310,
              margin: const EdgeInsets.only(right: 28),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [

                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                    decoration: BoxDecoration(
                      color: roundColor.withValues(alpha: 0.15),
                      borderRadius: BorderRadius.circular(20),
                      border:
                          Border.all(color: roundColor.withValues(alpha: 0.4)),
                    ),
                    child: Text(
                      roundLabel,
                      style: TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w800,
                        letterSpacing: 1.5,
                        color: roundColor,
                      ),
                      textAlign: TextAlign.center,
                    ),
                  ),
                  const SizedBox(height: 16),


                  ...matches.map((m) {
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 20),
                      child: TournamentMatchCard(
                        match: m,
                        tourney: tourney,
                        canDeclare: canDeclare,
                        onDeclareWinner: onDeclareWinner,
                      ),
                    );
                  }),
                ],
              ),
            );
          }).toList(),
        ),
      ),
    );
  }
}

/// Matches tab: round filter chips and a responsive match grid.
///
/// PRJ-87 slice 10: trees moved verbatim from
/// _TournamentScreenState._buildMatchesView (+ _buildRoundFilterChip).
class TournamentMatchesView extends StatelessWidget {
  const TournamentMatchesView({
    super.key,
    required this.tourney,
    required this.selectedRound,
    required this.canDeclare,
    required this.onRoundSelected,
    required this.onDeclareWinner,
  });

  final TournamentModel tourney;
  final int selectedRound;
  final bool canDeclare;
  final ValueChanged<int> onRoundSelected;
  final void Function(String eventId, String matchId, String winnerKey)
      onDeclareWinner;

  @override
  Widget build(BuildContext context) {
    if (tourney.matches.isEmpty) {
      return Container(
        padding: const EdgeInsets.all(40),
        alignment: Alignment.center,
        child: const EmptyState(
          icon: Icons.sports_martial_arts,
          title: 'No Matches Scheduled',
          message:
              'The match schedule will be populated once registrations close.',
        ),
      );
    }

    final Set<int> distinctRounds = tourney.matches.map((m) => m.round).toSet();
    final List<int> sortedRounds = distinctRounds.toList()..sort();

    final List<TournamentMatchModel> displayedMatches = selectedRound == 0
        ? tourney.matches
        : tourney.matches.where((m) => m.round == selectedRound).toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [

        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            _buildRoundFilterChip(0, 'All Rounds (${tourney.matches.length})'),
            ...sortedRounds.map((r) {
              final int count =
                  tourney.matches.where((m) => m.round == r).length;
              return _buildRoundFilterChip(r, 'Round $r ($count)');
            }),
          ],
        ),
        const SizedBox(height: 16),


        LayoutBuilder(
          builder: (context, constraints) {
            final double width = constraints.maxWidth;
            final int crossAxisCount = width > 800 ? 2 : 1;

            if (crossAxisCount == 1) {
              return Column(
                children: displayedMatches.map((m) {
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 16),
                    child: _card(m),
                  );
                }).toList(),
              );
            }

            final List<Widget> left = <Widget>[];
            final List<Widget> right = <Widget>[];

            for (int i = 0; i < displayedMatches.length; i++) {
              if (i % 2 == 0) {
                left.add(Padding(
                    padding: const EdgeInsets.only(bottom: 16),
                    child: _card(displayedMatches[i])));
              } else {
                right.add(Padding(
                    padding: const EdgeInsets.only(bottom: 16),
                    child: _card(displayedMatches[i])));
              }
            }

            return Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(child: Column(children: left)),
                const SizedBox(width: 16),
                Expanded(child: Column(children: right)),
              ],
            );
          },
        ),
      ],
    );
  }

  Widget _card(TournamentMatchModel m) {
    return TournamentMatchCard(
      match: m,
      tourney: tourney,
      canDeclare: canDeclare,
      onDeclareWinner: onDeclareWinner,
    );
  }

  Widget _buildRoundFilterChip(int round, String label) {
    final bool isSelected = selectedRound == round;
    return InkWell(
      onTap: () => onRoundSelected(round),
      borderRadius: BorderRadius.circular(8),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
        decoration: BoxDecoration(
          color: isSelected ? AppColors.gold : AppColors.darkCard,
          borderRadius: BorderRadius.circular(8),
          border: Border.all(
              color: isSelected ? AppColors.gold : AppColors.darkBorder),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 12.5,
            fontWeight: FontWeight.w700,
            color: isSelected ? Colors.black : AppColors.textPrimaryDark,
          ),
        ),
      ),
    );
  }
}

/// Single match card with both player slots and the winner controls.
///
/// PRJ-87 slice 10: trees moved verbatim from
/// _TournamentScreenState._buildMatchCard (+ _buildPlayerSlot).
class TournamentMatchCard extends StatelessWidget {
  const TournamentMatchCard({
    super.key,
    required this.match,
    required this.tourney,
    required this.canDeclare,
    required this.onDeclareWinner,
  });

  final TournamentMatchModel match;
  final TournamentModel tourney;
  final bool canDeclare;
  final void Function(String eventId, String matchId, String winnerKey)
      onDeclareWinner;

  @override
  Widget build(BuildContext context) {
    final bool isCompleted = match.status.toLowerCase() == 'completed';
    final TournamentPlayerModel? p1 =
        match.players.isNotEmpty ? match.players[0] : null;
    final TournamentPlayerModel? p2 =
        match.players.length > 1 ? match.players[1] : null;

    final bool isP1Winner = isCompleted &&
        p1 != null &&
        (p1.matches(match.winner?.key) || p1.matches(match.winner?.userId));
    final bool isP2Winner = isCompleted &&
        p2 != null &&
        (p2.matches(match.winner?.key) || p2.matches(match.winner?.userId));

    final String matchNum =
        match.id.contains('_') ? match.id.split('_').last : match.id;
    final String matchTitle =
        match.isPlacement ? 'PLACEMENT #$matchNum' : 'MATCH #$matchNum';

    return Container(
      decoration: BoxDecoration(
        color: AppColors.sectionInk,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: isCompleted
              ? AppColors.jade.withValues(alpha: 0.4)
              : AppColors.darkBorder,
          width: 1.2,
        ),
        boxShadow: [
          BoxShadow(
            color: isCompleted
                ? AppColors.jade.withValues(alpha: 0.08)
                : Colors.black.withValues(alpha: 0.35),
            blurRadius: 12,
            offset: const Offset(0, 4),
          ),
        ],
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [

          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: BoxDecoration(
              color: Colors.black.withValues(alpha: 0.3),
              border:
                  const Border(bottom: BorderSide(color: AppColors.slateDivider)),
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  matchTitle,
                  style: const TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                    letterSpacing: 0.8,
                    color: AppColors.coral,
                  ),
                ),
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                  decoration: BoxDecoration(
                    color: isCompleted
                        ? AppColors.jade.withValues(alpha: 0.15)
                        : (match.status.toLowerCase() == 'in_progress'
                            ? AppColors.gold.withValues(alpha: 0.15)
                            : AppColors.cyan.withValues(alpha: 0.15)),
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Text(
                    match.status.toUpperCase(),
                    style: TextStyle(
                      fontSize: 10,
                      fontWeight: FontWeight.w700,
                      color: isCompleted
                          ? AppColors.jade
                          : (match.status.toLowerCase() == 'in_progress'
                              ? AppColors.gold
                              : AppColors.cyan),
                    ),
                  ),
                ),
              ],
            ),
          ),


          _buildPlayerSlot(
            player: p1,
            isWinner: isP1Winner,
            isLoser: isCompleted && !isP1Winner,
            score: match.score,
            lives: tourney.maxLives,
          ),


          Container(
            padding: const EdgeInsets.symmetric(vertical: 2),
            color: Colors.black.withValues(alpha: 0.2),
            alignment: Alignment.center,
            child: const Text(
              'VS',
              style: TextStyle(
                  fontSize: 10,
                  fontWeight: FontWeight.w800,
                  letterSpacing: 2,
                  color: AppColors.textMutedDark),
            ),
          ),


          _buildPlayerSlot(
            player: p2,
            isWinner: isP2Winner,
            isLoser: isCompleted && !isP2Winner,
            score: match.score,
            lives: tourney.maxLives,
          ),


          if (!isCompleted && canDeclare) ...[
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: const BoxDecoration(
                color: AppColors.mediaInk,
                border: Border(top: BorderSide(color: AppColors.slateDivider)),
              ),
              child: Row(
                children: [
                  const Text('Declare Winner: ',
                      style: TextStyle(
                          fontSize: 11.5, color: AppColors.textSecondaryDark)),
                  const SizedBox(width: 8),
                  if (p1 != null)
                    InkWell(
                      onTap: () =>
                          onDeclareWinner(tourney.eventId, match.id, p1.key),
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 8, vertical: 4),
                        decoration: BoxDecoration(
                          color: AppColors.jade.withValues(alpha: 0.15),
                          borderRadius: BorderRadius.circular(6),
                          border: Border.all(
                              color: AppColors.jade.withValues(alpha: 0.3)),
                        ),
                        child: Text(p1.ign,
                            style: const TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w700,
                                color: AppColors.jade)),
                      ),
                    ),
                  const SizedBox(width: 6),
                  if (p2 != null)
                    InkWell(
                      onTap: () =>
                          onDeclareWinner(tourney.eventId, match.id, p2.key),
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 8, vertical: 4),
                        decoration: BoxDecoration(
                          color: AppColors.jade.withValues(alpha: 0.15),
                          borderRadius: BorderRadius.circular(6),
                          border: Border.all(
                              color: AppColors.jade.withValues(alpha: 0.3)),
                        ),
                        child: Text(p2.ign,
                            style: const TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w700,
                                color: AppColors.jade)),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildPlayerSlot({
    required TournamentPlayerModel? player,
    required bool isWinner,
    required bool isLoser,
    required String? score,
    required int lives,
  }) {
    Color slotBg = Colors.transparent;
    Border? leftBorder;

    if (isWinner) {
      slotBg = AppColors.emerald.withValues(alpha: 0.12);
      leftBorder =
          const Border(left: BorderSide(color: AppColors.emerald, width: 3.5));
    } else if (isLoser) {
      slotBg = AppColors.alizarin.withValues(alpha: 0.06);
    }

    final String displayName = player?.display ?? (player?.ign ?? 'BYE / TBD');

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: slotBg,
        border: leftBorder,
      ),
      child: Row(
        children: [

          if (lives > 0) ...[
            Text(
              isLoser ? '💔' : '🤍',
              style: const TextStyle(fontSize: 13),
            ),
            const SizedBox(width: 6),
          ],


          Expanded(
            child: Text(
              displayName,
              style: TextStyle(
                fontSize: 13,
                fontWeight: isWinner ? FontWeight.w800 : FontWeight.w600,
                color: isLoser
                    ? AppColors.textMutedDark
                    : (isWinner ? Colors.white : AppColors.textPrimaryDark),
                decoration: isLoser ? TextDecoration.lineThrough : null,
              ),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ),


          if (isWinner) ...[
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
              decoration: BoxDecoration(
                color: AppColors.emerald.withValues(alpha: 0.2),
                borderRadius: BorderRadius.circular(6),
              ),
              child: const Row(
                children: [
                  Icon(Icons.emoji_events, size: 12, color: AppColors.emerald),
                  SizedBox(width: 3),
                  Text('WIN',
                      style: TextStyle(
                          fontSize: 10,
                          fontWeight: FontWeight.w800,
                          color: AppColors.emerald)),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// Standings tab: ranked participant list.
///
/// PRJ-87 slice 10: tree moved verbatim from
/// _TournamentScreenState._buildStandingsView; sorting lives in
/// sortParticipantsForStandings.
class TournamentStandingsView extends StatelessWidget {
  const TournamentStandingsView({
    super.key,
    required this.tourney,
  });

  final TournamentModel tourney;

  @override
  Widget build(BuildContext context) {
    if (tourney.participants.isEmpty) {
      return Container(
        padding: const EdgeInsets.all(40),
        alignment: Alignment.center,
        child: const EmptyState(
          icon: Icons.leaderboard_outlined,
          title: 'No Standings Recorded',
          message:
              'Standings will update in real time as match outcomes are confirmed.',
        ),
      );
    }

    final List<TournamentParticipantModel> sortedParticipants =
        sortParticipantsForStandings(tourney);

    return Container(
      decoration: BoxDecoration(
        color: AppColors.darkCard,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.darkBorder),
      ),
      clipBehavior: Clip.antiAlias,
      child: ListView.separated(
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        itemCount: sortedParticipants.length,
        separatorBuilder: (_, __) => const Divider(height: 1),
        itemBuilder: (context, idx) {
          final TournamentParticipantModel p = sortedParticipants[idx];
          final int rank = p.finalPlacement > 0 ? p.finalPlacement : idx + 1;

          Widget rankBadge;
          if (rank == 1) {
            rankBadge = const Text('🥇', style: TextStyle(fontSize: 20));
          } else if (rank == 2) {
            rankBadge = const Text('🥈', style: TextStyle(fontSize: 20));
          } else if (rank == 3) {
            rankBadge = const Text('🥉', style: TextStyle(fontSize: 20));
          } else {
            rankBadge = CircleAvatar(
              radius: 12,
              backgroundColor: Colors.white.withValues(alpha: 0.08),
              child: Text(
                '$rank',
                style: const TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                    color: AppColors.textSecondaryDark),
              ),
            );
          }

          return ListTile(
            leading: SizedBox(width: 36, child: Center(child: rankBadge)),
            title: Row(
              children: [
                Text(p.display,
                    style: const TextStyle(
                        fontSize: 14, fontWeight: FontWeight.w700)),
                if (p.uid != null && p.uid!.isNotEmpty) ...[
                  const SizedBox(width: 8),
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                    decoration: BoxDecoration(
                      color: AppColors.gold.withValues(alpha: 0.15),
                      borderRadius: BorderRadius.circular(4),
                    ),
                    child: Text('UID: ${p.uid}',
                        style: const TextStyle(
                            fontSize: 10,
                            fontWeight: FontWeight.w700,
                            color: AppColors.gold)),
                  ),
                ],
              ],
            ),
            subtitle: Text(
              p.finalPlacement > 0
                  ? 'Finished: #${p.finalPlacement}'
                  : (tourney.status == 'completed'
                      ? 'Final Standings'
                      : 'Active Contestant'),
              style: const TextStyle(
                  fontSize: 12, color: AppColors.textSecondaryDark),
            ),
            trailing: Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
              decoration: BoxDecoration(
                color: AppColors.jade.withValues(alpha: 0.15),
                borderRadius: BorderRadius.circular(6),
              ),
              child: Text(
                '${p.wins}W - ${p.losses}L',
                style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: AppColors.jade),
              ),
            ),
          );
        },
      ),
    );
  }
}

/// Championship archive tab: completed tournaments list.
///
/// PRJ-87 slice 10: tree moved verbatim from
/// _TournamentScreenState._buildArchiveView.
class TournamentArchiveView extends StatelessWidget {
  const TournamentArchiveView({
    super.key,
    required this.historyTournaments,
    required this.onSwitch,
  });

  final List<TournamentModel> historyTournaments;
  final ValueChanged<String> onSwitch;

  @override
  Widget build(BuildContext context) {
    if (historyTournaments.isEmpty) {
      return Container(
        padding: const EdgeInsets.all(40),
        alignment: Alignment.center,
        child: const EmptyState(
          icon: Icons.history_edu_outlined,
          title: 'No Completed Tournaments in Archive',
          message:
              'Historical brackets and champions will be permanently preserved here upon tournament conclusion.',
        ),
      );
    }

    return Column(
      children: historyTournaments.map((t) {
        return Padding(
          padding: const EdgeInsets.only(bottom: 14),
          child: InkWell(
            onTap: () => onSwitch(t.eventId),
            borderRadius: BorderRadius.circular(12),
            child: Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: AppColors.darkCard,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: AppColors.darkBorder),
              ),
              child: Row(
                children: [
                  const Text('🏆', style: TextStyle(fontSize: 28)),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(t.title,
                            style: const TextStyle(
                                fontSize: 15, fontWeight: FontWeight.w700)),
                        const SizedBox(height: 4),
                        Text(
                          '${t.format.toUpperCase()} • ${t.totalParticipants} Contestants • ${t.reward ?? "Grand Jianghu Prize"}',
                          style: const TextStyle(
                              fontSize: 12, color: AppColors.textSecondaryDark),
                        ),
                      ],
                    ),
                  ),
                  const AppBadge(
                      label: 'ARCHIVE', variant: AppBadgeVariant.gold),
                  const SizedBox(width: 8),
                  const Icon(Icons.chevron_right,
                      color: AppColors.textSecondaryDark),
                ],
              ),
            ),
          ),
        );
      }).toList(),
    );
  }
}
