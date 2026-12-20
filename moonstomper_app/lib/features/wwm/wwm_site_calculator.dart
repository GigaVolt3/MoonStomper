// Drives the public where-builds-meet website in a headless WebView.
// We only drive the public site like a browser; no site source is copied.
//
// Site-recipe JSON shape (GET /api/wwm/site-recipe; backend serves
// src/wwm/siteRecipe.json with this shape; unknown/missing keys merge
// over the bundled defaults below):
// {
//   "version": "1",
//   "url": "https://greydust.github.io/where-builds-meet/?tab=build",
//   "timeouts": {"overallMs": 90000, "stepMs": 20000, "calcMs": 45000, "pollMs": 100},
//   "buttons": {
//     "importFromOfficial": "Import from Official",
//     "importGear": "Import Gear",
//     "mainNav": "Main",
//     "mainNavScope": "Main sections",
//     "breakdownTab": "DPS Breakdown",
//     "buildTab": "Build"
//   },
//   "selectors": {
//     "importTextarea": "textarea[aria-label=\"Official dashboard gear JSON\"]",
//     "activeBuildCheckboxLabel": "Make this build active on its path",
//     "calcStatus": "[data-calculation-status]",
//     "calcReadyText": "Up to date",
//     "dpsValue": ".dps-value",
//     "graduationRate": ".graduation-rate strong",
//     "dpsContext": ".dps-context strong",
//     "headerPath": "#header-path",
//     "dialog": "[role=\"dialog\"], dialog, [class*=\"modal\" i], [class*=\"dialog\" i]",
//     "statsRow": "",
//     "breakdownTable": "table"
//   }
// }
// Empty selector strings fall back to generic heuristics in the page.

import 'dart:async';
import 'dart:collection';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart' show Size;
import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import 'models/wwm_models.dart';
import 'models/wwm_pair_options.dart';

class WwmSiteCalculationException implements Exception {
  final String step;
  final String message;
  const WwmSiteCalculationException(this.step, this.message);
  @override
  String toString() => 'WwmSiteCalculationException($step): $message';
}

double? parseWwmSiteNumber(dynamic value) {
  if (value == null) return null;
  if (value is num) return value.toDouble();
  final String text = value.toString();
  final RegExpMatch? m = RegExp(r'-?\d[\d,]*\.?\d*').firstMatch(text);
  if (m == null) return null;
  return double.tryParse(m.group(0)!.replaceAll(',', ''));
}

double? parseWwmPercent(dynamic value) => parseWwmSiteNumber(value);

String? wwmPathFromHeader(dynamic value) {
  if (value == null) return null;
  final List<String> lines = value
      .toString()
      .split(RegExp(r'[\n\r]+'))
      .map((String s) => s.trim())
      .where((String s) => s.isNotEmpty)
      .toList();
  return lines.isEmpty ? null : lines.last;
}

class WwmSiteResult {
  final double dps;
  final double? graduationRate;
  final String buildName;
  final String? rotationName;
  final String? path;
  final List<String> martialArts;
  final List<WwmInnerWay> innerWays;
  final List<String> notices;
  final List<WwmStatEntry> stats;
  final List<WwmBreakdownRow> breakdown;
  final String? siteVersion;
  final String? recipeVersion;
  final DateTime calculatedAt;

  /// Setup selections read back from the site after applying the user's
  /// per-pair options (breakthrough, food, script, divinecraft, arsenal,
  /// bowRingSet, weaponSets, armorSets). Empty when readback failed.
  final Map<String, dynamic> setupOptions;

  const WwmSiteResult({
    required this.dps,
    this.graduationRate,
    required this.buildName,
    this.rotationName,
    this.path,
    this.martialArts = const <String>[],
    this.innerWays = const <WwmInnerWay>[],
    this.notices = const <String>[],
    this.stats = const <WwmStatEntry>[],
    this.breakdown = const <WwmBreakdownRow>[],
    this.siteVersion,
    this.recipeVersion,
    required this.calculatedAt,
    this.setupOptions = const <String, dynamic>{},
  });

  Map<String, dynamic> toJson() => <String, dynamic>{
        'dps': dps,
        'graduationRate': graduationRate,
        'buildName': buildName,
        'rotationName': rotationName,
        'path': path,
        'martialArts': martialArts,
        'innerWays': innerWays.map((WwmInnerWay w) => w.toJson()).toList(),
        'notices': notices,
        'stats': stats.map((WwmStatEntry s) => s.toJson()).toList(),
        'breakdown': breakdown.map((WwmBreakdownRow r) => r.toJson()).toList(),
        'siteVersion': siteVersion,
        'recipeVersion': recipeVersion,
        'calculatedAt': calculatedAt.toUtc().toIso8601String(),
        if (setupOptions.isNotEmpty) 'setupOptions': setupOptions,
      };
}

List<WwmInnerWay> parseWwmPreviewInnerWays(dynamic value) {
  final List<WwmInnerWay> out = <WwmInnerWay>[];
  if (value is List) {
    for (final dynamic e in value) {
      if (e is Map) {
        final WwmInnerWay w =
            WwmInnerWay.fromJson(Map<String, dynamic>.from(e));
        out.add(w.tier == null ? parseWwmInnerWayLine(w.name) : w);
      } else if (e != null && e.toString().trim().isNotEmpty) {
        out.add(parseWwmInnerWayLine(e.toString()));
      }
    }
  }
  return out.where((WwmInnerWay w) => w.name.trim().isNotEmpty).toList();
}

WwmInnerWay parseWwmInnerWayLine(String line) {
  String name = line.trim();
  String? tier;
  final RegExpMatch? m =
      RegExp(r'[\(\[]?\b(Tier\s*\d+|T\d+)\b[\)\]]?\s*$', caseSensitive: false)
          .firstMatch(name);
  if (m != null) {
    tier = m.group(1);
    name = name.substring(0, m.start).trim();
  }
  name = name.replaceAll(RegExp(r'\s+'), ' ');
  return WwmInnerWay(name: name, tier: tier);
}

List<String> parseWwmPreviewMartialArts(dynamic value, String previewText) {
  final List<String> out = <String>[];
  if (value is List) {
    for (final dynamic e in value) {
      final String s = e is Map ? '${e['name'] ?? ''}' : '${e ?? ''}';
      if (s.trim().isNotEmpty) out.add(s.trim());
    }
  }
  if (out.isNotEmpty) return out;
  for (final String raw in previewText.split(RegExp(r'[\n\r]+'))) {
    final String line = raw.trim();
    if (line.contains('/') &&
        !line.toLowerCase().contains('import') &&
        line.length < 120) {
      final List<String> parts = line
          .split('/')
          .map((String s) => s.trim())
          .where((String s) => s.isNotEmpty)
          .toList();
      if (parts.length == 2) return parts;
    }
  }
  return out;
}

