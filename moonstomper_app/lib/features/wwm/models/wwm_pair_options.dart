// Per-martial-art-pair DPS setup options for the where-builds-meet
// calculator site. These choices (food, script, divinecraft, arsenal,
// bow/ring set, weapon/armor sets, breakthrough) cannot be read from the
// official game API, so the user picks them once per martial-art pair in
// app settings; every later fetch for that pair re-applies them.
//
// Option values are the display labels the calculator site shows on its
// buttons/selects (matched in-page by normalized label), catalogued from
// the site's game data. Options the site does not offer for a given pair
// are skipped by the calculator, which keeps the site default.

import '../../../core/utils/wwm_name_key.dart';

/// A single selectable option: [value] is the label used to find the
/// site control, [label] is what the settings UI shows.
class WwmSetupChoice {
  final String value;
  final String label;
  const WwmSetupChoice(this.value, [String? label]) : label = label ?? value;
}

/// Breakthrough levels offered by the site select. The site default is
/// 19, but the app default is the highest level (25), still selectable.
const String kWwmHighestBreakthrough = '25';
const List<String> kWwmBreakthroughs = <String>[
  '18', '19', '20', '21', '22', '23', '24', '25',
];

/// "Physical Attack" food row. The site button is labelled simply
/// "Food" (Simmering Fish Slices in the game data).
const List<WwmSetupChoice> kWwmFoodChoices = <WwmSetupChoice>[
  WwmSetupChoice('None'),
  WwmSetupChoice('Food', 'Simmering Fish Slices'),
];

/// "Endurance" food row.
const List<WwmSetupChoice> kWwmEnduranceFoodChoices = <WwmSetupChoice>[
  WwmSetupChoice('None'),
  WwmSetupChoice("Swallow's Agility"),
];

const List<WwmSetupChoice> kWwmScriptChoices = <WwmSetupChoice>[
  WwmSetupChoice('None'),
  WwmSetupChoice('Waveborn Script', 'Waveborn'),
  WwmSetupChoice('Clearfall Script', 'Clearfall'),
  WwmSetupChoice('Clarity Script', 'Clarity'),
  WwmSetupChoice('Honed-Blade Script', 'Honed-Blade'),
  WwmSetupChoice('Dusting Scroll', 'Dusting'),
  WwmSetupChoice('Voidsky Script', 'Voidsky'),
  WwmSetupChoice('Soullink Script', 'Soullink'),
  WwmSetupChoice('Purewrath Script', 'Purewrath'),
  WwmSetupChoice('Insight Script', 'Insight'),
  WwmSetupChoice('Revelry Script', 'Revelry'),
  WwmSetupChoice('Wraithstrike Script', 'Wraithstrike'),
  WwmSetupChoice('Voidrot Script', 'Voidrot'),
  WwmSetupChoice('Convergence Script', 'Convergence'),
  WwmSetupChoice('Opportunity Script', 'Opportunity'),
  WwmSetupChoice('Detachment Script', 'Detachment'),
];

const List<WwmSetupChoice> kWwmDivinecraftChoices = <WwmSetupChoice>[
  WwmSetupChoice('None'),
  WwmSetupChoice('Fire'),
  WwmSetupChoice('Fire-Water'),
  WwmSetupChoice('Fire-Poison'),
  WwmSetupChoice('Water-Fire'),
  WwmSetupChoice('Water-Poison'),
  WwmSetupChoice('Poison-Fire'),
  WwmSetupChoice('Poison-Water'),
];

const List<WwmSetupChoice> kWwmArsenalChoices = <WwmSetupChoice>[
  WwmSetupChoice('General'),
  WwmSetupChoice('Bellstrike'),
  WwmSetupChoice('Stonesplit'),
  WwmSetupChoice('Silkbind'),
  WwmSetupChoice('Bamboocut'),
];

const List<WwmSetupChoice> kWwmBowRingChoices = <WwmSetupChoice>[
  WwmSetupChoice('None'),
  WwmSetupChoice('Precision'),
  WwmSetupChoice('Critical'),
  WwmSetupChoice('Affinity'),
];

/// Weapon set names as displayed in the site rows (piece counts 0/2/4).
const List<String> kWwmWeaponSetNames = <String>[
  'Cleftpeak',
  'Rain Whisper',
  'Ivorybloom',
  'Hawkwing',
  'Etherwrath',
  'Jadeware',
  'Swift Gale',
  'Swaying Heights',
  'Swallowcall',
  'Mistwillow',
  'Starweave',
  'Tiltrim',
  'Cloudshear',
  'Frostgleam',
];

/// Armor set names as displayed in the site rows (piece counts 0/2/4).
const List<String> kWwmArmorSetNames = <String>[
  'Formbend',
  'Moonflare',
  'Calmwaters',
  'Eaglerise',
  'Ripple Step',
  'Flawless Guardian',
  'Beyond the Chill',
  'Whirlsnow',
  'Jadeclasp',
  'Ebonward',
  'Honorbound',
  'Brimflow',
  'Shadecrest',
];

/// Display pair for a build: its martial arts, falling back to the
/// main/sub martial fields. Order and spelling are kept as first seen.
List<String> wwmMartialPairFor({
  required List<String> martialArts,
  String martialMain = '',
  String martialSub = '',
}) {
  final List<String> out = <String>[];
  final Set<String> seen = <String>{};
  void add(String raw) {
    final String name = raw.trim();
    final String key = wwmNameKey(name);
    if (key.isNotEmpty && seen.add(key)) out.add(name);
  }

  martialArts.forEach(add);
  if (out.isEmpty) {
    add(martialMain);
    add(martialSub);
  }
  return out;
}

