import { describe } from 'node:test';
import { pathToFileURL } from 'node:url';

// Node sorts CLI paths. Register one numbered suite per file instead.
const files: string[] = JSON.parse(String(process.env.PROBE_FILES));
delete process.env.PROBE_FILES;
for (const [index, file] of files.entries()) {
  // Node runs registered suites after module evaluation. Awaiting a suite here blocks startup.
  void describe('probe-' + index, async () => {
    await import(pathToFileURL(file).href);
  });
}
