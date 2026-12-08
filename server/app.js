import express from 'express';
import cors from 'cors';
import multer from 'multer';
import archiver from 'archiver';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import { loadConfig, saveConfig } from './services/configStore.js';
import { convertPdfLocal } from './services/localPdfConverter.js';
import {
  convertPdfWithGemini,
  listAvailableGeminiModels,
  DEFAULT_GEMINI_MODEL,
} from './services/geminiPdfConverter.js';
import { formatMarkdown, sanitizeFilename } from './services/markdownFormatter.js';
import {
  downloadFromPublicDriveLink,
  downloadFromDriveOAuth,
} from './services/googleDriveService.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '../dist');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB max per PDF
});

function decodeMulterFilename(rawName) {
  if (!rawName) return 'document.pdf';
  try {
    const decoded = Buffer.from(rawName, 'latin1').toString('utf8');
    // If decoding produces valid Thai or non-ASCII without replacement chars, use it
    if (!decoded.includes('\uFFFD') && /[^\x00-\x7F]/.test(decoded)) {
      return decoded;
    }
  } catch {
    // fall back
  }
  return rawName;
}

async function resolveUniquePath(dir, filename, conflictMode) {
  const safeName = sanitizeFilename(filename);
  const fullPath = path.join(dir, safeName);

  if (conflictMode === 'overwrite') {
    return { fullPath, finalName: safeName };
  }

  const ext = path.extname(safeName);
  const stem = safeName.slice(0, -ext.length);
  let candidate = fullPath;
  let finalName = safeName;
  let counter = 1;

  while (true) {
    try {
      await fs.access(candidate);
      finalName = `${stem} (${counter})${ext}`;
      candidate = path.join(dir, finalName);
      counter++;
    } catch {
      return { fullPath: candidate, finalName };
    }
  }
}

async function runConversion({ buffer, filename, source, sourceType, mode, options, config }) {
  const effectiveOptions = {
    ...(config.defaultOptions || {}),
    ...(options || {}),
  };

  if (mode === 'ai') {
    const aiResult = await convertPdfWithGemini(buffer, {
      apiKey: config.geminiApiKey,
      model: config.geminiModel || DEFAULT_GEMINI_MODEL,
      includePageMarkers: effectiveOptions.includePageMarkers,
    });

    const usedModel = aiResult.usedModel || config.geminiModel || DEFAULT_GEMINI_MODEL;
    const formatted = formatMarkdown({
      rawMarkdown: aiResult.rawMarkdown,
      meta: {
        title: filename.replace(/\.pdf$/i, ''),
        source: source || filename,
        sourceType,
        pages: aiResult.detectedPages || 1,
        engine: `gemini (${usedModel})`,
      },
      options: effectiveOptions,
    });

    return {
      filename,
      suggestedOutputName: sanitizeFilename(filename),
      markdown: formatted.markdown,
      stats: formatted.stats,
      warning: aiResult.warning || null,
      engine: 'ai',
      usedModel,
    };
  }

  // Default: Local fast mode
  const localResult = await convertPdfLocal(buffer);
  const formatted = formatMarkdown({
    pages: localResult.pages,
    meta: {
      title: filename.replace(/\.pdf$/i, ''),
      source: source || filename,
      sourceType,
      pages: localResult.numPages,
      engine: 'local (pdfjs)',
    },
    options: effectiveOptions,
  });

  return {
    filename,
    suggestedOutputName: sanitizeFilename(filename),
    markdown: formatted.markdown,
    stats: formatted.stats,
    warning: localResult.warning,
    isLikelyScanned: localResult.isLikelyScanned,
    engine: 'local',
  };
}

