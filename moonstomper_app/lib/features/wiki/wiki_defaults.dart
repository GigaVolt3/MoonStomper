import '../../models/wiki_model.dart';

// Default wiki content shown when the backend has no pages or is offline.
//
// PRJ-87 slice 5: moved verbatim from wiki_screen.dart. Values unchanged.

final List<WikiPageModel> wikiDefaultStarterPages = <WikiPageModel>[
  const WikiPageModel(
    slug: 'combat-mastery-basics',
    title: 'Combat Mastery & Deflection Timing',
    category: 'Combat Guides',
    content: '''# Wuxia Combat Mastery & Deflection Timing

In **Where Winds Meet**, martial combat balances fluid offense with precise defensive parries and posture breaks.

### Key Principles:
1. **Deflection (Parry)**: Tapping your block at the precise instant of an incoming strike causes zero vitality loss and staggers the assailant.
2. **Qi & Posture Gauge**: Enemies boast internal Qi armor. Breaking their posture gauge triggers lethal execution strikes (*Fatality Arts*).
3. **Weapon Swapping**: Transition seamlessly between primary Sword and secondary Spear or Dual Blades mid-combo to cancel animations.

> *Tip: Golden flash visual cues indicate unblockable strikes that must be evaded using Qinggong rather than parried.*''',
    authorName: 'Grandmaster Wuxia',
    views: 1420,
    likes: 388,
    tags: <String>['combat', 'parry', 'stamina', 'wuxia'],
  ),
  const WikiPageModel(
    slug: 'qinggong-rooftop-traversal',
    title: 'Qinggong Rooftop & Water Traversal',
    category: 'Exploration',
    content: '''# Qinggong Rooftop & Water Traversal

Master the art of weightless movement across ancient Bianjing and rugged mountainous terrain.

### Navigation Techniques:
- **Water Skimming**: Sprint across water surfaces without sinking by maintaining forward momentum.
- **Wall Climbing & Ridge Vaulting**: Run vertically up palace walls and push off decorative eaves.
- **Aerial Gliding**: Deploy your wuxia parasol or sash to glide across grand chasms and gorges.

Combine Qinggong sprint with rope darts to ascend sheer cliff faces in seconds.''',
    authorName: 'Wind Walker',
    views: 980,
    likes: 215,
    tags: <String>['qinggong', 'movement', 'traversal'],
  ),
  const WikiPageModel(
    slug: 'five-dynasties-jianghu-sects',
    title: 'Five Dynasties Jianghu Sects',
    category: 'Lore & Sects',
    content: '''# The Great Jianghu Sects

During the turbulent Five Dynasties and Ten Kingdoms era, multiple martial clans vie for dominance and political influence.

### Prominent Sects:
- **Nine Mortal Ways**: Practitioners of versatile blade arts and clandestine espionage.
- **Silver Needle Pavilion**: Renowned for acupuncture darts, rapid poison brews, and combat healing.
- **Iron Mountain Clan**: Heavy broadsword masters utilizing indestructible internal iron body techniques.

Allegiance with specific factions unlocks unique martial art scripture scrolls and sect robes.''',
    authorName: 'Scholar Su',
    views: 750,
    likes: 192,
    tags: <String>['sects', 'lore', 'factions'],
  ),
];

const List<WikiCategoryModel> wikiDefaultCategories = <WikiCategoryModel>[
  WikiCategoryModel(id: 'combat', name: 'Combat Guides', pageCount: 1),
  WikiCategoryModel(id: 'exploration', name: 'Exploration', pageCount: 1),
  WikiCategoryModel(id: 'lore', name: 'Lore & Sects', pageCount: 1),
];
