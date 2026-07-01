import { generateBlockId } from './schema.js';
import './schema-definitions.js';

class BlockRegistry {
  constructor() { this._blocks = new Map(); }

  register(type, blockDef) {
    this._blocks.set(type, blockDef);
  }

  render(type, data, context) {
    var def = this._blocks.get(type);
    if (!def || !def.render) return '<p class="wiki-muted">Unknown block type: ' + type + '</p>';
    return def.render(data || {}, context || {});
  }

  editFields(type, data) {
    var def = this._blocks.get(type);
    if (!def || !def.editFields) return '<p>No editor available.</p>';
    return def.editFields(data || {});
  }

  save(type, data, helpers) {
    var def = this._blocks.get(type);
    if (!def || !def.save) return {};
    return def.save(data || {}, helpers);
  }

  defaults(type) {
    var def = this._blocks.get(type);
    return def ? (def.defaults || { content: '' }) : { content: '' };
  }

  meta(type) {
    var def = this._blocks.get(type);
    return def ? { label: def.label, icon: def.icon, category: def.category, hasChildren: !!def.hasChildren } : null;
  }

  has(type) { return this._blocks.has(type); }
  types() { return Array.from(this._blocks.keys()); }
  entries() { return Array.from(this._blocks.entries()); }

  categorized() {
    var cats = {};
    this._blocks.forEach(function(def, type) {
      var cat = def.category || 'Content';
      if (!cats[cat]) cats[cat] = [];
      cats[cat].push({ type: type, label: def.label, icon: def.icon });
    });
    return cats;
  }

  /**
   * Create a new block with a unique ID and default data.
   */
  createBlock(type) {
    var defaults = this.defaults(type);
    return {
      id: generateBlockId(),
      type: type,
      data: JSON.parse(JSON.stringify(defaults))
    };
  }
}

export const registry = new BlockRegistry();
