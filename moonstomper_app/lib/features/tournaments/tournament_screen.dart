import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/tournament_model.dart';
import '../../state/auth_controller.dart';
import '../../widgets/empty_state.dart';
import '../../widgets/skeleton_loader.dart';
import 'tournament_bracket_widgets.dart';
import 'tournament_directory_widgets.dart';
import 'tournament_header_widgets.dart';

class TournamentScreen extends StatefulWidget {
  final String? initialEventId;

  const TournamentScreen({super.key, this.initialEventId});

  @override
  State<TournamentScreen> createState() => _TournamentScreenState();
}

class _TournamentScreenState extends State<TournamentScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabController;
  final AuthController _auth = AuthController.instance;

  final TextEditingController _searchController = TextEditingController();
  String _directoryFilter = 'all';

  TournamentModel? _currentTournament;
  List<TournamentModel> _availableTournaments = <TournamentModel>[];
  List<TournamentModel> _historyTournaments = <TournamentModel>[];
  int _selectedRound = 0;
  bool _isLoading = true;
  String? _errorMessage;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 4, vsync: this);
    _fetchTournamentData(specificEventId: widget.initialEventId);
  }

  @override
  void dispose() {
    _tabController.dispose();
    _searchController.dispose();
    super.dispose();
  }

  Future<void> _fetchTournamentData({String? specificEventId}) async {
    setState(() {
      _isLoading = true;
      _errorMessage = null;
    });

    try {

      try {
        final dynamic listRes =
            await ApiClient.instance.get(ApiEndpoints.tournamentsList);
        if (listRes is List && listRes.isNotEmpty) {
          _availableTournaments = listRes
              .whereType<Map<String, dynamic>>()
              .map((m) => TournamentModel.fromJson(m))
              .where((t) => t.isRealTournament)
              .toList();
          _historyTournaments = _availableTournaments
              .where((t) => const {'completed', 'ended', 'archived'}
                  .contains(t.status.toLowerCase()))
              .toList();
        }
      } catch (_) {}


      if (specificEventId != null) {
        try {
          final dynamic res = await ApiClient.instance
              .get(ApiEndpoints.tournament(specificEventId));
          if (res is Map<String, dynamic> && mounted) {
            final TournamentModel parsed = TournamentModel.fromJson(res);
            if (parsed.isRealTournament) {
              setState(() {
                _currentTournament = parsed;
                _isLoading = false;
              });
              return;
            }
          }
        } catch (_) {}


        final Iterable<TournamentModel> matching =
            _availableTournaments.where((t) => t.eventId == specificEventId);
        if (matching.isNotEmpty && mounted) {
          setState(() {
            _currentTournament = matching.first;
            _isLoading = false;
          });
          return;
        }
      }

      if (mounted) {
        setState(() {
          _isLoading = false;
        });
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

  Future<void> _switchTournament(String eventId) async {
    await _fetchTournamentData(specificEventId: eventId);
    if (mounted && _tabController.index == 3) {
      _tabController.animateTo(0);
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
              SkeletonLoader(width: double.infinity, height: 90),
              SizedBox(height: 16),
              SkeletonLoader(width: double.infinity, height: 70),
            ],
          ),
        ),
      );
    }

    if (_currentTournament == null) {
      if (_availableTournaments.isEmpty) {
        return Center(
          child: EmptyState(
            icon: Icons.emoji_events_outlined,
            title: _errorMessage != null
                ? 'Unable to Load Tournaments'
                : 'No Active Tournaments Found',
            message: _errorMessage ??
                'There are currently no events configured as martial tournaments.\nOnly community events created with the "Tournament" type will host brackets and matches.',
            actionLabel: 'Refresh',
            onAction: () => _fetchTournamentData(),
          ),
        );
      }
      return TournamentDirectoryView(
        availableTournaments: _availableTournaments,
        directoryFilter: _directoryFilter,
        searchController: _searchController,
        onFilterSelected: (key) => setState(() => _directoryFilter = key),
        onSearchChanged: () => setState(() {}),
        onSwitch: _switchTournament,
        onRefresh: () => _fetchTournamentData(),
      );
    }

    final TournamentModel tourney = _currentTournament!;

    return RefreshIndicator(
      onRefresh: () => _fetchTournamentData(specificEventId: tourney.eventId),
      child: SingleChildScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: AppSpacing.h24v20,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 1180),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [

                TournamentSwitcherBar(
                  current: tourney,
                  availableTournaments: _availableTournaments,
                  canAdmin:
                      tourney.canManage || (_auth.user?.isAdmin ?? false),
                  onBackToList: () =>
                      setState(() => _currentTournament = null),
                  onSwitch: _switchTournament,
                  onGenerateMatches: () =>
                      _adminGenerateMatches(tourney.eventId),
                  onRestartRound: () =>
                      _adminRestartRound(tourney.eventId),
                  onAdminTool: (value) =>
                      _handleAdminTool(value, tourney),
                  onRefresh: () => _fetchTournamentData(
                      specificEventId: tourney.eventId),
                ),
                const SizedBox(height: 16),


                TournamentHeroHeader(tourney: tourney),
                const SizedBox(height: 20),


                if (tourney.podium.isNotEmpty ||
                    tourney.status.toLowerCase() == 'completed') ...[
                  TournamentPodiumSection(tourney: tourney),
                  const SizedBox(height: 20),
                ],


                TournamentTabsBar(
                  controller: _tabController,
                  onTabChanged: () => setState(() {}),
                ),
                const SizedBox(height: 16),


                IndexedStack(
                  index: _tabController.index,
                  children: [
                    TournamentBracketView(
                      tourney: tourney,
                      canDeclare:
                          tourney.canManage || (_auth.user?.isAdmin ?? false),
                      onDeclareWinner: _declareWinner,
                    ),
                    TournamentMatchesView(
                      tourney: tourney,
                      selectedRound: _selectedRound,
                      canDeclare:
                          tourney.canManage || (_auth.user?.isAdmin ?? false),
                      onRoundSelected: (r) =>
                          setState(() => _selectedRound = r),
                      onDeclareWinner: _declareWinner,
                    ),
                    TournamentStandingsView(tourney: tourney),
                    TournamentArchiveView(
                      historyTournaments: _historyTournaments,
                      onSwitch: _switchTournament,
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }



  Future<void> _adminGenerateMatches(String eventId) async {
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    try {
      await ApiClient.instance
          .post(ApiEndpoints.tournamentGenerateMatches(eventId));
      messenger.showSnackBar(
          const SnackBar(content: Text('Bracket matches generated.')));
      await _fetchTournamentData(specificEventId: eventId);
    } catch (e) {
          debugPrint(e.toString());
      messenger.showSnackBar(
          SnackBar(content: Text('Failed to generate matches. Try again.')));
    }
  }

  Future<void> _adminRestartRound(String eventId) async {
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    try {
      await ApiClient.instance.post(ApiEndpoints.tournamentRestart(eventId));
      messenger.showSnackBar(const SnackBar(content: Text('Round restarted.')));
      await _fetchTournamentData(specificEventId: eventId);
    } catch (e) {
          debugPrint(e.toString());
      messenger
          .showSnackBar(SnackBar(content: Text('Failed to restart round. Try again.')));
    }
  }

  Future<void> _declareWinner(
      String eventId, String matchId, String winnerKey) async {
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    try {
      await ApiClient.instance.post(
        ApiEndpoints.tournamentDeclareWinner(eventId),
        body: <String, dynamic>{
          'matchId': matchId,
          'winnerId': winnerKey,
          'winnerKey': winnerKey,
        },
      );
      messenger.showSnackBar(
          const SnackBar(content: Text('Winner declared.')));
      await _fetchTournamentData(specificEventId: eventId);
    } catch (e) {
          debugPrint(e.toString());
      messenger.showSnackBar(
          SnackBar(content: Text('Failed to record match winner. Try again.')));
    }
  }



  Future<void> _handleAdminTool(String tool, TournamentModel tourney) async {
    switch (tool) {
      case 'confirmRoles':
        {
          await _confirm3v3Roles(tourney);
        }
      case 'generateTeams':
        {
          await _generate3v3Teams(tourney);
        }
      case 'skipCooldown':
        {
          final String? matchId =
              await _selectMatch('Skip cooldown for match', tourney.matches);
          if (matchId != null) {
            await _postTournamentAction(
              ApiEndpoints.tournamentSkipCooldown(tourney.eventId),
              <String, dynamic>{'matchId': matchId},
              tourney.eventId,
              'Cooldown skipped.',
            );
          }
        }
      case 'cancelMatch':
        {
          final String? matchId =
              await _selectMatch('Cancel match', tourney.matches);
          if (matchId != null &&
              await _confirm(
                  'Cancel this match?', 'The bracket will be recalculated.')) {
            await _postTournamentAction(
              ApiEndpoints.tournamentCancelMatch(tourney.eventId),
              <String, dynamic>{'matchId': matchId},
              tourney.eventId,
              'Match cancelled.',
            );
          }
        }
      case 'reopenMatch':
        {
          final String? matchId =
              await _selectMatch('Change winner of match', tourney.matches);
          if (matchId != null) {
            final String? winnerId = await _promptText(
              'New winner',
              'Enter the winner user ID or player key',
            );
            if (winnerId != null && winnerId.trim().isNotEmpty) {
              await _postTournamentAction(
                ApiEndpoints.tournamentReopenMatch(tourney.eventId),
                <String, dynamic>{
                  'matchId': matchId,
                  'newWinnerId': winnerId.trim(),
                },
                tourney.eventId,
                'Winner updated.',
              );
            }
          }
        }
      case 'endTournament':
        {
          if (await _confirm('End tournament?',
              'The podium will be published and results locked.')) {
            await _postTournamentAction(
              ApiEndpoints.tournamentEnd(tourney.eventId),
              <String, dynamic>{},
              tourney.eventId,
              'Tournament ended.',
            );
          }
        }
      case 'manageJudges':
        {
          await _manageJudges(tourney);
        }
    }
  }

  Future<dynamic> _postTournamentAction(
    String path,
    Map<String, dynamic> body,
    String eventId,
    String success,
  ) async {
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    try {
      final dynamic result = await ApiClient.instance.post(path, body: body);
      messenger.showSnackBar(SnackBar(content: Text(success)));
      if (mounted) await _fetchTournamentData(specificEventId: eventId);
      return result;
    } catch (e) {
          debugPrint(e.toString());
      messenger.showSnackBar(
        SnackBar(
          content: Text('$success failed. Try again.'),
          backgroundColor: AppColors.error,
        ),
      );
      return null;
    }
  }

  Future<void> _generate3v3Teams(TournamentModel tourney) async {
    final dynamic preview = await _postTournamentAction(
      ApiEndpoints.tournamentGenerateTeams(tourney.eventId),
      <String, dynamic>{'force': false},
      tourney.eventId,
      '3v3 teams generated.',
    );
    final bool needsForce = preview is Map<String, dynamic> &&
        (preview['preview_only'] == true || preview['imbalanced'] == true);
    if (!needsForce) return;
    if (!mounted) return;
    final bool force = await _confirm(
      'Teams are imbalanced',
      'Generate anyway? This overrides the balance preview.',
    );
    if (force) {
      await _postTournamentAction(
        ApiEndpoints.tournamentGenerateTeams(tourney.eventId),
        <String, dynamic>{'force': true},
        tourney.eventId,
        '3v3 teams generated (forced).',
      );
    }
  }

  Future<void> _confirm3v3Roles(TournamentModel tourney) async {
    if (tourney.participants.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('No participants to assign.')),
        );
      }
      return;
    }
    final Set<String> healers = <String>{};
    final bool? confirmed = await showDialog<bool>(
      context: context,
      builder: (BuildContext ctx) => AlertDialog(
        title: const Text('Confirm 3v3 roles'),
        content: SizedBox(
          width: 380,
          height: 420,
          child: StatefulBuilder(
            builder: (BuildContext ctx, StateSetter setDialogState) {
              return ListView.builder(
                itemCount: tourney.participants.length,
                itemBuilder: (BuildContext ctx, int index) {
                  final TournamentParticipantModel p =
                      tourney.participants[index];
                  return CheckboxListTile(
                    title: Text(p.display),
                    subtitle: const Text('Mark as healer'),
                    value: healers.contains(p.userId),
                    activeColor: AppColors.gold,
                    onChanged: (bool? value) => setDialogState(() {
                      if (value == true) {
                        healers.add(p.userId);
                      } else {
                        healers.remove(p.userId);
                      }
                    }),
                  );
                },
              );
            },
          ),
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Confirm'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    await _postTournamentAction(
      ApiEndpoints.tournamentConfirmRoles(tourney.eventId),
      <String, dynamic>{
        'participants': tourney.participants
            .map(
              (TournamentParticipantModel p) => <String, dynamic>{
                'user_id': p.userId,
                'is_healer': healers.contains(p.userId),
              },
            )
            .toList(),
      },
      tourney.eventId,
      'Roles confirmed.',
    );
  }

  Future<void> _manageJudges(TournamentModel tourney) async {
    final String? userId = await _promptText(
      'Add judge',
      'Discord user ID (digits only)',
      numericOnly: true,
    );
    if (userId != null && userId.trim().isNotEmpty) {
      await _postTournamentAction(
        ApiEndpoints.tournamentJudges(tourney.eventId),
        <String, dynamic>{'targetUserId': userId.trim()},
        tourney.eventId,
        'Judge added.',
      );
    }
    if (!mounted || tourney.judges.isEmpty) return;
    final String? removeId = await showDialog<String>(
      context: context,
      builder: (BuildContext ctx) => AlertDialog(
        title: const Text('Remove judge'),
        content: SizedBox(
          width: 340,
          child: ListView.builder(
            shrinkWrap: true,
            itemCount: tourney.judges.length,
            itemBuilder: (BuildContext ctx, int index) {
              final String judge = tourney.judges[index];
              return ListTile(
                title: Text(judge),
                trailing: const Icon(Icons.person_remove),
                onTap: () => Navigator.of(ctx).pop(judge),
              );
            },
          ),
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Done'),
          ),
        ],
      ),
    );
    if (removeId == null || !mounted) return;
    try {
      await ApiClient.instance.delete(
        ApiEndpoints.tournamentJudge(tourney.eventId, removeId),
      );
      if (mounted) await _fetchTournamentData(specificEventId: tourney.eventId);
    } catch (e) {
          debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to remove judge. Try again.')),
        );
      }
    }
  }

  Future<String?> _selectMatch(
    String title,
    List<TournamentMatchModel> matches,
  ) async {
    if (matches.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('No matches available yet.')),
        );
      }
      return null;
    }
    return showDialog<String>(
      context: context,
      builder: (BuildContext ctx) => AlertDialog(
        title: Text(title),
        content: SizedBox(
          width: 380,
          height: 380,
          child: ListView.builder(
            itemCount: matches.length,
            itemBuilder: (BuildContext ctx, int index) {
              final TournamentMatchModel match = matches[index];
              return ListTile(
                title: Text('Round ${match.round} • ${match.id}'),
                subtitle: Text(
                  match.players.map((TournamentPlayerModel p) => p.display).join(' vs '),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
                onTap: () => Navigator.of(ctx).pop(match.id),
              );
            },
          ),
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Cancel'),
          ),
        ],
      ),
    );
  }

  Future<String?> _promptText(
    String title,
    String label, {
    bool numericOnly = false,
  }) async {
    final TextEditingController controller = TextEditingController();
    try {
      return await showDialog<String>(
        context: context,
        builder: (BuildContext ctx) => AlertDialog(
          title: Text(title),
          content: TextField(
            controller: controller,
            autofocus: true,
            keyboardType:
                numericOnly ? TextInputType.number : TextInputType.text,
            decoration: InputDecoration(labelText: label),
          ),
          actions: <Widget>[
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('Cancel'),
            ),
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(controller.text),
              child: const Text('Continue'),
            ),
          ],
        ),
      );
    } finally {
      controller.dispose();
    }
  }

  Future<bool> _confirm(String title, String message) async {
    final bool? result = await showDialog<bool>(
      context: context,
      builder: (BuildContext ctx) => AlertDialog(
        title: Text(title),
        content: Text(message),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Confirm'),
          ),
        ],
      ),
    );
    return result ?? false;
  }
}