List<WwmBreakdownRow> parseWwmBreakdownRows(dynamic value) {
  final List<WwmBreakdownRow> out = <WwmBreakdownRow>[];
  if (value is! List) return out;
  for (final dynamic row in value) {
    if (row is Map) {
      final Map<String, dynamic> m = Map<String, dynamic>.from(row);
      if (m.containsKey('damage') ||
          m.containsKey('dps') ||
          m.containsKey('share')) {
        out.add(WwmBreakdownRow.fromJson(m));
        continue;
      }
      final String label = '${m['label'] ?? m['name'] ?? ''}'.trim();
      final List<dynamic> cells = (m['cells'] is List)
          ? List<dynamic>.from(m['cells'] as List)
          : (m['values'] is List
              ? List<dynamic>.from(m['values'] as List)
              : <dynamic>[]);
      if (label.isEmpty) continue;
      final List<double?> nums = cells.map(parseWwmSiteNumber).toList();
      out.add(_rowFromNumbers(label, nums));
    } else if (row is List && row.isNotEmpty) {
      final String label = '${row.first}'.trim();
      if (label.isEmpty) continue;
      final List<double?> nums = row.skip(1).map(parseWwmSiteNumber).toList();
      out.add(_rowFromNumbers(label, nums));
    }
  }
  return out;
}

WwmBreakdownRow _rowFromNumbers(String label, List<double?> n) {
  // Generic table: [label, damage, dps, share...] with trailing extras ignored.
  double? at(int i) => i < n.length ? n[i] : null;
  if (n.length >= 3) {
    return WwmBreakdownRow(
        label: label, damage: at(0), dps: at(1), share: at(2));
  }
  if (n.length == 2) {
    return WwmBreakdownRow(label: label, damage: at(0), dps: at(1));
  }
  if (n.length == 1) {
    return WwmBreakdownRow(label: label, dps: at(0));
  }
  return WwmBreakdownRow(label: label);
}

List<WwmStatEntry> parseWwmStatEntries(dynamic value) {
  final List<WwmStatEntry> out = <WwmStatEntry>[];
  if (value is! List) return out;
  for (final dynamic e in value) {
    if (e is Map) {
      final Map<String, dynamic> m = Map<String, dynamic>.from(e);
      final String label = '${m['label'] ?? m['name'] ?? ''}'.trim();
      final String val = '${m['value'] ?? ''}'.trim();
      if (label.isNotEmpty) out.add(WwmStatEntry(label: label, value: val));
    } else if (e is List && e.length >= 2) {
      final String label = '${e[0]}'.trim();
      if (label.isNotEmpty) {
        out.add(WwmStatEntry(label: label, value: '${e[1]}'.trim()));
      }
    }
  }
  return out;
}

/// True when a collected result carries a readable DPS + build name.
/// The calc status can read "Up to date" while the imported build's DPS
/// panel is still mounting (cold/slow devices), so collection retries
/// until this holds instead of failing on the first empty read.
bool wwmCollectHasResult(dynamic raw) {
  if (raw is! Map) return false;
  if (parseWwmSiteNumber(raw['dpsText'] ?? raw['dps']) == null) return false;
  final dynamic ctx = raw['context'];
  if (ctx is List && ctx.any((dynamic e) => '$e'.trim().isNotEmpty)) {
    return true;
  }
  return '${raw['buildName'] ?? ''}'.trim().isNotEmpty;
}

WwmSiteResult parseWwmSiteResult(
  Map<String, dynamic> raw, {
  String? recipeVersion,
  DateTime? calculatedAt,
}) {
  final double? dps = parseWwmSiteNumber(raw['dpsText'] ?? raw['dps']);
  if (dps == null) {
    throw const WwmSiteCalculationException(
        'read-result', 'DPS value not found on calculator site.');
  }
  final List<String> context = <String>[
    if (raw['context'] is List)
      for (final dynamic e in (raw['context'] as List)) '${e ?? ''}'.trim(),
  ];
  final String buildName = context.isNotEmpty && context[0].isNotEmpty
      ? context[0]
      : '${raw['buildName'] ?? ''}'.trim();
  if (buildName.isEmpty) {
    throw const WwmSiteCalculationException(
        'read-result', 'Build name not found on calculator site.');
  }
  final String previewText = '${raw['previewText'] ?? ''}';
  final List<String> notices = <String>[
    if (raw['notices'] is List)
      for (final dynamic e in (raw['notices'] as List))
        if ('${e ?? ''}'.trim().isNotEmpty) '$e'.trim(),
  ];
  if (notices.isEmpty && previewText.isNotEmpty) {
    for (final String line in previewText.split(RegExp(r'[\n\r]+'))) {
      final String t = line.trim();
      final String low = t.toLowerCase();
      if (t.isNotEmpty &&
          (low.contains('skipped') ||
              low.contains('unsupported') ||
              low.contains('warning'))) {
        notices.add(t);
      }
    }
  }
  return WwmSiteResult(
    dps: dps,
    graduationRate:
        parseWwmPercent(raw['graduationText'] ?? raw['graduationRate']),
    buildName: buildName,
    rotationName: context.length > 1 && context[1].isNotEmpty
        ? context[1]
        : (raw['rotationName']?.toString()),
    path: wwmPathFromHeader(raw['headerPath'] ?? raw['path']),
    martialArts: parseWwmPreviewMartialArts(
        raw['martialArts'] ?? raw['previewMartialArts'], previewText),
    innerWays:
        parseWwmPreviewInnerWays(raw['innerWays'] ?? raw['previewInnerWays']),
    notices: notices,
    stats: parseWwmStatEntries(raw['stats']),
    breakdown: parseWwmBreakdownRows(raw['breakdown']),
    siteVersion: raw['siteVersion']?.toString(),
    recipeVersion: recipeVersion ?? raw['recipeVersion']?.toString(),
    calculatedAt: calculatedAt ?? DateTime.now().toUtc(),
    setupOptions: raw['setupOptions'] is Map
        ? Map<String, dynamic>.from(raw['setupOptions'] as Map)
        : const <String, dynamic>{},
  );
}

class WwmSiteRecipe {
  final String version;
  final String url;
  final int overallMs;
  final int stepMs;
  final int calcMs;
  final int pollMs;
  final String importFromOfficial;
  final String importGear;
  final String mainNav;
  final String mainNavScope;
  final String breakdownTab;
  final String buildTab;
  final String importTextarea;
  final String activeBuildCheckboxLabel;
  final String calcStatus;
  final String calcReadyText;
  final String dpsValue;
  final String graduationRate;
  final String dpsContext;
  final String headerPath;
  final String dialog;
  final String statsRow;
  final String statLabel;
  final String statValue;
  final String breakdownTable;
  final String breakdownRow;
  final String previewWarnings;
  final String previewMartial;
  final String previewInnerWay;

