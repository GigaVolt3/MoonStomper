import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/storage/local_storage.dart';
import 'package:moonstomper_app/features/wwm/models/wwm_models.dart';
import 'package:moonstomper_app/features/wwm/wwm_gear_advisor.dart';
import 'package:moonstomper_app/features/wwm/wwm_gear_tester.dart';
import 'package:moonstomper_app/features/wwm/wwm_site_calculator.dart';
import 'package:moonstomper_app/features/wwm/widgets/wwm_gear_audit_view.dart';

WwmAffix _affix(
  String id,
  String key,
  String label,
  double value,
  double quality, {
  bool known = true,
  String kind = '',
  bool isBase = false,
}) {
  return WwmAffix(
    affixId: id,
    key: key,
    label: label,
    value: value,
    rollQuality: quality,
    tier: 3,
    known: known,
    kind: kind,
    isBase: isBase,
  );
}

WwmBuildDetail _detail() {
  return WwmBuildDetail(
    id: '1',
    dps: 51863.6,
    graduationRate: 53.2,
    gear: <WwmGearPiece>[
      WwmGearPiece(
        slot: 4,
        slotName: 'Chestpiece',
        star: 5,
        affixes: <WwmAffix>[
          _affix('10143005', 'affinity', 'Affinity Rate', 3.3, 0.634,
              kind: 'percent', isBase: true),
          _affix('10193108', 'maxPhys', 'Max Physical Attack', 73.13, 0.807),
          _affix('10193120', 'affinity', 'Affinity Rate', 3.6, 0.692,
              kind: 'percent'),
          _affix('291003', '291003', 'Set effect #291003', 0, 1,
              known: false, kind: 'setEffect'),
        ],
      ),
      WwmGearPiece(
        slot: 5,
        slotName: 'Greaves',
        star: 5,
        affixes: <WwmAffix>[
          _affix('10152007', 'power', 'Power', 46.4, 0.808, isBase: true),
          _affix(
              '10194125', 'vsPlayerDmg', 'Combat Boost on Players', 3.54, 0.932,
              kind: 'percent'),
        ],
      ),
      WwmGearPiece(
        slot: 9,
        slotName: 'Ring',
        star: 4,
        affixes: <WwmAffix>[
          _affix('10172002', '10172002', '', 22.9, 0.996,
              known: false, kind: 'percent', isBase: true),
          _affix('10184008', '10184008', '', 11.1, 0.965, known: false),
        ],
      ),
      WwmGearPiece(
        slot: 10,
        slotName: 'Disc',
        star: 4,
        affixes: <WwmAffix>[
          _affix('10194102', 'power', 'Power', 25.3, 0.4407, isBase: true),
          _affix('10194119', 'crit', 'Critical Rate', 7.9, 0.7596,
              kind: 'percent'),
          _affix('10194108', 'maxPhys', 'Max Physical Attack', 76.7, 0.8466),
          _affix(
              '10194121', 'allMartialArts', 'All Martial Arts Boost', 2.7, 0.75,
              kind: 'percent'),
        ],
      ),
      WwmGearPiece(
        slot: 21,
        slotName: 'Bow',
        star: 5,
        affixes: <WwmAffix>[
          _affix('10173002', '10173002', '', 21.1, 0.917,
              known: false, kind: 'percent', isBase: true),
        ],
      ),
    ],
  );
}

Map<String, dynamic> _rawEntry(
    String affixId, dynamic value, double quality, int tier) {
  return <String, dynamic>{
    'equipmentDetails': <dynamic>[
      int.parse(affixId),
      value,
      quality,
      tier,
      true
    ],
  };
}

