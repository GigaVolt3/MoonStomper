import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../widgets/owned_controllers.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/tournament_model.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_snackbar.dart';
import '../../widgets/empty_state.dart';
import '../../widgets/app_error_state.dart';
import '../../widgets/app_overlay.dart';
import '../../widgets/skeleton_loader.dart';
import '../../models/event_model.dart';
import '../events/event_editor_dialog.dart';
import '../events/date_sort.dart';
import '../events/events_logic.dart';
import '../events/events_dialogs.dart';
import 'organizer_tools_sheet.dart';
import 'tournament_bracket_widgets.dart';
import 'tournament_directory_widgets.dart';
import 'tournament_header_widgets.dart';
import 'tournament_logic.dart';

class TournamentScreen extends StatefulWidget {
  final String? initialEventId;

  const TournamentScreen({super.key, this.initialEventId});

  @override
  State<TournamentScreen> createState() => _TournamentScreenState();
}

class _TournamentScreenState extends State<TournamentScreen>
    with TickerProviderStateMixin {
  late TabController _tabController;
  final AuthController _auth = AuthController.instance;

  final TextEditingController _searchController = TextEditingController();
  String _directoryFilter = 'all';

  TournamentModel? _currentTournament;
  List<TournamentModel> _availableTournaments = <TournamentModel>[];
  int _selectedRound = 0;
  bool _isLoading = true;
  String? _errorMessage;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 5, vsync: this);
    _fetchTournamentData(specificEventId: widget.initialEventId);
  }

  @override
  void didUpdateWidget(TournamentScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    // The page stays alive between links, so a link to another tournament
    // arrives here and not in initState.
    final String? next = widget.initialEventId;
    if (next == oldWidget.initialEventId) return;
    if (next == null) {
      setState(() => _currentTournament = null);
    } else if (next != _currentTournament?.eventId) {
      _fetchTournamentData(specificEventId: next);
    }
  }

  @override
  void dispose() {
    _tabController.dispose();
    _searchController.dispose();
    super.dispose();
  }

  Future<void> _fetchTournamentData({String? specificEventId}) async {
    if (!mounted) return;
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
          sortMixedByDate<TournamentModel>(
            _availableTournaments,
            dateOf: (TournamentModel t) => t.startTime,
            isPast: (TournamentModel t) {
              final String st = t.status.toLowerCase();
              return st == 'completed' || st == 'ended' || st == 'archived';
            },
            idOf: (TournamentModel t) => t.eventId,
          );
        }
      } catch (e) {
        _errorMessage = e.toString().replaceFirst('Exception: ', '');
      }

      if (specificEventId != null) {
        try {
          final dynamic res = await ApiClient.instance
              .get(ApiEndpoints.tournament(specificEventId));
          if (res is Map<String, dynamic> && mounted) {
            final TournamentModel parsed = TournamentModel.fromJson(res);
            if (parsed.isRealTournament) {
              setState(() {
                _currentTournament = parsed;
                _errorMessage = null;
                _isLoading = false;
              });
              return;
            }
          }
        } catch (_) {
          _errorMessage = 'Could not load this tournament. Try again.';
        }

        // The list below stays usable, so say what failed instead of
        // silently showing it (or the shorter summary) in its place.
        if (mounted && _availableTournaments.isNotEmpty) {
          showAppToast(
            context,
            'Could not load the full tournament.',
            isError: true,
            actionLabel: 'Try again',
            onAction: () =>
                _fetchTournamentData(specificEventId: specificEventId),
          );
        }

        final Iterable<TournamentModel> matching =
            _availableTournaments.where((t) => t.eventId == specificEventId);
        if (matching.isNotEmpty && mounted) {
          setState(() {
            _currentTournament = matching.first;
            _errorMessage = null;
            _isLoading = false;
          });
          return;
        }
        _errorMessage ??= 'Could not load this tournament. Try again.';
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

  Future<void> _openCreateTournamentModal() async {
    final bool? changed = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (BuildContext ctx) =>
          const EventEditorDialog(initialType: 'tournament'),
    );
    if (changed == true) {
      await _fetchTournamentData(specificEventId: _currentTournament?.eventId);
    }
  }

  Widget _buildTopBar() {
    final bool canCreate = canManageAnyEvent(_auth.user);
    final Widget? createButton = canCreate
        ? FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: AppColors.gold,
              foregroundColor: AppColors.onAccent,
              padding: AppSpacing.h14v8,
              minimumSize: const Size(0, 48),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(8),
              ),
            ),
            onPressed: _openCreateTournamentModal,
            child: const Text(
              '+ Create tournament',
              style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
            ),
          )
        : null;
    if (createButton == null) return const SizedBox.shrink();
    return Align(alignment: Alignment.centerRight, child: createButton);
  }

  Widget _directoryShell(Widget child) {
    if (!canManageAnyEvent(_auth.user)) return child;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        Padding(
          padding: const EdgeInsets.fromLTRB(24, 16, 24, 0),
          child: _buildTopBar(),
        ),
        Expanded(child: child),
      ],
    );
  }

  void _backToList() {
    setState(() => _currentTournament = null);
    // Drop the link's id, so opening the same link again works.
    if (widget.initialEventId != null) context.go('/events/tournaments');
  }

  Future<void> _switchTournament(String eventId) async {
    await _fetchTournamentData(specificEventId: eventId);
    if (mounted && _tabController.index != 0) {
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
        if (_errorMessage != null) {
          return _directoryShell(
            AppErrorState(
              title: 'Unable to load tournaments',
              message: _errorMessage!,
              onRetry: () => _fetchTournamentData(
                specificEventId: widget.initialEventId,
              ),
            ),
          );
        }
        return _directoryShell(
          Center(
            child: EmptyState(
              icon: Icons.emoji_events_outlined,
              title: 'No tournaments yet',
              message:
                  'New tournaments appear here as soon as a guild creates one.',
              actionLabel: 'Refresh',
              onAction: () => _fetchTournamentData(),
            ),
          ),
        );
      }
      return _directoryShell(
        TournamentDirectoryView(
          availableTournaments: _availableTournaments,
          directoryFilter: _directoryFilter,
          searchController: _searchController,
          onFilterSelected: (key) => setState(() => _directoryFilter = key),
          onSearchChanged: () => setState(() {}),
          onSwitch: _switchTournament,
          onRefresh: () => _fetchTournamentData(),
        ),
      );
    }

    final TournamentModel tourney = _currentTournament!;
    final bool started = tournamentHasStarted(tourney);
    final int tabCount = started ? 5 : 2;
    if (_tabController.length != tabCount) {
      _tabController.dispose();
      _tabController = TabController(length: tabCount, vsync: this);
    }

    return RefreshIndicator(
      onRefresh: () => _fetchTournamentData(specificEventId: tourney.eventId),
      child: SingleChildScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: AppSpacing.h24v20,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 1400),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _buildTopBar(),
                const SizedBox(height: 12),
                TournamentSwitcherBar(
                  current: tourney,
                  availableTournaments: _availableTournaments,
                  canAdmin: tourney.canManage || (_auth.user?.isAdmin ?? false),
                  onBackToList: _backToList,
                  onSwitch: _switchTournament,
                  onOpenOrganizerTools: () => _openOrganizerTools(tourney),
                  onRefresh: () =>
                      _fetchTournamentData(specificEventId: tourney.eventId),
                ),
                const SizedBox(height: 16),
                TournamentHeroHeader(
                  tourney: tourney,
                  onRegister: () => _openRegistration(tourney),
                ),
                const SizedBox(height: 20),
                if (tourney.podium.isNotEmpty ||
                    tourney.status.toLowerCase() == 'completed') ...[
                  TournamentPodiumSection(tourney: tourney),
                  const SizedBox(height: 20),
                ],
                TournamentTabsBar(
                  controller: _tabController,
                  started: started,
                  onTabChanged: () => setState(() {}),
                ),
                const SizedBox(height: 16),
                IndexedStack(
                  index: _tabController.index,
                  children: [
                    if (started) ...[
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
                    ],
                    TournamentPlayersView(tourney: tourney),
                    if (started) TournamentStandingsView(tourney: tourney),
                    const TournamentRulesView(),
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

  Future<void> _adminRestartRound(String eventId,
      {Object targetRound = 'all'}) async {
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    try {
      await ApiClient.instance.post(ApiEndpoints.tournamentRestart(eventId),
          body: <String, dynamic>{'targetRound': targetRound});
      messenger.showSnackBar(const SnackBar(content: Text('Round restarted.')));
      await _fetchTournamentData(specificEventId: eventId);
    } catch (e) {
      debugPrint(e.toString());
      messenger.showSnackBar(
          SnackBar(content: Text('Failed to restart round. Try again.')));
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
      messenger.showSnackBar(const SnackBar(content: Text('Winner declared.')));
      await _fetchTournamentData(specificEventId: eventId);
    } catch (e) {
      debugPrint(e.toString());
      messenger.showSnackBar(
          SnackBar(content: Text('Failed to record match winner. Try again.')));
    }
  }

  Future<void> _openRegistration(TournamentModel tourney) async {
    await openEventRegistrationById(
      context,
      tourney.eventId,
      onRegistered: () async {
        await _fetchTournamentData(specificEventId: tourney.eventId);
      },
    );
  }

  Future<void> _openOrganizerTools(TournamentModel tourney) async {
    await showAppOverlay<void>(
      context,
      title: 'Organizer tools',
      style: AppOverlayStyle.sheet,
      child: OrganizerToolsSheet(
        tourney: tourney,
        onAction: (String action) {
          Navigator.of(context).maybePop();
          _handleAdminTool(action, tourney);
        },
      ),
    );
  }

  Future<void> _openEventEditor(TournamentModel tourney) async {
    final String guildId = tourney.guildId;
    if (guildId.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
              content: Text('Could not determine this tournament server.')),
        );
      }
      return;
    }
    EventModel model;
    try {
      model = await loadEventForEditing(guildId, tourney.eventId);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
              content: Text('Could not load event details. Try again.')),
        );
      }
      return;
    }
    if (!mounted) return;
    final bool? saved = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (BuildContext ctx) => EventEditorDialog(editEvent: model),
    );
    if (saved == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Event saved.')),
      );
      await _fetchTournamentData(specificEventId: tourney.eventId);
    }
  }

  Future<void> _handleAdminTool(String tool, TournamentModel tourney) async {
    switch (tool) {
      case 'edit':
        {
          await _openEventEditor(tourney);
        }
      case 'generate':
        {
          if (await _confirm('Generate matches?',
              'Creates the first round from checked-in teams. Existing matches are kept; BYEs are added for odd numbers.')) {
            await _adminGenerateMatches(tourney.eventId);
          }
        }
      case 'declare':
        {
          await _declareMatchWinner(tourney, changeWinner: false);
        }
      case 'changeWinner':
        {
          await _declareMatchWinner(tourney, changeWinner: true);
        }
      case 'confirmRoles':
      case 'role3':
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
              await _selectMatch(
                  'Skip the break before a match',
                  tourney,
                  (TournamentMatchModel m) =>
                      !m.isCompleted &&
                      !m.isCancelled &&
                      m.cooldownUntil >
                          DateTime.now().millisecondsSinceEpoch);
          if (matchId != null) {
            await _postTournamentAction(
              ApiEndpoints.tournamentSkipCooldown(tourney.eventId),
              <String, dynamic>{'matchId': matchId},
              tourney.eventId,
              'Cooldown skipped.',
            );
          }
        }
      case 'noContest':
      case 'cancelMatch':
        {
          final String? matchId =
              await _selectMatch(
                  'Mark match no contest',
                  tourney,
                  (TournamentMatchModel m) =>
                      !m.isCompleted && !m.isCancelled);
          if (matchId == null || !mounted) return;
          final bool ok = await showDestructiveConfirm(
            context,
            title: 'Mark this match no contest?',
            message:
                'Marks the match as not played. Neither team gets a WIN and the '
                'bracket advances without a result. This writes to the audit log.',
            confirmLabel: 'Mark no contest',
          );
          if (ok) {
            await _postTournamentAction(
              ApiEndpoints.tournamentCancelMatch(tourney.eventId),
              <String, dynamic>{'matchId': matchId},
              tourney.eventId,
              'Match marked no contest.',
            );
          }
        }
      case 'reopen':
      case 'reopenMatch':
        {
          final String? matchId =
              await _selectMatch(
                  'Re-open match',
                  tourney,
                  (TournamentMatchModel m) => m.isCompleted || m.isCancelled);
          if (matchId == null || !mounted) return;
          final bool ok = await showDestructiveConfirm(
            context,
            title: 'Re-open this match?',
            message:
                'Clears the score and WIN / OUT tags for this match, discards '
                'every later round, and restores lives to before the match.',
            confirmLabel: 'Re-open match',
          );
          if (ok) {
            await _postTournamentAction(
              ApiEndpoints.tournamentReopenMatch(tourney.eventId),
              <String, dynamic>{'matchId': matchId},
              tourney.eventId,
              'Match re-opened.',
            );
          }
        }
      case 'restart':
        {
          await _chooseRestart(tourney);
        }
      case 'endTournament':
        {
          final int unfinished = tourney.matches
              .where(
                  (TournamentMatchModel m) => !m.isCompleted && !m.isCancelled)
              .length;
          final bool ok = await showDestructiveConfirm(
            context,
            title: 'End this tournament?',
            message:
                'Ending now locks the result. $unfinished unfinished match(es) '
                'are recorded as no contest, rewards use the current standings, '
                'and no new matches can be generated.',
            confirmLabel: 'End tournament',
          );
          if (ok) {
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

  Future<void> _declareMatchWinner(TournamentModel tourney,
      {required bool changeWinner}) async {
    final String? matchId = await _selectMatch(
        changeWinner ? 'Change winner' : 'Declare match winner',
        tourney,
        (TournamentMatchModel m) => changeWinner
            ? m.isCompleted && !m.isBye
            : !m.isCompleted && !m.isCancelled && !m.isBye);
    if (matchId == null) return;
    final TournamentMatchModel match =
        tourney.matches.firstWhere((TournamentMatchModel m) => m.id == matchId);
    final TournamentPlayerModel? winner =
        await _selectWinner('Choose the winner', match);
    if (winner == null || !mounted) return;
    if (changeWinner) {
      final bool ok = await showDestructiveConfirm(
        context,
        title: 'Change this winner?',
        message:
            'The saved score and WIN tag move to the new winner, later rounds '
            'are cleared, and the audit log records the change.',
        confirmLabel: 'Change winner',
      );
      if (!ok) return;
    }
    await _postTournamentAction(
      changeWinner
          ? ApiEndpoints.tournamentReopenMatch(tourney.eventId)
          : ApiEndpoints.tournamentDeclareWinner(tourney.eventId),
      <String, dynamic>{
        'matchId': matchId,
        if (changeWinner) 'newWinnerId': winner.key else 'winnerId': winner.key,
      },
      tourney.eventId,
      changeWinner ? 'Winner changed.' : 'Winner declared.',
    );
  }

  Future<TournamentPlayerModel?> _selectWinner(
      String title, TournamentMatchModel match) async {
    final List<TournamentPlayerModel> players =
        match.players.where((TournamentPlayerModel p) => !p.isBye).toList();
    if (players.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('This match has no players yet.')),
        );
      }
      return null;
    }
    return showDialog<TournamentPlayerModel>(
      context: context,
      builder: (BuildContext ctx) => AlertDialog(
        title: Text(title),
        content: SizedBox(
          width: 360,
          child: ListView.builder(
            shrinkWrap: true,
            itemCount: players.length,
            itemBuilder: (BuildContext ctx, int index) {
              final TournamentPlayerModel player = players[index];
              return ListTile(
                title: Text(player.display),
                onTap: () => Navigator.of(ctx).pop(player),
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

  Future<void> _chooseRestart(TournamentModel tourney) async {
    final Set<int> rounds = tourney.matches
        .where((TournamentMatchModel m) => !m.isPlacement)
        .map((TournamentMatchModel m) => m.round)
        .toSet();
    final List<int> roundList = rounds.toList()..sort();
    final String? scope = await showDialog<String>(
      context: context,
      builder: (BuildContext ctx) => SimpleDialog(
        title: const Text('Restart tournament'),
        children: <Widget>[
          SimpleDialogOption(
            onPressed: () => Navigator.of(ctx).pop('all'),
            child: const Padding(
              padding: EdgeInsets.symmetric(vertical: 8),
              child:
                  Text('Whole tournament (clear every match and the podium)'),
            ),
          ),
          ...roundList.map((int round) => SimpleDialogOption(
                onPressed: () => Navigator.of(ctx).pop('$round'),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Text('From Round $round'),
                ),
              )),
        ],
      ),
    );
    if (scope == null || !mounted) return;
    final bool whole = scope == 'all';
    final bool ok = await showDestructiveConfirm(
      context,
      title: whole
          ? 'Restart the whole tournament?'
          : 'Restart from Round $scope?',
      message: whole
          ? 'Wipes every match and returns the tournament to the blank '
              'pre-generation phase. The podium and champion are lost.'
          : 'Resets match progress from Round $scope onwards. That round and '
              'every later match, plus the podium and champion, are lost.',
      confirmLabel:
          whole ? 'Restart whole tournament' : 'Restart from Round $scope',
    );
    if (!ok) return;
    await _adminRestartRound(tourney.eventId,
        targetRound: whole ? 'all' : (int.tryParse(scope) ?? 'all'));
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
    final Set<String> healers = tourney.participants
        .where((TournamentParticipantModel p) => p.isHealer)
        .map((TournamentParticipantModel p) => p.userId)
        .toSet();
    final Set<String> checkedIn = tourney.participants
        .where((TournamentParticipantModel p) => p.checkedIn)
        .map((TournamentParticipantModel p) => p.userId)
        .toSet();
    final bool? confirmed = await showDialog<bool>(
      context: context,
      builder: (BuildContext ctx) => AlertDialog(
        title: const Text('Confirm 3v3 roles'),
        content: SizedBox(
          width: 420,
          height: 480,
          child: StatefulBuilder(
            builder: (BuildContext ctx, StateSetter setDialogState) {
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  ThreeVThreeRoleSummary(
                    healers: healers.length,
                    nonHealers: tourney.participants.length - healers.length,
                    checkedIn: checkedIn.length,
                  ),
                  const SizedBox(height: 8),
                  Expanded(
                    child: ListView.builder(
                      itemCount: tourney.participants.length,
                      itemBuilder: (BuildContext ctx, int index) {
                        final TournamentParticipantModel p =
                            tourney.participants[index];
                        return Padding(
                          padding: const EdgeInsets.symmetric(vertical: 4),
                          child: Row(
                            children: <Widget>[
                              Expanded(
                                child: Text(
                                  p.display,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(fontSize: 14),
                                ),
                              ),
                              FilterChip(
                                label: const Text('Healer'),
                                selected: healers.contains(p.userId),
                                onSelected: (bool value) => setDialogState(() {
                                  if (value) {
                                    healers.add(p.userId);
                                  } else {
                                    healers.remove(p.userId);
                                  }
                                }),
                              ),
                              const SizedBox(width: 6),
                              FilterChip(
                                label: const Text('Checked in'),
                                selected: checkedIn.contains(p.userId),
                                onSelected: (bool value) => setDialogState(() {
                                  if (value) {
                                    checkedIn.add(p.userId);
                                  } else {
                                    checkedIn.remove(p.userId);
                                  }
                                }),
                              ),
                            ],
                          ),
                        );
                      },
                    ),
                  ),
                ],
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
                'checked_in': checkedIn.contains(p.userId),
              },
            )
            .toList(),
      },
      tourney.eventId,
      'Roles and check-in confirmed.',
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
    TournamentModel tourney,
    bool Function(TournamentMatchModel match) fits,
  ) async {
    final List<TournamentMatchModel> matches =
        tourney.matches.where(fits).toList();
    if (matches.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('No match can be used for this right now.')),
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
                title: Text(match.number > 0
                    ? '${roundLabelFor(tourney, displayRoundFor(match))} · Match #${match.number}'
                    : roundLabelFor(tourney, displayRoundFor(match))),
                subtitle: Text(
                  match.players
                      .map((TournamentPlayerModel p) => p.display)
                      .join(' vs '),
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
    return await showDialog<String>(
      context: context,
      builder: (BuildContext ctx) => OwnedControllers(
        controllers: <TextEditingController>[controller],
        child: AlertDialog(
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
      ),
    );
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