  const WwmSiteRecipe({
    this.version = '1',
    this.url = 'https://greydust.github.io/where-builds-meet/?tab=build',
    this.overallMs = 90000,
    this.stepMs = 20000,
    this.calcMs = 45000,
    this.pollMs = 100,
    this.importFromOfficial = 'Import from Official',
    this.importGear = 'Import Gear',
    this.mainNav = 'Main',
    this.mainNavScope = 'Main sections',
    this.breakdownTab = 'DPS Breakdown',
    this.buildTab = 'Build',
    this.importTextarea = 'textarea[aria-label="Official dashboard gear JSON"]',
    this.activeBuildCheckboxLabel = 'Make this build active on its path',
    this.calcStatus = '[data-calculation-status]',
    this.calcReadyText = 'Up to date',
    this.dpsValue = '.dps-value',
    this.graduationRate = '.graduation-rate strong',
    this.dpsContext = '.dps-context strong',
    this.headerPath = '#header-path',
    this.dialog =
        '[role="dialog"], dialog, [class*="modal" i], [class*="dialog" i]',
    this.statsRow = '.stats-panel label.field',
    this.statLabel = '.field-label',
    this.statValue = '.inline-derived-value',
    this.breakdownTable = '.breakdown-skill-panel',
    this.breakdownRow = '.breakdown-table-row',
    this.previewWarnings = '[class*="warnings"] li',
    this.previewMartial = '[class*="weaponsBadge"]',
    this.previewInnerWay = 'select[aria-label^="Build inner way"]',
  });

  static const WwmSiteRecipe defaults = WwmSiteRecipe();

  factory WwmSiteRecipe.fromJson(Map<String, dynamic> json) {
    final WwmSiteRecipe d = defaults;
    String s(dynamic v, String fb) =>
        (v is String && v.trim().isNotEmpty) ? v : fb;
    int i(dynamic v, int fb) => v is num && v > 0 ? v.toInt() : fb;
    final Map<String, dynamic> t = json['timeouts'] is Map
        ? Map<String, dynamic>.from(json['timeouts'] as Map)
        : <String, dynamic>{};
    final Map<String, dynamic> b = json['buttons'] is Map
        ? Map<String, dynamic>.from(json['buttons'] as Map)
        : <String, dynamic>{};
    final Map<String, dynamic> sel = json['selectors'] is Map
        ? Map<String, dynamic>.from(json['selectors'] as Map)
        : <String, dynamic>{};
    return WwmSiteRecipe(
      version: s(json['version']?.toString(), d.version),
      url: s(json['url'], d.url),
      overallMs: i(t['overallMs'], d.overallMs),
      stepMs: i(t['stepMs'], d.stepMs),
      calcMs: i(t['calcMs'], d.calcMs),
      pollMs: i(t['pollMs'], d.pollMs),
      importFromOfficial: s(b['importFromOfficial'], d.importFromOfficial),
      importGear: s(b['importGear'], d.importGear),
      mainNav: s(b['mainNav'], d.mainNav),
      mainNavScope: s(b['mainNavScope'], d.mainNavScope),
      breakdownTab: s(b['breakdownTab'], d.breakdownTab),
      buildTab: s(b['buildTab'], d.buildTab),
      importTextarea: s(sel['importTextarea'], d.importTextarea),
      activeBuildCheckboxLabel:
          s(sel['activeBuildCheckboxLabel'], d.activeBuildCheckboxLabel),
      calcStatus: s(sel['calcStatus'], d.calcStatus),
      calcReadyText: s(sel['calcReadyText'], d.calcReadyText),
      dpsValue: s(sel['dpsValue'], d.dpsValue),
      graduationRate: s(sel['graduationRate'], d.graduationRate),
      dpsContext: s(sel['dpsContext'], d.dpsContext),
      headerPath: s(sel['headerPath'], d.headerPath),
      dialog: s(sel['dialog'], d.dialog),
      statsRow: s(sel['statsRow'], d.statsRow),
      statLabel: s(sel['statLabel'], d.statLabel),
      statValue: s(sel['statValue'], d.statValue),
      breakdownTable: s(sel['breakdownTable'], d.breakdownTable),
      breakdownRow: s(sel['breakdownRow'], d.breakdownRow),
      previewWarnings: s(sel['previewWarnings'], d.previewWarnings),
      previewMartial: s(sel['previewMartial'], d.previewMartial),
      previewInnerWay: s(sel['previewInnerWay'], d.previewInnerWay),
    );
  }
}

typedef WwmRecipeLoader = Future<Map<String, dynamic>> Function();

class WwmSiteCalculator {
  /// Use [WwmSiteCalculator.instance] for normal fetches. A separate instance
  /// can run gear tests in a background WebView without blocking the main one.
  ///
  /// [reusePage] keeps the loaded site page between calculations instead of
  /// reloading it every time; [includeBreakdown] can be turned off when the
  /// caller only needs DPS and graduation rate.
  WwmSiteCalculator({
    this.reusePage = false,
    this.includeBreakdown = true,
  });

  static final WwmSiteCalculator instance = WwmSiteCalculator();

  final bool reusePage;
  final bool includeBreakdown;

  HeadlessInAppWebView? _web;
  InAppWebViewController? _controller;
  Timer? _idleTimer;
  Future<void> _chain = Future<void>.value();
  WwmSiteRecipe? _cachedRecipe;
  bool _pageLoaded = false;

  @visibleForTesting
  WwmRecipeLoader? recipeLoaderOverride;

  @visibleForTesting
  void resetRecipeCacheForTesting() => _cachedRecipe = null;

  static const Duration idleRelease = Duration(seconds: 45);

  Future<WwmSiteRecipe> loadRecipe({bool force = false}) async {
    if (!force && _cachedRecipe != null) return _cachedRecipe!;
    try {
      Map<String, dynamic> raw;
      if (recipeLoaderOverride != null) {
        raw = await recipeLoaderOverride!();
      } else {
        final dynamic res = await ApiClient.instance
            .get(ApiEndpoints.wwmSiteRecipe, useCache: false)
            .timeout(const Duration(seconds: 15));
        if (res is! Map) throw const FormatException('bad recipe');
        raw = Map<String, dynamic>.from(res);
        if (raw['recipe'] is Map) {
          raw = Map<String, dynamic>.from(raw['recipe'] as Map);
        }
      }
      _cachedRecipe = WwmSiteRecipe.fromJson(raw);
    } catch (_) {
      _cachedRecipe = WwmSiteRecipe.defaults;
    }
    return _cachedRecipe!;
  }

