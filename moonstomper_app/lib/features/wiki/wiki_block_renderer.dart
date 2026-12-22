import '../../core/utils/formatters.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../core/api/api_client.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/wiki_block_model.dart';
import '../../widgets/app_badge.dart';
import '../../core/theme/app_typography.dart';

// W4: canonical types this renderer paints. The editor palette is checked
// against this set (test/wiki_block_parity_test.dart) so a block can never be
// added to the palette without a render path. Aliases are accepted inputs
// and listed separately.
const Set<String> kWikiRendererBlockTypes = <String>{
  'heading',
  'text',
  'callout',
  'warning',
  'quote',
  'code_block',
  'checklist',
  'list',
  'pros_cons',
  'table',
  'stat_card',
  'skill_card',
  'build_card',
  'gear_card',
  'image',
  'divider',
  'accordion',
  'spoiler',
  'patch_note',
  'timeline',
  'button',
  'tabs',
  'video',
};

const Set<String> kWikiRendererBlockAliases = <String>{
  'paragraph',
  'bullet_list',
};



class WikiBlockRenderer extends StatefulWidget {
  final List<WikiBlockModel> blocks;
  final void Function(String blockId, int itemIndex, bool checked)? onChecklistToggle;

  const WikiBlockRenderer({
    super.key,
    required this.blocks,
    this.onChecklistToggle,
  });

  @override
  State<WikiBlockRenderer> createState() => _WikiBlockRendererState();
}

class _WikiBlockRendererState extends State<WikiBlockRenderer> {
  bool get _isDark => Theme.of(context).brightness == Brightness.dark;

  Color get _textPrimary =>
      _isDark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
  Color get _textSecondary =>
      _isDark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;
  Color get _textMuted =>
      _isDark ? AppColors.textMutedDark : AppColors.textMutedLight;
  Color get _accent => _isDark ? AppColors.goldLight : AppColors.goldOnLight;
  Color get _goldAccent => _isDark ? AppColors.gold : AppColors.goldOnLight;
  Color get _surface =>
      _isDark ? AppColors.darkSurface : AppColors.lightSurface;
  Color get _card => _isDark ? AppColors.darkCard : AppColors.lightCard;
  Color get _cardHover =>
      _isDark ? AppColors.darkCardHover : AppColors.lightCardHover;
  Color get _border => _isDark ? AppColors.darkBorder : AppColors.lightBorder;
  Color get _borderLight =>
      _isDark ? AppColors.darkBorderLight : AppColors.lightBorderLight;
  Color get _codeBg =>
      _isDark ? AppColors.wikiCodeBg : AppColors.wikiLightCodeBg;
  Color get _blockBar =>
      _isDark ? AppColors.wikiBlockBar : AppColors.wikiLightBlockBar;
  Color get _slotBg =>
      _isDark ? AppColors.slotInk : AppColors.wikiLightSlotBg;
  Color get _calloutInfoBg => _isDark
      ? AppColors.wikiCalloutInfoBg
      : AppColors.wikiLightCalloutInfoBg;
  Color get _calloutWarnBg => _isDark
      ? AppColors.wikiCalloutWarnBg
      : AppColors.wikiLightCalloutWarnBg;
  Color get _calloutTipBg => _isDark
      ? AppColors.wikiCalloutTipBg
      : AppColors.wikiLightCalloutTipBg;
  Color get _calloutOkBg => _isDark
      ? AppColors.wikiCalloutOkBg
      : AppColors.wikiLightCalloutOkBg;
  Color get _removedBg =>
      _isDark ? AppColors.wikiRemovedBg : AppColors.wikiLightRemovedBg;
  Color get _jade => _isDark ? AppColors.jade : AppColors.successOnLight;
  Color get _crimson => _isDark ? AppColors.crimson : AppColors.dangerOnLight;
  Color get _azure => _isDark ? AppColors.azure : AppColors.infoOnLight;
  Color get _cyan => _isDark ? AppColors.cyan : AppColors.focusOnLight;

  final Map<String, bool> _accordionExpanded = <String, bool>{};
  final Map<String, Set<int>> _checklistChecked = <String, Set<int>>{};
  final Map<String, int> _tabSelection = <String, int>{};

  @override
  Widget build(BuildContext context) {
    if (widget.blocks.isEmpty) {
      return const SizedBox.shrink();
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: widget.blocks.map((WikiBlockModel block) => _renderBlock(context, block)).toList(),
    );
  }

