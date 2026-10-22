// Writes the export as a .md file and opens the share sheet (Claude app, Files, Drive…). A copy is
// kept in Documents/exports, so the last few survive a cleared cache.

import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import type { Day } from '@/time';

const KEEP_EXPORTS = 10;

/** Writes the export and opens the share sheet. */
export async function shareExport(markdown: string, { from, to }: { from: Day; to: Day }) {
  const name = `focus-protocol-${from}-to-${to}.md`;
  const dir = new Directory(Paths.document, 'exports');
  if (!dir.exists) dir.create({ intermediates: true });
  const file = new File(dir, name);
  if (file.exists) file.delete();
  file.create();
  file.write(markdown);
  // Only the newest few are kept.
  dir
    .list()
    .filter((e): e is File => e instanceof File && e.name.endsWith('.md'))
    .sort((a, b) => b.name.localeCompare(a.name))
    .slice(KEEP_EXPORTS)
    .forEach((old) => old.delete());
  await Sharing.shareAsync(file.uri, {
    mimeType: 'text/markdown',
    UTI: 'net.daringfireball.markdown',
    dialogTitle: 'Export for Claude',
  });
}
