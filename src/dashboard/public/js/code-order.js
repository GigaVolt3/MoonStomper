// Codes that are done go to the end, in the same order among themselves.
export function doneCodesLast(codes, isDone) {
  return [...codes.filter((code) => !isDone(code)), ...codes.filter((code) => isDone(code))];
}

/** Used or reported by this person, as the server tells it. */
export function isDoneCode(code) {
  return Boolean(code?.usageState || code?.reportReason);
}
