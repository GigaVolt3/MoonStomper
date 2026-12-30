import '../../core/utils/wwm_name_key.dart';
import 'dart:async';



import 'package:flutter/material.dart';

import 'package:go_router/go_router.dart';



import '../../core/theme/app_colors.dart';

import '../../core/theme/app_spacing.dart';

import '../../widgets/app_button.dart';

import '../../widgets/app_card.dart';

import '../../widgets/skeleton_loader.dart';

import 'models/wwm_models.dart';
import 'models/wwm_pair_options.dart';

import 'widgets/wwm_build_card.dart';

import 'widgets/wwm_build_detail_sheet.dart';

import 'widgets/wwm_formatters.dart';

import 'wwm_controller.dart';



/// Martial-art filter keys for the SHOW row: always starts with 'all',

/// followed by distinct non-empty martialMain names sorted alphabetically.

List<String> wwmMartialFilterOptions(List<WwmBuildCard> builds) {

  // One entry per martial art even when spellings differ (case, spacing,

  // punctuation); the first spelling seen is shown.

  final Map<String, String> names = <String, String>{};

  void add(String raw) {

    final String name = raw.trim();

    final String key = wwmNameKey(name);

    if (key.isNotEmpty) names.putIfAbsent(key, () => name);

  }

  for (final WwmBuildCard b in builds) {

    add(b.martialMain.name);

    b.martialArts.forEach(add);

  }

  final List<String> sorted = names.values.toList()..sort();

  return <String>['all', ...sorted];

}



List<WwmBuildCard> filterWwmBuildCards(

  List<WwmBuildCard> builds, {

  String filter = 'all',

  String martial = 'all',

}) {

  Iterable<WwmBuildCard> out = builds;

  if (filter == 'matched') {

    out = out.where(wwmIsMatched);

  } else if (filter == 'custom') {

    out = out.where((WwmBuildCard b) => !wwmIsMatched(b));

  }

  if (martial != 'all') {

    out = out.where(

      (WwmBuildCard b) =>

          wwmNameKey(b.martialMain.name) == wwmNameKey(martial) ||

          b.martialArts.any((String m) => wwmNameKey(m) == wwmNameKey(martial)),

    );

  }

  return out.toList();

}



/// Me screen: linked WWM profile, ranked build DPS list, settings.

class WwmBuildsScreen extends StatefulWidget {

  const WwmBuildsScreen({super.key});



  @override

  State<WwmBuildsScreen> createState() => _WwmBuildsScreenState();

}



class _WwmBuildsScreenState extends State<WwmBuildsScreen> {

  WwmController get _controller => WwmController.instance;



  String _filter = 'all';

  String _martialFilter = 'all';

  String? _optionsPairKey;



  Future<void> _fetchNow() async {

    final WwmFetchResult result = await _controller.fetchNow();

    if (!mounted) return;

    final ScaffoldMessengerState? messenger = ScaffoldMessenger.maybeOf(context);

    if (result == WwmFetchResult.debounced) {

      messenger?.showSnackBar(

        const SnackBar(content: Text('Fetched just now')),

      );

      return;

    }

    if (result != WwmFetchResult.fetched) return;

    final WwmSnapshotResult? res = _controller.lastSnapshotResult;

    if (res != null && res.isNewBuild) {

      final int rank = res.rank > 0 ? res.rank : res.build.rank;

      messenger?.showSnackBar(

        SnackBar(content: Text('New build detected · ranked #$rank')),

      );

    }

  }



  Future<void> _confirmUnlink() async {

    final bool? ok = await showDialog<bool>(

      context: context,

      builder: (BuildContext ctx) => AlertDialog(

        title: const Text('Unlink account?'),

        content: const Text(

          'This removes your linked Where Winds Meet account and deletes '

          'the cached build data from MoonStomper.',

        ),

        actions: <Widget>[

          TextButton(

            onPressed: () => Navigator.of(ctx).pop(false),

            child: const Text('Cancel'),

          ),

          ElevatedButton(

            style: ElevatedButton.styleFrom(

              backgroundColor: AppColors.dangerFill,

              foregroundColor: Colors.white,

            ),

            onPressed: () => Navigator.of(ctx).pop(true),

            child: const Text('Unlink'),

          ),

        ],

      ),

    );

    if (ok != true || !mounted) return;

    final ScaffoldMessengerState? messenger = ScaffoldMessenger.maybeOf(context);

    try {
      await _controller.unlink();
    } catch (_) {
      messenger?.showSnackBar(
        const SnackBar(
          content: Text('Could not unlink. Check your connection and try again.'),
        ),
      );
      return;
    }

    if (!mounted) return;

    setState(() {

      _filter = 'all';

      _martialFilter = 'all';

    });

    messenger?.showSnackBar(

      const SnackBar(content: Text('Account unlinked.')),

    );

  }



