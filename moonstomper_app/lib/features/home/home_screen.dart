import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../core/utils/formatters.dart';
import '../../features/events/events_dialogs.dart';
import '../../features/events/events_logic.dart';
import '../../features/guild_rewards/guild_rewards_service.dart';
import '../../features/redeem_codes/code_repository.dart';
import '../../features/wwm/widgets/wwm_home_card.dart';
import '../../models/event_model.dart';
import '../../models/tournament_model.dart';
import '../../models/user_model.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_error_state.dart';
import '../../widgets/app_snackbar.dart';
import '../../widgets/skeleton_loader.dart';
import 'home_logic.dart';

/// HOME-F: one hub replacing the old landing screens. Cards load
/// independently; a failed source shows its own error and retry.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _WikiHighlight {
  final String title;
  final String slug;
  final DateTime? updatedAt;

  const _WikiHighlight({
    required this.title,
    required this.slug,
    this.updatedAt,
  });
}

class _RewardsSummary {
  final bool hasGuild;
  final String guildId;
  final String guildName;
  final bool statusKnown;
  final bool uploaded;
  final bool claimed;
  final bool nameDone;
  final RewardsProgress progress;

  const _RewardsSummary({
    required this.hasGuild,
    this.guildId = '',
    this.guildName = '',
    this.statusKnown = false,
    this.uploaded = false,
    this.claimed = false,
    this.nameDone = false,
    this.progress =
        const RewardsProgress(done: 0, total: 4, due: false, complete: false),
  });
}

class _HomeScreenState extends State<HomeScreen> {
  final GuildRewardsService _rewardsService = GuildRewardsService();

  bool _eventsLoading = true;
  List<EventModel> _events = <EventModel>[];
  String? _eventsError;
  bool _eventsOffline = false;
  int _eventSlide = 0;
  Timer? _eventTimer;

  bool _rewardsLoading = true;
  _RewardsSummary? _rewards;
  String? _rewardsError;
  bool _rewardsOffline = false;

  bool _tournamentLoading = true;
  TournamentModel? _liveTournament;
  String? _tournamentError;
  bool _tournamentOffline = false;

  bool _codesLoading = true;
  List<RedeemCodeEntry> _codes = <RedeemCodeEntry>[];
  String? _codesError;
  bool _codesOffline = false;

  bool _wikiLoading = true;
  List<_WikiHighlight> _wiki = <_WikiHighlight>[];
  String? _wikiError;
  bool _wikiOffline = false;

  @override
  void initState() {
    super.initState();
    unawaited(_loadAll());
  }

  @override
  void dispose() {
    _eventTimer?.cancel();
    super.dispose();
  }

  bool get _isGuest => !AuthController.instance.isAuthenticated;

  Future<void> _loadAll() async {
    if (_isGuest) {
      setState(() {
        _eventsLoading = false;
        _rewardsLoading = false;
        _tournamentLoading = false;
      });
      await Future.wait(<Future<void>>[_loadCodes(), _loadWiki()]);
      return;
    }
    await Future.wait(<Future<void>>[
      _loadEvents(),
      _loadRewards(),
      _loadTournament(),
      _loadCodes(),
      _loadWiki(),
    ]);
  }

  bool _isOffline(Object error) =>
      error is ApiException &&
      (error.statusCode == 0 || error.statusCode == 408);

