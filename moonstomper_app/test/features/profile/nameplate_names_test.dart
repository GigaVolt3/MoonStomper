import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/profile/edit_nameplate_validation.dart';
import 'package:moonstomper_app/core/utils/wwm_name_key.dart';

void main() {
  group('nameplate name matching', () {
    test('ignores case, spacing, punctuation and tiers', () {
      expect(nameplateNameKey('Mountain\u2019s Might'),
          nameplateNameKey("mountains might"));
      expect(nameplateNameKey('Evasive Charge T3'),
          nameplateNameKey('evasive charge'));
      expect(nameplateNameKey('Skygrasp Rope-Dart'),
          nameplateNameKey('skygrasp rope dart'));
    });

    test('maps old sect spellings to the listed official name', () {
      const List<String> sects = <String>['Sectless', 'Silver Needle'];
      expect(
          nameplateMatchOption(sects, 'Silver Needle Sect',
              aliases: nameplateSectAliases),
          'Silver Needle');
      expect(
          nameplateMatchOption(sects, 'Sectless Wanderer',
              aliases: nameplateSectAliases),
          'Sectless');
      expect(nameplateMatchOption(sects, 'Wudang'), isNull);
    });

    test('keeps an unlisted saved value selectable', () {
      expect(nameplateOptionsWith(<String>['None', 'A'], 'Homebrew'),
          <String>['None', 'A', 'Homebrew']);
      expect(nameplateOptionsWith(<String>['None', 'A'], 'A'),
          <String>['None', 'A']);
    });
  });

  test('wwmNameKey matches the server nameKey rules', () {
    expect(wwmNameKey('Trialedge  Spear'), wwmNameKey('trialedge-spear'));
    expect(wwmNameKey('Light & Shadow Alike T2'),
        wwmNameKey('light and shadow alike'));
    expect(wwmNameKey('\uFF34rialedge Spear'), wwmNameKey('Trialedge Spear'));
  });

  test('options keep the saved value exactly once', () {
    expect(nameplateOptionsWith(<String>['None', 'Silver Needle'], 'silver needle'),
        <String>['None', 'silver needle']);
    expect(parseNameplateMetadataList(<dynamic>['none', 'A', 'a ', 'B']),
        <String>['None', 'A', 'B']);
  });
}
