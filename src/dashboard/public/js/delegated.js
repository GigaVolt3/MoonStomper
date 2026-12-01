const handlersByEvent = new Map();
const installedEvents = new Set();

function ensureListener(eventType) {
  if (installedEvents.has(eventType)) return;
  installedEvents.add(eventType);
  const attribute = 'data-' + eventType;




  document.addEventListener(eventType, function (event) {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const element = target.closest('[' + attribute + ']');
    if (!element) return;
    const handlers = handlersByEvent.get(eventType);
    if (!handlers) return;
    const handler = handlers.get(element.getAttribute(attribute));
    if (handler) handler(element, event);
  }, true);
}








export function delegate(eventType, handlers) {
  let map = handlersByEvent.get(eventType);
  if (!map) {
    map = new Map();
    handlersByEvent.set(eventType, map);
  }
  for (const action of Object.keys(handlers)) {
    map.set(action, handlers[action]);
  }
  ensureListener(eventType);
}
