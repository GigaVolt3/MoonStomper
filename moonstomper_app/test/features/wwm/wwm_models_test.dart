import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/wwm/models/wwm_models.dart';

void main() {
  group('WwmBuildsResponse parsing', () {
    final Map<String, dynamic> json = <String, dynamic>{
      'ok': true,
      'unknownTopLevel': <String, dynamic>{'ignored': true},
      'link': <String, dynamic>{
        'roleId': 123456,
        'roleName': 'Wanderer',
        'level': '69',
        'school': <String, dynamic>{
          'id': 6,
          'name': 'Wudang',
          'iconUrl': null,
          'extraSchoolField': 'x',
        },
        'avatarUrl': null,
        'playTimeHours': '12.5',
        'daysInJianghu': '45',
        'martialMastery': 1234.0,
        'eleganceScore': '88',
        'lastFetchAt': '2026-12-19T10:00:00.000Z',
        'lastFetchStatus': 'ok',
        'unexpected': 1,
      },
      'meta': <String, dynamic>{
        'bundleFetchedAt': 1766140000,
        'buildCount': '61',
        'engineVersion': 2,
        'extra': true,
      },
      'builds': <dynamic>[
        <String, dynamic>{
          'id': 1001,
          'rank': '1',
          'label': null,
          'isCurrent': true,
          'pinned': 0,
          'isNew': 'false',
          'firstSeen': '2026-12-19T09:00:00.000Z',
          'lastSeen': 1766140000000,
          'timesSeen': '3',
          'dps': '48200.5',
          'matchedBuild': <String, dynamic>{
            'id': 55,
            'name': 'Stonesplit Might',
            'pathId': 'path-1',
            'url': 'https://example.com/build/55',
            'unknown': 'ignored',
          },
          'martialMain': <String, dynamic>{
            'id': 20204,
            'name': null,
            'iconUrl': 'https://example.com/icon.png',
            'extra': 1,
          },
          'martialSub': null,
          'innerWays': <dynamic>[
            <String, dynamic>{
              'id': 751,
              'name': 'Cloud Flow',
              'iconUrl': 'https://example.com/iw.png',
              'tier': 'T5',
            },
            null,
            'junk',
          ],
          'gearRarities': <dynamic>[
            <String, dynamic>{'slot': '1', 'star': 5},
            <String, dynamic>{'slot': 2, 'star': '4'},
          ],
          'somethingUnknown': <String, dynamic>{'a': 1},
        },
        <String, dynamic>{
          'id': '1002',
          'rank': 2,
          'label': 'Custom',
          'dps': null,
          'gearRarities': null,
          'innerWays': null,
        },
        <String, dynamic>{
          'rank': 3,
        },
      ],
    };

    final WwmBuildsResponse response = WwmBuildsResponse.fromJson(json);

    test('parses link with tolerant ids, numbers, dates', () {
      final WwmLink? link = response.link;
      expect(link, isNotNull);
      expect(link!.roleId, '123456');
      expect(link.roleName, 'Wanderer');
      expect(link.level, 69);
      expect(link.school.id, '6');
      expect(link.school.name, 'Wudang');
      expect(link.school.iconUrl, '');
      expect(link.avatarUrl, '');
      expect(link.playTimeHours, 12.5);
      expect(link.daysInJianghu, 45);
      expect(link.martialMastery, 1234);
      expect(link.eleganceScore, 88);
      expect(link.lastFetchAt, DateTime.utc(2026, 12, 19, 10));
      expect(link.lastFetchStatus, 'ok');
    });

    test('parses meta and tolerates extra fields', () {
      expect(response.meta.bundleFetchedAt!.toUtc(),
          DateTime.fromMillisecondsSinceEpoch(1766140000 * 1000, isUtc: true));
      expect(response.meta.buildCount, 61);
      expect(response.meta.engineVersion, '2');
    });

    test('parses build cards with nulls, string ids and unknown fields', () {
      expect(response.builds.length, 3);
      final WwmBuildCard first = response.builds[0];
      expect(first.id, '1001');
      expect(first.rank, 1);
      expect(first.label, '');
      expect(first.isCurrent, isTrue);
      expect(first.pinned, isFalse);
      expect(first.isNew, isFalse);
      expect(first.firstSeen, DateTime.utc(2026, 12, 19, 9));
      expect(first.lastSeen!.toUtc(),
          DateTime.fromMillisecondsSinceEpoch(1766140000000, isUtc: true));
      expect(first.timesSeen, 3);
      expect(first.dps, 48200.5);
      expect(first.matchedBuild?.id, '55');
      expect(first.matchedBuild?.name, 'Stonesplit Might');
      expect(first.matchedBuild?.pathId, 'path-1');
      expect(first.matchedBuild?.url, 'https://example.com/build/55');
      expect(first.martialMain.id, '20204');
      expect(first.martialMain.name, '');
      expect(first.martialMain.iconUrl, 'https://example.com/icon.png');
      expect(first.martialSub.id, '');
      expect(first.innerWays.length, 1);
      expect(first.innerWays.first.id, '751');
      expect(first.gearRarities.length, 2);
      expect(first.gearRarities[0].slot, 1);
      expect(first.gearRarities[0].star, 5);
      expect(first.gearRarities[1].slot, 2);
      expect(first.gearRarities[1].star, 4);
      expect(first.innerWays.first.tier, 'T5');
    });

    test('parses site-result fields flat and nested', () {
      final WwmBuildCard card = WwmBuildCard.fromJson(<String, dynamic>{
        'id': '9',
        'name': 'Volt-Z Import',
        'dps': 51863.59,
        'graduationRate': 53.16,
        'buildName': 'Volt-Z Import',
        'rotationName': 'Dummy 1 Min',
        'path': 'Bolt',
        'martialArts': <dynamic>['Trialedge Spear', 'Peakwane Spear'],
        'innerWays': <dynamic>[
          <String, dynamic>{'name': 'Cloud Flow', 'tier': 'T5'},
        ],
        'notices': <dynamic>['Left Weapon skipped unsupported affix ID 290808.'],
        'siteVersion': 'app-abc123.js',
        'recipeVersion': '1',
        'calculatedAt': '2026-12-19T10:00:00.000Z',
      });
      expect(card.name, 'Volt-Z Import');
      expect(card.displayName, 'Volt-Z Import');
      expect(card.graduationRate, 53.16);
      expect(card.rotationName, 'Dummy 1 Min');
      expect(card.path, 'Bolt');
      expect(card.matchedBuild?.name, 'Volt-Z Import');
      expect(card.matchedBuild?.path, 'Bolt');
      expect(card.matchedBuild?.rotation, 'Dummy 1 Min');
      expect(card.martialArts, <String>['Trialedge Spear', 'Peakwane Spear']);
      expect(card.innerWaysDetailed.single.tier, 'T5');
      expect(card.notices.single, contains('skipped'));
      expect(card.siteVersion, 'app-abc123.js');
      expect(card.recipeVersion, '1');
      expect(card.calculatedAt, DateTime.utc(2026, 12, 19, 10));

      final WwmBuildCard nested = WwmBuildCard.fromJson(<String, dynamic>{
        'id': '10',
        'dps': 100,
        'result': <String, dynamic>{
          'graduationRate': 53.16,
          'buildName': 'Volt-Z Import',
          'rotationName': 'Dummy 1 Min',
          'path': 'Bolt',
          'martialArts': <dynamic>['Trialedge Spear'],
          'innerWays': <dynamic>[
            <String, dynamic>{'name': 'IW', 'tier': null},
          ],
          'notices': <dynamic>['n1'],
          'stats': <dynamic>[
            <String, dynamic>{'label': 'Min Attack', 'value': 'Eff. 123'},
          ],
          'breakdown': <dynamic>[
            <String, dynamic>{'label': 'Skill A', 'damage': 1000, 'dps': 100, 'share': 12.5},
          ],
          'siteVersion': 'app-x.js',
          'recipeVersion': '2',
          'calculatedAt': '2026-12-19T10:00:00.000Z',
        },
      });
      expect(nested.buildName, 'Volt-Z Import');
      expect(nested.statEntries.single.label, 'Min Attack');
      expect(nested.statEntries.single.value, 'Eff. 123');
      expect(nested.breakdownRows.single.label, 'Skill A');
      expect(nested.breakdownRows.single.dps, 100);
      expect(nested.breakdownRows.single.share, 12.5);
    });

    test('parses sparse build card with null dps and missing lists', () {
      final WwmBuildCard second = response.builds[1];
      expect(second.id, '1002');
      expect(second.rank, 2);
      expect(second.label, 'Custom');
      expect(second.dps, isNull);
      expect(second.innerWays, isEmpty);
      expect(second.gearRarities, isEmpty);
      expect(second.matchedBuild, isNull);
      expect(second.isCurrent, isFalse);

      final WwmBuildCard third = response.builds[2];
      expect(third.id, '');
      expect(third.rank, 3);
      expect(third.dps, isNull);
    });

    test('tolerates missing link, meta and builds', () {
      final WwmBuildsResponse empty =
          WwmBuildsResponse.fromJson(<String, dynamic>{'ok': true});
      expect(empty.link, isNull);
      expect(empty.meta.buildCount, 0);
      expect(empty.builds, isEmpty);
    });
  });

  group('WwmBuildDetail parsing', () {
    final Map<String, dynamic> detailJson = <String, dynamic>{
      'ok': true,
      'build': <String, dynamic>{
        'id': 1001,
        'rank': '1',
        'label': 'My Build',
        'isCurrent': true,
        'pinned': true,
        'isNew': false,
        'firstSeen': '2026-12-19T09:00:00.000Z',
        'lastSeen': '2026-12-19T10:00:00.000Z',
        'timesSeen': 5,
        'dps': 48200.5,
        'matchedBuild': <String, dynamic>{
          'id': 55,
          'name': 'Stonesplit Might',
          'pathId': 'path-1',
          'url': 'https://example.com/build/55',
        },
        'martialMain': <String, dynamic>{
          'id': 20204,
          'name': 'Stonesplit',
          'iconUrl': 'https://example.com/main.png',
        },
        'martialSub': <String, dynamic>{
          'id': '20205',
          'name': 'Sub Art',
          'iconUrl': '',
        },
        'innerWays': <dynamic>[
          <String, dynamic>{'id': 751, 'name': 'Inner Way', 'iconUrl': 'u'},
        ],
        'gearRarities': <dynamic>[
          <String, dynamic>{'slot': 1, 'star': 5},
        ],
        'breakdown': <String, dynamic>{
          'critRate': 0.45,
          'affinityRate': '0.2',
          'abrasionRate': null,
          'normalRate': 0.35,
          'penetrationMult': 1.12,
          'dmgBonus': '0.3',
          'avgHit': 12500.25,
          'rotationSeconds': 12,
          'extra': 'ignored',
        },
        'stats': <String, dynamic>{
          'MIN_W_ATK': 175,
          'HP_MAX': '1000.5',
          'BAD': null,
          'NESTED': <String, dynamic>{},
        },
        'gear': <dynamic>[
          <String, dynamic>{
            'slot': '2',
            'slotName': 'Chest',
            'itemId': 1101773,
            'star': '4',
            'iconUrl': null,
            'durability': '79',
            'baseAttrs': <dynamic>[
              <String, dynamic>{
                'key': 'MIN_W_ATK',
                'label': 'Min Attack',
                'value': 75,
                'known': true,
              },
              <String, dynamic>{
                'key': 'UNKNOWN',
                'label': '',
                'value': '12.5',
                'known': false,
              },
            ],
            'affixes': <dynamic>[
              <String, dynamic>{
                'affixId': 10193002,
                'key': 'atk',
                'label': 'Attack',
                'value': '55.7',
                'rollQuality': 0.97,
                'tier': '3',
                'known': true,
              },
              <String, dynamic>{
                'affixId': '999',
                'key': 'mystery',
                'label': 'Unrecognized stat',
                'value': null,
                'rollQuality': null,
                'tier': null,
                'known': false,
              },
            ],
            'unknownGearField': 42,
          },
        ],
        'notes': <dynamic>['Note one', null, 5],
        'extraDetailField': true,
      },
    };

    final WwmBuildDetail detail = WwmBuildDetail.fromJson(
      Map<String, dynamic>.from(detailJson['build'] as Map),
    );

    test('inherits card fields', () {
      expect(detail.id, '1001');
      expect(detail.rank, 1);
      expect(detail.label, 'My Build');
      expect(detail.pinned, isTrue);
      expect(detail.timesSeen, 5);
      expect(detail.dps, 48200.5);
      expect(detail.matchedBuild?.name, 'Stonesplit Might');
      expect(detail.martialSub.id, '20205');
      expect(detail.card.id, detail.id);
      expect(detail.card.dps, detail.dps);
    });

    test('parses breakdown', () {
      final WwmBreakdown? b = detail.breakdown;
      expect(b, isNotNull);
      expect(b!.critRate, 0.45);
      expect(b.affinityRate, 0.2);
      expect(b.abrasionRate, 0);
      expect(b.normalRate, 0.35);
      expect(b.penetrationMult, 1.12);
      expect(b.dmgBonus, 0.3);
      expect(b.avgHit, 12500.25);
      expect(b.rotationSeconds, 12);
    });

    test('parses stats, skipping non-numeric values', () {
      expect(detail.stats['MIN_W_ATK'], 175);
      expect(detail.stats['HP_MAX'], 1000.5);
      expect(detail.stats.containsKey('BAD'), isFalse);
      expect(detail.stats.containsKey('NESTED'), isFalse);
    });

    test('parses gear pieces with base attrs and affixes', () {
      expect(detail.gear.length, 1);
      final WwmGearPiece gear = detail.gear.first;
      expect(gear.slot, 2);
      expect(gear.slotName, 'Chest');
      expect(gear.itemId, '1101773');
      expect(gear.star, 4);
      expect(gear.iconUrl, '');
      expect(gear.durability, 79);
      expect(gear.baseAttrs.length, 2);
      expect(gear.baseAttrs[0].key, 'MIN_W_ATK');
      expect(gear.baseAttrs[0].label, 'Min Attack');
      expect(gear.baseAttrs[0].value, 75);
      expect(gear.baseAttrs[0].known, isTrue);
      expect(gear.baseAttrs[1].value, 12.5);
      expect(gear.baseAttrs[1].known, isFalse);
      expect(gear.affixes.length, 2);
      expect(gear.affixes[0].affixId, '10193002');
      expect(gear.affixes[0].key, 'atk');
      expect(gear.affixes[0].label, 'Attack');
      expect(gear.affixes[0].value, 55.7);
      expect(gear.affixes[0].rollQuality, 0.97);
      expect(gear.affixes[0].tier, 3);
      expect(gear.affixes[0].known, isTrue);
      expect(gear.affixes[1].affixId, '999');
      expect(gear.affixes[1].value, 0);
      expect(gear.affixes[1].rollQuality, 0);
      expect(gear.affixes[1].tier, 0);
      expect(gear.affixes[1].known, isFalse);
    });

    test('parses notes', () {
      expect(detail.notes, <String>['Note one', '5']);
    });

    test('tolerates missing detail sections', () {
      final WwmBuildDetail sparse =
          WwmBuildDetail.fromJson(<String, dynamic>{'id': 7});
      expect(sparse.id, '7');
      expect(sparse.breakdown, isNull);
      expect(sparse.stats, isEmpty);
      expect(sparse.gear, isEmpty);
      expect(sparse.notes, isEmpty);
    });
  });

  group('Optional future-proof fields', () {
    test('parses recalculatedAt and gearScore when present', () {
      final WwmMeta meta = WwmMeta.fromJson(<String, dynamic>{
        'recalculatedAt': '2026-12-19T10:00:00.000Z',
      });
      expect(meta.recalculatedAt, DateTime.utc(2026, 12, 19, 10));

      final WwmBuildCard card = WwmBuildCard.fromJson(<String, dynamic>{
        'id': '1',
        'gearScore': 1234.5,
      });
      expect(card.gearScore, 1234.5);

      final WwmBuildCard cardSnake = WwmBuildCard.fromJson(<String, dynamic>{
        'id': '2',
        'gear_score': '987',
      });
      expect(cardSnake.gearScore, 987);

      final WwmBuildDetail detail = WwmBuildDetail.fromJson(<String, dynamic>{
        'id': '3',
        'gearScore': 500,
      });
      expect(detail.gearScore, 500);
      expect(detail.card.gearScore, 500);
    });

    test('absent optional fields default to null', () {
      final WwmMeta meta = WwmMeta.fromJson(<String, dynamic>{});
      expect(meta.recalculatedAt, isNull);
      final WwmBuildCard card = WwmBuildCard.fromJson(<String, dynamic>{
        'id': '1',
      });
      expect(card.gearScore, isNull);
    });

    test('wrong types for optional fields are tolerated as null', () {
      final WwmMeta meta = WwmMeta.fromJson(<String, dynamic>{
        'recalculatedAt': 'not-a-date',
      });
      expect(meta.recalculatedAt, isNull);

      final WwmMeta meta2 = WwmMeta.fromJson(<String, dynamic>{
        'recalculatedAt': <dynamic>[1, 2],
      });
      expect(meta2.recalculatedAt, isNull);

      final WwmBuildCard card = WwmBuildCard.fromJson(<String, dynamic>{
        'gearScore': <String, dynamic>{'bad': true},
      });
      expect(card.gearScore, isNull);
      final WwmBuildCard card2 = WwmBuildCard.fromJson(<String, dynamic>{
        'gearScore': 'abc',
      });
      expect(card2.gearScore, isNull);
      final WwmBuildCard card3 = WwmBuildCard.fromJson(<String, dynamic>{
        'gearScore': <dynamic>[1],
      });
      expect(card3.gearScore, isNull);
    });
  });

  group('WwmSnapshotResult parsing', () {
    test('parses build, isNewBuild and rank tolerantly', () {
      final WwmSnapshotResult result =
          WwmSnapshotResult.fromJson(<String, dynamic>{
        'ok': true,
        'isNewBuild': 'true',
        'rank': '3',
        'build': <String, dynamic>{
          'id': 1001,
          'rank': 3,
          'dps': '48200.5',
          'extra': 1,
        },
      });
      expect(result.isNewBuild, isTrue);
      expect(result.rank, 3);
      expect(result.build.id, '1001');
      expect(result.build.dps, 48200.5);
    });

    test('parses new isNew/builds shape', () {
      final WwmSnapshotResult result = WwmSnapshotResult.fromJson(<String, dynamic>{
        'ok': true,
        'isNew': true,
        'rank': 2,
        'build': <String, dynamic>{'id': 'b1', 'rank': 2, 'dps': 200},
        'builds': <dynamic>[
          <String, dynamic>{'id': 'b1', 'dps': 200},
          <String, dynamic>{'id': 'b2', 'dps': 100},
        ],
      });
      expect(result.isNew, isTrue);
      expect(result.isNewBuild, isTrue);
      expect(result.builds.length, 2);
    });

    test('tolerates missing build', () {
      final WwmSnapshotResult result =
          WwmSnapshotResult.fromJson(<String, dynamic>{'ok': true});
      expect(result.isNewBuild, isFalse);
      expect(result.rank, 0);
      expect(result.build.id, '');
    });
  });
}
