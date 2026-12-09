import { readdir, rename } from 'node:fs/promises';

async function main() {
  const outDir = 'dist-single';
  const entries = await readdir(outDir);
  const html = entries.find((f) => f.endsWith('.html'));
  if (!html) throw new Error(`Không tìm thấy file html trong ${outDir}`);
  await rename(`${outDir}/${html}`, `${outDir}/airgap.html`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
