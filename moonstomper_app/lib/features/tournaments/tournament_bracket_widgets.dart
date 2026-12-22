import '../../core/utils/formatters.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/tournament_model.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_overlay.dart';
import '../../widgets/empty_state.dart';
import 'tournament_logic.dart';
import '../../core/theme/app_typography.dart';

class TournamentBracketView extends StatefulWidget {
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
  State<TournamentBracketView> createState() => _TournamentBracketViewState();
}

class _TournamentBracketViewState extends State<TournamentBracketView> {
  final TransformationController _controller = TransformationController();
  bool _traceMode = false;
  String? _traceKey;
  double _zoom = 1.0;

  @override
  void initState() {
    super.initState();
    _controller.addListener(_syncZoom);
  }

  @override
  void dispose() {
    _controller.removeListener(_syncZoom);
    _controller.dispose();
    super.dispose();
  }

  void _syncZoom() {
    final double next = _controller.value.getMaxScaleOnAxis();
    if ((next - _zoom).abs() > 0.01 && mounted) setState(() => _zoom = next);
  }

  void _setZoom(double value) {
    final double clamped = value.clamp(0.5, 2.0);
    _controller.value = Matrix4.identity()
      ..scaleByDouble(clamped, clamped, 1, 1);
  }

  @override
  Widget build(BuildContext context) {
    final TournamentModel tourney = widget.tourney;
    if (tourney.matches.isEmpty) {
      return Container(
        padding: const EdgeInsets.all(40),
        alignment: Alignment.center,
        child: EmptyState(
          icon: Icons.account_tree_outlined,
          title: 'No bracket yet',
          message:
              '${tourney.participants.length} signed up so far. The bracket appears when registration closes.',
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
    const double columnWidth = 338;
    final double contentWidth = sortedRounds.length * columnWidth;

    return LayoutBuilder(builder: (context, constraints) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Wrap(
            spacing: 8,
            runSpacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: <Widget>[
              OutlinedButton(
                onPressed: () => _setZoom(_zoom - 0.15),
                child: const Text('Smaller'),
              ),
              Text('${(_zoom * 100).round()}%',
                  style:
                      TextStyle(fontSize: 12, color: AppColors.textSecondary)),
              OutlinedButton(
                onPressed: () => _setZoom(_zoom + 0.15),
                child: const Text('Larger'),
              ),
              TextButton(
                onPressed: () {
                  final double fit = constraints.maxWidth / contentWidth;
                  _setZoom(fit.clamp(0.5, 1.0));
                },
                child: const Text('Fit'),
              ),
              TextButton(
                onPressed: () => _setZoom(1.0),
                child: const Text('Reset'),
              ),
              FilterChip(
                label: const Text('Trace path'),
                selected: _traceMode,
                onSelected: (bool on) => setState(() {
                  _traceMode = on;
                  if (!on) _traceKey = null;
                }),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            _traceMode
                ? (_traceKey == null
                    ? 'Tap a player name to highlight their route to the final.'
                    : 'Tracing one route through the bracket.')
                : 'Drag or scroll the map to pan. Hearts show lives left; BYE advances without a match.',
            style: TextStyle(fontSize: 12, color: AppColors.textMuted),
          ),
          const SizedBox(height: 10),
          // Bordered map: gestures inside zoom and pan it, the margin around it
          // scrolls the page.
          Container(
            key: const ValueKey<String>('bracket-map-box'),
            height:
                (MediaQuery.sizeOf(context).height * 0.6).clamp(320.0, 520.0),
            margin: const EdgeInsets.symmetric(horizontal: 16),
            clipBehavior: Clip.antiAlias,
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(12),
            ),
            foregroundDecoration: BoxDecoration(
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: AppColors.azure, width: 2),
            ),
            // Claim the mouse wheel so the page does not scroll with the zoom.
            child: Listener(
              onPointerSignal: (PointerSignalEvent event) {
                if (event is PointerScrollEvent) {
                  GestureBinding.instance.pointerSignalResolver
                      .register(event, (_) {});
                }
              },
              // A smaller touch slop lets the map win drags over the page scroll.
              child: MediaQuery(
                data: MediaQuery.of(context).copyWith(
                  gestureSettings: const DeviceGestureSettings(touchSlop: 4),
                ),
                child: InteractiveViewer(
                  transformationController: _controller,
                  constrained: false,
                  minScale: 0.5,
                  maxScale: 2.0,
                  boundaryMargin: const EdgeInsets.all(80),
                  child: Padding(
                    padding: AppSpacing.v8,
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: sortedRounds.map((round) {
                        final List<TournamentMatchModel> matches =
                            roundMap[round]!;
                        Color roundColor = AppColors.azure;
                        if (round == maxRound && maxRound > 1) {
                          roundColor = AppColors.gold;
                        } else if (round == maxRound - 1 && maxRound > 2) {
                          roundColor = AppColors.coral;
                        } else if (round == maxRound - 2 && maxRound > 3) {
                          roundColor = AppColors.cyan;
                        }

                        return Container(
                          width: 310,
                          margin: const EdgeInsets.only(right: 28),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: <Widget>[
                              Container(
                                padding: AppSpacing.h14v8,
                                decoration: BoxDecoration(
                                  color: roundColor.withValues(alpha: 0.15),
                                  borderRadius: BorderRadius.circular(20),
                                  border: Border.all(
                                      color: roundColor.withValues(alpha: 0.4)),
                                ),
                                child: Text(
                                  Formatters.sentence(
                                      roundLabelFor(round, maxRound)),
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w800,
                                    letterSpacing: 1.5,
                                    color: roundColor,
                                  ),
                                  textAlign: TextAlign.center,
                                ),
                              ),
                              const SizedBox(height: 16),
                              ...matches.map((m) {
                                final bool traced = _traceKey != null &&
                                    m.players.any((p) => p.key == _traceKey);
                                return Padding(
                                  padding: AppSpacing.bottom20,
                                  child: TournamentMatchCard(
                                    match: m,
                                    tourney: tourney,
                                    canDeclare: widget.canDeclare,
                                    onDeclareWinner: widget.onDeclareWinner,
                                    traced: traced,
                                    traceMode: _traceMode,
                                    onTrace: (String key) =>
                                        setState(() => _traceKey = key),
                                  ),
                                );
                              }),
                            ],
                          ),
                        );
                      }).toList(),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      );
    });
  }
}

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
          title: 'No matches scheduled',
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
                    padding: AppSpacing.bottom16,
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
                    padding: AppSpacing.bottom16,
                    child: _card(displayedMatches[i])));
              } else {
                right.add(Padding(
                    padding: AppSpacing.bottom16,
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
        padding: AppSpacing.h14v8,
        decoration: BoxDecoration(
          color: isSelected ? AppColors.gold : AppColors.card,
          borderRadius: BorderRadius.circular(8),
          border:
              Border.all(color: isSelected ? AppColors.gold : AppColors.border),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.w700,
            color: isSelected ? AppColors.onAccent : AppColors.text,
          ),
        ),
      ),
    );
  }
}

