/**
 * Block Schema Definitions
 * Registers the canonical JSON schema for every block type.
 */

import { registerBlockSchema } from './schema.js';

// === Content Blocks ===

registerBlockSchema('text', {
  required: [],
  fields: {
    content: { type: 'string', default: 'Enter text content here...' },
    textSize: { type: 'string', enum: ['small', 'normal', 'large', 'huge'], default: 'normal' }
  }
});

registerBlockSchema('heading', {
  required: [],
  fields: {
    level: { type: 'number', default: 2 },
    text: { type: 'string', default: 'New Section' }
  }
});

registerBlockSchema('markdown', {
  required: [],
  fields: {
    content: { type: 'string', default: '# Markdown\n\nEnter markdown content...' }
  }
});

registerBlockSchema('code_block', {
  required: [],
  fields: {
    language: { type: 'string', default: '' },
    code: { type: 'string', default: '' },
    filename: { type: 'string', default: '' }
  }
});

registerBlockSchema('quote', {
  required: [],
  fields: {
    text: { type: 'string', default: '' },
    attribution: { type: 'string', default: '' }
  }
});

registerBlockSchema('checklist', {
  required: [],
  fields: {
    items: { type: 'array', default: [{ text: 'Task 1', checked: false }, { text: 'Task 2', checked: false }] }
  }
});

registerBlockSchema('divider', {
  required: [],
  fields: {
    style: { type: 'string', enum: ['line', 'dots', 'gradient'], default: 'line' }
  }
});

registerBlockSchema('spoiler', {
  required: [],
  fields: {
    label: { type: 'string', default: 'Spoiler' },
    content: { type: 'string', default: '' }
  }
});

registerBlockSchema('pros_cons', {
  required: [],
  fields: {
    pros: { type: 'array', default: [] },
    cons: { type: 'array', default: [] }
  }
});

registerBlockSchema('timeline', {
  required: [],
  fields: {
    events: { type: 'array', default: [] }
  }
});

// === Callout Blocks ===

registerBlockSchema('callout', {
  required: [],
  fields: {
    title: { type: 'string', default: '' },
    content: { type: 'string', default: '' },
    variant: { type: 'string', enum: ['info', 'tip', 'warning', 'danger', 'note'], default: 'info' }
  }
});

registerBlockSchema('warning', {
  required: [],
  fields: {
    title: { type: 'string', default: 'Warning' },
    content: { type: 'string', default: 'Important information...' },
    variant: { type: 'string', enum: ['warning', 'info', 'success', 'danger'], default: 'warning' }
  }
});

// === Media Blocks ===

registerBlockSchema('image', {
  required: [],
  fields: {
    src: { type: 'string', default: '' },
    alt: { type: 'string', default: '' },
    width: { type: 'string', default: '' },
    align: { type: 'string', enum: ['left', 'center', 'right'], default: 'center' },
    fit: { type: 'string', enum: ['contain', 'cover', 'fill'], default: 'contain' }
  }
});

registerBlockSchema('video', {
  required: [],
  fields: {
    url: { type: 'string', default: '' },
    caption: { type: 'string', default: '' }
  }
});

registerBlockSchema('gallery', {
  required: [],
  fields: {
    images: { type: 'array', default: [] },
    columns: { type: 'number', default: 3 }
  }
});

registerBlockSchema('embed', {
  required: [],
  fields: {
    url: { type: 'string', default: '' },
    title: { type: 'string', default: '' },
    description: { type: 'string', default: '' }
  }
});

// === Data Blocks ===

registerBlockSchema('table', {
  required: [],
  fields: {
    headers: { type: 'array', default: ['Column 1', 'Column 2'] },
    rows: { type: 'array', default: [['', '']] }
  }
});

registerBlockSchema('stat_table', {
  required: [],
  fields: {
    headers: { type: 'array', default: ['Stat', 'Value', 'Notes'] },
    rows: { type: 'array', default: [['', '', '']] }
  }
});

registerBlockSchema('comparison_table', {
  required: [],
  fields: {
    headers: { type: 'array', default: ['Feature', 'Option A', 'Option B'] },
    rows: { type: 'array', default: [['', '', '']] }
  }
});

registerBlockSchema('progress', {
  required: [],
  fields: {
    value: { type: 'number', default: 50 },
    max: { type: 'number', default: 100 },
    label: { type: 'string', default: '' },
    color: { type: 'string', default: '' }
  }
});

registerBlockSchema('stat_card', {
  required: [],
  fields: {
    label: { type: 'string', default: '' },
    value: { type: 'string', default: '' },
    icon: { type: 'string', default: '' },
    color: { type: 'string', default: '' }
  }
});

// === Game Blocks ===

