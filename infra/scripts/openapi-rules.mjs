/**
 * One exception to the contract check, approved by the owner on 31 December 2026.
 *
 * The first documents said that an answer never gains a field, by mistake. That made every
 * new field a breaking change. This reads such an old document as if it had never said so.
 * Removed and changed fields still fail, and requests are compared as they are.
 *
 * It does nothing to a document written since then. Remove it when story 11 is in main.
 */
export function withoutClosedAnswers(document) {
  const copy = structuredClone(document);
  const open = (value) => {
    if (typeof value !== 'object' || value === null) return;
    if (value.additionalProperties === false) delete value.additionalProperties;
    Object.values(value).forEach(open);
  };
  for (const path of Object.values(copy.paths)) {
    for (const operation of Object.values(path)) open(operation.responses);
  }
  open(copy.components?.schemas?.Problem);
  return copy;
}