  /// [optionsForPair] returns the user's saved setup for a martial-art
  /// pair once the import preview reveals the pair; null means defaults
  /// (unset options, breakthrough included, keep the site's live values).
  Future<WwmSiteResult> calculate(
    Map<String, dynamic> roleInfo, {
    WwmPairOptions? Function(List<String> martialArts)? optionsForPair,
  }) {
    final Completer<WwmSiteResult> completer = Completer<WwmSiteResult>();
    _chain = _chain.then((_) async {
      try {
        // Hard cap: a hung webview call must never leave the app "Fetching..."
        // forever (seen on Android). Drop the webview so the next run starts fresh.
        completer
            .complete(await _run(roleInfo, optionsForPair).timeout(runTimeout));
      } on TimeoutException {
        await dispose();
        if (!completer.isCompleted) {
          completer.completeError(const WwmSiteCalculationException(
              'timeout', 'Calculator site did not finish in time.'));
        }
      } catch (e, st) {
        if (!completer.isCompleted) completer.completeError(e, st);
      }
    });
    return completer.future;
  }

  /// Longest single JavaScript call; a call that never answers counts as "no result".
  static const Duration evalTimeout = Duration(seconds: 10);

  /// Longest whole calculation before giving up.
  static const Duration runTimeout = Duration(seconds: 150);

  Future<String?> _eval(
      InAppWebViewController c, String body, Map<String, dynamic> args) async {
    final dynamic res;
    try {
      res = await c
          .callAsyncJavaScript(functionBody: body, arguments: args)
          .timeout(evalTimeout);
    } on TimeoutException {
      return null;
    }
    if (res == null || res.error != null) return null;
    final dynamic v = res.value;
    return v == null ? null : jsonEncode(v);
  }

  Future<dynamic> _evalJson(InAppWebViewController c, String body,
      [Map<String, dynamic> args = const <String, dynamic>{}]) async {
    final String? s = await _eval(c, body, args);
    if (s == null || s == 'null') return null;
    try {
      return jsonDecode(s);
    } catch (_) {
      return null;
    }
  }

  Future<T> _poll<T>(
    String step,
    Stopwatch watch,
    WwmSiteRecipe recipe,
    int timeoutMs,
    Future<T?> Function() attempt, {
    T? Function(dynamic)? mapResult,
  }) async {
    final int deadline = watch.elapsedMilliseconds + timeoutMs;
    while (true) {
      if (watch.elapsedMilliseconds > recipe.overallMs) {
        throw WwmSiteCalculationException(step, 'Overall timeout.');
      }
      try {
        final T? r = await attempt();
        if (r != null) return r;
      } catch (e) {
        if (e is WwmSiteCalculationException) rethrow;
      }
      if (watch.elapsedMilliseconds >= deadline) {
        throw WwmSiteCalculationException(step, 'Timed out waiting for site.');
      }
      await Future<void>.delayed(Duration(milliseconds: _pollDelayMs(recipe)));
    }
  }

  int _pollDelayMs(WwmSiteRecipe recipe) {
    final int ms = recipe.pollMs;
    if (ms < 40) return 40;
    if (ms > 150) return 150;
    return ms;
  }

  Future<void> dispose() async {
    if (_web == null) return;
    _idleTimer?.cancel();
    _idleTimer = null;
    final HeadlessInAppWebView? web = _web;
    _web = null;
    _controller = null;
    _pageLoaded = false;
    try {
      await web?.dispose();
    } catch (_) {}
  }