registerBlockSchema('skill_card', {
  required: [],
  fields: {
    name: { type: 'string', default: 'Skill Name' },
    skillType: { type: 'string', default: 'Active' },
    description: { type: 'string', default: '' },
    cooldown: { type: 'string', default: '' },
    cost: { type: 'string', default: '' },
    scaling: { type: 'string', default: '' }
  },
  migrate: function(data) {
    // Migrate old 'type' field to 'skillType'
    if (data.type && !data.skillType) {
      data.skillType = data.type;
      delete data.type;
    }
    return data;
  }
});

registerBlockSchema('build_card', {
  required: [],
  fields: {
    name: { type: 'string', default: 'Build Name' },
    weapon: { type: 'string', default: '' },
    role: { type: 'string', default: '' },
    content: { type: 'string', default: 'PvE' },
    difficulty: { type: 'string', default: 'Medium' },
    stats: { type: 'object', default: { primary: '', secondary: '' } },
    gear: { type: 'object', default: { armor: '', weapons: '', accessories: '' } },
    skills: { type: 'object', default: { skill1: '', skill2: '', skill3: '' } },
    inner_ways: { type: 'object', default: { slot1: '', slot2: '', slot3: '', slot4: '' } },
    rotation: { type: 'string', default: '' },
    explanation: { type: 'string', default: '' },
    pros: { type: 'array', default: [] },
    cons: { type: 'array', default: [] },
    patch: { type: 'string', default: '' }
  }
});

registerBlockSchema('gear_card', {
  required: [],
  fields: {
    name: { type: 'string', default: '' },
    rarity: { type: 'string', default: '' },
    stats: { type: 'object', default: {} },
    set_bonus: { type: 'string', default: '' }
  }
});

registerBlockSchema('patch_note', {
  required: [],
  fields: {
    title: { type: 'string', default: 'Patch Notes' },
    version: { type: 'string', default: '' },
    date: { type: 'string', default: '' },
    changes: { type: 'array', default: [] }
  }
});

// === Layout Blocks ===

registerBlockSchema('columns', {
  required: [],
  fields: {
    columns: { type: 'array', default: [{ width: '50%', blocks: [] }, { width: '50%', blocks: [] }] }
  }
});

registerBlockSchema('tabs', {
  required: [],
  fields: {
    tabs: { type: 'array', default: [{ label: 'Tab 1', blocks: [] }, { label: 'Tab 2', blocks: [] }] }
  },
  migrate: function(data) {
    // Migrate old dual content representation: remove content field from tabs
    if (data.tabs && Array.isArray(data.tabs)) {
      data.tabs = data.tabs.map(function(tab) {
        // If tab has blocks, remove the content field
        if (tab.blocks && tab.blocks.length > 0) {
          delete tab.content;
        } else if (tab.content && (!tab.blocks || tab.blocks.length === 0)) {
          // If no blocks but has content, keep content as fallback (for backward compat)
          // but don't save it going forward
        }
        return tab;
      });
    }
    return data;
  }
});

registerBlockSchema('accordion', {
  required: [],
  fields: {
    sections: { type: 'array', default: [{ title: 'Section 1', blocks: [], open: false }, { title: 'Section 2', blocks: [], open: false }] }
  },
  migrate: function(data) {
    // Migrate old dual content representation: remove content field from sections
    if (data.sections && Array.isArray(data.sections)) {
      data.sections = data.sections.map(function(section) {
        // If section has blocks, remove the content field
        if (section.blocks && section.blocks.length > 0) {
          delete section.content;
        }
        return section;
      });
    }
    return data;
  }
});

registerBlockSchema('container', {
  required: [],
  fields: {
    blocks: { type: 'array', default: [] },
    padding: { type: 'string', default: '16px' },
    background: { type: 'string', default: '' },
    borderRadius: { type: 'string', default: '8px' },
    maxWidth: { type: 'string', default: '' }
  }
});

registerBlockSchema('card', {
  required: [],
  fields: {
    title: { type: 'string', default: '' },
    blocks: { type: 'array', default: [] },
    padding: { type: 'string', default: '16px' },
    background: { type: 'string', default: '' },
    border: { type: 'string', default: '1px solid var(--border-color, #333)' },
    borderRadius: { type: 'string', default: '12px' }
  }
});

registerBlockSchema('hero', {
  required: [],
  fields: {
    title: { type: 'string', default: '' },
    subtitle: { type: 'string', default: '' },
    background: { type: 'string', default: '' },
    height: { type: 'string', default: '200px' },
    align: { type: 'string', enum: ['center', 'left', 'right'], default: 'center' }
  }
});

registerBlockSchema('spacer', {
  required: [],
  fields: {
    height: { type: 'string', default: '24px' }
  }
});

// === Interactive Blocks ===

registerBlockSchema('button', {
  required: [],
  fields: {
    text: { type: 'string', default: 'Click Me' },
    url: { type: 'string', default: '' },
    variant: { type: 'string', enum: ['primary', 'secondary', 'danger', 'ghost'], default: 'primary' },
    size: { type: 'string', enum: ['sm', 'md', 'lg'], default: 'md' },
    newTab: { type: 'boolean', default: false }
  }
});
