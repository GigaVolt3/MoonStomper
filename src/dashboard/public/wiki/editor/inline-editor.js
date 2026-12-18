import { registry } from '../blocks/registry.js';
import { getActiveWikiBlocks, setActiveWikiBlocks, getWikiEditMode } from '../state.js';
import { pushHistory } from './core.js';
import { $ } from '../context.js';
import { wikiRenderEditBlocks } from '../editor.js';

var INLINE_TYPES = ['text', 'heading', 'quote', 'code_block', 'markdown'];
var activeInlineIndex = -1;

export function isInlineType(type) {
  return INLINE_TYPES.indexOf(type) >= 0;
}

export function getActiveInlineIndex() {
  return activeInlineIndex;
}

function getBlockContent(block) {
  if (!block || !block.data) return '';
  var d = block.data;
  switch (block.type) {
    case 'text': return d.content || '';
    case 'heading': return d.text || '';
    case 'quote': return d.text || '';
    case 'code_block': return d.code || '';
    case 'markdown': return d.content || '';
    default: return '';
  }
}

function setBlockContent(block, value) {
  if (!block || !block.data) return;
  switch (block.type) {
    case 'text': block.data.content = value; break;
    case 'heading': block.data.text = value; break;
    case 'quote': block.data.text = value; break;
    case 'code_block': block.data.code = value; break;
    case 'markdown': block.data.content = value; break;
  }
}

function renderInlineEditor(block, index) {
  var content = getBlockContent(block);
  var isMultiline = block.type === 'text' || block.type === 'code_block' || block.type === 'markdown' || block.type === 'quote';
  var tagName = isMultiline ? 'div' : 'div';
  var cls = 'wiki-inline-editor-content';

  if (block.type === 'heading') {
    var level = block.data.level || 2;
    cls += ' wiki-inline-heading wiki-inline-heading-' + level;
  } else if (block.type === 'quote') {
    cls += ' wiki-inline-quote';
  } else if (block.type === 'code_block') {
    cls += ' wiki-inline-code';
  } else if (block.type === 'markdown') {
    cls += ' wiki-inline-markdown';
  }

  var html = '<div class="wiki-inline-editor-wrap">' +
    '<div class="' + cls + '" contenteditable="true" spellcheck="false" data-block-index="' + index + '">' +
    escapeForContentEditable(content) +
    '</div>' +
    '<div class="wiki-inline-editor-toolbar">' +
    '<span class="wiki-inline-dirty" style="display:none;font-size:0.72rem;color:var(--yellow, var(--color-gold-400));margin-right:6px;align-self:center;">Unsaved changes</span>' +
    '<button class="wiki-inline-btn wiki-inline-save" data-block-index="' + index + '" title="' + (isMultiline ? 'Save' : 'Save (Enter)') + '">Save</button>' +
    '<button class="wiki-inline-btn wiki-inline-cancel" data-block-index="' + index + '" title="Cancel (Esc)">Cancel</button>' +
    '</div>' +
    '</div>';

  return html;
}

function escapeForContentEditable(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br>');
}




function htmlToMarkdown(root) {
  function convert(node) {
    if (node.nodeType === 3) {
      return node.textContent.replace(/\u00a0/g, ' ');
    }
    if (node.nodeType !== 1) return '';
    var tag = node.tagName.toLowerCase();
    var inner = Array.prototype.map.call(node.childNodes, convert).join('');
    switch (tag) {
      case 'br': return '\n';
      case 'strong': case 'b': return '**' + inner + '**';
      case 'em': case 'i': return '*' + inner + '*';
      case 'u': return '<u>' + inner + '</u>';
      case 'del': case 's': case 'strike': return '~~' + inner + '~~';
      case 'code': return '`' + inner + '`';
      case 'a': return '[' + inner + '](' + (node.getAttribute('href') || '') + ')';
      case 'ul': return '\n' + Array.prototype.map.call(node.children, function(li) { return '- ' + convert(li); }).join('\n') + '\n';
      case 'ol': return '\n' + Array.prototype.map.call(node.children, function(li, i) { return (i + 1) + '. ' + convert(li); }).join('\n') + '\n';
      case 'li': return convert(node);
      case 'div': case 'p': return inner + '\n';
      case 'span': {
        var color = (node.getAttribute('style') || '').match(/color:\s*([^;]+)/);
        if (color) return '<span style="color:' + color[1].trim() + '">' + inner + '</span>';
        return inner;
      }
      default: return inner;
    }
  }
  return convert(root).replace(/\n{3,}/g, '\n\n').trim();
}