  Future<void> _loadEvents() async {
    setState(() {
      _eventsLoading = true;
      _eventsError = null;
      _eventsOffline = false;
    });
    try {
      final dynamic res = await ApiClient.instance.get(ApiEndpoints.userEvents);
      final List<EventModel> parsed = res is List<dynamic>
          ? res
              .whereType<Map<dynamic, dynamic>>()
              .map((Map<dynamic, dynamic> e) =>
                  EventModel.fromJson(Map<String, dynamic>.from(e)))
              .toList()
          : <EventModel>[];
      if (!mounted) return;
      setState(() {
        _events = parsed;
        _eventsLoading = false;
        _eventSlide = 0;
      });
      _startEventRotation();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _eventsError = e.toString();
        _eventsOffline = _isOffline(e);
        _eventsLoading = false;
      });
    }
  }

  void _startEventRotation() {
    _eventTimer?.cancel();
    final List<EventModel> list = pickHomeEvents(_events);
    final bool reduceMotion =
        MediaQuery.maybeOf(context)?.disableAnimations ?? false;
    if (list.length < 2 || reduceMotion) return;
    _eventTimer = Timer.periodic(const Duration(seconds: 4), (Timer timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      setState(() => _eventSlide = (_eventSlide + 1) % list.length);
    });
  }

  void _showEventSlide(int index, int total) {
    _eventTimer?.cancel();
    setState(() => _eventSlide = index % total);
    _startEventRotation();
  }

  Future<void> _loadRewards() async {
    setState(() {
      _rewardsLoading = true;
      _rewardsError = null;
      _rewardsOffline = false;
    });
    try {
      final Map<String, dynamic> mine = await _rewardsService.getMyGuilds();
      final List<Map<String, dynamic>> guilds =
          Formatters.rows(mine, key: 'guilds');
      final List<Map<String, dynamic>> approved = guilds
          .where((Map<String, dynamic> g) => g['approved'] == true)
          .toList();
      final String mainId = mine['resolvedMainGuildId']?.toString() ?? '';
      Map<String, dynamic>? guild;
      for (final Map<String, dynamic> g in approved) {
        if (g['id']?.toString() == mainId) {
          guild = g;
          break;
        }
      }
      guild ??= approved.isEmpty ? null : approved.first;

      if (guild == null) {
        if (!mounted) return;
        setState(() {
          _rewards = const _RewardsSummary(hasGuild: false);
          _rewardsLoading = false;
        });
        return;
      }
      final Map<String, dynamic> selectedGuild = guild;

      final String guildId = selectedGuild['id']?.toString() ?? '';
      Map<String, dynamic>? status;
      Map<String, dynamic>? plate;
      try {
        status = await _rewardsService.getMyStatus(guildId);
      } catch (_) {}
      try {
        plate = await _rewardsService.getNameplate();
      } catch (_) {}

      final bool statusKnown = status != null;
      final Map<dynamic, dynamic> weekly =
          status?['weekly'] is Map<dynamic, dynamic>
              ? status!['weekly'] as Map<dynamic, dynamic>
              : const <dynamic, dynamic>{};
      final List<dynamic> reports = status?['reports'] is List<dynamic>
          ? status!['reports'] as List
          : const <dynamic>[];
      final List<dynamic> claims = status?['claims'] is List<dynamic>
          ? status!['claims'] as List
          : const <dynamic>[];
      final bool uploaded = weekly.isNotEmpty || reports.isNotEmpty;
      final bool claimed = claims.any((dynamic cl) {
        if (cl is! Map<dynamic, dynamic>) return false;
        return <String>{
          'not_eligible',
          'applied',
          'reserved',
          'pending_confirmation',
          'waitlisted',
          'distributed',
          'received',
        }.contains(cl['status']?.toString());
      });
      final Map<dynamic, dynamic> plateBody =
          plate?['nameplate'] is Map<dynamic, dynamic>
              ? plate!['nameplate'] as Map<dynamic, dynamic>
              : const <dynamic, dynamic>{};
      final bool nameDone = plateBody['ign']?.toString().isNotEmpty == true ||
          plate?['hasNameplate'] == true;

      if (!mounted) return;
      setState(() {
        _rewards = _RewardsSummary(
          hasGuild: true,
          guildId: guildId,
          guildName: selectedGuild['name']?.toString() ?? 'Your guild',
          statusKnown: statusKnown,
          uploaded: uploaded,
          claimed: claimed,
          nameDone: nameDone,
          progress: rewardsProgress(
            nameDone: nameDone,
            approved: true,
            uploaded: uploaded,
            claimed: claimed,
          ),
        );
        _rewardsLoading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _rewardsError = e.toString();
        _rewardsOffline = _isOffline(e);
        _rewardsLoading = false;
      });
    }
  }

  Future<void> _loadTournament() async {
    setState(() {
      _tournamentLoading = true;
      _tournamentError = null;
      _tournamentOffline = false;
    });
    try {
      final dynamic res =
          await ApiClient.instance.get(ApiEndpoints.tournamentsList);
      final List<TournamentModel> list = res is List<dynamic>
          ? res
              .whereType<Map<dynamic, dynamic>>()
              .map((Map<dynamic, dynamic> t) =>
                  TournamentModel.fromJson(Map<String, dynamic>.from(t)))
              .where((TournamentModel t) => t.isRealTournament)
              .toList()
          : <TournamentModel>[];
      if (!mounted) return;
      setState(() {
        _liveTournament = pickLiveTournament(list);
        _tournamentLoading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _tournamentError = e.toString();
        _tournamentOffline = _isOffline(e);
        _tournamentLoading = false;
      });
    }
  }

  Future<void> _loadCodes() async {
    setState(() {
      _codesLoading = true;
      _codesError = null;
      _codesOffline = false;
    });
    try {
      final CodesSnapshot snapshot =
          await CodeRepository().fetchCodes(status: 'all');
      if (!mounted) return;
      setState(() {
        _codes = snapshot.codes
            .where((RedeemCodeEntry code) => !code.isExpired)
            .take(3)
            .toList();
        _codesLoading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _codesError = e.toString();
        _codesOffline = _isOffline(e);
        _codesLoading = false;
      });
    }
  }

  Future<void> _loadWiki() async {
    setState(() {
      _wikiLoading = true;
      _wikiError = null;
      _wikiOffline = false;
    });
    try {
      final dynamic res = await ApiClient.instance.get(ApiEndpoints.wikiPages);
      final List<_WikiHighlight> pages = res is List<dynamic>
          ? res
              .whereType<Map<dynamic, dynamic>>()
              .map((Map<dynamic, dynamic> p) {
              return _WikiHighlight(
                title: p['title']?.toString() ?? 'Guide',
                slug: p['slug']?.toString() ?? '',
                updatedAt: DateTime.tryParse(p['updated_at']?.toString() ?? ''),
              );
            }).toList()
          : <_WikiHighlight>[];
      pages.sort((_WikiHighlight a, _WikiHighlight b) {
        if (a.updatedAt == null) return 1;
        if (b.updatedAt == null) return -1;
        return b.updatedAt!.compareTo(a.updatedAt!);
      });
      if (!mounted) return;
      setState(() {
        _wiki = pages.take(3).toList();
        _wikiLoading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _wikiError = e.toString();
        _wikiOffline = _isOffline(e);
        _wikiLoading = false;
      });
    }
  }

  bool get _pageLoading =>
      _eventsLoading ||
      _rewardsLoading ||
      _codesLoading ||
      _tournamentLoading ||
      _wikiLoading;

  bool get _allFailed {
    if (_isGuest) return _codesError != null && _wikiError != null;
    return _eventsError != null &&
        _rewardsError != null &&
        _tournamentError != null &&
        _codesError != null &&
        _wikiError != null;
  }

  bool get _newMember {
    final UserModel? user = AuthController.instance.user;
    if (user == null || user.role != 'user') return false;
    if (_rewardsLoading || _rewardsError != null || _rewards == null) {
      return false;
    }
    if (_rewards!.hasGuild) return false;
    return isNewMember(
      role: user.role,
      hasApprovedGuild: false,
      events: _events,
    );
  }

  Future<void> _showEvent(EventModel ev) async {
    await showEventSheet(
      context,
      ev,
      onRegistered: _loadEvents,
      onCancelRegistration: (EventModel event) async {
        await _cancelSignup(event);
      },
    );
    if (mounted) unawaited(_loadEvents());
  }

  Future<void> _cancelSignup(EventModel ev) async {
    try {
      await ApiClient.instance.post(ApiEndpoints.eventCancel(ev.id));
      if (!mounted) return;
      showAppToast(
        context,
        'Registration cancelled for "${ev.title}".',
        actionLabel: 'Undo',
        onAction: () => unawaited(_restoreSignup(ev)),
      );
      await _loadEvents();
    } catch (e) {
      if (!mounted) return;
      showAppToast(context, 'Could not cancel this signup.', isError: true);
    }
  }

  Future<void> _restoreSignup(EventModel ev) async {
    try {
      await ApiClient.instance.post(
        ApiEndpoints.eventRegister(ev.id),
        body: registrationBodyFor(
          status: restoreStatusFor(ev.myStatus),
          roleSelected: ev.myRole,
          formResponses: ev.myResponses,
          note: ev.myNote,
          teamId: ev.myTeamId,
          isHealer: ev.myIsHealer,
        ),
      );
      if (mounted) {
        showAppToast(context, 'Registration restored.');
      }
    } catch (e) {
      if (mounted) {
        showAppToast(context, 'Could not restore your registration.',
            isError: true);
      }
    }
    await _loadEvents();
  }

  Future<void> _copyCode(String code) async {
    await Clipboard.setData(ClipboardData(text: code));
    if (!mounted) return;
    showAppToast(context, 'Copied $code.');
  }

  @override
  Widget build(BuildContext context) {
    final ThemeData theme = Theme.of(context);
    final bool dark = theme.brightness == Brightness.dark;
    final Color muted =
        dark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;
    final UserModel? user = AuthController.instance.user;
    final String title = _isGuest
        ? 'Welcome to MoonStomper'
        : 'Welcome back, ${user?.username ?? 'Wanderer'}';
    final String subtitle = _isGuest
        ? 'Redeem codes and the wiki are open to everyone. Sign in for events and rewards.'
        : _newMember
            ? 'Three quick steps to get set up.'
            : "Here's what needs you this week.";

    return SafeArea(
      child: RefreshIndicator(
        onRefresh: _loadAll,
        child: SingleChildScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: AppSpacing.h24v20,
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 1120),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  Text(title,
                      style: AppTypography.displayLargeDark.copyWith(
                        color: dark
                            ? AppColors.textPrimaryDark
                            : AppColors.textPrimaryLight,
                      )),
                  const SizedBox(height: 6),
                  Text(subtitle, style: TextStyle(fontSize: 14, color: muted)),
                  const SizedBox(height: 20),
                  if (_allFailed)
                    _pageError()
                  else if (_pageLoading &&
                      _isGuest == false &&
                      _events.isEmpty &&
                      _rewards == null)
                    _skeletonGrid()
                  else
                    _body(),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _pageError() {
    return AppErrorState(
      title: "Couldn't load your home",
      message: 'Check your connection and try again. Your saved data is safe.',
      onRetry: _loadAll,
    );
  }

  Widget _skeletonGrid() {
    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints constraints) {
        final bool wide = constraints.maxWidth >= 900;
        final Widget left = Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            _skeletonCard(),
            const SizedBox(height: 16),
            _skeletonCard(),
          ],
        );
        final Widget right = _skeletonCard();
        if (!wide) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[left, const SizedBox(height: 16), right],
          );
        }
        return Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Expanded(flex: 11, child: left),
            const SizedBox(width: 24),
            Expanded(flex: 9, child: right),
          ],
        );
      },
    );
  }

  Widget _skeletonCard() {
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: const <Widget>[
          SkeletonLoader(width: double.infinity, height: 14),
          SizedBox(height: 10),
          SkeletonLoader(width: 180, height: 20),
          SizedBox(height: 10),
          SkeletonLoader(width: double.infinity, height: 64),
        ],
      ),
    );
  }

  Widget _body() {
    final Widget left;
    final Widget right;
    if (_isGuest) {
      left = _codesCard();
      right = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          _wikiCard(),
          const SizedBox(height: 16),
          _signInCard(),
        ],
      );
    } else if (_newMember) {
      left = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          _stepCard(
              1,
              'Join your guild',
              'Search for your guild by name. An admin approves you, usually within a day.',
              'Find my guild',
              '/me/guild-rewards',
              primary: true),
          const SizedBox(height: 16),
          _stepCard(
              2,
              'Sign up for an event',
              'Pick a role (Tank, Healer, DPS or Substitute) for the next guild event.',
              'See events',
              '/events'),
          const SizedBox(height: 16),
          _stepCard(
              3,
              'Browse the wiki',
              'Builds, bosses and weekly guides, searchable and always up to date.',
              'Open wiki',
              '/wiki'),
        ],
      );
      right = _codesCard();
    } else {
      left = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          _eventsCard(),
          const SizedBox(height: 16),
          const WwmHomeCard(),
          const SizedBox(height: 16),
          _rewardsCard(),
          const SizedBox(height: 16),
          _codesCard(),
        ],
      );
      right = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          _tournamentCard(),
          const SizedBox(height: 16),
          _wikiCard(),
        ],
      );
    }

    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints constraints) {
        if (constraints.maxWidth < 900) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              left,
              const SizedBox(height: 16),
              right,
            ],
          );
        }
        return Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Expanded(flex: 11, child: left),
            const SizedBox(width: 24),
            Expanded(flex: 9, child: right),
          ],
        );
      },
    );
  }

  Widget _eventSlideBody(EventModel ev) {
    final String status = (ev.myStatus ?? '').toLowerCase();
    final String role = ev.myRole?.isNotEmpty == true ? ' as ${ev.myRole}' : '';
    AppBadge badge =
        const AppBadge(label: 'Signed up', variant: AppBadgeVariant.muted);
    if (!ev.isRegistered) {
      badge = const AppBadge(
          label: 'Not signed up', variant: AppBadgeVariant.warning);
    } else if (status == 'accepted') {
      badge = AppBadge(label: "You're in$role", variant: AppBadgeVariant.jade);
    } else if (status == 'waitlist') {
      badge = const AppBadge(
          label: 'On the waitlist', variant: AppBadgeVariant.warning);
    } else if (status == 'tentative') {
      badge =
          const AppBadge(label: 'Tentative', variant: AppBadgeVariant.azure);
    }
    final int capacity = ev.maxParticipants;
    final String count = capacity > 0
        ? '${ev.participantCount} of $capacity signed up'
        : '${ev.participantCount} signed up';

    return Column(
      key: ValueKey<String>(ev.id),
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text(
          '${Formatters.formatEventDate(ev.startTime)} · $count',
          style: _subStyle(),
        ),
        const SizedBox(height: 10),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: <Widget>[
            badge,
            if (ev.guildName.isNotEmpty)
              AppBadge(label: ev.guildName, variant: AppBadgeVariant.muted),
          ],
        ),
        const SizedBox(height: 14),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: <Widget>[
            if (ev.isRegistered) ...<Widget>[
              AppButton(
                label: 'View details',
                variant: AppButtonVariant.secondary,
                onPressed: () => _showEvent(ev),
              ),
              AppButton(
                label: 'Cancel signup',
                variant: AppButtonVariant.ghost,
                onPressed: () => _cancelSignup(ev),
              ),
            ] else
              AppButton(
                label: 'Sign up',
                variant: AppButtonVariant.primary,
                onPressed: () => _showEvent(ev),
              ),
          ],
        ),
      ],
    );
  }

  Widget _eventsCard() {
    if (_eventsLoading) {
      return _cardFrame(
          'Next event', 'Loading your next event', _loadingBody());
    }
    if (_eventsError != null) {
      return _cardFrame('Next event', 'Your next event',
          _errorBody(_eventsOffline, _eventsError!, _loadEvents));
    }
    final List<EventModel> list = pickHomeEvents(_events);
    if (list.isEmpty) {
      return _cardFrame(
        'Next event',
        'Nothing on your calendar yet',
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text(
              'Sign up for a guild event and it will show up here with your role.',
              style: _subStyle(),
            ),
            const SizedBox(height: 12),
            AppButton(
              label: 'Browse events',
              variant: AppButtonVariant.secondary,
              onPressed: () => context.go('/events'),
            ),
          ],
        ),
      );
    }
    final int index = _eventSlide.clamp(0, list.length - 1);
    final EventModel ev = list[index];
    final bool multiple = list.length > 1;
    final String label = multiple
        ? 'Your events'
        : (ev.isRegistered ? 'Next event' : 'Upcoming event');
    return _cardFrame(
      label,
      ev.title,
      Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          AnimatedSwitcher(
            duration: const Duration(milliseconds: 250),
            transitionBuilder: (Widget child, Animation<double> animation) =>
                FadeTransition(opacity: animation, child: child),
            child: _eventSlideBody(ev),
          ),
          if (multiple) ...<Widget>[
            const SizedBox(height: 10),
            Row(
              children: <Widget>[
                IconButton(
                  tooltip: 'Previous event',
                  visualDensity: VisualDensity.compact,
                  onPressed: () => _showEventSlide(index - 1, list.length),
                  icon: const Icon(Icons.chevron_left),
                ),
                Expanded(
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: <Widget>[
                      for (var i = 0; i < list.length; i++)
                        GestureDetector(
                          onTap: () => _showEventSlide(i, list.length),
                          child: Container(
                            width: i == index ? 18 : 6,
                            height: 6,
                            margin: const EdgeInsets.symmetric(horizontal: 3),
                            decoration: BoxDecoration(
                              color: i == index
                                  ? AppColors.gold
                                  : AppColors.textSecondaryDark
                                      .withValues(alpha: 0.4),
                              borderRadius: BorderRadius.circular(3),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
                IconButton(
                  tooltip: 'Next event',
                  visualDensity: VisualDensity.compact,
                  onPressed: () => _showEventSlide(index + 1, list.length),
                  icon: const Icon(Icons.chevron_right),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }

  Widget _rewardsCard() {
    if (_rewardsLoading) {
      return _cardFrame('Guild rewards', 'Loading this week', _loadingBody());
    }
    if (_rewardsError != null) {
      return _cardFrame('Guild rewards', 'Guild rewards',
          _errorBody(_rewardsOffline, _rewardsError!, _loadRewards));
    }
    final _RewardsSummary? data = _rewards;
    if (data == null || !data.hasGuild) {
      return _cardFrame(
        'Guild rewards',
        'Join a guild to earn weekly rewards',
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text(
              'A guild leader accepts you once. Then upload your weekly screenshot from this card.',
              style: _subStyle(),
            ),
            const SizedBox(height: 12),
            AppButton(
              label: 'Find my guild',
              variant: AppButtonVariant.secondary,
              onPressed: () => context.go('/me/guild-rewards'),
            ),
          ],
        ),
      );
    }

    final RewardsProgress progress = data.progress;
    final String title = !data.statusKnown
        ? 'Guild rewards are ready to check'
        : progress.complete
            ? 'All four steps are done'
            : data.uploaded
                ? 'Weekly screenshot received'
                : 'Upload your weekly screenshot';
    final String hint = !data.statusKnown
        ? 'Open rewards to see this week and reserve your item.'
        : progress.complete
            ? 'Your reward choices are on the list for this week.'
            : data.uploaded
                ? (data.claimed
                    ? 'Pick your reward from the list.'
                    : 'Next: reserve the reward you qualify for.')
                : 'The guild members page, full screen. We read your points from it.';

    return _cardFrame(
      'Guild rewards · ${data.guildName}',
      title,
      Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(hint, style: _subStyle()),
          const SizedBox(height: 12),
          Semantics(
            label: 'Rewards progress',
            value: '${progress.done} of ${progress.total} steps done',
            child: ClipRRect(
              borderRadius: BorderRadius.circular(999),
              child: LinearProgressIndicator(
                value: progress.total == 0 ? 0 : progress.done / progress.total,
                minHeight: 8,
                backgroundColor: Theme.of(context).brightness == Brightness.dark
                    ? AppColors.darkBorder
                    : AppColors.lightBorder,
                valueColor: AlwaysStoppedAnimation<Color>(
                  Theme.of(context).brightness == Brightness.dark
                      ? AppColors.gold
                      : AppColors.goldOnLight,
                ),
              ),
            ),
          ),
          const SizedBox(height: 6),
          Text('${progress.done} of ${progress.total} steps done',
              style: _subStyle()),
          const SizedBox(height: 14),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: <Widget>[
              if (progress.due)
                AppButton(
                  label: 'Upload screenshot',
                  icon: Icons.upload_outlined,
                  onPressed: () => context.go('/me/guild-rewards/upload'),
                ),
              AppButton(
                label: 'Open rewards',
                variant: AppButtonVariant.secondary,
                onPressed: () => context.go('/me/guild-rewards'),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _tournamentCard() {
    if (_tournamentLoading) {
      return _cardFrame('Tournament', 'Loading tournaments', _loadingBody());
    }
    if (_tournamentError != null) {
      return _cardFrame('Tournament', 'Tournament',
          _errorBody(_tournamentOffline, _tournamentError!, _loadTournament));
    }
    final TournamentModel? live = _liveTournament;
    if (live == null) {
      return _cardFrame(
        'Tournament',
        'No tournament live right now',
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text(
              'Brackets, standings and rules for every guild tournament live under Events.',
              style: _subStyle(),
            ),
            const SizedBox(height: 12),
            AppButton(
              label: 'Browse tournaments',
              variant: AppButtonVariant.secondary,
              onPressed: () => context.go('/events/tournaments'),
            ),
          ],
        ),
      );
    }
    final String status = live.status.toLowerCase();
    final bool isLive =
        status == 'in_progress' || status == 'live' || status == 'active';
    final bool isPaused = status == 'paused';
    final bool isRegistrationOpen = status == 'published' ||
        status == 'open' ||
        status == 'upcoming' ||
        status == 'scheduled';
    final String statusLabel = isLive
        ? 'Live'
        : (isPaused
            ? 'Paused'
            : (isRegistrationOpen ? 'Registration Open' : 'Open'));
    final EventModel? tournamentEvent = _events
        .where((EventModel ev) => ev.id == live.eventId)
        .firstOrNull;
    final bool hasRegistration = tournamentEvent?.myStatus != null &&
        tournamentEvent!.myStatus != 'declined' &&
        tournamentEvent.myStatus != 'cancelled';
    return _cardFrame(
      'Tournament',
      live.title,
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Align(
            alignment: Alignment.centerLeft,
            child: AppBadge(
              label: statusLabel,
              variant: isLive
                  ? AppBadgeVariant.crimson
                  : (isPaused
                      ? AppBadgeVariant.gold
                      : AppBadgeVariant.azure),
            ),
          ),
          const SizedBox(height: 8),
          Text(
            '${live.format} · ${live.totalParticipants} players · ${live.totalMatches} matches',
            style: _subStyle(),
          ),
          if ((live.reward ?? '').isNotEmpty) ...<Widget>[
            const SizedBox(height: 4),
            Text('Reward: ${live.reward}', style: _subStyle()),
          ],
          const SizedBox(height: 12),
          AppButton(
            label: hasRegistration ? 'Edit registration' : 'Register',
            onPressed: () {
              if (tournamentEvent != null) {
                _showEvent(tournamentEvent);
              } else {
                openEventRegistrationById(
                  context,
                  live.eventId,
                  onRegistered: _loadEvents,
                );
              }
            },
          ),
          const SizedBox(height: 8),
          AppButton(
            label: 'View bracket',
            variant: AppButtonVariant.secondary,
            icon: Icons.emoji_events_outlined,
            onPressed: () => context.go(
                '/events/tournaments?eventId=${Uri.encodeComponent(live.eventId)}'),
          ),
          const SizedBox(height: 4),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(
              onPressed: () => context.go('/events/tournaments'),
              child: const Text('Browse tournaments'),
            ),
          ),
        ],
      ),
    );
  }

  Widget _codesCard() {
    if (_codesLoading) {
      return _cardFrame('Redeem codes', 'Loading codes', _loadingBody());
    }
    if (_codesError != null) {
      return _cardFrame('Redeem codes', 'Redeem codes',
          _errorBody(_codesOffline, _codesError!, _loadCodes));
    }
    if (_codes.isEmpty) {
      return _cardFrame(
        'Redeem codes',
        'No active codes right now',
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text('New codes appear here as soon as they are verified.',
                style: _subStyle()),
            const SizedBox(height: 12),
            AppButton(
              label: 'Open codes',
              variant: AppButtonVariant.secondary,
              onPressed: () => context.go('/home/codes'),
            ),
          ],
        ),
      );
    }
    return _cardFrame(
      'Redeem codes',
      'Free in-game rewards',
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          ..._codes.map((RedeemCodeEntry code) {
            final String value = code.code;
            return Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(
                children: <Widget>[
                  Expanded(
                    child: Text(
                      value,
                      style: AppTypography.monoDark.copyWith(
                        color: Theme.of(context).brightness == Brightness.dark
                            ? AppColors.textPrimaryDark
                            : AppColors.textPrimaryLight,
                      ),
                    ),
                  ),
                  AppButton(
                    label: 'Copy',
                    variant: AppButtonVariant.secondary,
                    icon: Icons.copy,
                    onPressed: () => _copyCode(value),
                  ),
                ],
              ),
            );
          }),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(
              onPressed: () => context.go('/home/codes'),
              child: const Text('See all codes'),
            ),
          ),
        ],
      ),
    );
  }

  Widget _wikiCard() {
    if (_wikiLoading) {
      return _cardFrame('Fresh in the wiki', 'Loading guides', _loadingBody());
    }
    if (_wikiError != null) {
      return _cardFrame('Fresh in the wiki', 'Fresh in the wiki',
          _errorBody(_wikiOffline, _wikiError!, _loadWiki));
    }
    if (_wiki.isEmpty) {
      return _cardFrame(
        'Fresh in the wiki',
        'The wiki is just getting started',
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text(
              'Boss mechanics, builds and weekly guides appear here once they are published.',
              style: _subStyle(),
            ),
            const SizedBox(height: 12),
            AppButton(
              label: 'Open wiki',
              variant: AppButtonVariant.secondary,
              onPressed: () => context.go('/wiki'),
            ),
          ],
        ),
      );
    }
    return _cardFrame(
      'Fresh in the wiki',
      'Guides worth a read',
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          ..._wiki.map((_WikiHighlight page) => AppListRow(
                title: page.title,
                subtitle: page.updatedAt == null
                    ? 'Recently updated'
                    : 'Updated ${Formatters.timeAgo(page.updatedAt)}',
                trailing: const Icon(Icons.chevron_right, size: 20),
                onTap: () => context.go('/wiki'),
              )),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(
              onPressed: () => context.go('/wiki'),
              child: const Text('Open wiki'),
            ),
          ),
        ],
      ),
    );
  }

  Widget _signInCard() {
    return _cardFrame(
      'Account',
      'Save your progress',
      Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(
            'Sign in to sign up for events, track your roles and claim guild rewards.',
            style: _subStyle(),
          ),
          const SizedBox(height: 12),
          AppButton(
            label: 'Sign in',
            onPressed: () => context.go('/login?next=%2Fhome'),
          ),
        ],
      ),
    );
  }

  Widget _stepCard(
    int step,
    String title,
    String body,
    String label,
    String route, {
    bool primary = false,
  }) {
    return _cardFrame(
      'Step $step',
      title,
      Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(body, style: _subStyle()),
          const SizedBox(height: 12),
          AppButton(
            label: label,
            variant:
                primary ? AppButtonVariant.primary : AppButtonVariant.secondary,
            onPressed: () => context.go(route),
          ),
        ],
      ),
    );
  }

  Widget _cardFrame(String kicker, String title, Widget child) {
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(
            kicker.toUpperCase(),
            style: TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w700,
              letterSpacing: 0.8,
              color: Theme.of(context).brightness == Brightness.dark
                  ? AppColors.textSecondaryDark
                  : AppColors.textSecondaryLight,
            ),
          ),
          const SizedBox(height: 4),
          Text(title,
              style: AppTypography.titleLargeDark.copyWith(
                color: Theme.of(context).brightness == Brightness.dark
                    ? AppColors.textPrimaryDark
                    : AppColors.textPrimaryLight,
              )),
          const SizedBox(height: 10),
          child,
        ],
      ),
    );
  }

  Widget _loadingBody() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: const <Widget>[
        SkeletonLoader(width: double.infinity, height: 14),
        SizedBox(height: 8),
        SkeletonLoader(width: 200, height: 14),
      ],
    );
  }

  Widget _errorBody(
      bool offline, String message, Future<void> Function() retry) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text(
          offline
              ? "You're offline. Reconnect and try again."
              : 'This card could not load.',
          style: _subStyle(),
        ),
        if (!offline)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text(
              message,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 12,
                color: Theme.of(context).brightness == Brightness.dark
                    ? AppColors.textMutedDark
                    : AppColors.textMutedLight,
              ),
            ),
          ),
        const SizedBox(height: 10),
        AppButton(
          label: 'Try again',
          variant: AppButtonVariant.secondary,
          onPressed: () => unawaited(retry()),
        ),
      ],
    );
  }

  TextStyle _subStyle() {
    final bool dark = Theme.of(context).brightness == Brightness.dark;
    return TextStyle(
      fontSize: 14,
      height: 1.45,
      color: dark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight,
    );
  }
}
