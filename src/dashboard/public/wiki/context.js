import { confirmAction } from '../js/ui-kit.js';
import { showOverlayPrompt } from '../js/overlay.js';

let ctx = {};

export function initContext(deps) { ctx = deps; }
export function getCtx() { return ctx; }
export function $(id) { return ctx.$ ? ctx.$(id) : document.getElementById(id); }
export function api(url, opts) { return ctx.api(url, opts); }
export function toast(msg, type) { return ctx.toast(msg, type); }
export function getState() { return ctx.State; }
export function el(tag, className) { return ctx.el ? ctx.el(tag, className) : null; }


export async function showConfirmDialog(msg, confirmText, cancelText, options) {
  if (ctx.showConfirmDialog) return ctx.showConfirmDialog(msg, confirmText, cancelText, options);
  var opts = options || {};
  return confirmAction({
    title: opts.title || 'Confirm',
    body: msg,
    confirmLabel: confirmText || 'Confirm',
    cancelLabel: cancelText || 'Cancel',
    danger: Boolean(opts.danger)
  });
}
export async function showPromptDialog(label, defaultValue) {
  if (ctx.showPromptDialog) return ctx.showPromptDialog(label, defaultValue);
  return showOverlayPrompt({
    title: label || 'Input',
    label: label || '',
    defaultValue: defaultValue || ''
  });
}