  Future<WwmSiteResult> _run(
    Map<String, dynamic> roleInfo,
    WwmPairOptions? Function(List<String> martialArts)? optionsForPair,
  ) async {
    _idleTimer?.cancel();
    final Stopwatch watch = Stopwatch()..start();
    final WwmSiteRecipe recipe = await loadRecipe();
    bool completed = false;
    try {
      final InAppWebViewController c = await _ensure(recipe);
      if (reusePage && _pageLoaded) {
        // Warm page: clear the isolated storage and reset the site stores by
        // switching to the Build tab instead of reloading the whole app.
        await _runStep('clean-state', watch, recipe, () async {
          await _evalJson(c, '''
            try { localStorage.clear(); } catch(e) {}
            try { sessionStorage.clear(); } catch(e) {}
            return true;
          ''');
          await _clickNav(c, recipe, watch, recipe.buildTab, 'build-tab');
        });
      } else {
        // Clean state then reload.
        await _runStep('clean-state', watch, recipe, () async {
          await _evalJson(c, '''
            try { localStorage.clear(); } catch(e) {}
            try { sessionStorage.clear(); } catch(e) {}
            return true;
          ''');
          await c.loadUrl(urlRequest: URLRequest(url: WebUri(recipe.url)));
        });
      }
      await _poll<Object>('load', watch, recipe, recipe.stepMs, () async {
        final dynamic ready = await _evalJson(c,
            'return document.readyState === "complete" || document.readyState === "interactive";');
        if (ready == true) {
          final dynamic btn = await _evalJson(c, _clickByTextJs(false),
              <String, dynamic>{'text': recipe.importFromOfficial});
          if (btn == true) return Object();
        }
        return null;
      });
      // Import from Official dialog.
      await _poll<Object>('open-import', watch, recipe, recipe.stepMs,
          () async {
        final dynamic ok = await _evalJson(c, _clickByTextJs(true),
            <String, dynamic>{'text': recipe.importFromOfficial});
        if (ok == true) {
          final dynamic ta = await _evalJson(
              c,
              'return !!document.querySelector(textareaSel);',
              <String, dynamic>{'textareaSel': recipe.importTextarea});
          if (ta == true) return Object();
        }
        return null;
      });
      // Fill textarea with React native setter.
      await _poll<bool>('fill-gear', watch, recipe, recipe.stepMs, () async {
        final dynamic ok = await _evalJson(c, '''
          const ta = document.querySelector(textareaSel);
          if (!ta) return false;
          const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
          setter.call(ta, jsonText);
          ta.dispatchEvent(new Event('input', {bubbles: true}));
          ta.dispatchEvent(new Event('change', {bubbles: true}));
          return ta.value.length > 0;
        ''', <String, dynamic>{
          'textareaSel': recipe.importTextarea,
          'jsonText': jsonEncode(roleInfo),
        });
        return ok == true ? true : null;
      });
      // First Import Gear -> preview.
      await _clickImportGear(c, recipe, 'import-gear-first');
      await _poll<bool>('preview', watch, recipe, recipe.stepMs, () async {
        final dynamic ok = await _evalJson(c, '''
          const labels = [...document.querySelectorAll('label')];
          return labels.some((el) => (el.innerText || el.textContent || '').includes(checkboxLabel));
        ''', <String, dynamic>{
          'checkboxLabel': recipe.activeBuildCheckboxLabel
        });
        return ok == true ? true : null;
      });
      // Capture preview (notices / martial / inner ways text).
      final dynamic previewRaw =
          await _evalJson(c, _collectPreviewJs, <String, dynamic>{
        'dialogSel': recipe.dialog,
        'checkboxLabel': recipe.activeBuildCheckboxLabel,
        'warnSel': recipe.previewWarnings,
        'martialSel': recipe.previewMartial,
        'innerWaySel': recipe.previewInnerWay,
      });
      final Map<String, dynamic> preview = previewRaw is Map
          ? Map<String, dynamic>.from(previewRaw)
          : <String, dynamic>{};
      // The preview reveals the martial-art pair; resolve the user's
      // saved setup for that pair (applied later on the Main page).
      WwmPairOptions pairOptions = WwmPairOptions.empty;
      try {
        final List<String> previewMartials = parseWwmPreviewMartialArts(
            preview['martialArts'], '${preview['previewText'] ?? ''}');
        pairOptions =
            optionsForPair?.call(previewMartials) ?? WwmPairOptions.empty;
      } catch (e) {
        debugPrint('[WWM] setup options resolve skipped: $e');
      }
      // Tick active checkbox.
      await _poll<bool>('tick-active', watch, recipe, recipe.stepMs, () async {
        final dynamic ok = await _evalJson(c, '''
          const labels = [...document.querySelectorAll('label')];
          const label = labels.find((el) => (el.innerText || el.textContent || '').includes(checkboxLabel));
          if (!label) return false;
          const cb = label.querySelector('input[type="checkbox"]') ||
            document.getElementById(label.htmlFor || '');
          if (cb) { if (!cb.checked) cb.click(); cb.checked = true;
            cb.dispatchEvent(new Event('change', {bubbles:true})); return true; }
          label.click(); return true;
        ''', <String, dynamic>{
          'checkboxLabel': recipe.activeBuildCheckboxLabel
        });
        return ok == true ? true : null;
      });
      // Second Import Gear, retry until dialog closes.
      int lastImportClick = 0;
      await _poll<bool>('import-gear-second', watch, recipe, recipe.stepMs,
          () async {
        final int now = DateTime.now().millisecondsSinceEpoch;
        if (lastImportClick == 0 || now - lastImportClick >= 900) {
          lastImportClick = now;
          await _evalJson(c, _clickByTextJs(true),
              <String, dynamic>{'text': recipe.importGear});
        }
        final dynamic closed = await _evalJson(c, '''
          const vis = (el) => !!(el && (el.offsetParent || el.getClientRects().length));
          const ta = document.querySelector(textareaSel);
          const labels = [...document.querySelectorAll('label')].filter(vis);
          const hasCb = labels.some((el) => (el.innerText || el.textContent || '').includes(checkboxLabel));
          return !vis(ta) && !hasCb;
        ''', <String, dynamic>{
          'textareaSel': recipe.importTextarea,
          'checkboxLabel': recipe.activeBuildCheckboxLabel,
        });
        return closed == true ? true : null;
      });
      // Main nav.
      await _clickMainNav(c, recipe, watch);
      // Apply the user's per-pair setup (food/script/divinecraft/arsenal/
      // sets/breakthrough) on the Main page. Best effort: a missing
      // control keeps the site default and never fails the calculation.
      await _applySetupOptions(c, pairOptions);
      // Wait calculation up to date.
      await _poll<bool>('calculation', watch, recipe, recipe.calcMs, () async {
        final dynamic st = await _evalJson(c, '''
          const el = document.querySelector(calcSel);
          if (!el) return null;
          return {busy: el.hasAttribute('data-busy'), text: (el.innerText || el.textContent || '').trim()};
        ''', <String, dynamic>{'calcSel': recipe.calcStatus});
        if (st is Map &&
            st['busy'] != true &&
            '${st['text'] ?? ''}'.trim() == recipe.calcReadyText) {
          return true;
        }
        return null;
      });
      // Read back the setup selections actually in effect on the site.
      dynamic setupReadback;
      try {
        setupReadback = await _evalJson(c, _collectSetupJs);
      } catch (e) {
        debugPrint('[WWM] setup readback skipped: $e');
      }
      // Read the main results first: the DPS panel unmounts once another tab is opened.
      final Map<String, dynamic> collectArgs = <String, dynamic>{
        'dpsSel': recipe.dpsValue,
        'gradSel': recipe.graduationRate,
        'contextSel': recipe.dpsContext,
        'headerSel': recipe.headerPath,
        'tableSel': recipe.breakdownTable,
        'rowSel': recipe.breakdownRow,
        'statsSel': recipe.statsRow,
        'statLabelSel': recipe.statLabel,
        'statValueSel': recipe.statValue,
      };
      dynamic collected = await _evalJson(c, _collectResultJs, collectArgs);
      // Retry collection until DPS + build name are readable: on cold or
      // slow devices the status reads "Up to date" before the imported
      // build's panel mounts, and a single early read fails read-result.
      final int collectDeadline = watch.elapsedMilliseconds + recipe.calcMs;
      while (!wwmCollectHasResult(collected) &&
          watch.elapsedMilliseconds < collectDeadline) {
        await Future<void>.delayed(
            Duration(milliseconds: _pollDelayMs(recipe)));
        collected = await _evalJson(c, _collectResultJs, collectArgs);
      }
      dynamic breakdownRows;
      if (includeBreakdown) {
        // Breakdown tab (best effort).
        try {
          await _clickNav(
              c, recipe, watch, recipe.breakdownTab, 'breakdown-nav');
          await _poll<bool>('breakdown-tab', watch, recipe, recipe.stepMs,
              () async {
            final dynamic rows = await _evalJson(c, '''
              const panel = document.querySelector(tableSel);
              return !!panel && panel.querySelectorAll(rowSel).length > 0;
            ''', <String, dynamic>{
              'tableSel': recipe.breakdownTable,
              'rowSel': recipe.breakdownRow,
            });
            return rows == true ? true : null;
          });
        } catch (e) {
          // Breakdown is optional enrichment.
          debugPrint('[WWM] breakdown skipped: $e');
        }
        try {
          final dynamic again =
              await _evalJson(c, _collectResultJs, collectArgs);
          if (again is Map) breakdownRows = again['breakdown'];
        } catch (_) {}
      }
      if (collected is! Map) {
        throw const WwmSiteCalculationException(
            'read-result', 'Could not read calculator results.');
      }
      final Map<String, dynamic> raw = Map<String, dynamic>.from(collected);
      if (breakdownRows is List && breakdownRows.isNotEmpty) {
        raw['breakdown'] = breakdownRows;
      }
      if (setupReadback is Map && setupReadback.isNotEmpty) {
        raw['setupOptions'] = Map<String, dynamic>.from(setupReadback);
      }
      raw['previewText'] = preview['previewText'] ?? '';
      raw['previewMartialArts'] = preview['martialArts'];
      raw['previewInnerWays'] = preview['innerWays'];
      if (preview['notices'] is List &&
          (preview['notices'] as List).isNotEmpty) {
        raw['notices'] = preview['notices'];
      }
      final WwmSiteResult result = parseWwmSiteResult(raw,
          recipeVersion: recipe.version, calculatedAt: DateTime.now().toUtc());
      completed = true;
      return result;
    } on WwmSiteCalculationException {
      _pageLoaded = false;
      rethrow;
    } catch (e) {
      _pageLoaded = false;
      throw WwmSiteCalculationException('unknown', '$e');
    } finally {
      if (completed) _pageLoaded = true;
      watch.stop();
      _idleTimer?.cancel();
      _idleTimer = Timer(idleRelease, () {
        unawaited(dispose());
      });
    }
  }

