/**
 * Finds the reply a Regenerate button belongs to and the question it answered.
 * The channel may have moved on since, so neither has to be the latest message.
 */
export function findRegenerationPair(history, buttonMessageText, askerId) {
  const shown = String(buttonMessageText || '').split('\n\n*Could not regenerate')[0].trim();
  let assistantIdx = shown
    ? history.findLastIndex((m) => m.role === 'assistant' && String(m.content || '').trim().startsWith(shown))
    : -1;
  if (assistantIdx === -1) assistantIdx = history.findLastIndex((m) => m.role === 'assistant');
  if (assistantIdx === -1) return { assistantIdx: -1, userIdx: -1 };

  const userIdx = history.slice(0, assistantIdx)
    .findLastIndex((m) => m.role === 'user' && String(m.user_id) === String(askerId));
  return { assistantIdx, userIdx };
}
