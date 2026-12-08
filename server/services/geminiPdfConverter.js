import { GoogleGenAI } from '@google/genai';

const INLINE_LIMIT_BYTES = 18 * 1024 * 1024; // 18 MB
export const DEFAULT_GEMINI_MODEL = 'gemini-flash-lite-latest';
const FALLBACK_CANDIDATES = [
  'gemini-flash-lite-latest',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-flash-latest',
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildSystemPrompt({ includePageMarkers = true }) {
  return [
    'You are an expert document-to-Markdown converter specialized in preparing clean, structured Markdown for AI/LLM consumption.',
    'Convert the attached PDF faithfully into Markdown following these rules:',
    '1. Preserve the original language accurately (especially Thai and English). Do NOT translate or summarize content.',
    '2. Use proper Markdown hierarchy (#, ##, ###) for headings and sections.',
    '3. Convert all tables into valid GitHub Flavored Markdown (GFM) tables.',
    '4. Preserve bullet lists, numbered lists, code blocks, and mathematical formulas (LaTeX).',
    '5. If there are important charts, diagrams, or figures containing data, include a concise description in the format: `> [Visual Description: ...]`',
    '6. Omit repetitive page headers, footers, and standalone page numbers.',
    includePageMarkers
      ? '7. At the beginning of each page, insert a page marker comment on its own line: `<!-- Page N -->` (where N starts at 1).'
      : '7. Do NOT include page marker comments.',
    '8. Output ONLY the converted Markdown content without wrapping it in ```markdown code fences and without any preamble or closing remarks.',
  ].join('\n');
}

function extractSuggestedModel(errorMessage) {
  if (!errorMessage) return null;
  const match = String(errorMessage).match(/use\s+models\/([a-zA-Z0-9._-]+)/i);
  return match ? match[1] : null;
}

function isTransientOverloadError(err) {
  const msg = String(err?.message || err || '');
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED')
  );
}

const NON_DOCUMENT_MODEL_RE = /(tts|image|audio|live|embedding|aqa|robotics|computer-use|transcribe|dialog)/i;

function isDocumentCapableModel(modelId) {
  if (!modelId || typeof modelId !== 'string') return false;
  return modelId.includes('gemini') && !NON_DOCUMENT_MODEL_RE.test(modelId);
}

function isUnsupportedModalityError(err) {
  const msg = String(err?.message || err || '');
  return (
    msg.includes('modality is not enabled') ||
    msg.includes('not supported for this model')
  );
}
function isNotFoundError(err) {
  const msg = String(err?.message || err || '');
  return (
    msg.includes('404') ||
    msg.includes('NOT_FOUND') ||
    msg.includes('no longer available')
  );
}