  Future<void> _applySetupOptions(
      InAppWebViewController c, WwmPairOptions options) async {
    try {
      await _evalJson(c, _applySetupJs, <String, dynamic>{
        'opts': options.toSiteApplyJson(),
      });
    } catch (e) {
      debugPrint('[WWM] setup apply skipped: $e');
    }
  }

  Future<void> _runStep(String step, Stopwatch watch, WwmSiteRecipe recipe,
      Future<void> Function() fn) async {
    try {
      await fn().timeout(Duration(milliseconds: recipe.stepMs));
    } on TimeoutException {
      throw WwmSiteCalculationException(step, 'Timed out.');
    }
  }

  Future<void> _clickImportGear(
      InAppWebViewController c, WwmSiteRecipe recipe, String step) async {
    final dynamic ok = await _evalJson(
        c, _clickByTextJs(true), <String, dynamic>{'text': recipe.importGear});
    if (ok != true) {
      throw WwmSiteCalculationException(step, 'Import Gear button not found.');
    }
  }

  Future<void> _clickMainNav(
          InAppWebViewController c, WwmSiteRecipe recipe, Stopwatch watch) =>
      _clickNav(c, recipe, watch, recipe.mainNav, 'main-nav');

  Future<void> _clickNav(InAppWebViewController c, WwmSiteRecipe recipe,
      Stopwatch watch, String navLabel, String step) async {
    await _poll<bool>(step, watch, recipe, recipe.stepMs, () async {
      final dynamic ok = await _evalJson(c, '''
        const scope = document.querySelector('nav[aria-label="' + scopeLabel + '"]') || document;
        const btns = [...scope.querySelectorAll('button')];
        let btn = btns.find((b) => ((b.innerText||b.textContent||'').trim() === navText)) || null;
        if (!btn) {
          const all = [...document.querySelectorAll('nav button')];
          btn = all.find((b) => ((b.innerText||b.textContent||'').trim() === navText)) || null;
        }
        if (!btn) return false;
        btn.click(); return true;
      ''', <String, dynamic>{
        'navText': navLabel,
        'scopeLabel': recipe.mainNavScope,
      });
      return ok == true ? true : null;
    });
  }

  /// Logical viewport sizes that keep the site's desktop layout (breakpoint
  /// is 900 CSS px). The Android plugin scales by display density itself;
  /// multiplying by device pixel ratio here too created multi-thousand-pixel
  /// surfaces per headless WebView and made phones crawl.
  static const Size mobileViewportSize = Size(1024, 768);
  static const Size desktopViewportSize = Size(1366, 900);

  static Size _viewportSize() {
    if (!kIsWeb &&
        (defaultTargetPlatform == TargetPlatform.android ||
            defaultTargetPlatform == TargetPlatform.iOS)) {
      return mobileViewportSize;
    }
    return desktopViewportSize;
  }

  Future<InAppWebViewController> _ensure(WwmSiteRecipe recipe) async {
    if (_controller != null && _web != null) {
      return _controller!;
    }
    final Completer<void> loaded = Completer<void>();
    _web = HeadlessInAppWebView(
      initialSize: _viewportSize(),
      initialUrlRequest: URLRequest(url: WebUri(recipe.url)),
      initialUserScripts: UnmodifiableListView<UserScript>(<UserScript>[
        UserScript(
          source: _isolatedStorageJs,
          injectionTime: UserScriptInjectionTime.AT_DOCUMENT_START,
          forMainFrameOnly: true,
        ),
      ]),
      initialSettings: InAppWebViewSettings(
        javaScriptEnabled: true,
        cacheEnabled: true,
        isInspectable: kDebugMode,
        mediaPlaybackRequiresUserGesture: true,
        preferredContentMode: UserPreferredContentMode.DESKTOP,
        useWideViewPort: true,
      ),
      onWebViewCreated: (InAppWebViewController c) {
        _controller = c;
      },
      onLoadStop: (InAppWebViewController c, WebUri? url) {
        if (!loaded.isCompleted) loaded.complete();
      },
      onReceivedError: (InAppWebViewController c, WebResourceRequest req,
          WebResourceError err) {
        if (req.isForMainFrame ?? false) {
          if (!loaded.isCompleted) {
            loaded.completeError(
                WwmSiteCalculationException('load', err.description));
          }
        }
      },
    );
    try {
      await _web!.run().timeout(Duration(milliseconds: recipe.stepMs));
    } catch (_) {
      await dispose();
      throw const WwmSiteCalculationException(
          'load', 'Calculator view did not start.');
    }
    try {
      await loaded.future.timeout(Duration(milliseconds: recipe.stepMs));
    } catch (e) {
      await dispose();
      if (e is WwmSiteCalculationException) rethrow;
      throw WwmSiteCalculationException(
          'load', 'Calculator site did not load.');
    }
    return _controller!;
  }

