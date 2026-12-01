import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../models/tournament_model.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/empty_state.dart';
import '../../widgets/markdown_viewer.dart';
import '../../widgets/skeleton_loader.dart';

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

  List<TournamentModel> get _filteredTournaments {
    final String query = _searchController.text.trim().toLowerCase();
    return _availableTournaments.where((t) {
      if (_directoryFilter == 'active') {
        final String st = t.status.toLowerCase();
        if (st != 'in_progress' && st != 'open' && st != 'published') {
          return false;
        }
      } else if (_directoryFilter == 'completed') {
        final String st = t.status.toLowerCase();
        if (st != 'completed' && st != 'ended' && st != 'archived') {
          return false;
        }
      }
      if (query.isNotEmpty) {
        final bool matchTitle = t.title.toLowerCase().contains(query);
        final bool matchDesc = t.description.toLowerCase().contains(query);
        final bool matchFormat = t.format.toLowerCase().contains(query);
        if (!matchTitle && !matchDesc && !matchFormat) {
          return false;
        }
      }
      return true;
    }).toList();
  }

  String _formatDate(DateTime? dt) {
    if (dt == null) return 'Date TBA';
    final DateTime local = dt.toLocal();
    const List<String> months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec'
    ];
    final String m = months[local.month - 1];
    final String h = local.hour.toString().padLeft(2, '0');
    final String min = local.minute.toString().padLeft(2, '0');
    return '$m ${local.day}, ${local.year} $h:$min';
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
      return _buildDirectoryView();
    }

    final TournamentModel tourney = _currentTournament!;

    return RefreshIndicator(
      onRefresh: () => _fetchTournamentData(specificEventId: tourney.eventId),
      child: SingleChildScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 20),
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 1180),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [

                _buildTournamentSwitcherBar(tourney),
                const SizedBox(height: 16),


                _buildEsportsHeroHeader(tourney),
                const SizedBox(height: 20),


                if (tourney.podium.isNotEmpty ||
                    tourney.status.toLowerCase() == 'completed') ...[
                  _buildPodiumSection(tourney),
                  const SizedBox(height: 20),
                ],


                _buildTabsBar(),
                const SizedBox(height: 16),


                IndexedStack(
                  index: _tabController.index,
                  children: [
                    _buildInteractiveBracketView(tourney),
                    _buildMatchesView(tourney),
                    _buildStandingsView(tourney),
                    _buildArchiveView(),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }



  Widget _buildDirectoryView() {
    final List<TournamentModel> filtered = _filteredTournaments;
    final int activeCount = _availableTournaments.where((t) {
      final String st = t.status.toLowerCase();
      return st == 'in_progress' || st == 'open' || st == 'published';
    }).length;
    final int completedCount = _availableTournaments.where((t) {
      final String st = t.status.toLowerCase();
      return st == 'completed' || st == 'ended' || st == 'archived';
    }).length;

    return RefreshIndicator(
      onRefresh: () => _fetchTournamentData(),
      child: SingleChildScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 20),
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
                      onPressed: () => _fetchTournamentData(),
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
                            'All Tournaments (${_availableTournaments.length})'),
                        _buildFilterButton(
                            'active', '⚔️ Active / Upcoming ($activeCount)'),
                        _buildFilterButton(
                            'completed', '🏆 Completed ($completedCount)'),
                      ],
                    );

                    final Widget searchBar = SizedBox(
                      width: isNarrow ? double.infinity : 300,
                      child: TextField(
                        controller: _searchController,
                        onChanged: (_) => setState(() {}),
                        style: const TextStyle(
                            fontSize: 13, color: AppColors.textPrimaryDark),
                        decoration: InputDecoration(
                          hintText: 'Search tournaments...',
                          hintStyle: const TextStyle(
                              fontSize: 13, color: AppColors.textMutedDark),
                          prefixIcon: const Icon(Icons.search,
                              size: 18, color: AppColors.textMutedDark),
                          suffixIcon: _searchController.text.isNotEmpty
                              ? IconButton(
                                  icon: const Icon(Icons.clear,
                                      size: 16, color: AppColors.textMutedDark),
                                  onPressed: () {
                                    _searchController.clear();
                                    setState(() {});
                                  },
                                )
                              : null,
                          filled: true,
                          fillColor: const Color(0xFF161A22),
                          contentPadding: const EdgeInsets.symmetric(
                              horizontal: 14, vertical: 10),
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
                      children: [
                        filterTabs,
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
                          _searchController.text.isNotEmpty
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
                            child: _buildTournamentDirectoryCard(t),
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
    final bool isSelected = _directoryFilter == filterKey;
    return InkWell(
      onTap: () {
        setState(() {
          _directoryFilter = filterKey;
        });
      },
      borderRadius: BorderRadius.circular(8),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
        decoration: BoxDecoration(
          color: isSelected ? AppColors.gold : const Color(0xFF161A22),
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

  Widget _buildTournamentDirectoryCard(TournamentModel t) {
    final bool isLive = t.status.toLowerCase() == 'in_progress' ||
        t.status.toLowerCase() == 'open';
    final bool isDone = t.status.toLowerCase() == 'completed' ||
        t.status.toLowerCase() == 'ended';
    final String statusLabel = isLive
        ? 'LIVE'
        : (isDone
            ? 'COMPLETED'
            : (t.status.isNotEmpty ? t.status.toUpperCase() : 'UPCOMING'));
    final AppBadgeVariant badgeVariant = isLive
        ? AppBadgeVariant.jade
        : (isDone ? AppBadgeVariant.muted : AppBadgeVariant.gold);

    return InkWell(
      onTap: () => _switchTournament(t.eventId),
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
                  colors: [Color(0xFF8B2525), Color(0xFF1E1C15)],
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
                          const Color(0xFF0D1117).withValues(alpha: 0.9),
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
              padding: const EdgeInsets.all(14),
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
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: const Color(0xFF161A22),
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
                                const Color(0xFFFF6B6B),
                              ),
                            ),
                            Expanded(
                              child: _buildCardStatItem(
                                Icons.schedule,
                                _formatDate(t.startTime),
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
                      padding: const EdgeInsets.symmetric(
                          horizontal: 10, vertical: 6),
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
                      padding: const EdgeInsets.symmetric(
                          horizontal: 10, vertical: 6),
                      decoration: BoxDecoration(
                        color: AppColors.jade.withValues(alpha: 0.1),
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(
                            color: AppColors.jade.withValues(alpha: 0.25)),
                      ),
                      child: Row(
                        children: [
                          const Text('🏆', style: TextStyle(fontSize: 13)),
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

                  const SizedBox(height: 14),


                  ElevatedButton.icon(
                    icon: const Icon(Icons.account_tree_outlined, size: 15),
                    label: const Text('Interactive Bracket →',
                        style: TextStyle(
                            fontSize: 13, fontWeight: FontWeight.w700)),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppColors.gold,
                      foregroundColor: Colors.black,
                      padding: const EdgeInsets.symmetric(vertical: 10),
                      shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(8)),
                    ),
                    onPressed: () => _switchTournament(t.eventId),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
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



  Widget _buildTournamentSwitcherBar(TournamentModel current) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
      decoration: BoxDecoration(
        color: const Color(0xFF161A22),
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
                onTap: () {
                  setState(() {
                    _currentTournament = null;
                  });
                },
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
              if (_availableTournaments.length > 1)
                DropdownButtonHideUnderline(
                  child: DropdownButton<String>(
                    value: _availableTournaments
                            .any((t) => t.eventId == current.eventId)
                        ? current.eventId
                        : _availableTournaments.first.eventId,
                    dropdownColor: AppColors.darkCard,
                    icon: const Icon(Icons.arrow_drop_down,
                        color: AppColors.gold),
                    style: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w700,
                        color: AppColors.textPrimaryDark),
                    items: _availableTournaments.map((t) {
                      return DropdownMenuItem<String>(
                        value: t.eventId,
                        child:
                            Text('⚔️ ${t.title} (${t.status.toUpperCase()})'),
                      );
                    }).toList(),
                    onChanged: (val) {
                      if (val != null) _switchTournament(val);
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
              if (current.canManage || (_auth.user?.isAdmin ?? false)) ...[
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
                  onPressed: () => _adminGenerateMatches(current.eventId),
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
                  onPressed: () => _adminRestartRound(current.eventId),
                ),
                PopupMenuButton<String>(
                  tooltip: 'More admin tools',
                  icon: const Icon(Icons.more_horiz,
                      size: 18, color: AppColors.gold),
                  onSelected: (String value) =>
                      _handleAdminTool(value, current),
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
                onPressed: () =>
                    _fetchTournamentData(specificEventId: current.eventId),
              ),
            ],
          ),
        ],
      ),
    );
  }



  Widget _buildEsportsHeroHeader(TournamentModel tourney) {
    return Container(
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          colors: [
            Color(0xFF2E1719),
            Color(0xFF1E1C15),
          ],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        border: Border.all(
            color: const Color(0xFFE74C3C).withValues(alpha: 0.35), width: 1.2),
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
                colors: [Color(0xFF8B2525), Color(0xFF38151D)],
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
                        color: const Color(0xFFE74C3C).withValues(alpha: 0.25),
                        borderRadius: BorderRadius.circular(20),
                        border: Border.all(
                            color:
                                const Color(0xFFE74C3C).withValues(alpha: 0.5)),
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
                          color: Color(0xFFFF6B6B),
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
                            const Color(0xFFFF6B6B)),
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



  Widget _buildPodiumSection(TournamentModel tourney) {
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
              const Color(0xFFF1C40F), const Color(0xFF2F2810)),
          _buildPodiumCard('🥈', '2ND PLACE RUNNER-UP', second,
              const Color(0xFFBDC3C7), const Color(0xFF24272D)),
          _buildPodiumCard('🥉', '3RD PLACE BRONZE', third,
              const Color(0xFFE67E22), const Color(0xFF2C1D13)),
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



  Widget _buildTabsBar() {
    return Container(
      decoration: BoxDecoration(
        color: AppColors.darkCard,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: AppColors.darkBorder),
      ),
      child: TabBar(
        controller: _tabController,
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
        onTap: (index) => setState(() {}),
      ),
    );
  }




  Widget _buildInteractiveBracketView(TournamentModel tourney) {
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
              roundColor = const Color(0xFFFF6B6B);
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
                      child: _buildMatchCard(m, tourney),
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


  Widget _buildMatchesView(TournamentModel tourney) {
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

    final List<TournamentMatchModel> displayedMatches = _selectedRound == 0
        ? tourney.matches
        : tourney.matches.where((m) => m.round == _selectedRound).toList();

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
                    child: _buildMatchCard(m, tourney),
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
                    child: _buildMatchCard(displayedMatches[i], tourney)));
              } else {
                right.add(Padding(
                    padding: const EdgeInsets.only(bottom: 16),
                    child: _buildMatchCard(displayedMatches[i], tourney)));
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

  Widget _buildRoundFilterChip(int round, String label) {
    final bool isSelected = _selectedRound == round;
    return InkWell(
      onTap: () => setState(() => _selectedRound = round),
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


  Widget _buildMatchCard(TournamentMatchModel match, TournamentModel tourney) {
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
        color: const Color(0xFF1C2028),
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
                  const Border(bottom: BorderSide(color: Color(0xFF282E39))),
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
                    color: Color(0xFFFF6B6B),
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


          if (!isCompleted &&
              (tourney.canManage || (_auth.user?.isAdmin ?? false))) ...[
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: const BoxDecoration(
                color: Color(0xFF141820),
                border: Border(top: BorderSide(color: Color(0xFF282E39))),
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
                          _declareWinner(tourney.eventId, match.id, p1.key),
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
                          _declareWinner(tourney.eventId, match.id, p2.key),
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
      slotBg = const Color(0xFF2ECC71).withValues(alpha: 0.12);
      leftBorder =
          const Border(left: BorderSide(color: Color(0xFF2ECC71), width: 3.5));
    } else if (isLoser) {
      slotBg = const Color(0xFFE74C3C).withValues(alpha: 0.06);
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
                color: const Color(0xFF2ECC71).withValues(alpha: 0.2),
                borderRadius: BorderRadius.circular(6),
              ),
              child: const Row(
                children: [
                  Icon(Icons.emoji_events, size: 12, color: Color(0xFF2ECC71)),
                  SizedBox(width: 3),
                  Text('WIN',
                      style: TextStyle(
                          fontSize: 10,
                          fontWeight: FontWeight.w800,
                          color: Color(0xFF2ECC71))),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }


  Widget _buildStandingsView(TournamentModel tourney) {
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

    final String firstPodium = tourney.firstPlace ?? '';
    final String secondPodium = tourney.secondPlace ?? '';
    final String thirdPodium = tourney.thirdPlace ?? '';

    final List<TournamentParticipantModel> sortedParticipants =
        List.of(tourney.participants);
    sortedParticipants.sort((a, b) {

      if (a.finalPlacement > 0 && b.finalPlacement > 0)
        return a.finalPlacement.compareTo(b.finalPlacement);
      if (a.finalPlacement > 0) return -1;
      if (b.finalPlacement > 0) return 1;


      final aPodiumRank =
          (firstPodium.isNotEmpty && a.display.contains(firstPodium))
              ? 1
              : (secondPodium.isNotEmpty && a.display.contains(secondPodium))
                  ? 2
                  : (thirdPodium.isNotEmpty && a.display.contains(thirdPodium))
                      ? 3
                      : 99;
      final bPodiumRank =
          (firstPodium.isNotEmpty && b.display.contains(firstPodium))
              ? 1
              : (secondPodium.isNotEmpty && b.display.contains(secondPodium))
                  ? 2
                  : (thirdPodium.isNotEmpty && b.display.contains(thirdPodium))
                      ? 3
                      : 99;
      if (aPodiumRank != bPodiumRank) return aPodiumRank.compareTo(bPodiumRank);


      if (a.wins != b.wins) return b.wins.compareTo(a.wins);
      return a.losses.compareTo(b.losses);
    });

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


  Widget _buildArchiveView() {
    if (_historyTournaments.isEmpty) {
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
      children: _historyTournaments.map((t) {
        return Padding(
          padding: const EdgeInsets.only(bottom: 14),
          child: InkWell(
            onTap: () => _switchTournament(t.eventId),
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



  Future<void> _adminGenerateMatches(String eventId) async {
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    try {
      await ApiClient.instance
          .post(ApiEndpoints.tournamentGenerateMatches(eventId));
      messenger.showSnackBar(
          const SnackBar(content: Text('Initial bracket matches generated!')));
      await _fetchTournamentData(specificEventId: eventId);
    } catch (e) {
      messenger.showSnackBar(
          SnackBar(content: Text('Failed to generate matches: $e')));
    }
  }

  Future<void> _adminRestartRound(String eventId) async {
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    try {
      await ApiClient.instance.post(ApiEndpoints.tournamentRestart(eventId));
      messenger.showSnackBar(const SnackBar(content: Text('Round restarted!')));
      await _fetchTournamentData(specificEventId: eventId);
    } catch (e) {
      messenger
          .showSnackBar(SnackBar(content: Text('Failed to restart round: $e')));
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
          const SnackBar(content: Text('Winner declared successfully!')));
      await _fetchTournamentData(specificEventId: eventId);
    } catch (e) {
      messenger.showSnackBar(
          SnackBar(content: Text('Failed to record match winner: $e')));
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
      messenger.showSnackBar(
        SnackBar(
          content: Text('$success failed: $e'),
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
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to remove judge: $e')),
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
