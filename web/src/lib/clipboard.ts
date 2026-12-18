/**
 * Copies text to the clipboard. The clipboard exists only in secure contexts (HTTPS or
 * localhost); over plain HTTP on the LAN, or when the browser refuses, this answers `false` so the
 * caller can select the text for a manual copy and say so.
 */
export async function copyText(text: string): Promise<boolean> {
  if (!window.isSecureContext || !("clipboard" in navigator)) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
