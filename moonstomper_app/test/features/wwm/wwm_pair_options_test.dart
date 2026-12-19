import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/wwm/models/wwm_pair_options.dart';
import 'package:moonstomper_app/features/wwm/wwm_site_calculator.dart';

void main() {
  group('wwmPairKey', () {
    test('same combo maps to same key regardless of order/case/spacing', () {
      expect(
        wwmPairKey(<String>['Snowparting Blade', 'Phalanxbane Blade']),
        wwmPairKey(<String>[' phalanxbane  blade ', 'SNOWPARTING BLADE']),
      );
    });

    test('different combos map to different keys', () {
      expect(
        wwmPairKey(<String>['Snowparting Blade', 'Phalanxbane Blade']),
        isNot(wwmPairKey(<String>['Snowparting Blade', 'Thundercry Blade'])),
      );
    });

    test('empty input yields empty key', () {
      expect(wwmPairKey(<String>['', '  ']), '');
    });
  });

  group('wwmMartialPairFor', () {
    test('uses martial arts when present', () {
      expect(
        wwmMartialPairFor(martialArts: <String>[
          'Snowparting Blade',
          'Phalanxbane Blade',
        ]),
        <String>['Snowparting Blade', 'Phalanxbane Blade'],
      );
    });

    test('falls back to main/sub fields', () {
      expect(
        wwmMartialPairFor(
          martialArts: const <String>[],
          martialMain: 'Snowparting Blade',
          martialSub: 'Phalanxbane Blade',
        ),
        <String>['Snowparting Blade', 'Phalanxbane Blade'],
      );
    });
  });

  group('WwmPairOptions', () {
    test('unset breakthrough stays unset (site live level kept)', () {
      expect(WwmPairOptions.empty.breakthrough, isNull);
      expect(
        const WwmPairOptions(breakthrough: '21').breakthrough,
        '21',
      );
    });

    test('site apply payload carries breakthrough only when picked', () {
      expect(
        WwmPairOptions.empty.toSiteApplyJson(),
        isNot(containsPair('breakthrough', anything)),
      );
      expect(
        const WwmPairOptions(breakthrough: '21').toSiteApplyJson(),
        containsPair('breakthrough', '21'),
      );
      expect(
        const WwmPairOptions(food: 'Food').toSiteApplyJson(),
        containsPair('food', 'Food'),
      );
    });

    test('json roundtrip preserves selections', () {
      const WwmPairOptions opts = WwmPairOptions(
        breakthrough: '23',
        food: 'Food',
        enduranceFood: "Swallow's Agility",
        script: 'Waveborn Script',
        divinecraft: 'Fire-Water',
        arsenal: 'Stonesplit',
        bowRingSet: 'Precision',
        weaponSets: <String, int>{'Cleftpeak': 4, 'Rain Whisper': 2},
        armorSets: <String, int>{'Formbend': 4},
      );
      final WwmPairOptions back = WwmPairOptions.fromJson(opts.toJson());
      expect(back.breakthrough, '23');
      expect(back.food, 'Food');
      expect(back.enduranceFood, "Swallow's Agility");
      expect(back.script, 'Waveborn Script');
      expect(back.divinecraft, 'Fire-Water');
      expect(back.arsenal, 'Stonesplit');
      expect(back.bowRingSet, 'Precision');
      expect(back.weaponSets, <String, int>{'Cleftpeak': 4, 'Rain Whisper': 2});
      expect(back.armorSets, <String, int>{'Formbend': 4});
      expect(back.isEmpty, isFalse);
    });

    test('copyWith clear flags reset fields to site default', () {
      const WwmPairOptions opts =
          WwmPairOptions(food: 'Food', script: 'None');
      final WwmPairOptions cleared =
          opts.copyWith(clearFood: true, clearScript: true);
      expect(cleared.food, isNull);
      expect(cleared.script, isNull);
    });

    test('fromJson tolerates junk', () {
      expect(WwmPairOptions.fromJson(<String, dynamic>{}).isEmpty, isTrue);
      final WwmPairOptions o = WwmPairOptions.fromJson(<String, dynamic>{
        'food': '  ',
        'weaponSets': <String, dynamic>{'Cleftpeak': '4', 'Bad': 'x'},
      });
      expect(o.food, isNull);
      expect(o.weaponSets, <String, int>{'Cleftpeak': 4});
    });
  });

  group('site result setupOptions', () {
    test('parsed from readback map and serialized', () {
      final WwmSiteResult r = parseWwmSiteResult(
        <String, dynamic>{
          'dpsText': '10,000',
          'context': <dynamic>['Build A'],
          'setupOptions': <String, dynamic>{
            'breakthrough': '25',
            'food': 'Food',
            'script': 'None',
            'weaponSets': <String, dynamic>{'Cleftpeak': 4},
          },
        },
        calculatedAt: DateTime.utc(2026, 12, 19, 10),
      );
      expect(r.setupOptions['breakthrough'], '25');
      expect(r.setupOptions['food'], 'Food');
      expect(r.toJson()['setupOptions'], r.setupOptions);
    });

    test('absent setupOptions stays empty and out of json', () {
      final WwmSiteResult r = parseWwmSiteResult(
        <String, dynamic>{
          'dpsText': '10,000',
          'context': <dynamic>['Build A'],
        },
        calculatedAt: DateTime.utc(2026, 12, 19, 10),
      );
      expect(r.setupOptions, isEmpty);
      expect(r.toJson().containsKey('setupOptions'), isFalse);
    });
  });
}