  Widget _renderBlock(BuildContext context, WikiBlockModel block) {
    final Map<String, dynamic> data = block.data;

    switch (block.type) {
      case 'heading':
        return _buildHeading(data);
      case 'text':
      case 'paragraph':
        return _buildText(data);
      case 'callout':
        return _buildCallout(data, isWarning: false);
      case 'warning':
        return _buildCallout(data, isWarning: true);
      case 'quote':
        return _buildQuote(data);
      case 'code_block':
        return _buildCodeBlock(context, data);
      case 'checklist':
        return _buildChecklist(block.id, data);
      case 'list':
      case 'bullet_list':
        return _buildBulletList(data);
      case 'pros_cons':
        return _buildProsCons(data);
      case 'table':
        return _buildTable(data);
      case 'stat_card':
        return _buildStatCard(data);
      case 'skill_card':
        return _buildSkillCard(data);
      case 'build_card':
        return _buildBuildCard(data);
      case 'gear_card':
        return _buildGearCard(data);
      case 'image':
        return _buildImage(data);
      case 'divider':
        return _buildDivider(data);
      case 'accordion':
        return _buildAccordion(block.id, data);
      case 'spoiler':
        return _buildSpoiler(block.id, data);
      case 'patch_note':
      case 'timeline':
        return _buildPatchNote(data);
      case 'button':
        return _buildButton(context, data);
      case 'tabs':
        return _buildTabs(block.id, data);
      case 'video':
        return _buildVideo(context, data);
      default:

        final String fallbackText = data['content']?.toString() ?? data['text']?.toString() ?? '';
        if (fallbackText.isNotEmpty) {
          return _buildText(<String, dynamic>{'content': fallbackText});
        }
        return SizedBox.shrink();
    }
  }



