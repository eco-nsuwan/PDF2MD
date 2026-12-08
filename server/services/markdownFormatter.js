/**
 * AI-Optimized Markdown Formatter & Token Estimator
 */

const THAI_COMBINING_MARKS = /[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/;

export function cleanThaiAndWhitespace(text) {
  if (!text) return '';
  let out = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // Remove stray spaces right before Thai combining vowels/tone marks
  out = out.replace(/ +([\u0E31\u0E34-\u0E3A\u0E47-\u0E4E])/g, '$1');

  // Normalize non-breaking spaces and zero-width artifacts
  out = out.replace(/\u00A0/g, ' ').replace(/\u200B/g, '');

  // Trim trailing spaces per line
  out = out
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n');

  // Collapse 3+ consecutive newlines into 2
  out = out.replace(/\n{3,}/g, '\n\n');

  return out.trim();
}

export function estimateTokens(text) {
  if (!text) return 0;
  let thaiChars = 0;
  let otherChars = 0;
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code >= 0x0e00 && code <= 0x0e7f) {
      thaiChars++;
    } else if (!/\s/.test(ch)) {
      otherChars++;
    }
  }
  // Practical approximation for modern LLM tokenizers (GPT-4o / Claude / Gemini):
  // Thai characters average ~0.75 tokens/char; Latin/symbols ~0.25 tokens/char.
  return Math.max(1, Math.ceil(thaiChars * 0.75 + otherChars * 0.25));
}

export function countWords(text) {
  if (!text) return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  // Split by whitespace for Latin words; for continuous Thai runs, estimate ~6 chars/word
  const tokens = trimmed.split(/\s+/);
  let total = 0;
  for (const token of tokens) {
    const thaiMatches = token.match(/[\u0E00-\u0E7F]/g);
    if (thaiMatches && thaiMatches.length > 8) {
      total += Math.ceil(thaiMatches.length / 6);
    } else {
      total += 1;
    }
  }
  return total;
}

function yamlEscape(value) {
  const str = String(value ?? '');
  return `"${str.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`;
}

export function buildYamlFrontmatter(meta) {
  const lines = [
    '---',
    `title: ${yamlEscape(meta.title || 'Untitled Document')}`,
    `source: ${yamlEscape(meta.source || '')}`,
    `source_type: ${yamlEscape(meta.sourceType || 'local')}`,
    `pages: ${Number(meta.pages || 0)}`,
    `engine: ${yamlEscape(meta.engine || 'local')}`,
    `converted_at: ${yamlEscape(meta.convertedAt || new Date().toISOString())}`,
    `estimated_tokens: ${Number(meta.estimatedTokens || 0)}`,
    '---',
  ];
  return lines.join('\n');
}

export function sanitizeFilename(name) {
  const base = String(name || 'document')
    .replace(/\.pdf$/i, '')
    .replace(/\.md$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .trim();
  const safeBase = base || 'document';
  return `${safeBase}.md`;
}

export function formatMarkdown({
  pages = null,
  rawMarkdown = '',
  meta = {},
  options = {},
}) {
  const {
    includeFrontmatter = true,
    includePageMarkers = true,
    normalizeWhitespace = true,
  } = options;

  let body = '';

  if (Array.isArray(pages) && pages.length > 0) {
    const renderedPages = pages.map((pageText, idx) => {
      const cleaned = normalizeWhitespace
        ? cleanThaiAndWhitespace(pageText)
        : String(pageText || '').trim();
      if (includePageMarkers) {
        return `<!-- Page ${idx + 1} -->\n\n${cleaned}`;
      }
      return cleaned;
    });
    body = renderedPages.filter(Boolean).join('\n\n');
  } else {
    body = String(rawMarkdown || '');
    if (!includePageMarkers) {
      body = body.replace(/^<!--\s*Page\s+\d+\s*-->\s*\n*/gim, '');
    }
    if (normalizeWhitespace) {
      body = cleanThaiAndWhitespace(body);
    } else {
      body = body.trim();
    }
  }

  const pageCount = meta.pages || (Array.isArray(pages) ? pages.length : 1);
  const estimatedTokens = estimateTokens(body);

  let finalMarkdown = body;
  if (includeFrontmatter) {
    const frontmatter = buildYamlFrontmatter({
      ...meta,
      pages: pageCount,
      estimatedTokens,
    });
    finalMarkdown = `${frontmatter}\n\n${body}`;
  }

  const finalTokens = estimateTokens(finalMarkdown);

  return {
    markdown: finalMarkdown,
    stats: {
      pages: pageCount,
      characters: finalMarkdown.length,
      words: countWords(body),
      estimatedTokens: finalTokens,
    },
  };
}

export { THAI_COMBINING_MARKS };