  // Every headless WebView gets its own in-memory localStorage/sessionStorage.
  // WebViews in the same app can share the native browser profile; without
  // this, parallel upgrade tests clear and overwrite each other's saved build
  // state mid-calculation.
  static const String _isolatedStorageJs = r'''
    (() => {
      try {
        if (window.__wwmIsolatedStorage) return;
        const makeStorage = () => {
          const data = new Map();
          const methods = {
            getItem: (k) => data.has(String(k)) ? data.get(String(k)) : null,
            setItem: (k, v) => { data.set(String(k), String(v)); },
            removeItem: (k) => { data.delete(String(k)); },
            clear: () => { data.clear(); },
            key: (i) => {
              const keys = Array.from(data.keys());
              const n = Number(i);
              return Number.isInteger(n) && n >= 0 && n < keys.length ? keys[n] : null;
            },
          };
          return new Proxy({}, {
            get: (_, prop) => {
              if (prop === 'length') return data.size;
              if (typeof prop === 'string' && Object.prototype.hasOwnProperty.call(methods, prop)) return methods[prop];
              if (typeof prop === 'string') return data.has(prop) ? data.get(prop) : undefined;
              return undefined;
            },
            set: (_, prop, value) => {
              if (typeof prop === 'string') data.set(prop, String(value));
              return true;
            },
            deleteProperty: (_, prop) => {
              if (typeof prop === 'string') data.delete(prop);
              return true;
            },
            has: (_, prop) => typeof prop === 'string' &&
              (Object.prototype.hasOwnProperty.call(methods, prop) || data.has(prop) || prop === 'length'),
            ownKeys: () => Array.from(data.keys()),
            getOwnPropertyDescriptor: (_, prop) => {
              if (typeof prop === 'string' && data.has(prop)) {
                return { configurable: true, enumerable: true, writable: true, value: data.get(prop) };
              }
              return undefined;
            },
          });
        };
        const local = makeStorage();
        const session = makeStorage();
        try {
          Object.defineProperty(window, 'localStorage', { configurable: true, get: () => local });
        } catch (_) {
          try { Object.defineProperty(Window.prototype, 'localStorage', { configurable: true, get: () => local }); } catch (_) {}
        }
        try {
          Object.defineProperty(window, 'sessionStorage', { configurable: true, get: () => session });
        } catch (_) {
          try { Object.defineProperty(Window.prototype, 'sessionStorage', { configurable: true, get: () => session }); } catch (_) {}
        }
        window.__wwmIsolatedStorage = true;
      } catch (_) {}
    })();
  ''';

  static String _clickByTextJs(bool doClick) => '''
    // Only visible buttons: the site keeps hidden duplicates (e.g. two "Import Gear").
    const vis = (el) => !!(el.offsetParent || el.getClientRects().length);
    const btns = [...document.querySelectorAll('button')].filter((b) => vis(b) && !b.disabled);
    const matches = btns.filter((b) => ((b.innerText || b.textContent || '').trim() === text));
    const btn = matches[matches.length - 1];
    if (!btn) return false;
    if (!${doClick ? 'true' : 'false'}) return true;
    const opts = {bubbles: true, cancelable: true, view: window};
    try { btn.dispatchEvent(new PointerEvent('pointerdown', opts)); } catch(e) {}
    try { btn.dispatchEvent(new MouseEvent('mousedown', opts)); } catch(e) {}
    try { btn.dispatchEvent(new PointerEvent('pointerup', opts)); } catch(e) {}
    try { btn.dispatchEvent(new MouseEvent('mouseup', opts)); } catch(e) {}
    btn.click();
    return true;
  ''';

  static const String _collectPreviewJs = r'''
    const vis = (el) => !!(el && (el.offsetParent || el.getClientRects().length));
    const roots = [...document.querySelectorAll(dialogSel)].filter(vis);
    const root = roots.find(r => r.querySelector(martialSel) || r.querySelector(innerWaySel)) || roots[0] || document.body;
    const text = (root.innerText || root.textContent || '');
    const clean = (el) => (el.innerText || el.textContent || '').trim();
    const notices = [...root.querySelectorAll(warnSel)].map(clean).filter(Boolean);
    const maEl = root.querySelector(martialSel);
    const martialArts = maEl ? clean(maEl).split('/').map(s => s.trim()).filter(Boolean) : [];
    const selected = (sel) => (sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text : '').trim();
    const selects = [...root.querySelectorAll(innerWaySel)];
    const innerWays = [];
    for (const sel of selects) {
      const label = sel.getAttribute('aria-label') || '';
      if (/tier$/i.test(label)) continue;
      const name = selected(sel);
      if (!name || /^none$/i.test(name)) continue;
      const tierSel = selects.find(x => (x.getAttribute('aria-label') || '') === label + ' tier');
      innerWays.push({name, tier: tierSel ? selected(tierSel) : null});
    }
    return {previewText: text, notices, martialArts, innerWays};
  ''';

  static const String _collectResultJs = r'''
    const txt = (sel) => { const el = document.querySelector(sel); return el ? (el.innerText || el.textContent || '').trim() : ''; };
    const ctxEls = [...document.querySelectorAll(contextSel)];
    const context = ctxEls.map(el => (el.innerText || el.textContent || '').trim()).filter(Boolean);
    let siteVersion = null;
    for (const s of [...document.scripts]) {
      const src = s.src || '';
      const m = src.match(/app-[^\/]+\.js/);
      if (m) { siteVersion = m[0]; break; }
    }
    const clean = (el) => (el ? (el.innerText || el.textContent || '') : '').replace(/\s+/g, ' ').trim();
    const stats = [];
    for (const row of [...document.querySelectorAll(statsSel)]) {
      const label = clean(row.querySelector(statLabelSel));
      const valueEl = row.querySelector(statValueSel);
      const input = row.querySelector('input');
      const value = valueEl ? clean(valueEl) : (input ? String(input.value || '').trim() : '');
      if (label && value) stats.push({label, value});
    }
    const num = (t) => { const n = parseFloat(String(t || '').replace(/[^0-9.\-]/g, '')); return isFinite(n) ? n : null; };
    const totalDps = num(txt(dpsSel));
    const breakdown = [];
    const panel = document.querySelector(tableSel);
    if (panel) {
      for (const row of [...panel.querySelectorAll(rowSel)]) {
        const cells = [...row.children].map(clean).filter(Boolean);
        if (cells.length < 3) continue;
        const share = num(cells[cells.length - 1]);
        breakdown.push({
          label: cells[0],
          damage: num(cells[cells.length - 2]),
          share,
          dps: null,
        });
      }
    }
    return {
      dpsText: txt(dpsSel),
      graduationText: txt(gradSel),
      context,
      headerPath: txt(headerSel),
      siteVersion,
      stats,
      breakdown
    };
  ''';

