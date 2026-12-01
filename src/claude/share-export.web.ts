// The Mac window's export: no share sheet, so the file goes to ~/Downloads (through the Mac's
// server) and the text onto the clipboard, ready to paste into Claude.
import type { Day } from '@/time';
import { showDialog } from '@/ui';

export async function shareExport(markdown: string, { from, to }: { from: Day; to: Day }) {
  const name = `focus-protocol-${from}-to-${to}.md`;
  let copied = false;
  try {
    await navigator.clipboard.writeText(markdown);
    copied = true;
  } catch {
    // WebKit can refuse once the click is a few awaits back: the file is still saved.
  }
  const res = await fetch(`/api/save?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    body: markdown,
  });
  const body = (await res.json()) as { ok: boolean; path?: string; error?: string };
  if (!body.ok || !body.path) throw new Error(body.error ?? 'Could not save the file');
  const path = body.path;
  showDialog(
    'Saved to Downloads',
    `${name}${copied ? '\nAlso copied: paste it straight into Claude.' : ''}`,
    [
      {
        text: 'Show in Finder',
        onPress: () =>
          void fetch('/api/reveal', { method: 'POST', body: JSON.stringify({ path }) }),
      },
      { text: 'Done', style: 'cancel' },
    ],
  );
}
