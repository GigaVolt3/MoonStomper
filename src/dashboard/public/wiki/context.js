let ctx = {};

export function initContext(deps) { ctx = deps; }
export function getCtx() { return ctx; }
export function $(id) { return ctx.$ ? ctx.$(id) : document.getElementById(id); }
export function api(url, opts) { return ctx.api(url, opts); }
export function toast(msg, type) { return ctx.toast(msg, type); }
export function getState() { return ctx.State; }
export function el(tag, className) { return ctx.el ? ctx.el(tag, className) : null; }


export async function showConfirmDialog(msg, confirmText, cancelText, options) { return ctx.showConfirmDialog ? ctx.showConfirmDialog(msg, confirmText, cancelText, options) : confirm(msg); }
export async function showPromptDialog(label, defaultValue) { return ctx.showPromptDialog ? ctx.showPromptDialog(label, defaultValue) : prompt(label, defaultValue); }
