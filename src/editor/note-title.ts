/** Normalize a user-submitted H1 title bar value before saving. */
export function normalizeSubmittedNoteTitle(raw: string): string {
  const collapsed = raw.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  return collapsed || "Untitled";
}