export async function listAvailableGeminiModels(apiKey) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('กรุณากรอก Gemini API Key ก่อนดึงรายชื่อโมเดล');
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
    apiKey.trim()
  )}`;
  const res = await fetch(url);
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`ไม่สามารถดึงรายชื่อโมเดลได้ (${res.status}): ${errText}`);
  }
  const data = await res.json();
  const models = (data.models || [])
    .filter(
      (m) =>
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent') &&
        typeof m.name === 'string' &&
        isDocumentCapableModel(m.name.replace(/^models\//, ''))
    )
    .map((m) => ({
      id: m.name.replace(/^models\//, ''),
      displayName: m.displayName || m.name.replace(/^models\//, ''),
    }));

  return models;
}

async function callModelWithRetry(callModel, targetModel, maxRetries = 2) {
  let lastErr;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await callModel(targetModel);
    } catch (err) {
      lastErr = err;
      if (isTransientOverloadError(err) && attempt < maxRetries) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export async function convertPdfWithGemini(
  pdfBuffer,
  { apiKey, model = DEFAULT_GEMINI_MODEL, includePageMarkers = true }
) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error(
      'ยังไม่ได้ตั้งค่า Gemini API Key กรุณาไปที่ปุ่ม Settings (ตั้งค่า) เพื่อใส่ API Key ก่อนใช้งานโหมด AI Mode'
    );
  }

  const ai = new GoogleGenAI({ apiKey: apiKey.trim() });
  const prompt = buildSystemPrompt({ includePageMarkers });

  let uploadedFile = null;
  try {
    let pdfPart;

    if (pdfBuffer.length <= INLINE_LIMIT_BYTES) {
      pdfPart = {
        inlineData: {
          mimeType: 'application/pdf',
          data: pdfBuffer.toString('base64'),
        },
      };
    } else {
      const blob = new Blob([pdfBuffer], { type: 'application/pdf' });
      uploadedFile = await ai.files.upload({
        file: blob,
        config: { mimeType: 'application/pdf' },
      });
      pdfPart = {
        fileData: {
          fileUri: uploadedFile.uri,
          mimeType: 'application/pdf',
        },
      };
    }

    const callModel = (targetModel) =>
      ai.models.generateContent({
        model: targetModel,
        contents: [
          {
            role: 'user',
            parts: [pdfPart, { text: prompt }],
          },
        ],
      });

    const primaryModel = (model || DEFAULT_GEMINI_MODEL).trim();
    let activeModel = primaryModel;
    let response = null;
    let fallbackNote = null;

    try {
      response = await callModelWithRetry(callModel, activeModel, 1);
    } catch (firstErr) {
      const msg = String(firstErr?.message || firstErr || '');
      const fallbackQueue = [];

      if (isNotFoundError(firstErr)) {
        const suggested = extractSuggestedModel(msg);
        if (suggested && suggested !== primaryModel) fallbackQueue.push(suggested);
      }

      if (
        isNotFoundError(firstErr) ||
        isTransientOverloadError(firstErr) ||
        isUnsupportedModalityError(firstErr)
      ) {
        for (const cand of FALLBACK_CANDIDATES) {
          if (cand !== primaryModel && !fallbackQueue.includes(cand)) {
            fallbackQueue.push(cand);
          }
        }
        // Also try live available document-capable flash models from user's API key if needed
        try {
          const liveModels = await listAvailableGeminiModels(apiKey);
          for (const m of liveModels) {
            if (
              isDocumentCapableModel(m.id) &&
              m.id.includes('flash') &&
              m.id !== primaryModel &&
              !fallbackQueue.includes(m.id)
            ) {
              fallbackQueue.push(m.id);
            }
          }
        } catch {
          // Ignore listing failure during fallback
        }

        let lastFallbackErr = firstErr;
        for (const nextModel of fallbackQueue.slice(0, 5)) {
          try {
            response = await callModelWithRetry(callModel, nextModel, 0);
            activeModel = nextModel;
            fallbackNote = isNotFoundError(firstErr)
              ? `โมเดล ${primaryModel} ไม่พร้อมใช้งานแล้ว ระบบสลับไปใช้ ${nextModel} ให้อัตโนมัติ`
              : isUnsupportedModalityError(firstErr)
                ? `โมเดล ${primaryModel} ไม่รองรับการอ่านไฟล์ PDF ระบบสลับไปใช้ ${nextModel} ให้อัตโนมัติ`
                : `โมเดล ${primaryModel} มีผู้ใช้งานหนาแน่นชั่วคราว (503) ระบบสลับไปใช้ ${nextModel} ให้อัตโนมัติ`;
            break;
          } catch (fbErr) {
            lastFallbackErr = fbErr;
          }
        }

        if (!response) {
          if (isTransientOverloadError(lastFallbackErr)) {
            throw new Error(
              `เซิร์ฟเวอร์ Gemini (${primaryModel}) กำลังมีผู้ใช้งานหนาแน่นชั่วคราว (503) ระบบลองใหม่และสลับโมเดลสำรองให้แล้วแต่ยังไม่ว่าง กรุณารอสักครู่แล้วกดแปลงใหม่อีกครั้ง หรือเปลี่ยนรุ่นโมเดลในหน้า Settings ครับ`
            );
          }
          throw lastFallbackErr;
        }
      } else {
        throw firstErr;
      }
    }

    let text = response.text || '';
    text = text
      .replace(/^```(?:markdown|md)?\s*\n/i, '')
      .replace(/\n```\s*$/i, '')
      .trim();

    if (!text) {
      throw new Error('Gemini API ไม่ได้ส่งคืนเนื้อหา Markdown');
    }

    const pageMatches = text.match(/<!--\s*Page\s+\d+\s*-->/gi);
    const detectedPages = pageMatches ? pageMatches.length : null;

    return {
      rawMarkdown: text,
      detectedPages,
      usedModel: activeModel,
      warning: fallbackNote,
    };
  } finally {
    if (uploadedFile?.name) {
      try {
        await ai.files.delete({ name: uploadedFile.name });
      } catch {
        // Ignore cleanup failures
      }
    }
  }
}