export function wikiEditBlockInline(index) {
  var blocks = getActiveWikiBlocks();
  var block = blocks[index];
  if (!block || !isInlineType(block.type)) {
    if (typeof window.wikiEditBlock === 'function') {
      window.wikiEditBlock(index);
    }
    return;
  }

  if (activeInlineIndex >= 0) {
    wikiSaveBlockInline(activeInlineIndex);
  }

  activeInlineIndex = index;

  var blockEl = document.querySelector('.wiki-block[data-block-index="' + index + '"]');
  if (!blockEl) return;

  blockEl.classList.add('wiki-block-inline-editing');

  var toolbar = blockEl.querySelector('.wiki-block-toolbar');
  if (toolbar) toolbar.style.display = 'none';

  var contentArea = blockEl.querySelector('.wiki-block-content, .wiki-block-' + block.type);
  if (!contentArea) {
    var inner = blockEl.innerHTML;
    var dragEl = blockEl.querySelector('.wiki-block-drag');
    var editEl = blockEl.querySelector('.wiki-block-edit');
    var delEl = blockEl.querySelector('.wiki-block-del');
    var dragHtml = dragEl ? dragEl.outerHTML : '';
    var editHtml = editEl ? editEl.outerHTML : '';
    var delHtml = delEl ? delEl.outerHTML : '';
    var toolbarHtml = '<div class="wiki-block-toolbar">' + dragHtml + editHtml + delHtml + '</div>';
    blockEl.innerHTML = toolbarHtml + renderInlineEditor(block, index);
  } else {
    var origContent = contentArea.innerHTML;
    contentArea.setAttribute('data-orig-content', origContent);
    contentArea.innerHTML = renderInlineEditor(block, index);
  }

  var editable = blockEl.querySelector('.wiki-inline-editor-content');
  if (editable) {
    editable.focus();
    var range = document.createRange();
    range.selectNodeContents(editable);
    range.collapse(false);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  attachInlineEditorHandlers(blockEl, index);
}

function attachInlineEditorHandlers(blockEl, index) {
  var editable = blockEl.querySelector('.wiki-inline-editor-content');
  var saveBtn = blockEl.querySelector('.wiki-inline-save');
  var cancelBtn = blockEl.querySelector('.wiki-inline-cancel');

  if (editable) {
    var dirtyEl = blockEl.querySelector('.wiki-inline-dirty');
    var initialContent = getBlockContent(getActiveWikiBlocks()[index]);
    editable.addEventListener('input', function() {
      if (!dirtyEl) return;
      var changed = htmlToMarkdown(editable).trim() !== String(initialContent || '').trim();
      dirtyEl.style.display = changed ? '' : 'none';
      editable.classList.toggle('wiki-inline-unsaved', changed);
    });

    editable.addEventListener('keydown', function(e) {
      // W3: Enter must not save in multiline blocks (text, quote, code,
      // markdown) — it inserts a newline there. Only single-line blocks
      // (headings) save on Enter; multiline blocks save via the Save button.
      var curBlock = getActiveWikiBlocks()[index];
      var curMultiline = curBlock && (curBlock.type === 'text' || curBlock.type === 'quote' || curBlock.type === 'code_block' || curBlock.type === 'markdown');
      if (e.key === 'Enter' && !e.shiftKey && !curMultiline) {
        e.preventDefault();
        wikiSaveBlockInline(index);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        wikiCancelBlockInline(index);
      }
    });
    // No blur autosave: clicking away leaves the inline draft open for an
    // explicit Save or Cancel, so Cancel always discards cleanly.
  }

  if (saveBtn) {
    saveBtn.addEventListener('click', function(e) {
      e.stopPropagation();
      wikiSaveBlockInline(index);
    });
  }

  if (cancelBtn) {
    cancelBtn.addEventListener('click', function(e) {
      e.stopPropagation();
      wikiCancelBlockInline(index);
    });
  }
}

export function wikiSaveBlockInline(index) {
  if (activeInlineIndex !== index) return;

  var blocks = getActiveWikiBlocks();
  var block = blocks[index];
  if (!block) {
    activeInlineIndex = -1;
    return;
  }

  var blockEl = document.querySelector('.wiki-block[data-block-index="' + index + '"]');
  var editable = blockEl ? blockEl.querySelector('.wiki-inline-editor-content') : null;

  if (editable) {
    var newContent = htmlToMarkdown(editable);
    setBlockContent(block, newContent);
  }

  activeInlineIndex = -1;
  setActiveWikiBlocks(blocks);
  pushHistory(blocks);
  wikiRenderEditBlocks();
}

export function wikiCancelBlockInline(index) {
  if (activeInlineIndex !== index) return;
  activeInlineIndex = -1;
  wikiRenderEditBlocks();
}

export function initInlineEditor() {

}

window.wikiEditBlockInline = wikiEditBlockInline;
window.wikiSaveBlockInline = wikiSaveBlockInline;
window.wikiCancelBlockInline = wikiCancelBlockInline;
