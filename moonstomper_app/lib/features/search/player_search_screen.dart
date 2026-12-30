import 'dart:async';
import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/profile_model.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_error_state.dart';
import '../../widgets/empty_state.dart';
import '../profile/wuxia_nameplate_card.dart';
import '../../core/theme/app_typography.dart';

class PlayerSearchScreen extends StatefulWidget {
  const PlayerSearchScreen({super.key});

  @override
  State<PlayerSearchScreen> createState() => _PlayerSearchScreenState();
}

class _PlayerSearchScreenState extends State<PlayerSearchScreen> {
  final TextEditingController _queryController = TextEditingController();
  List<ProfileModel> _results = <ProfileModel>[];
  bool _isSearching = false;
  bool _hasSearched = false;
  bool _failed = false;

  /// Counts the searches, so a slow answer never replaces a newer one.
  int _searchSeq = 0;
  String _activeFilter = 'All';
  Timer? _debounceTimer;

  @override
  void initState() {
    super.initState();
    _performSearch(queryText: '');
  }

  @override
  void dispose() {
    _debounceTimer?.cancel();
    _queryController.dispose();
    super.dispose();
  }

  void _onSearchChanged(String text) {
    _debounceTimer?.cancel();
    _debounceTimer = Timer(const Duration(milliseconds: 300), () {
      _performSearch(queryText: text);
    });
  }

  Future<void> _performSearch({String? queryText}) async {
    final String query = (queryText ?? _queryController.text).trim();

    final int seq = ++_searchSeq;
    setState(() {
      _isSearching = true;
      _hasSearched = true;
    });

    try {
      final dynamic res = await ApiClient.instance.get(
        ApiEndpoints.playerSearch,
        queryParams: query.isNotEmpty ? <String, String>{'q': query} : null,
      );

      List<dynamic>? rawList;
      if (res is Map<String, dynamic> && res['results'] is List<dynamic>) {
        rawList = res['results'] as List<dynamic>;
      } else if (res is List<dynamic>) {
        rawList = res;
      }

      if (seq != _searchSeq || !mounted) return;
      if (rawList != null) {
        final parsed = rawList
            .whereType<Map<String, dynamic>>()
            .map((r) => ProfileModel.fromJson(r))
            .toList();
        setState(() {
          _results = parsed;
          _isSearching = false;
          _failed = false;
        });
      } else {
        setState(() {
          _results = <ProfileModel>[];
          _isSearching = false;
          _failed = true;
        });
      }
    } catch (_) {
      if (mounted && seq == _searchSeq) {
        setState(() {
          _results = <ProfileModel>[];
          _isSearching = false;
          _failed = true;
        });
      }
    }
  }

  void _applyFilter(String filter) {
    setState(() => _activeFilter = filter);
    if (filter == 'All') {
      _queryController.clear();
      _performSearch(queryText: '');
    } else {
      _queryController.text = filter;
      _performSearch(queryText: filter);
    }
  }

