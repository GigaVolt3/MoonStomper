import 'package:flutter/widgets.dart' show Size;
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/wwm/models/wwm_models.dart';
import 'package:moonstomper_app/features/wwm/wwm_site_calculator.dart';

void main() {
  group('site number parsing', () {
    test('parses grouped dps and percent', () {
      expect(parseWwmSiteNumber('51,863.59'), 51863.59);
      expect(parseWwmSiteNumber(51863.59), 51863.59);
      expect(parseWwmPercent('53.16%'), 53.16);
      expect(parseWwmSiteNumber('  1,234 '), 1234);
      expect(parseWwmSiteNumber('no number'), isNull);
      expect(parseWwmSiteNumber(null), isNull);
    });

    test('path is last non-empty line of header', () {
      expect(wwmPathFromHeader('Combat path\nBolt'), 'Bolt');
      expect(wwmPathFromHeader(' Bolt \n'), 'Bolt');
      expect(wwmPathFromHeader(''), isNull);
      expect(wwmPathFromHeader(null), isNull);
    });
  });

  group('parseWwmSiteResult', () {
    test('maps reference fixture result', () {
      final WwmSiteResult r = parseWwmSiteResult(
        <String, dynamic>{
          'dpsText': '51,863.59',
          'graduationText': '53.16%',
          'context': <dynamic>['Volt-Z Import', 'Dummy 1 Min'],
          'headerPath': 'Combat path\nBolt',
          'siteVersion': 'app-abc123.js',
          'previewText':
              'Import name Volt-Z Import\nTrialedge Spear / Peakwane Spear\n'
                  'Left Weapon skipped unsupported affix ID 290808.',
          'previewMartialArts': <dynamic>[],
          'previewInnerWays': <dynamic>[
            <String, dynamic>{'name': 'Cloud Flow T5', 'tier': null},
          ],
          'notices': <dynamic>[
            'Left Weapon skipped unsupported affix ID 290808.'
          ],
          'stats': <dynamic>[
            <String, dynamic>{'label': 'Min Attack', 'value': 'Eff. 123'},
          ],
          'breakdown': <dynamic>[
            <dynamic>['Skill A', '1,000', '100.5', '12.3%'],
          ],
        },
        recipeVersion: '7',
        calculatedAt: DateTime.utc(2026, 12, 19, 10),
      );
      expect(r.dps, 51863.59);
      expect(r.graduationRate, 53.16);
      expect(r.buildName, 'Volt-Z Import');
      expect(r.rotationName, 'Dummy 1 Min');
      expect(r.path, 'Bolt');
      expect(r.martialArts, <String>['Trialedge Spear', 'Peakwane Spear']);
      expect(r.innerWays.single.name, 'Cloud Flow');
      expect(r.innerWays.single.tier, 'T5');
      expect(r.notices.single, contains('skipped'));
      expect(r.siteVersion, 'app-abc123.js');
      expect(r.recipeVersion, '7');
      expect(r.stats.single.value, 'Eff. 123');
      expect(r.breakdown.single.label, 'Skill A');
      expect(r.breakdown.single.damage, 1000);
      expect(r.breakdown.single.dps, 100.5);
      expect(r.breakdown.single.share, 12.3);
      final Map<String, dynamic> j = r.toJson();
      expect(j['dps'], 51863.59);
      expect(j['graduationRate'], 53.16);
      expect(j['path'], 'Bolt');
    });

    test('throws typed exception with step when dps missing', () {
      expect(
        () => parseWwmSiteResult(<String, dynamic>{
          'dpsText': '--',
          'context': <dynamic>['X'],
        }),
        throwsA(isA<WwmSiteCalculationException>().having(
            (WwmSiteCalculationException e) => e.step, 'step', 'read-result')),
      );
    });
  });

  test('headless viewports stay logical desktop sizes', () {
    expect(WwmSiteCalculator.mobileViewportSize, const Size(1024, 768));
    expect(WwmSiteCalculator.desktopViewportSize, const Size(1366, 900));
  });

  group('recipe merging', () {
    test('defaults fill missing and unknown keys ignored', () {
      final WwmSiteRecipe r = WwmSiteRecipe.fromJson(<String, dynamic>{
        'version': '9',
        'url': 'https://example.com/?tab=build',
        'unknown': <String, dynamic>{'x': 1},
        'timeouts': <String, dynamic>{'overallMs': 1234, 'bogus': 1},
        'buttons': <String, dynamic>{'importGear': 'Go'},
        'selectors': <String, dynamic>{'dpsValue': '.new-dps'},
      });
      expect(r.version, '9');
      expect(r.url, contains('example.com'));
      expect(r.overallMs, 1234);
      expect(r.stepMs, WwmSiteRecipe.defaults.stepMs);
      expect(r.importGear, 'Go');
      expect(r.importFromOfficial, WwmSiteRecipe.defaults.importFromOfficial);
      expect(r.dpsValue, '.new-dps');
      expect(r.graduationRate, WwmSiteRecipe.defaults.graduationRate);
      expect(r.buildTab, 'Build');
      expect(r.pollMs, 100);
    });

    test('empty map yields defaults', () {
      final WwmSiteRecipe r = WwmSiteRecipe.fromJson(<String, dynamic>{});
      expect(r.version, '1');
      expect(r.calcMs, 45000);
      expect(r.pollMs, 100);
      expect(r.buildTab, 'Build');
    });
  });

  group('breakdown and inner-way helpers', () {
    test('two-number rows map damage/dps, one-number maps dps', () {
      final List<WwmBreakdownRow> rows = parseWwmBreakdownRows(<dynamic>[
        <dynamic>['A', '500', '50'],
        <dynamic>['B', '25%'],
        <String, dynamic>{
          'label': 'C',
          'damage': 1,
          'dps': 2,
          'share': 3,
        },
      ]);
      expect(rows[0].damage, 500);
      expect(rows[0].dps, 50);
      expect(rows[1].dps, 25);
      expect(rows[2].share, 3);
    });

    test('inner way line parses tier suffix', () {
      expect(parseWwmInnerWayLine('Cloud Flow (Tier 3)').tier, 'Tier 3');
      expect(parseWwmInnerWayLine('Cloud Flow T5').name, 'Cloud Flow');
      expect(parseWwmInnerWayLine('Plain').tier, isNull);
    });
  });
}
