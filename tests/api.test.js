import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createApp } from '../server/app.js';

async function makeTempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'pdf2md-test-'));
}

async function makePdfBuffer() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([600, 800]);
  page.drawText('API Test Document', { x: 50, y: 740, size: 20, font });
  page.drawText('Content converted via Express API endpoint for AI reading.', {
    x: 50,
    y: 700,
    size: 12,
    font,
  });
  return Buffer.from(await doc.save());
}

test('Express API endpoints: health, config, convert/local, and save/local', async () => {
  const tmpDir = await makeTempDir();
  const configPath = path.join(tmpDir, 'config.json');
  const outputDir = path.join(tmpDir, 'out');

  const app = createApp({ configPath });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Health check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');

    // 2. Save & read config
    const cfgSave = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conflictMode: 'rename' }),
    });
    assert.equal(cfgSave.status, 200);

    // 3. Convert local PDF
    const pdfBuf = await makePdfBuffer();
    const formData = new FormData();
    formData.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'sample.pdf');
    formData.append('mode', 'local');
    formData.append(
      'options',
      JSON.stringify({ includeFrontmatter: true, includePageMarkers: true })
    );

    const convertRes = await fetch(`${baseUrl}/api/convert/local`, {
      method: 'POST',
      body: formData,
    });
    assert.equal(convertRes.status, 200);
    const converted = await convertRes.json();
    assert.equal(converted.suggestedOutputName, 'sample.md');
    assert.match(converted.markdown, /API Test Document/);
    assert.match(converted.markdown, /<!-- Page 1 -->/);

    // 4. Save to user-specified folder (first save)
    const saveRes1 = await fetch(`${baseUrl}/api/save/local`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        outputDir,
        conflictMode: 'rename',
        files: [{ filename: converted.suggestedOutputName, content: converted.markdown }],
      }),
    });
    assert.equal(saveRes1.status, 200);
    const saved1 = await saveRes1.json();
    assert.equal(saved1.saved[0].filename, 'sample.md');
    const diskContent = await fs.readFile(saved1.saved[0].fullPath, 'utf8');
    assert.equal(diskContent, converted.markdown);

    // 5. Save again with conflictMode=rename -> should create sample (1).md
    const saveRes2 = await fetch(`${baseUrl}/api/save/local`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        outputDir,
        conflictMode: 'rename',
        files: [{ filename: converted.suggestedOutputName, content: '# Second version' }],
      }),
    });
    assert.equal(saveRes2.status, 200);
    const saved2 = await saveRes2.json();
    assert.equal(saved2.saved[0].filename, 'sample (1).md');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

