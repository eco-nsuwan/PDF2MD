import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanThaiAndWhitespace,
  estimateTokens,
  formatMarkdown,
  sanitizeFilename,
} from '../server/services/markdownFormatter.js';

test('cleanThaiAndWhitespace removes stray spaces before Thai vowels and collapses newlines', () => {
  const input = 'สวัส ด ีครับ\r\n\r\n\r\nทดสอบ   \n\n\nข้อความ';
  const cleaned = cleanThaiAndWhitespace(input);
  assert.equal(cleaned, 'สวัส ดีครับ\n\nทดสอบ\n\nข้อความ');
});

test('estimateTokens gives reasonable estimates for English and Thai text', () => {
  const enTokens = estimateTokens('Hello world this is a test sentence for AI.');
  const thTokens = estimateTokens('สวัสดีครับ นี่คือข้อความภาษาไทยสำหรับทดสอบ');
  assert.ok(enTokens >= 5 && enTokens <= 25);
  assert.ok(thTokens >= 15 && thTokens <= 50);
});

test('formatMarkdown builds YAML frontmatter and page markers when enabled', () => {
  const result = formatMarkdown({
    pages: ['# Heading\n\nPage one content', 'Page two content'],
    meta: {
      title: 'Annual Report',
      source: 'report.pdf',
      sourceType: 'local',
      engine: 'local (pdfjs)',
    },
    options: {
      includeFrontmatter: true,
      includePageMarkers: true,
      normalizeWhitespace: true,
    },
  });

  assert.match(result.markdown, /^---\ntitle: "Annual Report"/);
  assert.match(result.markdown, /<!-- Page 1 -->/);
  assert.match(result.markdown, /<!-- Page 2 -->/);
  assert.equal(result.stats.pages, 2);
  assert.ok(result.stats.estimatedTokens > 0);
});

test('formatMarkdown omits frontmatter and page markers when disabled', () => {
  const result = formatMarkdown({
    pages: ['Page one', 'Page two'],
    meta: { title: 'Simple' },
    options: {
      includeFrontmatter: false,
      includePageMarkers: false,
      normalizeWhitespace: true,
    },
  });

  assert.ok(!result.markdown.startsWith('---'));
  assert.ok(!result.markdown.includes('<!-- Page'));
  assert.equal(result.markdown, 'Page one\n\nPage two');
});

test('sanitizeFilename converts .pdf to .md and strips unsafe Windows characters', () => {
  assert.equal(sanitizeFilename('รายงาน:2026*final?.pdf'), 'รายงาน_2026_final_.md');
  assert.equal(sanitizeFilename('already.md'), 'already.md');
  assert.equal(sanitizeFilename(''), 'document.md');
});