class TournamentMatchCard extends StatelessWidget {
  const TournamentMatchCard({
    super.key,
    required this.match,
    required this.tourney,
    required this.canDeclare,
    required this.onDeclareWinner,
    this.traced = false,
    this.traceMode = false,
    this.onTrace,
  });

  final TournamentMatchModel match;
  final TournamentModel tourney;
  final bool canDeclare;
  final void Function(String eventId, String matchId, String winnerKey)
      onDeclareWinner;
  final bool traced;
  final bool traceMode;
  final void Function(String playerKey)? onTrace;

  Future<void> _confirmDeclareWinner(
    BuildContext context,
    TournamentPlayerModel player,
  ) async {
    final bool? approved = await showAppDialog<bool>(
      context,
      title: 'Declare winner?',
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            Text(
              'Mark ${player.ign} as the winner of this match?',
              style: TextStyle(fontSize: 14, color: AppColors.text),
            ),
            const SizedBox(height: 16),
            AppButton(
              label: 'Declare winner',
              onPressed: () => Navigator.of(context).pop(true),
            ),
            const SizedBox(height: 8),
            AppButton(
              label: 'Cancel',
              variant: AppButtonVariant.ghost,
              onPressed: () => Navigator.of(context).pop(false),
            ),
          ],
        ),
      ),
    );
    if (approved == true) {
      onDeclareWinner(tourney.eventId, match.id, player.key);
    }
  }

  TournamentParticipantModel? _participantFor(TournamentPlayerModel? player) {
    if (player == null) return null;
    for (final TournamentParticipantModel p in tourney.participants) {
      if (player.matches(p.userId) || player.matches(p.uid)) return p;
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final bool isCompleted = match.status.toLowerCase() == 'completed';
    final bool isCancelled = match.isCancelled;
    final int maxRound = maxRoundFor(tourney);
    final String roundLabel = roundLabelFor(match.round, maxRound);
    final bool cooldownActive =
        match.cooldownUntil > DateTime.now().millisecondsSinceEpoch &&
            !isCompleted &&
            !isCancelled &&
            !match.isBye;
    String statusLabel;
    if (isCancelled) {
      statusLabel = 'No Contest';
    } else if (isCompleted) {
      statusLabel = 'Completed';
    } else if (match.isBye) {
      statusLabel = 'Auto-advance';
    } else if (cooldownActive) {
      final int remMs =
          match.cooldownUntil - DateTime.now().millisecondsSinceEpoch;
      final int remMin = remMs ~/ 60000;
      final int remSec = (remMs % 60000) ~/ 1000;
      statusLabel = 'Break $remMin:${remSec.toString().padLeft(2, '0')}';
    } else if (match.status.toLowerCase() == 'pending') {
      statusLabel = 'Scheduled';
    } else {
      statusLabel = Formatters.sentence(match.status);
    }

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
    final String matchTitle = match.isPlacement
        ? 'PLACEMENT #$matchNum'
        : '$roundLabel · MATCH #$matchNum';

    return Container(
      decoration: BoxDecoration(
        color: AppColors.sectionInk,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: traced
              ? AppColors.gold
              : (isCompleted
                  ? AppColors.jade.withValues(alpha: 0.4)
                  : AppColors.border),
          width: traced ? 2 : 1.2,
        ),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Container(
            padding: AppSpacing.h12v8,
            decoration: BoxDecoration(
              color: AppColors.surface,
              border: Border(bottom: BorderSide(color: AppColors.slateDivider)),
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: <Widget>[
                Flexible(
                  child: Text(
                    matchTitle,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w800,
                      letterSpacing: 0.8,
                      color: AppColors.coral,
                    ),
                  ),
                ),
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                  decoration: BoxDecoration(
                    color: isCancelled
                        ? AppColors.alizarin.withValues(alpha: 0.15)
                        : (isCompleted
                            ? AppColors.jade.withValues(alpha: 0.15)
                            : AppColors.gold.withValues(alpha: 0.15)),
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Text(
                    statusLabel,
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: isCancelled
                          ? AppColors.alizarin
                          : (isCompleted ? AppColors.jade : AppColors.gold),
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
            participant: _participantFor(p1),
            isBye: p1?.isBye ?? false,
          ),
          Container(
            padding: const EdgeInsets.symmetric(vertical: 2),
            color: AppColors.surface,
            alignment: Alignment.center,
            child: Text(
              'VS',
              style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w800,
                  letterSpacing: 2,
                  color: AppColors.textMuted),
            ),
          ),
          _buildPlayerSlot(
            player: p2,
            isWinner: isP2Winner,
            isLoser: isCompleted && !isP2Winner,
            score: match.score,
            lives: tourney.maxLives,
            participant: _participantFor(p2),
            isBye: p2?.isBye ?? false,
          ),
          if (!isCompleted && canDeclare) ...[
            Container(
              padding: AppSpacing.h10v8,
              decoration: BoxDecoration(
                color: AppColors.mediaInk,
                border: Border(top: BorderSide(color: AppColors.slateDivider)),
              ),
              child: Row(
                children: [
                  Text('Declare winner: ',
                      style: TextStyle(
                          fontSize: 12, color: AppColors.textSecondary)),
                  const SizedBox(width: 8),
                  if (p1 != null)
                    InkWell(
                      onTap: () => _confirmDeclareWinner(context, p1),
                      child: Container(
                        padding: AppSpacing.h8v4,
                        decoration: BoxDecoration(
                          color: AppColors.jade.withValues(alpha: 0.15),
                          borderRadius: BorderRadius.circular(6),
                          border: Border.all(
                              color: AppColors.jade.withValues(alpha: 0.3)),
                        ),
                        child: Text(p1.ign,
                            style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w700,
                                color: AppColors.jade)),
                      ),
                    ),
                  const SizedBox(width: 6),
                  if (p2 != null)
                    InkWell(
                      onTap: () => _confirmDeclareWinner(context, p2),
                      child: Container(
                        padding: AppSpacing.h8v4,
                        decoration: BoxDecoration(
                          color: AppColors.jade.withValues(alpha: 0.15),
                          borderRadius: BorderRadius.circular(6),
                          border: Border.all(
                              color: AppColors.jade.withValues(alpha: 0.3)),
                        ),
                        child: Text(p2.ign,
                            style: TextStyle(
                                fontSize: 12,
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
    TournamentParticipantModel? participant,
    bool isBye = false,
  }) {
    Color slotBg = Colors.transparent;
    Border? leftBorder;

    if (isWinner) {
      slotBg = AppColors.emerald.withValues(alpha: 0.12);
      leftBorder =
          Border(left: BorderSide(color: AppColors.emerald, width: 3.5));
    } else if (isLoser) {
      slotBg = AppColors.alizarin.withValues(alpha: 0.06);
    }

    final String displayName = player?.display ?? 'BYE / TBD';
    final int livesLeft =
        (lives - (participant?.losses ?? 0)).clamp(0, lives).toInt();

    final Widget row = Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: slotBg,
        border: leftBorder,
      ),
      child: Row(
        children: <Widget>[
          if (!isBye) ...<Widget>[
            Row(
              mainAxisSize: MainAxisSize.min,
              children: List<Widget>.generate(
                lives,
                (int i) => Icon(
                  i < livesLeft ? Icons.favorite : Icons.favorite_border,
                  size: 13,
                  color:
                      i < livesLeft ? AppColors.crimson : AppColors.textMuted,
                ),
              ),
            ),
            const SizedBox(width: 6),
          ],
          Expanded(
            child: Text(
              displayName,
              style: TextStyle(
                fontSize: 14,
                fontWeight: isWinner ? FontWeight.w800 : FontWeight.w600,
                color: isLoser ? AppColors.textMuted : (AppColors.text),
                decoration: isLoser ? TextDecoration.lineThrough : null,
              ),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ),
          if (isBye)
            Container(
              padding: AppSpacing.h6v2,
              decoration: BoxDecoration(
                color: AppColors.azure.withValues(alpha: 0.2),
                borderRadius: BorderRadius.circular(6),
              ),
              child: Text('BYE',
                  style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w800,
                      color: AppColors.azure)),
            )
          else if (isWinner)
            Container(
              padding: AppSpacing.h6v2,
              decoration: BoxDecoration(
                color: AppColors.emerald.withValues(alpha: 0.2),
                borderRadius: BorderRadius.circular(6),
              ),
              child: Row(
                children: <Widget>[
                  Icon(Icons.emoji_events, size: 12, color: AppColors.emerald),
                  SizedBox(width: 3),
                  Text('WIN',
                      style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w800,
                          color: AppColors.emerald)),
                ],
              ),
            )
          else if (isLoser)
            Container(
              padding: AppSpacing.h6v2,
              decoration: BoxDecoration(
                color: AppColors.alizarin.withValues(alpha: 0.15),
                borderRadius: BorderRadius.circular(6),
              ),
              child: Text('Out',
                  style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: AppColors.alizarin)),
            ),
        ],
      ),
    );

    if (traceMode && player != null && onTrace != null) {
      return InkWell(
        onTap: () => onTrace!(player.key),
        child: row,
      );
    }
    return row;
  }
}

class TournamentPlayersView extends StatelessWidget {
  const TournamentPlayersView({super.key, required this.tourney});

  final TournamentModel tourney;

  @override
  Widget build(BuildContext context) {
    final List<TournamentParticipantModel> players =
        tourney.participants.where((p) => p.status == 'accepted').toList();
    if (players.isEmpty) {
      return const Padding(
        padding: EdgeInsets.all(40),
        child: EmptyState(
          icon: Icons.group_outlined,
          title: 'No players yet',
          message: 'Players appear here once they register.',
        ),
      );
    }
    return Material(
      color: AppColors.card,
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: BorderSide(color: AppColors.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Padding(
            padding: AppSpacing.all16,
            child: Text(
              'Players (${players.length})',
              style: TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w800,
                  color: AppColors.text),
            ),
          ),
          for (final TournamentParticipantModel p in players)
            ListTile(
              leading: const Icon(Icons.person_outline),
              title: Text(p.display),
              subtitle: (p.uid ?? '').isEmpty ? null : Text('UID ${p.uid}'),
            ),
        ],
      ),
    );
  }
}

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
          title: 'No standings recorded',
          message:
              'Standings will update in real time as match outcomes are confirmed.',
        ),
      );
    }

    final List<TournamentParticipantModel> ranked =
        rankedParticipantsFor(tourney);
    final List<TournamentParticipantModel> unavailable =
        unavailableParticipantsFor(tourney);
    final int maxRound = maxRoundFor(tourney);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        if (ranked.isNotEmpty) _podium(context, ranked, maxRound),
        const SizedBox(height: 16),
        Container(
          decoration: BoxDecoration(
            color: AppColors.card,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: AppColors.border),
          ),
          clipBehavior: Clip.antiAlias,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              Padding(
                padding: AppSpacing.all16,
                child: Row(
                  children: <Widget>[
                    Icon(Icons.leaderboard, size: 18, color: AppColors.gold),
                    SizedBox(width: 8),
                    Text('Scoreboard',
                        style: TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w800,
                            color: AppColors.text)),
                  ],
                ),
              ),
              if (ranked.isEmpty)
                Padding(
                  padding: EdgeInsets.fromLTRB(16, 0, 16, 16),
                  child: Text('Everyone is currently unavailable or pending.',
                      style: TextStyle(
                          fontSize: 14, color: AppColors.textSecondary)),
                ),
              ...List<Widget>.generate(ranked.length, (int idx) {
                final TournamentParticipantModel p = ranked[idx];
                final int rank =
                    p.finalPlacement > 0 ? p.finalPlacement : idx + 1;
                return _scoreboardRow(context, p, rank, ranked, maxRound);
              }),
            ],
          ),
        ),
        if (unavailable.isNotEmpty) ...<Widget>[
          const SizedBox(height: 16),
          Container(
            padding: AppSpacing.all16,
            decoration: BoxDecoration(
              color: AppColors.card,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: AppColors.border),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text('Unavailable',
                    style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                        color: AppColors.text)),
                const SizedBox(height: 4),
                Text(
                  'People who are not ranked right now, and why. They are not put at the bottom of the scoreboard.',
                  style:
                      TextStyle(fontSize: 14, color: AppColors.textSecondary),
                ),
                const SizedBox(height: 10),
                ...unavailable.map((TournamentParticipantModel p) => Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Row(
                        children: <Widget>[
                          Icon(Icons.person_outline,
                              size: 18, color: AppColors.textMuted),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: <Widget>[
                                Text(p.display,
                                    style: const TextStyle(
                                        fontSize: 14,
                                        fontWeight: FontWeight.w600)),
                                Text(unavailableReasonFor(p.status),
                                    style: TextStyle(
                                        fontSize: 12,
                                        color: AppColors.textMuted)),
                              ],
                            ),
                          ),
                          Container(
                            padding: AppSpacing.h8v3,
                            decoration: BoxDecoration(
                              color: AppColors.gold.withValues(alpha: 0.12),
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: Text(
                              'Unavailable · ${p.status}',
                              style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w700,
                                  color: AppColors.gold),
                            ),
                          ),
                        ],
                      ),
                    )),
              ],
            ),
          ),
        ],
      ],
    );
  }

  Widget _podium(BuildContext context, List<TournamentParticipantModel> ranked,
      int maxRound) {
    final List<TournamentParticipantModel> top =
        ranked.take(3).toList(growable: false);
    return LayoutBuilder(builder: (context, constraints) {
      final bool compact = constraints.maxWidth < 650;
      final List<Widget> cards = <Widget>[];
      for (int i = 0; i < top.length; i++) {
        final TournamentParticipantModel p = top[i];
        cards.add(Container(
          padding: AppSpacing.all16,
          decoration: BoxDecoration(
            color: AppColors.panelInk,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
                color: i == 0 ? AppColors.gold : AppColors.border,
                width: i == 0 ? 1.5 : 1),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Text('${i + 1}',
                  style: TextStyle(
                      fontSize: 24,
                      fontWeight: FontWeight.w800,
                      color: i == 0 ? AppColors.gold : AppColors.coral)),
              const SizedBox(height: 4),
              Text(p.display,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w800,
                      color: AppColors.text)),
              const SizedBox(height: 4),
              Text(
                'W ${p.wins} · L ${p.losses} · ${winPercentFor(p)}% wins',
                style: TextStyle(fontSize: 12, color: AppColors.textSecondary),
              ),
              const SizedBox(height: 2),
              Text(
                'Furthest round: ${roundLabelFor(furthestRoundFor(tourney, p), maxRound)}',
                style: TextStyle(fontSize: 12, color: AppColors.textSecondary),
              ),
              if (i == 0)
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: <Widget>[
                      Icon(Icons.emoji_events, size: 14, color: AppColors.gold),
                      SizedBox(width: 4),
                      Text('Top seed',
                          style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                              color: AppColors.gold)),
                    ],
                  ),
                ),
            ],
          ),
        ));
      }
      if (compact) {
        return Column(
          children: cards
              .map((Widget c) =>
                  Padding(padding: const EdgeInsets.only(bottom: 10), child: c))
              .toList(),
        );
      }
      return Row(
        children: cards
            .map((Widget c) => Expanded(child: c))
            .toList()
            .expand((Widget c) => <Widget>[c, const SizedBox(width: 12)])
            .toList()
          ..removeLast(),
      );
    });
  }

  Widget _scoreboardRow(BuildContext context, TournamentParticipantModel p,
      int rank, List<TournamentParticipantModel> ranked, int maxRound) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      decoration: BoxDecoration(
        border: Border(top: BorderSide(color: AppColors.border)),
      ),
      child: Row(
        children: <Widget>[
          CircleAvatar(
            radius: 12,
            backgroundColor: rank == 1 ? AppColors.gold : AppColors.border,
            child: Text('$rank',
                style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w800,
                    color: rank == 1
                        ? AppColors.onAccent
                        : AppColors.textSecondary)),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Row(
                  children: <Widget>[
                    Flexible(
                      child: Text(p.display,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                              fontSize: 14, fontWeight: FontWeight.w700)),
                    ),
                    if (p.uid != null && p.uid!.isNotEmpty) ...<Widget>[
                      const SizedBox(width: 6),
                      Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 6, vertical: 1),
                        decoration: BoxDecoration(
                          color: AppColors.gold.withValues(alpha: 0.15),
                          borderRadius: BorderRadius.circular(4),
                        ),
                        child: Text('UID ${p.uid}',
                            style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w700,
                                color: AppColors.gold)),
                      ),
                    ],
                  ],
                ),
                Text(
                  'W ${p.wins} · L ${p.losses} · ${winPercentFor(p)}% · Furthest ${roundLabelFor(furthestRoundFor(tourney, p), maxRound)}',
                  style:
                      TextStyle(fontSize: 12, color: AppColors.textSecondary),
                ),
              ],
            ),
          ),
          TextButton(
            onPressed: () => _showWhy(context, p, rank, ranked, maxRound),
            child: const Text('Why'),
          ),
          TextButton(
            onPressed: () => _showHistory(context, p, maxRound),
            child: const Text('History'),
          ),
        ],
      ),
    );
  }

  void _showWhy(BuildContext context, TournamentParticipantModel p, int rank,
      List<TournamentParticipantModel> ranked, int maxRound) {
    final int index = ranked.indexOf(p);
    final TournamentParticipantModel? above =
        index > 0 ? ranked[index - 1] : null;
    String decided;
    if (above == null) {
      decided = 'This is the top rank. Nobody is above ${p.display}.';
    } else if (above.wins != p.wins) {
      decided =
          'Wins decided it. ${above.display} has ${above.wins} wins and ${p.display} has ${p.wins}.';
    } else if (winPercentFor(above) != winPercentFor(p)) {
      decided =
          'Win percent decided it. ${above.display} wins ${winPercentFor(above)}% and ${p.display} wins ${winPercentFor(p)}%.';
    } else if (furthestRoundFor(tourney, above) !=
        furthestRoundFor(tourney, p)) {
      decided =
          'Furthest round decided it. ${above.display} reached ${roundLabelFor(furthestRoundFor(tourney, above), maxRound)}.';
    } else {
      decided =
          'These players are tied on wins, win percent and furthest round. Earlier check-in decides the order.';
    }

    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppColors.card,
      builder: (BuildContext ctx) => SafeArea(
        child: SingleChildScrollView(
          padding: AppSpacing.all20,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              Text('Why ${p.display} is rank $rank',
                  style: TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w800,
                      color: AppColors.text)),
              const SizedBox(height: 12),
              Container(
                padding: AppSpacing.all12,
                decoration: BoxDecoration(
                  color: AppColors.azure.withValues(alpha: 0.1),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Text(decided,
                    style: TextStyle(
                        fontSize: 14, color: AppColors.text, height: 1.45)),
              ),
              const SizedBox(height: 12),
              _whyRow('1 · Wins', '${p.wins} wins'),
              _whyRow('2 · Win percent', '${winPercentFor(p)}%'),
              _whyRow('3 · Head-to-head', 'Used only when wins are equal.'),
              _whyRow('4 · Lives left, then furthest round',
                  'Furthest: ${roundLabelFor(furthestRoundFor(tourney, p), maxRound)}'),
              const SizedBox(height: 8),
              Text(
                'Full order: wins, win percent, head-to-head, lives left, furthest round, earlier check-in.',
                style: TextStyle(fontSize: 12, color: AppColors.textMuted),
              ),
              const SizedBox(height: 12),
              OutlinedButton(
                onPressed: () => Navigator.of(ctx).pop(),
                child: const Text('Back to standings'),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _whyRow(String title, String detail) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(title,
              style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w700,
                  color: AppColors.text)),
          Text(detail,
              style: TextStyle(fontSize: 12, color: AppColors.textSecondary)),
        ],
      ),
    );
  }

  void _showHistory(
      BuildContext context, TournamentParticipantModel p, int maxRound) {
    final List<TournamentMatchModel> history =
        matchesForParticipant(tourney, p);
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppColors.card,
      builder: (BuildContext ctx) => SafeArea(
        child: SingleChildScrollView(
          padding: AppSpacing.all20,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              Text('${p.display} · match history',
                  style: TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w800,
                      color: AppColors.text)),
              const SizedBox(height: 4),
              Text('UID ${p.uid ?? p.userId}',
                  style: TextStyle(fontSize: 12, color: AppColors.textMuted)),
              const SizedBox(height: 12),
              if (history.isEmpty)
                Text('No matches recorded yet.',
                    style: TextStyle(color: AppColors.textSecondary))
              else
                ...history.map((TournamentMatchModel m) {
                  final bool won = participantWonMatch(m, p);
                  final String opponents = m.players
                      .where((pl) => !pl.matches(p.userId))
                      .map((pl) => pl.display)
                      .join(', ');
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: Row(
                      children: <Widget>[
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: <Widget>[
                              Text(
                                '${roundLabelFor(m.round, maxRound)} · ${m.score ?? m.status}',
                                style: const TextStyle(
                                    fontSize: 14, fontWeight: FontWeight.w700),
                              ),
                              Text(
                                opponents.isEmpty ? 'BYE' : 'vs $opponents',
                                style: TextStyle(
                                    fontSize: 12,
                                    color: AppColors.textSecondary),
                              ),
                            ],
                          ),
                        ),
                        Container(
                          padding: AppSpacing.h8v3,
                          decoration: BoxDecoration(
                            color: (won ? AppColors.jade : AppColors.alizarin)
                                .withValues(alpha: 0.15),
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: Text(
                            m.isCancelled
                                ? 'No contest'
                                : (m.isCompleted
                                    ? (won ? 'WIN' : 'Out')
                                    : m.status),
                            style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w800,
                                color:
                                    won ? AppColors.jade : AppColors.alizarin),
                          ),
                        ),
                      ],
                    ),
                  );
                }),
              const SizedBox(height: 8),
              OutlinedButton(
                onPressed: () => Navigator.of(ctx).pop(),
                child: const Text('Close history'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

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
          title: 'No completed tournaments in archive',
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
              padding: AppSpacing.all16,
              decoration: BoxDecoration(
                color: AppColors.card,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: AppColors.border),
              ),
              child: Row(
                children: [
                  Icon(Icons.emoji_events, size: 28, color: AppColors.gold),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(t.title, style: AppTypography.heading15Bold),
                        const SizedBox(height: 4),
                        Text(
                          '${Formatters.sentence(t.format)} • ${t.totalParticipants} players${(t.reward ?? "").isEmpty ? "" : " • ${t.reward}"}',
                          style: AppTypography.caption12Secondary,
                        ),
                      ],
                    ),
                  ),
                  const AppBadge(
                      label: 'Archive', variant: AppBadgeVariant.gold),
                  const SizedBox(width: 8),
                  Icon(Icons.chevron_right, color: AppColors.textSecondary),
                ],
              ),
            ),
          ),
        );
      }).toList(),
    );
  }
}