/// Stable storage key for a martial-art pair (combo). Order, case,
/// spacing and punctuation do not matter, so the same pair always maps
/// to the same saved options.
String wwmPairKey(Iterable<String> martialArts) {
  final Set<String> keys = <String>{};
  for (final String raw in martialArts) {
    final String key = wwmNameKey(raw);
    if (key.isNotEmpty) keys.add(key);
  }
  final List<String> sorted = keys.toList()..sort();
  return sorted.join('|');
}

/// User-chosen calculator setup for one martial-art pair. A null field
/// means "leave the site/imported default alone", except breakthrough,
/// whose effective value defaults to the highest level.
class WwmPairOptions {
  final String? breakthrough;
  final String? food;
  final String? enduranceFood;
  final String? script;
  final String? divinecraft;
  final String? arsenal;
  final String? bowRingSet;
  final Map<String, int> weaponSets;
  final Map<String, int> armorSets;

  const WwmPairOptions({
    this.breakthrough,
    this.food,
    this.enduranceFood,
    this.script,
    this.divinecraft,
    this.arsenal,
    this.bowRingSet,
    this.weaponSets = const <String, int>{},
    this.armorSets = const <String, int>{},
  });

  static const WwmPairOptions empty = WwmPairOptions();

  /// Breakthrough actually applied on the site: the user's pick, or the
  /// highest level when they never chose one for this pair.
  String get effectiveBreakthrough =>
      breakthrough ?? kWwmHighestBreakthrough;

  bool get isEmpty =>
      breakthrough == null &&
      food == null &&
      enduranceFood == null &&
      script == null &&
      divinecraft == null &&
      arsenal == null &&
      bowRingSet == null &&
      weaponSets.isEmpty &&
      armorSets.isEmpty;

  WwmPairOptions copyWith({
    String? breakthrough,
    String? food,
    String? enduranceFood,
    String? script,
    String? divinecraft,
    String? arsenal,
    String? bowRingSet,
    Map<String, int>? weaponSets,
    Map<String, int>? armorSets,
    bool clearBreakthrough = false,
    bool clearFood = false,
    bool clearEnduranceFood = false,
    bool clearScript = false,
    bool clearDivinecraft = false,
    bool clearArsenal = false,
    bool clearBowRingSet = false,
  }) =>
      WwmPairOptions(
        breakthrough:
            clearBreakthrough ? null : (breakthrough ?? this.breakthrough),
        food: clearFood ? null : (food ?? this.food),
        enduranceFood:
            clearEnduranceFood ? null : (enduranceFood ?? this.enduranceFood),
        script: clearScript ? null : (script ?? this.script),
        divinecraft:
            clearDivinecraft ? null : (divinecraft ?? this.divinecraft),
        arsenal: clearArsenal ? null : (arsenal ?? this.arsenal),
        bowRingSet:
            clearBowRingSet ? null : (bowRingSet ?? this.bowRingSet),
        weaponSets: weaponSets ?? this.weaponSets,
        armorSets: armorSets ?? this.armorSets,
      );

  Map<String, dynamic> toJson() => <String, dynamic>{
        if (breakthrough != null) 'breakthrough': breakthrough,
        if (food != null) 'food': food,
        if (enduranceFood != null) 'enduranceFood': enduranceFood,
        if (script != null) 'script': script,
        if (divinecraft != null) 'divinecraft': divinecraft,
        if (arsenal != null) 'arsenal': arsenal,
        if (bowRingSet != null) 'bowRingSet': bowRingSet,
        if (weaponSets.isNotEmpty) 'weaponSets': weaponSets,
        if (armorSets.isNotEmpty) 'armorSets': armorSets,
      };

  /// Payload handed to the calculator page. Breakthrough is always the
  /// effective value so a fresh pair still defaults to the highest level.
  Map<String, dynamic> toSiteApplyJson() => <String, dynamic>{
        'breakthrough': effectiveBreakthrough,
        if (food != null) 'food': food,
        if (enduranceFood != null) 'enduranceFood': enduranceFood,
        if (script != null) 'script': script,
        if (divinecraft != null) 'divinecraft': divinecraft,
        if (arsenal != null) 'arsenal': arsenal,
        if (bowRingSet != null) 'bowRingSet': bowRingSet,
        if (weaponSets.isNotEmpty) 'weaponSets': weaponSets,
        if (armorSets.isNotEmpty) 'armorSets': armorSets,
      };

  factory WwmPairOptions.fromJson(Map<String, dynamic> json) {
    String? str(dynamic v) {
      if (v == null) return null;
      final String s = v.toString().trim();
      return s.isEmpty ? null : s;
    }

    Map<String, int> counts(dynamic v) {
      final Map<String, int> out = <String, int>{};
      if (v is Map) {
        v.forEach((dynamic k, dynamic val) {
          final String name = '$k'.trim();
          final int? n = val is num ? val.toInt() : int.tryParse('$val');
          if (name.isNotEmpty && n != null) out[name] = n;
        });
      }
      return out;
    }

    return WwmPairOptions(
      breakthrough: str(json['breakthrough']),
      food: str(json['food']),
      enduranceFood: str(json['enduranceFood']),
      script: str(json['script']),
      divinecraft: str(json['divinecraft']),
      arsenal: str(json['arsenal']),
      bowRingSet: str(json['bowRingSet']),
      weaponSets: counts(json['weaponSets']),
      armorSets: counts(json['armorSets']),
    );
  }
}