Map<String, dynamic> _roleInfo() {
  return <String, dynamic>{
    'roleId': 'role-1',
    'wearEquipsDetailed': <String, dynamic>{
      '4': <String, dynamic>{
        'no': '1101762',
        'exVo': <String, dynamic>{
          'baseAffixes': <dynamic>[
            _rawEntry('10143005', 0.033, 0.634, 1),
            _rawEntry('10193108', 73.13, 0.807, 2),
            _rawEntry('10193120', 0.036, 0.692, 1),
          ],
        },
      },
      '5': <String, dynamic>{
        'no': '1101734',
        'exVo': <String, dynamic>{
          'baseAffixes': <dynamic>[
            _rawEntry('10152007', 46.4, 0.808, 2),
            _rawEntry('10194125', 0.0354, 0.932, 3),
          ],
        },
      },
      '9': <String, dynamic>{
        'no': '1101737',
        'exVo': <String, dynamic>{
          'baseAffixes': <dynamic>[
            _rawEntry('10172002', 0.229, 0.996, 3),
            _rawEntry('10184008', 11.1, 0.965, 3),
          ],
        },
      },
      '10': <String, dynamic>{
        'no': '1101735',
        'exVo': <String, dynamic>{
          'baseAffixes': <dynamic>[
            _rawEntry('10194102', 25.3, 0.4407, 0),
            _rawEntry('10194119', 0.079, 0.7596, 2),
            _rawEntry('10194108', 76.7, 0.8466, 2),
            _rawEntry('10194121', 0.027, 0.75, 2),
          ],
        },
      },
      '21': <String, dynamic>{
        'no': '1101768',
        'exVo': <String, dynamic>{
          'baseAffixes': <dynamic>[
            _rawEntry('10173002', 0.211, 0.917, 3),
          ],
        },
      },
    },
  };
}

WwmSiteResult _result(double dps) => WwmSiteResult(
      dps: dps,
      graduationRate: 54,
      buildName: 'Volt-Z Import',
      calculatedAt: DateTime.utc(2026, 12, 20),
    );

