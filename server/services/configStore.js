import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CONFIG_PATH = path.resolve(__dirname, '../../config.local.json');

export const DEFAULT_CONFIG = {
  lastOutputDir: '',
  conflictMode: 'rename', // 'rename' | 'overwrite'
  geminiApiKey: '',
  geminiModel: 'gemini-flash-lite-latest',
  googleClientId: '',
  googleApiKey: '',
  defaultOptions: {
    includeFrontmatter: true,
    includePageMarkers: true,
    normalizeWhitespace: true,
  },
};

export async function loadConfig(configPath = DEFAULT_CONFIG_PATH) {
  try {
    const raw = await fs.readFile(configPath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      defaultOptions: {
        ...DEFAULT_CONFIG.defaultOptions,
        ...(parsed.defaultOptions || {}),
      },
    };
  } catch {
    return structuredClone(DEFAULT_CONFIG);
  }
}

export async function saveConfig(partial, configPath = DEFAULT_CONFIG_PATH) {
  const current = await loadConfig(configPath);
  const next = {
    ...current,
    ...partial,
    defaultOptions: {
      ...current.defaultOptions,
      ...(partial.defaultOptions || {}),
    },
  };
  await fs.writeFile(configPath, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