  Widget _buildHeading(Map<String, dynamic> data) {
    final int level = (data['level'] as num?)?.toInt() ?? 2;
    final String text = data['text']?.toString() ?? '';

    double fontSize = 20;
    FontWeight weight = FontWeight.bold;
    Color textColor = _textPrimary;
    Widget? accent;

    if (level == 1) {
      fontSize = 26;
      textColor = _textPrimary;
      accent = Container(width: 4, height: 28, color: _goldAccent, margin: EdgeInsets.only(right: 10));
    } else if (level == 2) {
      fontSize = 21;
      textColor = _accent;
      accent = Container(width: 3.5, height: 22, color: _accent, margin: EdgeInsets.only(right: 8));
    } else if (level == 3) {
      fontSize = 17;
      textColor = _textPrimary;
    } else {
      fontSize = 15;
      textColor = _textSecondary;
      weight = FontWeight.w600;
    }

    return Padding(
      padding: EdgeInsets.only(top: level == 1 ? 24 : 18, bottom: 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          if (accent != null) accent,
          Expanded(
            child: Text(
              text,
              style: TextStyle(
                fontSize: fontSize,
                fontWeight: weight,
                color: textColor,
                letterSpacing: level <= 2 ? -0.3 : 0,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildText(Map<String, dynamic> data) {
    final String content = data['content']?.toString() ?? data['text']?.toString() ?? '';
    final String size = data['textSize']?.toString() ?? 'normal';

    double fontSize = 14.5;
    if (size == 'large') fontSize = 16.5;
    if (size == 'small') fontSize = 12.5;

    return Padding(
      padding: AppSpacing.v6,
      child: SelectableText(
        content,
        style: TextStyle(
          fontSize: fontSize,
          height: 1.6,
          color: _textPrimary,
        ),
      ),
    );
  }

  Widget _buildCallout(Map<String, dynamic> data, {required bool isWarning}) {
    final String title = data['title']?.toString() ?? (isWarning ? 'Warning' : 'Pro Tip');
    final String content = data['content']?.toString() ?? data['text']?.toString() ?? '';
    final String variant = data['variant']?.toString() ?? (isWarning ? 'warning' : 'info');

    Color borderColor = _azure;
    Color bgColor = _calloutInfoBg;
    IconData icon = Icons.info_outline;

    if (variant == 'warning' || isWarning) {
      borderColor = _crimson;
      bgColor = _calloutWarnBg;
      icon = Icons.warning_amber_rounded;
    } else if (variant == 'tip') {
      borderColor = _goldAccent;
      bgColor = _calloutTipBg;
      icon = Icons.lightbulb_outline;
    } else if (variant == 'success') {
      borderColor = _jade;
      bgColor = _calloutOkBg;
      icon = Icons.check_circle_outline;
    }

    return Container(
      margin: AppSpacing.v10,
      decoration: BoxDecoration(
        color: bgColor,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: borderColor.withValues(alpha: 0.6), width: 1.5),
      ),
      padding: AppSpacing.h16v12,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: borderColor, size: 20),
          SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (title.isNotEmpty)
                  Padding(
                    padding: AppSpacing.bottom4,
                    child: Text(
                      title,
                      style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14, color: borderColor),
                    ),
                  ),
                SelectableText(
                  content,
                  style: TextStyle(fontSize: 14, height: 1.5, color: _textPrimary),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildQuote(Map<String, dynamic> data) {
    final String text = data['text']?.toString() ?? '';
    final String attribution = data['attribution']?.toString() ?? '';

    return Container(
      margin: AppSpacing.v12,
      padding: AppSpacing.h16v12,
      decoration: BoxDecoration(
        color: _card.withValues(alpha: 0.6),
        border: Border(left: BorderSide(color: _goldAccent, width: 3.5)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SelectableText(
            '“$text”',
            style: TextStyle(
              fontSize: 14,
              fontStyle: FontStyle.italic,
              height: 1.5,
              color: _textPrimary,
            ),
          ),
          if (attribution.isNotEmpty) ...[
            SizedBox(height: 6),
            Align(
              alignment: Alignment.centerRight,
              child: Text(
                '— $attribution',
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  color: _accent,
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildCodeBlock(BuildContext context, Map<String, dynamic> data) {
    final String code = data['code']?.toString() ?? '';
    final String language = data['language']?.toString() ?? 'markdown';
    final String filename = data['filename']?.toString() ?? '';

    return Container(
      margin: AppSpacing.v12,
      decoration: BoxDecoration(
        color: _codeBg,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: _border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            padding: AppSpacing.h12v8,
            decoration: BoxDecoration(
              color: _blockBar,
              border: Border(bottom: BorderSide(color: _border)),
            ),
            child: Row(
              children: [
                Icon(Icons.code, size: 14, color: _textSecondary),
                SizedBox(width: 6),
                Text(
                  filename.isNotEmpty ? filename : Formatters.sentence(language),
                  style: TextStyle(
                    fontSize: 12,
                    fontFamily: 'Courier',
                    fontWeight: FontWeight.w600,
                    color: _textSecondary,
                  ),
                ),
                Spacer(),
                InkWell(
                  onTap: () {
                    Clipboard.setData(ClipboardData(text: code));
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(content: Text('Code copied to clipboard'), duration: Duration(seconds: 1)),
                    );
                  },
                  borderRadius: BorderRadius.circular(4),
                  child: Padding(
                    padding: AppSpacing.h6v2,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.copy, size: 13, color: _accent),
                        SizedBox(width: 4),
                        Text('Copy', style: TextStyle(fontSize: 12, color: _accent)),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
          Padding(
            padding: AppSpacing.all12,
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: SelectableText(
                code,
                style: TextStyle(
                  fontFamily: 'Courier',
                  fontSize: 14,
                  height: 1.5,
                  color: _textPrimary,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildBulletList(Map<String, dynamic> data) {
    final dynamic items = data['items'];
    if (items is! List || items.isEmpty) return SizedBox.shrink();

    return Padding(
      padding: AppSpacing.v6,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: items.map((it) {
          final String text = it is Map ? (it['text']?.toString() ?? it['content']?.toString() ?? '') : it.toString();
          return Padding(
            padding: EdgeInsets.symmetric(vertical: 3.0),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('• ', style: TextStyle(color: _goldAccent, fontWeight: FontWeight.bold, fontSize: 14)),
                Expanded(
                  child: SelectableText(
                    text,
                    style: AppTypography.body14PrimaryHeight.copyWith(color: _textPrimary),
                  ),
                ),
              ],
            ),
          );
        }).toList(),
      ),
    );
  }

  Widget _buildChecklist(String blockId, Map<String, dynamic> data) {
    final dynamic rawItems = data['items'];
    if (rawItems is! List || rawItems.isEmpty) return SizedBox.shrink();

    final Set<int> localChecked = _checklistChecked[blockId] ?? <int>{};

    return Container(
      margin: AppSpacing.v8,
      padding: EdgeInsets.symmetric(horizontal: 8, vertical: 6),
      decoration: BoxDecoration(
        color: _surface.withValues(alpha: 0.5),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: _border.withValues(alpha: 0.5)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: List.generate(rawItems.length, (int index) {
          final dynamic it = rawItems[index];
          if (it is! Map) return SizedBox.shrink();

          final bool isCheckedByDefault = it['checked'] == true;
          final bool isChecked = localChecked.contains(index) || (isCheckedByDefault && !localChecked.contains(-index - 1));
          final String itemText = it['text']?.toString() ?? '';

          return InkWell(
            onTap: () {
              setState(() {
                final Set<int> set = _checklistChecked[blockId] ?? <int>{};
                if (isChecked) {
                  set.remove(index);
                  if (isCheckedByDefault) set.add(-index - 1);
                } else {
                  set.add(index);
                  set.remove(-index - 1);
                }
                _checklistChecked[blockId] = set;
              });
              widget.onChecklistToggle?.call(blockId, index, !isChecked);
            },
            borderRadius: BorderRadius.circular(6),
            child: Padding(
              padding: EdgeInsets.symmetric(vertical: 4.0, horizontal: 6.0),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(
                    isChecked ? Icons.check_box : Icons.check_box_outline_blank,
                    size: 18,
                    color: isChecked ? _jade : _textMuted,
                  ),
                  SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      itemText,
                      style: TextStyle(
                        fontSize: 14,
                        height: 1.4,
                        decoration: isChecked ? TextDecoration.lineThrough : null,
                        color: isChecked ? _textMuted : _textPrimary,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          );
        }),
      ),
    );
  }

  Widget _buildProsCons(Map<String, dynamic> data) {
    final List<dynamic> pros = (data['pros'] as List?) ?? <dynamic>[];
    final List<dynamic> cons = (data['cons'] as List?) ?? <dynamic>[];

    return Padding(
      padding: AppSpacing.v12,
      child: LayoutBuilder(
        builder: (context, constraints) {
          final bool isNarrow = constraints.maxWidth < 500;
          final Widget prosBox = Container(
            padding: AppSpacing.all12,
            decoration: BoxDecoration(
              color: _calloutOkBg.withValues(alpha: 0.6),
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: _jade.withValues(alpha: 0.4)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(Icons.thumb_up_alt_outlined, size: 16, color: _jade),
                    SizedBox(width: 6),
                    Text('Strengths & Advantages', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14, color: _jade)),
                  ],
                ),
                SizedBox(height: 8),
                ...pros.map((p) => Padding(
                  padding: AppSpacing.bottom4,
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(Icons.check, size: 16, color: _jade),
                      const SizedBox(width: 4),
                      Expanded(child: Text(p.toString(), style: TextStyle(fontSize: 14, color: _textPrimary))),
                    ],
                  ),
                )),
              ],
            ),
          );

          final Widget consBox = Container(
            padding: AppSpacing.all12,
            decoration: BoxDecoration(
              color: _removedBg.withValues(alpha: 0.6),
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: _crimson.withValues(alpha: 0.4)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(Icons.thumb_down_alt_outlined, size: 16, color: _crimson),
                    SizedBox(width: 6),
                    Text('Weaknesses & Counters', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14, color: _crimson)),
                  ],
                ),
                SizedBox(height: 8),
                ...cons.map((c) => Padding(
                  padding: AppSpacing.bottom4,
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(Icons.close, size: 16, color: _crimson),
                      const SizedBox(width: 4),
                      Expanded(child: Text(c.toString(), style: TextStyle(fontSize: 14, color: _textPrimary))),
                    ],
                  ),
                )),
              ],
            ),
          );

          if (isNarrow) {
            return Column(
              children: [prosBox, SizedBox(height: 10), consBox],
            );
          }

          return Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: prosBox),
              SizedBox(width: 12),
              Expanded(child: consBox),
            ],
          );
        },
      ),
    );
  }

  Widget _buildTable(Map<String, dynamic> data) {
    final List<dynamic> headers = (data['headers'] as List?) ?? <dynamic>[];
    final List<dynamic> rows = (data['rows'] as List?) ?? <dynamic>[];

    if (headers.isEmpty && rows.isEmpty) return SizedBox.shrink();

    return Container(
      margin: AppSpacing.v12,
      decoration: BoxDecoration(
        color: _surface,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: _border),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(8),
        child: SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: DataTable(
            headingRowColor: WidgetStateProperty.all(_card),
            dataRowColor: WidgetStateProperty.resolveWith((states) {
              return states.contains(WidgetState.hovered)
                  ? _cardHover
                  : _surface;
            }),
            columnSpacing: 24,
            horizontalMargin: 16,
            headingTextStyle: TextStyle(
              fontWeight: FontWeight.bold,
              fontSize: 14,
              color: _accent,
            ),
            dataTextStyle: TextStyle(
              fontSize: 14,
              color: _textPrimary,
            ),
            columns: headers.map((h) => DataColumn(label: Text(h.toString()))).toList(),
            rows: rows.map((r) {
              final List<dynamic> cells = r is List ? r : <dynamic>[r.toString()];
              return DataRow(
                cells: List.generate(headers.length, (int i) {
                  final String text = i < cells.length ? cells[i].toString() : '';
                  return DataCell(Text(text));
                }),
              );
            }).toList(),
          ),
        ),
      ),
    );
  }

  Widget _buildStatCard(Map<String, dynamic> data) {
    final String label = data['label']?.toString() ?? 'Stat';
    final String value = data['value']?.toString() ?? '0';
    final String colorHex = data['color']?.toString() ?? '#FFD700';
    Color statColor = _goldAccent;

    try {
      if (colorHex.startsWith('#')) {
        statColor = Color(int.parse(colorHex.replaceAll('#', '0xFF')));
      }
    } catch (_) {}

    return Container(
      margin: AppSpacing.v8,
      padding: AppSpacing.h16v12,
      decoration: BoxDecoration(
        color: _card,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: statColor.withValues(alpha: 0.4)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            padding: AppSpacing.all8,
            decoration: BoxDecoration(
              color: statColor.withValues(alpha: 0.15),
              shape: BoxShape.circle,
            ),
            child: Icon(Icons.flash_on, color: statColor, size: 20),
          ),
          SizedBox(width: 14),
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                Formatters.sentence(label),
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  letterSpacing: 0.5,
                  color: _textSecondary,
                ),
              ),
              SizedBox(height: 2),
              Text(
                value,
                style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.bold,
                  color: statColor,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildSkillCard(Map<String, dynamic> data) {
    final String name = data['name']?.toString() ?? 'Skill Art';
    final String skillType = data['skillType']?.toString() ?? 'Active Technique';
    final String description = data['description']?.toString() ?? '';
    final String cooldown = data['cooldown']?.toString() ?? '';
    final String cost = data['cost']?.toString() ?? '';
    final String scaling = data['scaling']?.toString() ?? '';

    return Container(
      margin: AppSpacing.v10,
      padding: AppSpacing.all16,
      decoration: BoxDecoration(
        color: _card,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: _border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                padding: AppSpacing.all8,
                decoration: BoxDecoration(
                  color: _goldAccent.withValues(alpha: 0.15),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Icon(Icons.sports_martial_arts, color: _goldAccent, size: 20),
              ),
              SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      name,
                      style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: _textPrimary),
                    ),
                    SizedBox(height: 2),
                    Text(skillType, style: AppTypography.caption12Secondary.copyWith(color: _textSecondary)),
                  ],
                ),
              ),
              AppBadge(label: 'SKILL', variant: AppBadgeVariant.gold),
            ],
          ),
          SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 6,
            children: [
              if (cooldown.isNotEmpty)
                _buildSmallPill(Icons.timer_outlined, 'CD: $cooldown', _cyan),
              if (cost.isNotEmpty)
                _buildSmallPill(Icons.bolt, 'Cost: $cost', _accent),
              if (scaling.isNotEmpty)
                _buildSmallPill(Icons.fitness_center, 'Scaling: $scaling', _jade),
            ],
          ),
          if (description.isNotEmpty) ...[
            SizedBox(height: 12),
            Text(description, style: AppTypography.body13PrimaryHeight.copyWith(color: _textPrimary)),
          ],
        ],
      ),
    );
  }

  Widget _buildBuildCard(Map<String, dynamic> data) {
    final String name = data['name']?.toString() ?? 'Build Setup';
    final String weapon = data['weapon']?.toString() ?? '';
    final String role = data['role']?.toString() ?? 'Duelist';
    final String difficulty = data['difficulty']?.toString() ?? 'Medium';
    final String rotation = data['rotation']?.toString() ?? '';
    final String explanation = data['explanation']?.toString() ?? '';

    return Container(
      margin: AppSpacing.v12,
      padding: AppSpacing.all16,
      decoration: BoxDecoration(
        color: _card,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: _goldAccent.withValues(alpha: 0.5)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.shield_outlined, color: _goldAccent, size: 20),
              SizedBox(width: 8),
              Expanded(
                child: Text(
                  name,
                  style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: _accent),
                ),
              ),
              AppBadge(label: Formatters.sentence(role), variant: AppBadgeVariant.gold),
            ],
          ),
          SizedBox(height: 8),
          Row(
            children: [
              if (weapon.isNotEmpty) ...[
                Icon(Icons.hardware, size: 14, color: _textSecondary),
                SizedBox(width: 4),
                Text('Weapons: $weapon', style: AppTypography.caption12Secondary.copyWith(color: _textSecondary)),
                SizedBox(width: 14),
              ],
              if (difficulty.isNotEmpty) ...[
                Icon(Icons.speed, size: 14, color: _textSecondary),
                SizedBox(width: 4),
                Text('Difficulty: $difficulty', style: AppTypography.caption12Secondary.copyWith(color: _textSecondary)),
              ],
            ],
          ),
          if (rotation.isNotEmpty) ...[
            SizedBox(height: 14),
            Container(
              width: double.infinity,
              padding: AppSpacing.all10,
              decoration: BoxDecoration(
                color: _slotBg,
                borderRadius: BorderRadius.circular(6),
                border: Border.all(color: _border),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Combo rotation sequence', style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: _accent)),
                  SizedBox(height: 4),
                  Text(
                    rotation,
                    style: TextStyle(fontSize: 14, fontFamily: 'Courier', height: 1.4, color: _textPrimary),
                  ),
                ],
              ),
            ),
          ],
          if (explanation.isNotEmpty) ...[
            SizedBox(height: 12),
            Text(explanation, style: AppTypography.body13PrimaryHeight.copyWith(color: _textPrimary)),
          ],
        ],
      ),
    );
  }

  Widget _buildGearCard(Map<String, dynamic> data) {
    final String name = data['name']?.toString() ?? 'Equipment';
    final String slot = data['slot']?.toString() ?? 'Gear';
    final String rarity = data['rarity']?.toString() ?? '';
    final dynamic rawStats = data['stats'];
    final String setBonus = data['set_bonus']?.toString() ?? '';
    final Map<String, String> stats = <String, String>{};
    if (rawStats is Map) {
      rawStats.forEach((key, value) =>
          stats[key.toString()] = value?.toString() ?? '');
    } else if (rawStats != null && rawStats.toString().isNotEmpty) {
      stats['Stats'] = rawStats.toString();
    }

    return Container(
      margin: AppSpacing.v8,
      padding: AppSpacing.all12,
      decoration: BoxDecoration(
        color: _surface,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: _border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.shield, color: _azure, size: 20),
              SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(name,
                        style: TextStyle(
                            fontWeight: FontWeight.bold, fontSize: 14)),
                    SizedBox(height: 2),
                    Text(
                      <String>[
                        if (slot.isNotEmpty) slot,
                        if (rarity.isNotEmpty) rarity,
                        if (stats.isNotEmpty) '${stats.length} stats',
                      ].join(' \u2022 '),
                      style: AppTypography.caption12Secondary.copyWith(color: _textSecondary),
                    ),
                  ],
                ),
              ),
            ],
          ),
          if (stats.isNotEmpty) ...[
            SizedBox(height: 8),
            ...stats.entries.map((entry) => Padding(
                  padding: AppSpacing.bottom4,
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(entry.key,
                            style: AppTypography.caption12Secondary.copyWith(color: _textSecondary)),
                      ),
                      Text(entry.value,
                          style: TextStyle(
                              fontWeight: FontWeight.bold, fontSize: 14)),
                    ],
                  ),
                )),
          ],
          if (setBonus.isNotEmpty) ...[
            SizedBox(height: 8),
            Text('Set bonus: $setBonus',
                style: AppTypography.caption12Secondary.copyWith(color: _textSecondary)),
          ],
        ],
      ),
    );
  }

  Widget _buildImage(Map<String, dynamic> data) {
    String url = data['src']?.toString() ?? data['url']?.toString() ?? '';
    final String caption = data['caption']?.toString() ?? data['alt']?.toString() ?? '';

    if (url.isEmpty) return SizedBox.shrink();


    if (url.startsWith('/')) {
      url = '${ApiClient.instance.baseUrl}$url';
    }

    return Container(
      margin: EdgeInsets.symmetric(vertical: 14),
      alignment: Alignment.center,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(8),
            child: Image.network(
              url,
              fit: BoxFit.contain,
              errorBuilder: (context, error, stackTrace) {
                return Container(
                  height: 120,
                  width: double.infinity,
                  decoration: BoxDecoration(
                    color: _card,
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: _border),
                  ),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Icon(Icons.broken_image, size: 32, color: _textMuted),
                      SizedBox(height: 6),
                      Text('Image not accessible: $url', style: AppTypography.caption11Muted.copyWith(color: _textMuted)),
                    ],
                  ),
                );
              },
            ),
          ),
          if (caption.isNotEmpty) ...[
            SizedBox(height: 6),
            Text(
              caption,
              style: TextStyle(fontSize: 12, fontStyle: FontStyle.italic, color: _textSecondary),
              textAlign: TextAlign.center,
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildDivider(Map<String, dynamic> data) {
    return Padding(
      padding: EdgeInsets.symmetric(vertical: 16),
      child: Divider(color: _border, thickness: 1),
    );
  }

  Widget _buildAccordion(String blockId, Map<String, dynamic> data) {
    final dynamic rawSections = data['sections'];
    final List<Map<String, dynamic>> sections = <Map<String, dynamic>>[];

    if (rawSections is List) {
      for (final dynamic s in rawSections) {
        if (s is Map) sections.add(Map<String, dynamic>.from(s));
      }
    } else {
      sections.add(<String, dynamic>{
        'title': data['title']?.toString() ?? 'Details & Notes',
        'content': data['content']?.toString() ?? '',
      });
    }

    return Column(
      children: sections.map((s) {
        final String title = s['title']?.toString() ?? 'Expandable Note';
        final String body = s['content']?.toString() ?? '';
        final String key = '${blockId}_$title';
        final bool isExpanded = _accordionExpanded[key] ?? (s['open'] == true);

        return Container(
          margin: AppSpacing.v6,
          decoration: BoxDecoration(
            color: _surface,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: _border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              InkWell(
                onTap: () {
                  setState(() {
                    _accordionExpanded[key] = !isExpanded;
                  });
                },
                borderRadius: BorderRadius.circular(8),
                child: Padding(
                  padding: EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                  child: Row(
                    children: [
                      Icon(isExpanded ? Icons.keyboard_arrow_down : Icons.keyboard_arrow_right, size: 20, color: _accent),
                      SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          title,
                          style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: _textPrimary),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              if (isExpanded) ...[
                Divider(height: 1, color: _border),
                Padding(
                  padding: AppSpacing.all14,
                  child: (s['blocks'] is List && (s['blocks'] as List).isNotEmpty)
                      ? WikiBlockRenderer(
                          blocks: (s['blocks'] as List)
                              .whereType<Map>()
                              .map((raw) => WikiBlockModel.fromJson(
                                  raw.map((k, v) => MapEntry(k.toString(), v))))
                              .toList())
                      : SelectableText(
                          body,
                          style: TextStyle(fontSize: 14, height: 1.5, color: _textSecondary),
                        ),
                ),
              ],
            ],
          ),
        );
      }).toList(),
    );
  }

  Widget _buildPatchNote(Map<String, dynamic> data) {
    final String title = data['title']?.toString() ?? '';
    final String version = data['version']?.toString() ?? 'Update';
    final String date = data['date']?.toString() ?? '';
    final String summary = data['summary']?.toString() ?? '';
    final List<dynamic> changes = (data['changes'] as List?) ?? <dynamic>[];

    return Container(
      margin: AppSpacing.v8,
      padding: AppSpacing.all14,
      decoration: BoxDecoration(
        color: _card,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: _borderLight),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              AppBadge(label: version, variant: AppBadgeVariant.gold),
              SizedBox(width: 10),
              if (date.isNotEmpty)
                Text(date, style: AppTypography.caption12Muted.copyWith(color: _textMuted)),
            ],
          ),
          if (title.isNotEmpty) ...[
            SizedBox(height: 8),
            Text(title,
                style: TextStyle(
                    fontSize: 14, fontWeight: FontWeight.bold)),
          ],
          if (summary.isNotEmpty) ...[
            SizedBox(height: 8),
            Text(summary, style: AppTypography.body13PrimaryHeight.copyWith(color: _textPrimary)),
          ],
          if (changes.isNotEmpty) ...[
            SizedBox(height: 8),
            ...changes.map((change) => Padding(
                  padding: AppSpacing.bottom4,
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('\u2022 ',
                          style: TextStyle(color: _accent)),
                      Expanded(
                        child: Text(change.toString(),
                            style: AppTypography.body13PrimaryHeight.copyWith(color: _textPrimary)),
                      ),
                    ],
                  ),
                )),
          ],
        ],
      ),
    );
  }

  Widget _buildButton(BuildContext context, Map<String, dynamic> data) {
    final String label = data['text']?.toString() ?? data['label']?.toString() ?? 'Action';
    final String url = data['url']?.toString() ?? '';

    return Container(
      margin: AppSpacing.v10,
      alignment: Alignment.centerLeft,
      child: ElevatedButton.icon(
        icon: Icon(Icons.arrow_forward, size: 14),
        label: Text(label),
        style: ElevatedButton.styleFrom(
          backgroundColor: _goldAccent,
          foregroundColor: _isDark ? Colors.black : Colors.white,
          textStyle: TextStyle(fontWeight: FontWeight.bold, fontSize: 14),
          padding: EdgeInsets.symmetric(horizontal: 16, vertical: 10),
        ),
        onPressed: () async {
          if (url.isEmpty) {
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                  content: Text('This button has no link set.'),
                  duration: Duration(seconds: 2)),
            );
            return;
          }
          final Uri? uri = Uri.tryParse(url);
          if (uri == null) {
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                  content: Text('This button link is not valid.'),
                  duration: Duration(seconds: 2)),
            );
            return;
          }
          try {
            final bool opened =
                await launchUrl(uri, mode: LaunchMode.externalApplication);
            if (!opened) throw Exception('launch refused');
          } catch (_) {
            if (context.mounted) {
              ScaffoldMessenger.of(context).showSnackBar(
                SnackBar(
                    content: Text('Could not open $url'),
                    duration: Duration(seconds: 3)),
              );
            }
          }
        },
      ),
    );
  }

  Widget _buildSpoiler(String blockId, Map<String, dynamic> data) {
    final String label = data['label']?.toString() ?? 'Spoiler';
    final String content = data['content']?.toString() ?? '';
    final bool expanded = _accordionExpanded[blockId] ?? false;

    return Container(
      margin: AppSpacing.v6,
      decoration: BoxDecoration(
        color: _surface,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: _border, style: BorderStyle.solid),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          InkWell(
            onTap: () => setState(() => _accordionExpanded[blockId] = !expanded),
            child: Padding(
              padding: EdgeInsets.symmetric(horizontal: 14, vertical: 12),
              child: Row(
                children: [
                  Icon(expanded ? Icons.visibility_off : Icons.visibility,
                      size: 18, color: _accent),
                  SizedBox(width: 8),
                  Expanded(
                    child: Text(label,
                        style: TextStyle(
                            fontSize: 14, fontWeight: FontWeight.w600)),
                  ),
                  Text(expanded ? 'Hide' : 'Show',
                      style: AppTypography.caption12Secondary.copyWith(color: _textSecondary)),
                ],
              ),
            ),
          ),
          if (expanded && content.isNotEmpty) ...[
            Divider(height: 1, color: _border),
            Padding(
              padding: AppSpacing.all14,
              child: SelectableText(content,
                  style: AppTypography.body13PrimaryHeight.copyWith(color: _textPrimary)),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildTabs(String blockId, Map<String, dynamic> data) {
    final List<Map<String, dynamic>> tabs = <Map<String, dynamic>>[];
    final dynamic rawTabs = data['tabs'];
    if (rawTabs is List) {
      for (final dynamic tab in rawTabs) {
        if (tab is Map) tabs.add(Map<String, dynamic>.from(tab));
      }
    }
    if (tabs.isEmpty) {
      return Padding(
        padding: AppSpacing.all8,
        child: Text('No tabs configured.', style: AppTypography.caption12Secondary.copyWith(color: _textSecondary)),
      );
    }
    final int selected =
        (_tabSelection[blockId] ?? 0).clamp(0, tabs.length - 1);
    final Map<String, dynamic> active = tabs[selected];
    final List<dynamic> nested = (active['blocks'] as List?) ?? <dynamic>[];
    final List<WikiBlockModel> nestedBlocks = nested
        .whereType<Map>()
        .map((raw) => WikiBlockModel.fromJson(
            raw.map((k, v) => MapEntry(k.toString(), v))))
        .toList();
    final String content = active['content']?.toString() ?? '';

    return Container(
      margin: AppSpacing.v8,
      padding: AppSpacing.all10,
      decoration: BoxDecoration(
        color: _surface,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: _border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: tabs.asMap().entries.map((entry) {
              final bool isSelected = entry.key == selected;
              return InkWell(
                onTap: () => setState(() => _tabSelection[blockId] = entry.key),
                borderRadius: BorderRadius.circular(6),
                child: Container(
                  padding: AppSpacing.h10v6,
                  decoration: BoxDecoration(
                    color: isSelected ? _cardHover : Colors.transparent,
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(
                        color: isSelected ? _goldAccent : _border),
                  ),
                  child: Text(
                    entry.value['label']?.toString() ?? 'Tab ${entry.key + 1}',
                    style: TextStyle(
                        fontSize: 12,
                        fontWeight:
                            isSelected ? FontWeight.bold : FontWeight.normal,
                        color: isSelected
                            ? _accent
                            : _textSecondary),
                  ),
                ),
              );
            }).toList(),
          ),
          SizedBox(height: 10),
          if (nestedBlocks.isNotEmpty)
            WikiBlockRenderer(blocks: nestedBlocks)
          else if (content.isNotEmpty)
            Text(content, style: AppTypography.body13PrimaryHeight.copyWith(color: _textPrimary))
          else
            Text('Empty tab', style: AppTypography.caption12Secondary.copyWith(color: _textSecondary)),
        ],
      ),
    );
  }

  Widget _buildVideo(BuildContext context, Map<String, dynamic> data) {
    final String url = data['url']?.toString() ?? data['src']?.toString() ?? '';
    final String caption = data['caption']?.toString() ?? '';

    return Container(
      margin: AppSpacing.v8,
      padding: AppSpacing.all12,
      decoration: BoxDecoration(
        color: _surface,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: _border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.play_circle_outline,
                  color: _accent, size: 24),
              SizedBox(width: 10),
              Expanded(
                child: Text(
                  url.isEmpty ? 'No video URL set.' : url,
                  style: AppTypography.caption12Secondary.copyWith(color: _textSecondary),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              if (url.isNotEmpty)
                TextButton.icon(
                  icon: Icon(Icons.open_in_new, size: 14),
                  label: Text('Play'),
                  onPressed: () async {
                    final Uri? uri = Uri.tryParse(url);
                    if (uri == null) return;
                    try {
                      await launchUrl(uri,
                          mode: LaunchMode.externalApplication);
                    } catch (_) {}
                  },
                ),
            ],
          ),
          if (caption.isNotEmpty) ...[
            SizedBox(height: 6),
            Text(caption, style: AppTypography.caption12Muted.copyWith(color: _textMuted)),
          ],
        ],
      ),
    );
  }

  Widget _buildSmallPill(IconData icon, String label, Color color) {
    return Container(
      padding: AppSpacing.h8v3,
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(4),
        border: Border.all(color: color.withValues(alpha: 0.3)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 12, color: color),
          SizedBox(width: 4),
          Text(label, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: color)),
        ],
      ),
    );
  }
}
