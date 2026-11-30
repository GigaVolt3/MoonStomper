/**
 * Offline provider stub.
 *
 * Replaces globalThis.fetch for the duration of an eval run so the real
 * application code (modelRouter, criticPasses, messageClassifier) executes
 * unchanged, but no request can ever leave the machine. Every intercepted
 * call is recorded so a test can assert what was asked for, not just what
 * came back.
 *
 * There is no opt-out on purpose: this harness has no network mode.
 */

const state = {
  installed: false,
  originalFetch: null,
  responder: () => ({ content: '' }),
  calls: [],
};

function jsonResponse(content, status = 200) {
  const body = JSON.stringify({
    id: 'eval-stub',
    object: 'chat.completion',
    model: 'eval-stub',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: Math.max(1, content.length), total_tokens: 10 + Math.max(1, content.length) },
  });
  return new Response(body, {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * @param {(call: {index: number, url: string, body: any}) => ({content?: string, status?: number, body?: string, empty?: boolean} | string)} [responder]
 */
export function installGroqStub(responder) {
  if (responder) state.responder = responder;
  if (state.installed) return;
  state.originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input?.url ?? String(input);
    let body = null;
    if (typeof init.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const call = { index: state.calls.length, url, body, headers: init.headers ?? {} };
    state.calls.push(call);

    const answer = state.responder(call);
    if (typeof answer === 'string') return jsonResponse(answer);
    if (answer?.status && answer.status !== 200) {
      return new Response(answer.body ?? `stub error ${answer.status}`, { status: answer.status });
    }
    if (answer?.empty) return jsonResponse('');
    return jsonResponse(answer?.content ?? '');
  };
  state.installed = true;
}

export function setResponder(responder) {
  state.responder = responder;
}

export function resetStub() {
  state.calls.length = 0;
}

export function stubCalls() {
  return state.calls;
}

export function uninstallGroqStub() {
  if (!state.installed) return;
  globalThis.fetch = state.originalFetch;
  state.installed = false;
  state.originalFetch = null;
}

/** Models that were requested, in call order — used to assert routing. */
export function requestedModels() {
  return state.calls.map((c) => c.body?.model).filter(Boolean);
}