  // Applies the user's per-pair setup on the Main page: breakthrough
  // select, then panel-scoped button clicks matched by normalized label
  // (exact <strong>/first-line match first, prefix match as fallback).
  // Weapon/armor set rows are .setup-field rows named by their first
  // span, with 0/2/4 count buttons. Missing controls are skipped.
  static const String _applySetupJs = r'''
    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const vis = (el) => !!(el && (el.offsetParent || el.getClientRects().length));
    const clickBtn = (b) => {
      if (!b) return false;
      const o = {bubbles: true, cancelable: true, view: window};
      try { b.dispatchEvent(new PointerEvent('pointerdown', o)); } catch(e) {}
      try { b.dispatchEvent(new MouseEvent('mousedown', o)); } catch(e) {}
      try { b.dispatchEvent(new PointerEvent('pointerup', o)); } catch(e) {}
      try { b.dispatchEvent(new MouseEvent('mouseup', o)); } catch(e) {}
      b.click();
      return true;
    };
    const btnLabel = (b) => {
      const st = b.querySelector('strong');
      if (st) return (st.innerText || st.textContent || '').trim();
      return (b.innerText || b.textContent || '').trim().split('\n')[0].trim();
    };
    const panelByHeading = (name) => {
      const h = [...document.querySelectorAll('h2')]
        .find(x => (x.innerText || '').trim() === name);
      if (!h) return null;
      let p = h;
      for (let i = 0; i < 6 && p; i++) {
        p = p.parentElement;
        if (p && String(p.className || '').includes('panel')) return p;
      }
      p = h;
      for (let i = 0; i < 4 && p; i++) p = p.parentElement;
      return p || document;
    };
    const findBtn = (root, want) => {
      if (!root || !want) return null;
      const w = norm(want);
      const btns = [...root.querySelectorAll('button')].filter(b => vis(b) && !b.disabled);
      let b = btns.find(x => norm(btnLabel(x)) === w);
      if (b) return b;
      return btns.find(x => norm(x.innerText || '').startsWith(w)) || null;
    };
    const clickChoice = (root, want) => clickBtn(findBtn(root, want));
    // Breakthrough select (options are plain level numbers).
    if (opts.breakthrough) {
      let sel = document.querySelector('.breakthrough-control select');
      if (!sel) {
        sel = [...document.querySelectorAll('select')].find(s =>
          [...s.options].length >= 5 &&
          [...s.options].every(o => /^\d+$/.test(o.value)));
      }
      if (sel && sel.value !== String(opts.breakthrough)) {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, String(opts.breakthrough));
        sel.dispatchEvent(new Event('input', {bubbles: true}));
        sel.dispatchEvent(new Event('change', {bubbles: true}));
      }
    }
    if (opts.bowRingSet) clickChoice(panelByHeading('Bow/Ring Set'), opts.bowRingSet);
    if (opts.arsenal) clickChoice(panelByHeading('Arsenal'), opts.arsenal);
    if (opts.script) clickChoice(panelByHeading('Script'), opts.script);
    if (opts.divinecraft) {
      const panel = document.querySelector('.divinecraft-panel') ||
        panelByHeading('Divinecraft');
      clickChoice(panel, opts.divinecraft);
    }
    // Food rows: title span is "Physical Attack" / "Endurance".
    const foodRow = (title) => {
      const panel = panelByHeading('Food');
      if (!panel) return null;
      return [...panel.querySelectorAll('.setup-category-row')].find(r => {
        const span = r.querySelector('span');
        return span && norm(span.innerText || '') === norm(title);
      }) || null;
    };
    if (opts.food) clickChoice(foodRow('Physical Attack'), opts.food);
    if (opts.enduranceFood) clickChoice(foodRow('Endurance'), opts.enduranceFood);
    // Weapon/armor set rows: name span + 0/2/4 count buttons.
    const applySets = (panelName, sets) => {
      if (!sets) return;
      const panel = panelByHeading(panelName);
      if (!panel) return;
      const rows = [...panel.querySelectorAll('.setup-field')];
      for (const [name, count] of Object.entries(sets)) {
        const row = rows.find(r => {
          const span = r.querySelector('span');
          return span && norm(span.innerText || '') === norm(name);
        });
        if (!row) continue;
        const btns = [...row.querySelectorAll('button')].filter(b => vis(b) && !b.disabled);
        const btn = btns.find(b =>
          (b.innerText || '').trim().split(/\s+/)[0] === String(count));
        clickBtn(btn);
      }
    };
    applySets('Weapon Set', opts.weaponSets);
    applySets('Armor Set', opts.armorSets);
    return true;
  ''';

  // Reads the setup selections currently in effect on the Main page.
  static const String _collectSetupJs = r'''
    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const panelByHeading = (name) => {
      const h = [...document.querySelectorAll('h2')]
        .find(x => (x.innerText || '').trim() === name);
      if (!h) return null;
      let p = h;
      for (let i = 0; i < 6 && p; i++) {
        p = p.parentElement;
        if (p && String(p.className || '').includes('panel')) return p;
      }
      p = h;
      for (let i = 0; i < 4 && p; i++) p = p.parentElement;
      return p || document;
    };
    const labelOf = (b) => {
      const st = b.querySelector('strong');
      if (st) return (st.innerText || st.textContent || '').trim();
      let t = (b.innerText || b.textContent || '').trim().split('\n')[0].trim();
      t = t.replace(/\s+(Active|[+\-][\d,.]+\s*DPS.*|[\d,.]+\s*DPS.*|0\s*DPS.*)$/, '').trim();
      return t;
    };
    const selectedIn = (root) => {
      if (!root) return null;
      const b = [...root.querySelectorAll('button')].find(x =>
        x.getAttribute('aria-pressed') === 'true' ||
        String(x.className || '').includes('selected'));
      return b ? labelOf(b) : null;
    };
    const foodRow = (title) => {
      const panel = panelByHeading('Food');
      if (!panel) return null;
      return [...panel.querySelectorAll('.setup-category-row')].find(r => {
        const span = r.querySelector('span');
        return span && norm(span.innerText || '') === norm(title);
      }) || null;
    };
    const setsIn = (panelName) => {
      const out = {};
      const panel = panelByHeading(panelName);
      if (!panel) return out;
      for (const row of [...panel.querySelectorAll('.setup-field')]) {
        const span = row.querySelector('span');
        if (!span) continue;
        const name = (span.innerText || '').trim();
        const b = [...row.querySelectorAll('button')].find(x =>
          x.getAttribute('aria-pressed') === 'true' ||
          String(x.className || '').includes('selected'));
        if (!b || !name) continue;
        const n = parseInt((b.innerText || '').trim().split(/\s+/)[0], 10);
        if (Number.isFinite(n)) out[name] = n;
      }
      return out;
    };
    const btSel = document.querySelector('.breakthrough-control select');
    const divPanel = document.querySelector('.divinecraft-panel') ||
      panelByHeading('Divinecraft');
    return {
      breakthrough: btSel ? btSel.value : null,
      food: selectedIn(foodRow('Physical Attack')),
      enduranceFood: selectedIn(foodRow('Endurance')),
      script: selectedIn(panelByHeading('Script')),
      divinecraft: selectedIn(divPanel),
      arsenal: selectedIn(panelByHeading('Arsenal')),
      bowRingSet: selectedIn(panelByHeading('Bow/Ring Set')),
      weaponSets: setsIn('Weapon Set'),
      armorSets: setsIn('Armor Set'),
    };
  ''';
}