  @override

  Widget build(BuildContext context) {

    return Scaffold(
      body: ListenableBuilder(

        listenable: _controller,

        builder: (BuildContext context, Widget? _) {

          final bool dark = Theme.of(context).brightness == Brightness.dark;

          final WwmStatus status = _controller.status;

          final WwmLink? link = _controller.link;

          final List<WwmBuildCard> builds = _controller.builds;

          final bool unlinked = status == WwmStatus.unlinked ||

              (link == null &&

                  status != WwmStatus.fetching &&

                  status != WwmStatus.needsRelogin &&

                  _controller.error == null &&

                  builds.isEmpty);



          if (unlinked) {

            return RefreshIndicator(

              onRefresh: () async {

                await _controller.fetchNow();

              },

              child: ListView(

                physics: const AlwaysScrollableScrollPhysics(),

                padding: AppSpacing.all16,

                children: <Widget>[_unlinkedView(context, dark)],

              ),

            );

          }



          return RefreshIndicator(

            onRefresh: _fetchNow,

            child: ListView(

              physics: const AlwaysScrollableScrollPhysics(),

              padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),

              children: <Widget>[

                if (status == WwmStatus.needsRelogin) ...<Widget>[

                  _reloginBanner(context, dark),

                  const SizedBox(height: 12),

                ],

                if (status == WwmStatus.error &&

                    (_controller.error ?? '').isNotEmpty) ...<Widget>[

                  _errorBanner(context, dark, _controller.error!),

                  const SizedBox(height: 12),

                ],

                _profileHeader(context, dark, link, status),

                const SizedBox(height: 12),

                _toolbar(context, dark, status),

                const SizedBox(height: 14),

                ..._buildsSection(context, dark, status, builds),

                const SizedBox(height: 20),

                _footer(context, dark),

                const SizedBox(height: 20),

                _dpsOptionsSection(context, dark),

                const SizedBox(height: 20),

                _settings(context, dark),

              ],

            ),

          );

        },

      ),

    );

  }



  Widget _unlinkedView(BuildContext context, bool dark) {

    final Color primary =

        dark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;

    final Color secondary =

        dark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;

    return Column(

      crossAxisAlignment: CrossAxisAlignment.stretch,

      children: <Widget>[

        AppCard(

          child: Column(

            crossAxisAlignment: CrossAxisAlignment.start,

            children: <Widget>[

              Container(

                width: 48,

                height: 48,

                decoration: BoxDecoration(

                  color: AppColors.gold.withValues(alpha: 0.12),

                  shape: BoxShape.circle,

                ),

                child: Icon(

                  Icons.auto_graph,

                  color: AppColors.gold,

                  size: 24,

                ),

              ),

              const SizedBox(height: 14),

              Text(

                'Link your Where Winds Meet account',

                style: TextStyle(

                  fontSize: 18,

                  fontWeight: FontWeight.w700,

                  color: primary,

                ),

              ),

              const SizedBox(height: 8),

              Text(

                'Connect the game account you play on to estimate DPS for '

                'each of your builds. MoonStomper snapshots your gear, martial '

                'arts and Inner Ways, ranks your builds, and refreshes the '

                'estimate every few hours.',

                style: TextStyle(fontSize: 14, height: 1.45, color: secondary),

              ),

              const SizedBox(height: 16),

              AppButton(

                label: 'Link account',

                icon: Icons.link,

                onPressed: () => context.push('/me/wwm/link'),

              ),

              const SizedBox(height: 10),

              Text(

                'Your game login token stays on this device. Build data comes '

                'from where-builds-meet by greydust (GPL-3.0).',

                style: TextStyle(

                  fontSize: 12,

                  color: dark

                      ? AppColors.textMutedDark

                      : AppColors.textMutedLight,

                ),

              ),

            ],

          ),

        ),

      ],

    );

  }



  Widget _reloginBanner(BuildContext context, bool dark) {

    return Material(

      color: AppColors.gold.withValues(alpha: dark ? 0.14 : 0.16),

      borderRadius: BorderRadius.circular(12),

      child: InkWell(

        borderRadius: BorderRadius.circular(12),

        onTap: () => context.push('/me/wwm/link'),

        child: Container(

          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),

          decoration: BoxDecoration(

            borderRadius: BorderRadius.circular(12),

            border: Border.all(color: AppColors.gold.withValues(alpha: 0.45)),

          ),

          child: Row(

            children: <Widget>[

              Icon(

                Icons.warning_amber_rounded,

                size: 20,

                color: AppColors.gold,

              ),

              const SizedBox(width: 10),

              Expanded(

                child: Text(

                  'Re-login needed. Your game session expired, so DPS cannot refresh.',

                  style: TextStyle(

                    fontSize: 14,

                    fontWeight: FontWeight.w600,

                    color: dark

                        ? AppColors.goldLight

                        : AppColors.goldOnLightStrong,

                  ),

                ),

              ),

              const SizedBox(width: 8),

              Text(

                'Re-login',

                style: TextStyle(

                  fontSize: 14,

                  fontWeight: FontWeight.w700,

                  color: dark ? AppColors.gold : AppColors.goldOnLight,

                ),

              ),

            ],

          ),

        ),

      ),

    );

  }



  Widget _errorBanner(BuildContext context, bool dark, String message) {

    return Container(

      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),

      decoration: BoxDecoration(

        color: AppColors.crimson.withValues(alpha: 0.12),

        borderRadius: BorderRadius.circular(12),

        border: Border.all(color: AppColors.crimson.withValues(alpha: 0.45)),

      ),

      child: Row(

        children: <Widget>[

          Icon(Icons.error_outline, size: 18, color: AppColors.crimson),

          const SizedBox(width: 8),

          Expanded(

            child: Text(

              message,

              maxLines: 3,

              overflow: TextOverflow.ellipsis,

              style: TextStyle(

                fontSize: 14,

                color: dark

                    ? AppColors.textPrimaryDark

                    : AppColors.textPrimaryLight,

              ),

            ),

          ),

          TextButton(

            onPressed: () => unawaited(_fetchNow()),

            child: const Text('Retry'),

          ),

        ],

      ),

    );

  }



  Widget _profileHeader(

    BuildContext context,

    bool dark,

    WwmLink? link,

    WwmStatus status,

  ) {

    final Color primary =

        dark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;

    final Color secondary =

        dark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;

    final Color muted = dark ? AppColors.textMutedDark : AppColors.textMutedLight;



    if (link == null) {

      return AppCard(

        child: Column(

          crossAxisAlignment: CrossAxisAlignment.start,

          children: const <Widget>[

            Row(

              children: <Widget>[

                SkeletonLoader(width: 56, height: 56, borderRadius: 28),

                SizedBox(width: 14),

                Expanded(

                  child: Column(

                    crossAxisAlignment: CrossAxisAlignment.start,

                    children: <Widget>[

                      SkeletonLoader(width: 160, height: 18),

                      SizedBox(height: 8),

                      SkeletonLoader(width: 110, height: 12),

                    ],

                  ),

                ),

              ],

            ),

          ],

        ),

      );

    }



    final String name = link.roleName.isNotEmpty ? link.roleName : 'Wanderer';

    final String school = link.school.name;

    final String subtitle = <String>[

      if (link.level > 0) 'Lv. ${link.level}',

      if (school.isNotEmpty) school,

    ].join(' · ');



    return AppCard(

      child: Column(

        crossAxisAlignment: CrossAxisAlignment.start,

        children: <Widget>[

          Row(

            crossAxisAlignment: CrossAxisAlignment.start,

            children: <Widget>[

              WwmIconAvatar(

                iconUrl: link.avatarUrl.isNotEmpty

                    ? link.avatarUrl

                    : link.school.iconUrl,

                name: name,

                size: 56,

                borderColor: AppColors.gold.withValues(alpha: 0.5),

              ),

              const SizedBox(width: 14),

              Expanded(

                child: Column(

                  crossAxisAlignment: CrossAxisAlignment.start,

                  children: <Widget>[

                    Text(

                      name,

                      style: TextStyle(

                        fontSize: 18,

                        fontWeight: FontWeight.w700,

                        color: primary,

                      ),

                      maxLines: 1,

                      overflow: TextOverflow.ellipsis,

                    ),

                    if (subtitle.isNotEmpty) ...<Widget>[

                      const SizedBox(height: 2),

                      Text(

                        subtitle,

                        style: TextStyle(fontSize: 14, color: secondary),

                        maxLines: 1,

                        overflow: TextOverflow.ellipsis,

                      ),

                    ],

                    const SizedBox(height: 4),

                    Text(

                      'Updated ${formatWwmRelative(_controller.lastFetchAt ?? link.lastFetchAt)}',

                      style: TextStyle(fontSize: 12, color: muted),

                    ),

                  ],

                ),

              ),

            ],

          ),

          const SizedBox(height: 14),

          Wrap(

            spacing: 6,

            runSpacing: 6,

            children: <Widget>[

              _statChip(

                dark,

                Icons.schedule,

                '${formatWwmHours(link.playTimeHours)} played',

              ),

              _statChip(

                dark,

                Icons.calendar_today_outlined,

                '${formatWwmInt(link.daysInJianghu)} days in Jianghu',

              ),

              _statChip(

                dark,

                Icons.sports_martial_arts,

                'Martial Mastery ${formatWwmInt(link.martialMastery)}',

              ),

              _statChip(

                dark,

                Icons.auto_awesome_outlined,

                'Elegance ${formatWwmInt(link.eleganceScore)}',

              ),

            ],

          ),

        ],

      ),

    );

  }



  Widget _statChip(bool dark, IconData icon, String label) {

    final Color border = dark ? AppColors.darkBorder : AppColors.lightBorder;

    final Color textColor =

        dark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;

    return Container(

      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),

      decoration: BoxDecoration(

        color: dark ? AppColors.darkSurface : AppColors.lightCardHover,

        borderRadius: BorderRadius.circular(999),

        border: Border.all(color: border),

      ),

      child: Row(

        mainAxisSize: MainAxisSize.min,

        children: <Widget>[

          Icon(icon, size: 13, color: AppColors.gold),

          const SizedBox(width: 5),

          Text(

            label,

            style: TextStyle(

              fontSize: 12,

              fontWeight: FontWeight.w500,

              color: textColor,

            ),

          ),

        ],

      ),

    );

  }



  Widget _toolbar(BuildContext context, bool dark, WwmStatus status) {

    final bool fetching = status == WwmStatus.fetching;

    final String sort = _controller.sort;

    final Color secondary =

        dark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;



    Widget sortChip(String key, String label) {

      return _chip(

        dark,

        label: label,

        selected: sort == key,

        onTap: () => _controller.setSort(key),

      );

    }





    Widget martialChip(String key, String label) {

      return _chip(

        dark,

        label: label,

        selected: _martialFilter == key,

        onTap: () => setState(() => _martialFilter = key),

      );

    }



    final List<String> martialOptions =

        wwmMartialFilterOptions(_controller.builds);



    return Column(

      crossAxisAlignment: CrossAxisAlignment.start,

      children: <Widget>[

        Row(

          children: <Widget>[

            AppButton(

              label: fetching ? 'Fetching...' : 'Fetch now',

              icon: Icons.refresh,

              isLoading: fetching,

              onPressed: () => unawaited(_fetchNow()),

            ),

            const SizedBox(width: 10),

            if (sort.isNotEmpty)

              Expanded(

                child: Text(

                  'Pull down to refresh',

                  textAlign: TextAlign.end,

                  style: TextStyle(

                    fontSize: 12,

                    color: dark

                        ? AppColors.textMutedDark

                        : AppColors.textMutedLight,

                  ),

                ),

              ),

          ],

        ),

        const SizedBox(height: 12),

        Text(

          'SORT',

          style: TextStyle(

            fontSize: 12,

            fontWeight: FontWeight.w700,

            letterSpacing: 0.8,

            color: secondary,

          ),

        ),

        const SizedBox(height: 6),

        Wrap(

          spacing: 6,

          runSpacing: 6,

          children: <Widget>[

            sortChip('dps', 'DPS'),

            sortChip('recent', 'Recent'),

            sortChip('used', 'Most used'),

          ],

        ),

        const SizedBox(height: 10),

        const SizedBox(height: 10),

        Text(

          'Martial art',

          style: TextStyle(

            fontSize: 12,

            fontWeight: FontWeight.w700,

            letterSpacing: 0.8,

            color: secondary,

          ),

        ),

        const SizedBox(height: 6),

        Wrap(

          spacing: 6,

          runSpacing: 6,

          children: <Widget>[

            for (final String key in martialOptions)

              martialChip(key, key == 'all' ? 'All' : key),

          ],

        ),

      ],

    );

  }



  Widget _chip(

    bool dark, {

    required String label,

    required bool selected,

    required VoidCallback onTap,

  }) {

    final Color primary =

        dark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;

    final Color secondary =

        dark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;

    return ChoiceChip(

      label: Text(label),

      selected: selected,

      onSelected: (_) => onTap(),

      showCheckmark: false,

      visualDensity: VisualDensity.compact,

      materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,

      backgroundColor: dark ? AppColors.darkCard : AppColors.lightCard,

      selectedColor: AppColors.gold.withValues(alpha: dark ? 0.22 : 0.18),

      side: BorderSide(

        color: selected

            ? AppColors.gold

            : (dark ? AppColors.darkBorder : AppColors.lightBorder),

      ),

      labelStyle: TextStyle(

        fontSize: 14,

        fontWeight: selected ? FontWeight.w600 : FontWeight.w500,

        color: selected

            ? (dark ? AppColors.goldLight : AppColors.goldOnLightStrong)

            : (dark ? secondary : primary),

      ),

    );

  }



  List<Widget> _buildsSection(

    BuildContext context,

    bool dark,

    WwmStatus status,

    List<WwmBuildCard> builds,

  ) {

    final Color secondary =

        dark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;



    double? bestDps;

    for (final WwmBuildCard b in builds) {

      final double? dps = b.dps;

      if (dps != null && (bestDps == null || dps > bestDps)) bestDps = dps;

    }



    final List<WwmBuildCard> filtered = filterWwmBuildCards(

      builds,

      filter: _filter,

      martial: _martialFilter,

    );

    // Drop a martial filter that no longer exists in the current build list.

    if (_martialFilter != 'all' &&

        !wwmMartialFilterOptions(builds).contains(_martialFilter)) {

      WidgetsBinding.instance.addPostFrameCallback((_) {

        if (mounted) setState(() => _martialFilter = 'all');

      });

    }



    if (status == WwmStatus.fetching && builds.isEmpty) {

      return <Widget>[

        for (int i = 0; i < 3; i++) ...<Widget>[

          const AppCard(

            padding: AppSpacing.all14,

            child: Column(

              crossAxisAlignment: CrossAxisAlignment.start,

              children: <Widget>[

                Row(

                  children: <Widget>[

                    SkeletonLoader(width: 40, height: 40, borderRadius: 10),

                    SizedBox(width: 12),

                    Expanded(

                      child: Column(

                        crossAxisAlignment: CrossAxisAlignment.start,

                        children: <Widget>[

                          SkeletonLoader(width: 140, height: 14),

                          SizedBox(height: 8),

                          SkeletonLoader(width: 200, height: 12),

                        ],

                      ),

                    ),

                    SkeletonLoader(width: 64, height: 22),

                  ],

                ),

                SizedBox(height: 12),

                SkeletonLoader(width: double.infinity, height: 6),

              ],

            ),

          ),

          if (i < 2) const SizedBox(height: 10),

        ],

      ];

    }



    if (builds.isEmpty) {

      return <Widget>[

        AppCard(

          child: Column(

            crossAxisAlignment: CrossAxisAlignment.start,

            children: <Widget>[

              Text(

                'No builds yet',

                style: TextStyle(

                  fontSize: 16,

                  fontWeight: FontWeight.w600,

                  color: dark

                      ? AppColors.textPrimaryDark

                      : AppColors.textPrimaryLight,

                ),

              ),

              const SizedBox(height: 4),

              Text(

                'Tap Fetch now to snapshot your account and estimate build DPS.',

                style: TextStyle(fontSize: 14, color: secondary),

              ),

            ],

          ),

        ),

      ];

    }



    if (filtered.isEmpty) {

      final String message;

      if (_filter == 'matched') {

        message = 'No matched builds yet.';

      } else if (_filter == 'custom') {

        message = 'No custom builds yet.';

      } else if (_martialFilter != 'all') {

        message = 'No $_martialFilter builds yet.';

      } else {

        message = 'No builds yet.';

      }

      return <Widget>[

        AppCard(

          child: Text(

            message,

            style: TextStyle(fontSize: 14, color: secondary),

          ),

        ),

      ];

    }



    return <Widget>[

      for (int i = 0; i < filtered.length; i++) ...<Widget>[

        WwmNewBuildReveal(

          isNew: filtered[i].isNew,

          child: WwmBuildCardTile(

            card: filtered[i],

            bestDps: bestDps,

            onTap: filtered[i].id.isEmpty

                ? null

                : () => showWwmBuildDetailSheet(context, filtered[i].id),

          ),

        ),

        if (i < filtered.length - 1) const SizedBox(height: 10),

      ],

    ];

  }



  Widget _footer(BuildContext context, bool dark) {

    final Color muted = dark ? AppColors.textMutedDark : AppColors.textMutedLight;

    String? siteVersion;

    for (final WwmBuildCard b in _controller.builds) {

      if ((b.siteVersion ?? '').isNotEmpty) { siteVersion = b.siteVersion; break; }

    }

    siteVersion ??= _controller.meta?.siteVersion;

    return Column(

      crossAxisAlignment: CrossAxisAlignment.start,

      children: <Widget>[

        Text(

          'Calculated by where-builds-meet website'

          '${siteVersion != null && siteVersion.isNotEmpty ? ' · $siteVersion' : ''}',

          style: TextStyle(fontSize: 12, color: muted),

        ),

        const SizedBox(height: 3),

        Text(

          'Build data from where-builds-meet by greydust · GPL-3.0',

          style: TextStyle(fontSize: 12, color: muted),

        ),

      ],

    );

  }



  /// Distinct martial-art pairs (combos) present in the current builds,
  /// keyed by [wwmPairKey] with first-seen display spellings.
  Map<String, List<String>> _martialPairs() {
    final Map<String, List<String>> pairs = <String, List<String>>{};
    for (final WwmBuildCard b in _controller.builds) {
      final List<String> pair = wwmMartialPairFor(
        martialArts: b.martialArts,
        martialMain: b.martialMain.name,
        martialSub: b.martialSub.name,
      );
      if (pair.isEmpty) continue;
      pairs.putIfAbsent(wwmPairKey(pair), () => pair);
    }
    return pairs;
  }

  Future<void> _savePairOptions(
      List<String> pair, WwmPairOptions options) async {
    await _controller.savePairOptions(pair, options);
  }

  Widget _choiceDropdown({
    required bool dark,
    required String label,
    required String? value,
    required List<WwmSetupChoice> choices,
    required ValueChanged<String?> onChanged,
  }) {
    final Color primary =
        dark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
    // The site can list the same choice twice, which a dropdown cannot show.
    final Set<String> seen = <String>{};
    final List<WwmSetupChoice> unique = <WwmSetupChoice>[
      for (final WwmSetupChoice c in choices)
        if (seen.add(c.value)) c,
    ];
    final String? safeValue =
        value != null && seen.contains(value) ? value : null;
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: DropdownButtonFormField<String?>(
        initialValue: safeValue,
        isExpanded: true,
        decoration: InputDecoration(
          labelText: label,
          labelStyle: TextStyle(color: primary, fontSize: 14),
        ),
        items: <DropdownMenuItem<String?>>[
          const DropdownMenuItem<String?>(
            value: null,
            child: Text('Site default', maxLines: 1, overflow: TextOverflow.ellipsis),
          ),
          for (final WwmSetupChoice c in unique)
            DropdownMenuItem<String?>(
              value: c.value,
              child: Text(c.label, maxLines: 1, overflow: TextOverflow.ellipsis),
            ),
        ],
        selectedItemBuilder: (BuildContext context) => <Widget>[
          const Text('Site default', maxLines: 1, overflow: TextOverflow.ellipsis),
          for (final WwmSetupChoice c in unique)
            Text(c.label, maxLines: 1, overflow: TextOverflow.ellipsis),
        ],
        onChanged: (String? v) => onChanged(v),
      ),
    );
  }

  /// Clean set picker mirroring the calculator site: only sets the user
  /// picked are listed, each with 0/2/4 chips. Tapping the active chip
  /// again clears that set back to the site default. Unpicked sets are
  /// added from the dropdown at the bottom. Several sets can hold counts
  /// at the same time, exactly like the site rows.
  Widget _setSection({
    required bool dark,
    required String title,
    required String addLabel,
    required List<String> names,
    required Map<String, int> sets,
    required void Function(Map<String, int> updated) onSave,
  }) {
    final Color primary =
        dark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
    final Color secondary =
        dark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;
    final List<String> picked = <String>[
      for (final String n in names)
        if (sets.containsKey(n)) n,
    ];
    final List<String> available = <String>[
      for (final String n in names)
        if (!sets.containsKey(n)) n,
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text(
          title,
          style: TextStyle(
            fontSize: 14,
            fontWeight: FontWeight.w600,
            color: primary,
          ),
        ),
        const SizedBox(height: 2),
        Text(
          picked.isEmpty
              ? 'None picked — site defaults apply.'
              : 'Tap a piece count to set it; tap it again to clear.',
          style: TextStyle(fontSize: 12, color: secondary),
        ),
        const SizedBox(height: 6),
        for (final String name in picked)
          _setChipsRow(
            dark: dark,
            name: name,
            sets: sets,
            onSave: onSave,
          ),
        if (available.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(top: 4, bottom: 10),
            child: DropdownButtonFormField<String>(
              initialValue: null,
              isExpanded: true,
              decoration: InputDecoration(
                labelText: addLabel,
                labelStyle: TextStyle(color: primary, fontSize: 14),
              ),
              items: <DropdownMenuItem<String>>[
                for (final String n in available)
                  DropdownMenuItem<String>(
                    value: n,
                    child: Text(n, maxLines: 1, overflow: TextOverflow.ellipsis),
                  ),
              ],
              selectedItemBuilder: (BuildContext context) => <Widget>[
                for (final String n in available)
                  Text(n, maxLines: 1, overflow: TextOverflow.ellipsis),
              ],
              onChanged: (String? v) {
                if (v == null) return;
                final Map<String, int> updated = Map<String, int>.from(sets)
                  ..[v] = 0;
                onSave(updated);
              },
            ),
          ),
      ],
    );
  }

  Widget _setChipsRow({
    required bool dark,
    required String name,
    required Map<String, int> sets,
    required void Function(Map<String, int> updated) onSave,
  }) {
    final Color primary =
        dark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
    final int? current = sets[name];
    void pick(int count) {
      final Map<String, int> updated = Map<String, int>.from(sets);
      if (current == count) {
        updated.remove(name);
      } else {
        updated[name] = count;
      }
      onSave(updated);
    }

    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Row(
        children: <Widget>[
          Expanded(
            child: Text(
              name,
              style: TextStyle(fontSize: 14, color: primary),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ),
          const SizedBox(width: 8),
          _chip(dark, label: '0', selected: current == 0, onTap: () => pick(0)),
          const SizedBox(width: 6),
          _chip(dark, label: '2', selected: current == 2, onTap: () => pick(2)),
          const SizedBox(width: 6),
          _chip(dark, label: '4', selected: current == 4, onTap: () => pick(4)),
        ],
      ),
    );
  }

  /// Settings for calculator options that cannot be read from the game
  /// API (food, script, divinecraft, arsenal, bow/ring set, weapon and
  /// armor sets, breakthrough). Stored per martial-art pair, so the same
  /// pair reuses its choices on every fetch.
  Widget _dpsOptionsSection(BuildContext context, bool dark) {
    final Color secondary =
        dark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;

    final Map<String, List<String>> pairs = _martialPairs();

    final String? selectedKey = pairs.containsKey(_optionsPairKey)
        ? _optionsPairKey
        : (pairs.isEmpty ? null : pairs.keys.first);
    final List<String>? pair =
        selectedKey != null ? pairs[selectedKey] : null;
    final WwmPairOptions current = pair == null
        ? WwmPairOptions.empty
        : _controller.pairOptionsFor(pair);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        Text(
          'DPS options by martial art',
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w700,
            letterSpacing: 0.8,
            color: secondary,
          ),
        ),
        const SizedBox(height: 8),
        AppCard(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              Text(
                'Food, script, divinecraft, arsenal, bow/ring set, weapon '
                'and armor sets and breakthrough cannot be read from your '
                'game account. Pick them once per martial-art pair; they '
                'are remembered and applied on every fetch for that pair.',
                style: TextStyle(fontSize: 14, height: 1.45, color: secondary),
              ),
              if (pairs.isEmpty) ...<Widget>[
                const SizedBox(height: 10),
                Text(
                  'Fetch once to discover your martial arts, then set '
                  'the options for each pair here.',
                  style: TextStyle(fontSize: 14, color: secondary),
                ),
              ] else ...<Widget>[
                const SizedBox(height: 12),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: <Widget>[
                    for (final MapEntry<String, List<String>> e
                        in pairs.entries)
                      _chip(
                        dark,
                        label: e.value.join(' / '),
                        selected: e.key == selectedKey,
                        onTap: () =>
                            setState(() => _optionsPairKey = e.key),
                      ),
                  ],
                ),
                const SizedBox(height: 14),
                DropdownButtonFormField<String>(
                  initialValue: kWwmBreakthroughs.contains(current.breakthrough)
                      ? current.breakthrough
                      : null,
                  isExpanded: true,
                  decoration: InputDecoration(
                    labelText: 'Breakthrough',
                    labelStyle: TextStyle(
                      color:
                          dark
                              ? AppColors.textPrimaryDark
                              : AppColors.textPrimaryLight,
                      fontSize: 14,
                    ),
                  ),
                  items: <DropdownMenuItem<String>>[
                    const DropdownMenuItem<String>(
                      value: null,
                      child: Text('Site default (19)', maxLines: 1, overflow: TextOverflow.ellipsis),
                    ),
                    for (final String level in kWwmBreakthroughs)
                      DropdownMenuItem<String>(
                        value: level,
                        child: Text(
                          level == kWwmHighestBreakthrough
                              ? '$level (highest)'
                              : level,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                  ],
                  selectedItemBuilder: (BuildContext context) => <Widget>[
                    const Text('Site default (19)', maxLines: 1, overflow: TextOverflow.ellipsis),
                    for (final String level in kWwmBreakthroughs)
                      Text(
                        level == kWwmHighestBreakthrough
                            ? '$level (highest)'
                            : level,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                  ],
                  onChanged: (String? v) {
                    if (pair == null) return;
                    unawaited(_savePairOptions(
                        pair,
                        v == null
                            ? current.copyWith(clearBreakthrough: true)
                            : current.copyWith(breakthrough: v)));
                  },
                ),
                const SizedBox(height: 10),
                _choiceDropdown(
                  dark: dark,
                  label: 'Food (physical attack)',
                  value: current.food,
                  choices: kWwmFoodChoices,
                  onChanged: (String? v) {
                    if (pair == null) return;
                    unawaited(_savePairOptions(
                      pair,
                      v == null
                          ? current.copyWith(clearFood: true)
                          : current.copyWith(food: v),
                    ));
                  },
                ),
                _choiceDropdown(
                  dark: dark,
                  label: 'Food (endurance)',
                  value: current.enduranceFood,
                  choices: kWwmEnduranceFoodChoices,
                  onChanged: (String? v) {
                    if (pair == null) return;
                    unawaited(_savePairOptions(
                      pair,
                      v == null
                          ? current.copyWith(clearEnduranceFood: true)
                          : current.copyWith(enduranceFood: v),
                    ));
                  },
                ),
                _choiceDropdown(
                  dark: dark,
                  label: 'Script',
                  value: current.script,
                  choices: kWwmScriptChoices,
                  onChanged: (String? v) {
                    if (pair == null) return;
                    unawaited(_savePairOptions(
                      pair,
                      v == null
                          ? current.copyWith(clearScript: true)
                          : current.copyWith(script: v),
                    ));
                  },
                ),
                _choiceDropdown(
                  dark: dark,
                  label: 'Divinecraft',
                  value: current.divinecraft,
                  choices: kWwmDivinecraftChoices,
                  onChanged: (String? v) {
                    if (pair == null) return;
                    unawaited(_savePairOptions(
                      pair,
                      v == null
                          ? current.copyWith(clearDivinecraft: true)
                          : current.copyWith(divinecraft: v),
                    ));
                  },
                ),
                _choiceDropdown(
                  dark: dark,
                  label: 'Arsenal',
                  value: current.arsenal,
                  choices: kWwmArsenalChoices,
                  onChanged: (String? v) {
                    if (pair == null) return;
                    unawaited(_savePairOptions(
                      pair,
                      v == null
                          ? current.copyWith(clearArsenal: true)
                          : current.copyWith(arsenal: v),
                    ));
                  },
                ),
                _choiceDropdown(
                  dark: dark,
                  label: 'Bow/ring set',
                  value: current.bowRingSet,
                  choices: kWwmBowRingChoices,
                  onChanged: (String? v) {
                    if (pair == null) return;
                    unawaited(_savePairOptions(
                      pair,
                      v == null
                          ? current.copyWith(clearBowRingSet: true)
                          : current.copyWith(bowRingSet: v),
                    ));
                  },
                ),
                const SizedBox(height: 4),
                _setSection(
                  dark: dark,
                  title: 'Weapon set (pieces)',
                  addLabel: 'Add weapon set',
                  names: kWwmWeaponSetNames,
                  sets: current.weaponSets,
                  onSave: (Map<String, int> updated) {
                    if (pair == null) return;
                    unawaited(_savePairOptions(
                        pair, current.copyWith(weaponSets: updated)));
                  },
                ),
                _setSection(
                  dark: dark,
                  title: 'Armor set (pieces)',
                  addLabel: 'Add armor set',
                  names: kWwmArmorSetNames,
                  sets: current.armorSets,
                  onSave: (Map<String, int> updated) {
                    if (pair == null) return;
                    unawaited(_savePairOptions(
                        pair, current.copyWith(armorSets: updated)));
                  },
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }

  Widget _settings(BuildContext context, bool dark) {

    final Color primary =

        dark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;

    final Color secondary =

        dark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;

    return Column(

      crossAxisAlignment: CrossAxisAlignment.stretch,

      children: <Widget>[

        Text(

          'Settings',

          style: TextStyle(

            fontSize: 12,

            fontWeight: FontWeight.w700,

            letterSpacing: 0.8,

            color: secondary,

          ),

        ),

        const SizedBox(height: 8),

        AppCard(

          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),

          child: Column(

            children: <Widget>[

              SwitchListTile.adaptive(

                contentPadding: EdgeInsets.zero,

                title: Text(

                  'Auto-fetch every 3 hours',

                  style: TextStyle(

                    fontSize: 14,

                    fontWeight: FontWeight.w600,

                    color: primary,

                  ),

                ),

                subtitle: Text(

                  'Refresh your build estimate in the background',

                  style: TextStyle(fontSize: 12, color: secondary),

                ),

                value: _controller.autoFetch,

                activeTrackColor: AppColors.gold.withValues(alpha: 0.4),

                onChanged: (bool v) => unawaited(_controller.setAutoFetch(v)),

              ),

              Divider(

                height: 1,

                color: dark ? AppColors.darkBorder : AppColors.lightBorder,

              ),

              ListTile(

                contentPadding: EdgeInsets.zero,

                leading: Icon(

                  Icons.link_off,

                  size: 20,

                  color: AppColors.crimson,

                ),

                title: Text(

                  'Unlink & delete data',

                  style: TextStyle(

                    fontSize: 14,

                    fontWeight: FontWeight.w600,

                    color: AppColors.crimson,

                  ),

                ),

                subtitle: Text(

                  'Removes your linked account and cached builds',

                  style: TextStyle(fontSize: 12, color: secondary),

                ),

                onTap: () => unawaited(_confirmUnlink()),

              ),

            ],

          ),

        ),

      ],

    );

  }

}