export function createApp({ configPath } = {}) {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '50mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', app: 'PDF2MD' });
  });

  app.get('/api/config', async (_req, res, next) => {
    try {
      const cfg = await loadConfig(configPath);
      res.json(cfg);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/config', async (req, res, next) => {
    try {
      const updated = await saveConfig(req.body || {}, configPath);
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/gemini/models', async (req, res, next) => {
    try {
      const config = await loadConfig(configPath);
      const apiKey = req.body?.apiKey || config.geminiApiKey;
      const models = await listAvailableGeminiModels(apiKey);
      res.json({ models });
    } catch (err) {
      next(err);
    }
  });

  // Native Windows Folder Picker via PowerShell STA
  app.post('/api/system/pick-folder', async (req, res) => {
    if (process.platform !== 'win32') {
      return res.status(400).json({
        error: 'Native folder picker รองรับเฉพาะบน Windows กรุณาพิมพ์ path โฟลเดอร์โดยตรง',
      });
    }

    const initialDir = typeof req.body?.initialDir === 'string' ? req.body.initialDir : '';
    const escapedDir = initialDir.replace(/'/g, "''");

    const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$form = New-Object System.Windows.Forms.Form
$form.TopMost = $true
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'เลือกโฟลเดอร์สำหรับบันทึกไฟล์ Markdown (.md)'
$dialog.ShowNewFolderButton = $true
if ('${escapedDir}' -and (Test-Path '${escapedDir}')) {
  $dialog.SelectedPath = '${escapedDir}'
}
$result = $dialog.ShowDialog($form)
$form.Dispose()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
  Write-Output $dialog.SelectedPath
}
`;

    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-STA', '-Command', psScript],
        { timeout: 120000 }
      );
      const selected = stdout.trim();
      if (!selected) {
        return res.json({ cancelled: true, folderPath: '' });
      }
      await saveConfig({ lastOutputDir: selected }, configPath);
      return res.json({ cancelled: false, folderPath: selected });
    } catch (err) {
      return res.status(500).json({
        error: `ไม่สามารถเปิดหน้าต่างเลือกโฟลเดอร์ได้: ${err.message}`,
      });
    }
  });

  // Convert local uploaded PDF
  app.post('/api/convert/local', upload.single('file'), async (req, res, next) => {
    try {
      if (!req.file?.buffer) {
        return res.status(400).json({ error: 'ไม่พบไฟล์ PDF ที่อัปโหลด' });
      }
      const config = await loadConfig(configPath);
      const mode = req.body?.mode === 'ai' ? 'ai' : 'local';
      let options = {};
      if (req.body?.options) {
        try {
          options = JSON.parse(req.body.options);
        } catch {
          options = {};
        }
      }
      const filename = decodeMulterFilename(req.file.originalname);

      const result = await runConversion({
        buffer: req.file.buffer,
        filename,
        source: filename,
        sourceType: 'local',
        mode,
        options,
        config,
      });

      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Convert PDF from public Google Drive share link
  app.post('/api/convert/drive-link', async (req, res, next) => {
    try {
      const { url, mode = 'local', options = {} } = req.body || {};
      if (!url) {
        return res.status(400).json({ error: 'กรุณาระบุลิงก์ Google Drive' });
      }

      const config = await loadConfig(configPath);
      const { buffer, filename, fileId } = await downloadFromPublicDriveLink(url);

      const result = await runConversion({
        buffer,
        filename,
        source: `https://drive.google.com/file/d/${fileId}/view`,
        sourceType: 'google-drive-link',
        mode: mode === 'ai' ? 'ai' : 'local',
        options,
        config,
      });

      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Convert PDF selected via Google Drive Picker (OAuth2)
  app.post('/api/convert/drive-oauth', async (req, res, next) => {
    try {
      const { fileId, accessToken, filename: fallbackName, mode = 'local', options = {} } =
        req.body || {};
      if (!fileId || !accessToken) {
        return res.status(400).json({ error: 'กรุณาเข้าสู่ระบบ Google Drive และเลือกไฟล์ก่อน' });
      }

      const config = await loadConfig(configPath);
      const { buffer, filename } = await downloadFromDriveOAuth(
        fileId,
        accessToken,
        fallbackName
      );

      const result = await runConversion({
        buffer,
        filename,
        source: `https://drive.google.com/file/d/${fileId}/view`,
        sourceType: 'google-drive-picker',
        mode: mode === 'ai' ? 'ai' : 'local',
        options,
        config,
      });

      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Save converted Markdown file(s) to user-specified local folder
  app.post('/api/save/local', async (req, res, next) => {
    try {
      const { outputDir, files, conflictMode } = req.body || {};
      if (!outputDir || typeof outputDir !== 'string' || !outputDir.trim()) {
        return res.status(400).json({ error: 'กรุณาระบุโฟลเดอร์ปลายทางสำหรับบันทึกไฟล์' });
      }
      if (!Array.isArray(files) || files.length === 0) {
        return res.status(400).json({ error: 'ไม่มีไฟล์ที่จะบันทึก' });
      }

      const resolvedDir = path.resolve(outputDir.trim());
      await fs.mkdir(resolvedDir, { recursive: true });

      const config = await loadConfig(configPath);
      const effectiveConflictMode = conflictMode || config.conflictMode || 'rename';

      const saved = [];
      for (const item of files) {
        const { fullPath, finalName } = await resolveUniquePath(
          resolvedDir,
          item.filename || 'document.md',
          effectiveConflictMode
        );
        const content = String(item.content ?? '');
        await fs.writeFile(fullPath, content, 'utf8');
        saved.push({
          filename: finalName,
          fullPath,
          bytes: Buffer.byteLength(content, 'utf8'),
        });
      }

      await saveConfig({ lastOutputDir: resolvedDir }, configPath);
      res.json({ outputDir: resolvedDir, saved });
    } catch (err) {
      next(err);
    }
  });

  // Export multiple Markdown files as a single ZIP
  app.post('/api/export/zip', (req, res) => {
    const { files } = req.body || {};
    if (!Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ error: 'ไม่มีไฟล์สำหรับดาวน์โหลด' });
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="pdf2md-export.zip"');

    const archive = archiver('zip', { zlib: { level: 9 } });
    archive.on('error', (err) => {
      if (!res.headersSent) {
        res.status(500).json({ error: err.message });
      }
    });
    archive.pipe(res);

    const usedNames = new Set();
    for (const file of files) {
      let name = sanitizeFilename(file.filename || 'document.md');
      let counter = 1;
      while (usedNames.has(name.toLowerCase())) {
        const stem = name.replace(/\.md$/i, '');
        name = `${stem} (${counter}).md`;
        counter++;
      }
      usedNames.add(name.toLowerCase());
      archive.append(String(file.content ?? ''), { name });
    }

    archive.finalize();
  });

  // Serve built frontend in production
  if (fsSync.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.use((req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  // Error handler
  app.use((err, _req, res, _next) => {
    const status = err.status || 500;
    res.status(status).json({
      error: err.message || 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์',
    });
  });

  return app;
}