void main() {
  group('WwmGearAdvice audit', () {
    test('labels swap / raise / keep / not counted from roll data', () {
      final WwmGearAdvice advice = WwmGearAdvice.fromBuild(_detail());
      expect(advice.hasGear, isTrue);
      expect(advice.hasCandidates, isTrue);

      final WwmSlotAudit chest = advice.auditForSlot(4)!;
      final WwmAffixAdvice weakestAffinity =
          chest.adviceForAffix(chest.piece.affixes[0])!;
      expect(weakestAffinity.action, WwmAffixAction.swapAffix);
      expect(weakestAffinity.targetLabel, 'Critical Rate');
      expect(chest.adviceForAffix(chest.piece.affixes[2])!.action,
          WwmAffixAction.raiseValue);
      expect(chest.adviceForAffix(chest.piece.affixes[1])!.action,
          WwmAffixAction.raiseValue);

      final WwmSlotAudit greaves = advice.auditForSlot(5)!;
      final WwmAffixAdvice pvp =
          greaves.adviceForAffix(greaves.piece.affixes[1])!;
      expect(pvp.action, WwmAffixAction.swapAffix);
      expect(pvp.targetLabel, 'Boss DMG Boost');
      expect(pvp.targetAffixId, '10194124');

      final WwmSlotAudit ring = advice.auditForSlot(9)!;
      expect(ring.status, 'check');
      expect(ring.notes.join(' '), contains('Not counted by the calculator'));
      expect(ring.adviceForAffix(ring.piece.affixes.first)!.action,
          WwmAffixAction.notCounted);

      final WwmSlotAudit bow = advice.auditForSlot(21)!;
      expect(bow.adviceForAffix(bow.piece.affixes.first)!.action,
          WwmAffixAction.notCounted);
      expect(bow.status, 'check');

      expect(advice.badReplace.join(' '), contains('Chestpiece'));
      expect(advice.badReplace.join(' '), isNot(contains('Ring')));
      expect(advice.notCounted.join(' '), contains('Ring'));
      expect(advice.goodKeep, isEmpty);
      expect(advice.raiseValue.join(' '), contains('Disc'));
    });

    test('candidates include raise-to-max and swap mutations', () {
      final WwmGearAdvice advice = WwmGearAdvice.fromBuild(_detail());
      final WwmGearCandidate power = advice.candidates.firstWhere(
        (WwmGearCandidate c) => c.mutation.affixId == '10194102',
      );
      expect(power.isSwap, isFalse);
      expect(power.mutation.newRawValue, closeTo(57.4, 0.2));

      final WwmGearCandidate chestSwap = advice.candidates.firstWhere(
        (WwmGearCandidate c) => c.isSwap && c.mutation.slot == 4,
      );
      expect(chestSwap.mutation.newAffixId, '10194119');
      expect(chestSwap.mutation.newRawValue, closeTo(0.104, 0.002));

      final WwmGearCandidate affinityToMomentum = advice.candidates.firstWhere(
        (WwmGearCandidate c) =>
            c.isSwap &&
            c.mutation.affixId == '10193120' &&
            c.title.contains('Momentum'),
      );
      expect(affinityToMomentum.mutation.newAffixId, '130105');
      expect(affinityToMomentum.mutation.newRawValue, closeTo(57.4, 0.01));
      expect(affinityToMomentum.priority, 1);
      expect(
          advice.candidates.any((WwmGearCandidate c) =>
              c.isSwap &&
              c.mutation.affixId == '10193120' &&
              c.title.contains('Max Physical Attack')),
          isTrue);
    });

    test('base affix only swaps to legal base pool stats', () {
      final WwmBuildDetail detail = WwmBuildDetail(
        id: '2',
        gear: <WwmGearPiece>[
          WwmGearPiece(
            slot: 1,
            slotName: 'Left Weapon',
            affixes: <WwmAffix>[
              _affix('10113002', 'maxPhys', 'Max Physical Attack', 72.7, 0.802,
                  isBase: true),
              _affix('10193016', 'spearDmgBoost', 'Spear DMG Boost', 7.4, 1.0,
                  kind: 'percent'),
            ],
          ),
          WwmGearPiece(
            slot: 10,
            slotName: 'Disc',
            affixes: <WwmAffix>[
              _affix('10194119', 'crit', 'Critical Rate', 7.9, 0.76,
                  kind: 'percent', isBase: true),
            ],
          ),
        ],
      );
      final WwmGearAdvice advice = WwmGearAdvice.fromBuild(detail);
      expect(
          advice.candidates.any((WwmGearCandidate c) =>
              c.isSwap &&
              c.mutation.slot == 1 &&
              c.title.contains('Critical Rate')),
          isFalse);
      expect(
          advice.candidates.any((WwmGearCandidate c) =>
              c.isSwap && c.mutation.slot == 1 && c.title.contains('Momentum')),
          isTrue);
      expect(
          advice.candidates.any((WwmGearCandidate c) =>
              !c.isSwap && c.mutation.affixId == '10113002'),
          isTrue);
      final WwmSlotAudit weapon = advice.auditForSlot(1)!;
      expect(weapon.notes.join(' '), isNot(contains('Swap base affix')));
    });

    test('excess rate stats add replacement candidates', () {
      final WwmBuildDetail detail = WwmBuildDetail(
        id: '3',
        statEntries: const <WwmStatEntry>[
          WwmStatEntry(label: 'Precision Rate', value: '102%'),
          WwmStatEntry(label: 'Critical Rate', value: '85%'),
          WwmStatEntry(label: 'Affinity Rate', value: '42%'),
        ],
        gear: <WwmGearPiece>[
          WwmGearPiece(
            slot: 10,
            slotName: 'Disc',
            affixes: <WwmAffix>[
              _affix('10194102', 'power', 'Power', 57.4, 1.0, isBase: true),
              _affix('10194119', 'crit', 'Critical Rate', 10.4, 1.0,
                  kind: 'percent'),
              _affix('10194120', 'affinity', 'Affinity Rate', 5.2, 1.0,
                  kind: 'percent'),
              _affix('10194118', 'precision', 'Precision Rate', 9.4, 1.0,
                  kind: 'percent'),
            ],
          ),
        ],
      );
      final WwmGearAdvice advice = WwmGearAdvice.fromBuild(detail);
      bool hasSwap(String affixId, String target) =>
          advice.candidates.any((WwmGearCandidate c) =>
              c.isSwap &&
              c.mutation.affixId == affixId &&
              c.title.contains(target));
      expect(hasSwap('10194118', 'Power'), isTrue);
      expect(hasSwap('10194118', 'Agility'), isTrue);
      expect(hasSwap('10194118', 'Critical Rate'), isTrue);
      expect(hasSwap('10194119', 'Momentum'), isTrue);
      expect(hasSwap('10194119', 'Max Physical Attack'), isTrue);
      expect(hasSwap('10194120', 'Agility'), isTrue);
    });

    test('parses isBase and legal pool from gear JSON', () {
      final WwmGearPiece piece = WwmGearPiece.fromJson(<String, dynamic>{
        'slot': 1,
        'slotName': 'Left Weapon',
        'affixes': <dynamic>[
          <String, dynamic>{
            'affixId': '10113002',
            'key': 'maxPhys',
            'label': 'Max Physical Attack',
            'value': 72.7,
            'rollQuality': 0.802,
            'known': true,
            'isBase': true,
          },
        ],
        'legalPool': <String, dynamic>{
          'modeled': true,
          'base': <String>['maxPhys', 'agility'],
          'additional': <String>['crit', 'power'],
        },
      });
      expect(piece.affixes.single.isBase, isTrue);
      expect(piece.legalPool.modeled, isTrue);
      expect(piece.legalPool.base, contains('maxPhys'));
      expect(piece.legalPool.additional, contains('crit'));
    });

    test('mutation edits raw roleInfo affix data', () {
      final WwmGearAdvice advice = WwmGearAdvice.fromBuild(_detail());
      final Map<String, dynamic> raw = _roleInfo();

      final WwmGearCandidate power = advice.candidates.firstWhere(
        (WwmGearCandidate c) => c.mutation.affixId == '10194102',
      );
      final Map<String, dynamic> afterRaise = power.mutation.apply(raw);
      final List<dynamic> discRaw =
          (((afterRaise['wearEquipsDetailed'] as Map)['10'] as Map)['exVo']
              as Map)['baseAffixes'] as List<dynamic>;
      final List<dynamic> details =
          (discRaw.first as Map)['equipmentDetails'] as List<dynamic>;
      expect(details[1], closeTo(57.4, 0.2));
      expect(details[2], 1.0);
      expect(details[3], 3);

      final WwmGearCandidate pvp = advice.candidates.firstWhere(
        (WwmGearCandidate c) => c.isSwap && c.mutation.slot == 5,
      );
      final Map<String, dynamic> afterSwap = pvp.mutation.apply(raw);
      final List<dynamic> greavesRaw =
          (((afterSwap['wearEquipsDetailed'] as Map)['5'] as Map)['exVo']
              as Map)['baseAffixes'] as List<dynamic>;
      final List<dynamic> swapDetails =
          (greavesRaw[1] as Map)['equipmentDetails'] as List<dynamic>;
      expect(swapDetails[0], 10194124);
      expect(swapDetails[2], 1.0);
    });
  });

  group('WwmGearTester', () {
    setUp(() => WwmGearTester.instance.resetForTesting());
    tearDown(() => WwmGearTester.instance.resetForTesting());

    double fakeDps(Map<String, dynamic> roleInfo) {
      double dps = 1000;
      final Map detailed =
          (roleInfo['wearEquipsDetailed'] as Map).cast<String, dynamic>();
      final List disc =
          ((((detailed['10'] as Map)['exVo'] as Map)['baseAffixes']) as List);
      final List discDetails =
          ((disc.first as Map)['equipmentDetails']) as List;
      if ((discDetails[1] as num) > 50) dps += 100;
      final List chest =
          ((((detailed['4'] as Map)['exVo'] as Map)['baseAffixes']) as List);
      final List chestDetails =
          ((chest.first as Map)['equipmentDetails']) as List;
      if (chestDetails[0] == 10194119) dps += 80;
      final List greaves =
          ((((detailed['5'] as Map)['exVo'] as Map)['baseAffixes']) as List);
      final List greavesDetails =
          ((greaves[1] as Map)['equipmentDetails']) as List;
      if (greavesDetails[0] == 10194124) dps += 60;
      return dps;
    }

    test('tests singles + combos, ranks them, and caches results', () async {
      final WwmGearAdvice advice = WwmGearAdvice.fromBuild(_detail());
      int calls = 0;
      final List<int> progress = <int>[];
      WwmGearTester.instance.calculateOverride =
          (Map<String, dynamic> roleInfo, _) async {
        calls++;
        return _result(fakeDps(roleInfo));
      };

      final WwmGearTestReport report = await WwmGearTester.instance.testBuild(
        cacheKey: 'build-1',
        roleInfo: _roleInfo(),
        advice: advice,
        baselineDps: 1000,
        baselinePerfect: 53.2,
        onProgress: (WwmGearProgress p) => progress.add(p.done),
      );
      expect(report.best, isNotEmpty);
      expect(report.best.first.dps, closeTo(1240, 0.01));
      expect(report.best.first.mutations.length, 3);
      expect(report.best.first.dpsDelta, closeTo(240, 0.01));
      expect(report.best.first.perfectDelta, closeTo(0.8, 0.01));
      expect(report.testedCount, calls);
      expect(report.testedCount, lessThanOrEqualTo(26));
      expect(progress, isNotEmpty);

      final int callsBefore = calls;
      final WwmGearTestReport cached = await WwmGearTester.instance.testBuild(
        cacheKey: 'build-1',
        roleInfo: _roleInfo(),
        advice: advice,
        baselineDps: 1000,
      );
      expect(identical(cached, report), isTrue);
      expect(calls, callsBefore);

      await WwmGearTester.instance.testBuild(
        cacheKey: 'build-1',
        roleInfo: _roleInfo(),
        advice: advice,
        baselineDps: 1000,
        force: true,
      );
      expect(calls, greaterThan(callsBefore));
    });

    test('speed defaults stay 3 desktop / 2 mobile and persist', () async {
      WwmGearTester.cpuCountOverride = 16;
      debugDefaultTargetPlatformOverride = TargetPlatform.windows;
      addTearDown(() => debugDefaultTargetPlatformOverride = null);
      expect(WwmGearTester.lanesForSpeed(WwmGearTestSpeed.normal), 3);
      expect(WwmGearTester.lanesForSpeed(WwmGearTestSpeed.fast), 5);
      expect(WwmGearTester.lanesForSpeed(WwmGearTestSpeed.max), 8);

      // Extra parallel lanes never exceed the available logical CPUs.
      WwmGearTester.cpuCountOverride = 4;
      expect(WwmGearTester.lanesForSpeed(WwmGearTestSpeed.normal), 3);
      expect(WwmGearTester.lanesForSpeed(WwmGearTestSpeed.fast), 4);
      expect(WwmGearTester.lanesForSpeed(WwmGearTestSpeed.max), 4);

      WwmGearTester.cpuCountOverride = 8;
      debugDefaultTargetPlatformOverride = TargetPlatform.android;
      expect(WwmGearTester.lanesForSpeed(WwmGearTestSpeed.normal), 2);
      expect(WwmGearTester.lanesForSpeed(WwmGearTestSpeed.fast), 3);
      expect(WwmGearTester.lanesForSpeed(WwmGearTestSpeed.max), 5);

      WwmGearTester.cpuCountOverride = 4;
      expect(WwmGearTester.lanesForSpeed(WwmGearTestSpeed.max), 4);

      expect(WwmGearTester.instance.speed, WwmGearTestSpeed.normal);
      await WwmGearTester.instance.setSpeed(WwmGearTestSpeed.fast);
      expect(WwmGearTester.instance.speed, WwmGearTestSpeed.fast);
      expect(
        LocalStorage.instance.getString(WwmGearTester.speedStorageKey),
        'fast',
      );
    });

    test('runs candidate tests across parallel lanes', () async {
      final WwmGearAdvice advice = WwmGearAdvice.fromBuild(_detail());
      WwmGearTester.instance.parallelLimitOverride = 3;
      int inFlight = 0;
      int maxInFlight = 0;
      int calls = 0;
      WwmGearTester.instance.calculateOverride =
          (Map<String, dynamic> roleInfo, _) async {
        final int call = calls++;
        inFlight++;
        if (inFlight > maxInFlight) maxInFlight = inFlight;
        // Stagger completion order so slower/faster lanes finish out of order.
        await Future<void>.delayed(
            Duration(milliseconds: 30 - (call % 3) * 10));
        inFlight--;
        return _result(fakeDps(roleInfo));
      };

      final WwmGearTestReport report = await WwmGearTester.instance.testBuild(
        cacheKey: 'build-parallel',
        roleInfo: _roleInfo(),
        advice: advice,
        baselineDps: 1000,
        baselinePerfect: 53.2,
      );
      expect(maxInFlight, greaterThanOrEqualTo(2));
      expect(report.best, isNotEmpty);
      expect(report.best.first.dps, closeTo(1240, 0.01));
      expect(report.best.first.mutations.length, 3);
      expect(report.testedCount, calls);
    });

    test('groups identical tested results and lists equivalent changes',
        () async {
      final WwmGearAdvice advice = WwmGearAdvice.fromBuild(_detail());
      WwmGearTester.instance.calculateOverride =
          (Map<String, dynamic> roleInfo, _) async => _result(1100);
      final WwmGearTestReport report = await WwmGearTester.instance.testBuild(
        cacheKey: 'build-same',
        roleInfo: _roleInfo(),
        advice: advice,
        baselineDps: 1000,
      );
      expect(report.best.length, 1);
      expect(report.best.single.dpsDelta, closeTo(100, 0.01));
      expect(report.best.single.equivalentChanges, isNotEmpty);
    });

    test('skips rejected candidates and reports notes', () async {
      final WwmGearAdvice advice = WwmGearAdvice.fromBuild(_detail());
      WwmGearTester.instance.calculateOverride =
          (Map<String, dynamic> roleInfo, _) async {
        final List disc = ((((roleInfo['wearEquipsDetailed'] as Map)['10']
            as Map)['exVo'] as Map)['baseAffixes']) as List;
        if ((((disc.first as Map)['equipmentDetails']) as List)[1] as num >
            50) {
          throw StateError('site rejected');
        }
        return _result(1000);
      };
      final WwmGearTestReport report = await WwmGearTester.instance.testBuild(
        cacheKey: 'build-reject',
        roleInfo: _roleInfo(),
        advice: advice,
        baselineDps: 1000,
      );
      expect(report.notes.join(' '), contains('Skipped'));
      expect(report.best, isEmpty);
    });
  });

  group('WwmGearAuditPanel', () {
    testWidgets('renders suggestions and tested combinations; button taps',
        (WidgetTester tester) async {
      final WwmGearAdvice advice = WwmGearAdvice.fromBuild(_detail());
      final WwmGearMutation m = advice.candidates.first.mutation;
      final WwmGearTestReport report = WwmGearTestReport(
        baselineDps: 51863.6,
        baselinePerfect: 53.2,
        best: <WwmGearTestOutcome>[
          WwmGearTestOutcome(
            mutations: <WwmGearMutation>[m],
            dps: 53104.2,
            graduationRate: 54.1,
            dpsDelta: 1240.6,
            perfectDelta: 0.9,
          ),
        ],
        testedCount: 9,
        singleCount: 8,
        elapsed: const Duration(seconds: 42),
        notes: const <String>[],
        testedAt: DateTime.utc(2026, 12, 20),
      );
      bool tapped = false;
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: WwmGearAuditPanel(
              advice: advice,
              currentPerfection: 53.2,
              report: report,
              onTest: () => tapped = true,
            ),
          ),
        ),
      ));
      await tester.pump();
      expect(find.text('UPGRADE TESTS'), findsOneWidget);
      expect(find.text('Calculator tested'), findsOneWidget);
      expect(find.textContaining('Tested with calculator'), findsOneWidget);
      expect(find.textContaining('#1 BEST'), findsOneWidget);
      expect(find.textContaining('53,104.2 DPS'), findsOneWidget);
      expect(find.text('Change stat'), findsWidgets);

      await tester.tap(find.text('Test again'));
      await tester.pump();
      expect(tapped, isTrue);
    });

    testWidgets('speed option shows parallel lanes and overhead warning',
        (WidgetTester tester) async {
      final WwmGearAdvice advice = WwmGearAdvice.fromBuild(_detail());
      WwmGearTestSpeed selected = WwmGearTestSpeed.normal;
      WwmGearTester.cpuCountOverride = 16;
      debugDefaultTargetPlatformOverride = TargetPlatform.windows;
      addTearDown(() => debugDefaultTargetPlatformOverride = null);
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: WwmGearAuditPanel(
              advice: advice,
              currentPerfection: 53.2,
              speed: selected,
              onTest: () {},
              onSpeedChanged: (WwmGearTestSpeed s) => selected = s,
            ),
          ),
        ),
      ));
      await tester.pump();
      expect(find.text('Speed: Normal (3 parallel)'), findsOneWidget);
      expect(
        find.textContaining('more CPU and memory overhead'),
        findsOneWidget,
      );

      await tester.tap(find.text('Speed: Normal (3 parallel)'));
      await tester.pumpAndSettle();
      expect(find.text('Fast - 5 parallel'), findsOneWidget);
      expect(find.text('Max - 8 parallel'), findsOneWidget);
      await tester.tap(find.text('Fast - 5 parallel'));
      await tester.pumpAndSettle();
      expect(selected, WwmGearTestSpeed.fast);
      debugDefaultTargetPlatformOverride = null;
    });
  });
}