  void _showPlayerDetails(ProfileModel player) {
    showDialog(
      context: context,
      builder: (ctx) => Dialog(
        backgroundColor: Colors.transparent,
        insetPadding: const EdgeInsets.symmetric(horizontal: 24, vertical: 32),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 840),
          child: SingleChildScrollView(
            child: Stack(
              children: [
                WuxiaNameplateCard(
                  profile: player,
                  username: player.discordUsername.isNotEmpty ? player.discordUsername : player.gameUsername,
                  isSelf: false,
                ),
                Positioned(
                  top: 12,
                  right: 12,
                  child: IconButton(
                    icon: Icon(Icons.close, color: AppColors.textSecondary),
                    style: IconButton.styleFrom(backgroundColor: AppColors.surface),
                    onPressed: () => Navigator.pop(ctx),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: AppSpacing.all24,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 900),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                'Where Winds Meet player directory',
                style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: 4),
              Text(
                'Search players by in-game name, weapon or inner way. Tap a card to see the full profile.',
                style: AppTypography.body13Secondary,
              ),
              const SizedBox(height: 20),


              AppCard(
                child: Column(
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: _queryController,
                            decoration: const InputDecoration(
                              hintText: 'Enter player IGN, weapon (e.g. Spear), or sect (e.g. Wudang)...',
                              prefixIcon: Icon(Icons.search),
                              isDense: true,
                              contentPadding: AppSpacing.h16v12,
                            ),
                            onChanged: _onSearchChanged,
                            onSubmitted: (_) => _performSearch(),
                          ),
                        ),
                        const SizedBox(width: 12),
                        ElevatedButton.icon(
                          icon: _isSearching
                              ? const SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(strokeWidth: 2, color: Colors.black),
                                )
                              : const Icon(Icons.search, size: 18),
                          label: const Text('Search'),
                          onPressed: _isSearching ? null : () => _performSearch(),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),

                    SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: Row(
                        children: ['All', 'Spear', 'Sword', 'Dual Blades', 'Silk Fan', 'Umbrella', 'Wudang'].map((filter) {
                          final bool isSelected = _activeFilter == filter;
                          return Padding(
                            padding: const EdgeInsets.only(right: 8.0),
                            child: FilterChip(
                              label: Text(filter),
                              selected: isSelected,
                              onSelected: (_) => _applyFilter(filter),
                              selectedColor: AppColors.gold.withValues(alpha: 0.25),
                              checkmarkColor: AppColors.gold,
                              labelStyle: TextStyle(
                                fontSize: 12,
                                fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
                                color: isSelected ? AppColors.goldLight : AppColors.textSecondary,
                              ),
                            ),
                          );
                        }).toList(),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 24),


              if (_failed && !_isSearching) ...[
                AppErrorState(
                  title: 'The search did not work',
                  message: 'Check your connection and try again.',
                  retryLabel: 'Try again',
                  onRetry: _performSearch,
                ),
              ] else if (_hasSearched && _results.isEmpty && !_isSearching) ...[
                const EmptyState(
                  icon: Icons.person_off,
                  title: 'No players found',
                  message: 'No players matched your search criteria. Check your spelling or try searching by weapon.',
                ),
              ] else if (_results.isNotEmpty) ...[
                Text(
                  '${_results.length} found',
                  style: TextStyle(fontWeight: FontWeight.w600, fontSize: 14, color: AppColors.gold),
                ),
                const SizedBox(height: 14),
                LayoutBuilder(
                  builder: (context, constraints) {
                    final int crossAxisCount = constraints.maxWidth < 600 ? 1 : 2;
                    final double childAspectRatio = constraints.maxWidth < 600 ? 3.0 : 2.4;

                    return GridView.builder(
                      shrinkWrap: true,
                      physics: const NeverScrollableScrollPhysics(),
                      gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                        crossAxisCount: crossAxisCount,
                        crossAxisSpacing: 16,
                        mainAxisSpacing: 16,
                        childAspectRatio: childAspectRatio,
                      ),
                      itemCount: _results.length,
                      itemBuilder: (context, idx) {
                        final ProfileModel p = _results[idx];
                        return InkWell(
                          onTap: () => _showPlayerDetails(p),
                          borderRadius: BorderRadius.circular(12),
                          child: AppCard(
                            child: Row(
                              children: [
                                CircleAvatar(
                                  radius: 28,
                                  backgroundColor: p.tierColor.withValues(alpha: 0.2),
                                  child: Text(
                                    p.gameUsername.isNotEmpty ? p.gameUsername[0].toUpperCase() : 'W',
                                    style: TextStyle(fontWeight: FontWeight.bold, fontSize: 18, color: p.tierColor),
                                  ),
                                ),
                                const SizedBox(width: 14),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    mainAxisAlignment: MainAxisAlignment.center,
                                    children: [
                                      Row(
                                        children: [
                                          Expanded(
                                            child: Text(
                                              p.gameUsername.isNotEmpty ? p.gameUsername : 'Wanderer',
                                              style: AppTypography.heading15Bold,
                                              overflow: TextOverflow.ellipsis,
                                            ),
                                          ),
                                          AppBadge(label: p.sect, variant: AppBadgeVariant.gold),
                                        ],
                                      ),
                                      const SizedBox(height: 4),
                                      Row(
                                        children: [
                                          Expanded(
                                            child: Text(
                                              '${p.primaryWeapon} / ${p.secondaryWeapon}',
                                              style: AppTypography.caption12Secondary,
                                              overflow: TextOverflow.ellipsis,
                                            ),
                                          ),
                                          if (p.gameUid.isNotEmpty)
                                            Text(
                                              'UID: ${p.gameUid}',
                                              style: TextStyle(fontSize: 12, color: AppColors.azure, fontWeight: FontWeight.w600),
                                            ),
                                        ],
                                      ),
                                      const SizedBox(height: 6),
                                      Row(
                                        children: [
                                          if (p.vacation.isOnVacation) ...[
                                            const AppBadge(label: 'On vacation', variant: AppBadgeVariant.crimson),
                                            const SizedBox(width: 6),
                                          ] else if (p.leave.isOnLeave) ...[
                                            const AppBadge(label: 'On leave', variant: AppBadgeVariant.azure),
                                            const SizedBox(width: 6),
                                          ] else ...[
                                            const AppBadge(label: 'Active', variant: AppBadgeVariant.jade),
                                            const SizedBox(width: 6),
                                          ],
                                          Text(
                                            '${p.realmName} (T${p.highestTier})',
                                            style: TextStyle(fontSize: 12, color: p.tierColor, fontWeight: FontWeight.w600),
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
                      },
                    );
                  },
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
