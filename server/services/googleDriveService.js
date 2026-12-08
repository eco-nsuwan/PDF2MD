/**
 * Google Drive URL parsing & PDF downloading (Public share links + OAuth2)
 */

export function extractDriveFileId(input) {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Match /file/d/{id}, /document/d/{id}, /presentation/d/{id}, etc.
  const pathMatch = trimmed.match(/\/(?:file|document|spreadsheets|presentation)\/d\/([a-zA-Z0-9_-]{10,})/);
  if (pathMatch) return pathMatch[1];

  // Match ?id={id} or &id={id}
  const queryMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (queryMatch) return queryMatch[1];

  // Raw Drive file ID
  if (/^[a-zA-Z0-9_-]{20,60}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

function parseFilenameFromDisposition(header, fallback) {
  if (!header) return fallback;
  const utf8Match = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      // fall through
    }
  }
  const quotedMatch = header.match(/filename="([^"]+)"/i);
  if (quotedMatch) return quotedMatch[1].trim();

  const plainMatch = header.match(/filename=([^;]+)/i);
  if (plainMatch) return plainMatch[1].trim();

  return fallback;
}

function isPdfBuffer(buf) {
  if (!buf || buf.length < 5) return false;
  // Allow slight leading whitespace before %PDF-
  const head = buf.subarray(0, 64).toString('latin1');
  return head.includes('%PDF-');
}

export async function downloadFromPublicDriveLink(urlOrId) {
  const fileId = extractDriveFileId(urlOrId);
  if (!fileId) {
    throw new Error('ลิงก์ Google Drive ไม่ถูกต้อง กรุณาตรวจสอบรูปแบบ URL');
  }

  const initialUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
  let res = await fetch(initialUrl, {
    redirect: 'follow',
    headers: { 'User-Agent': 'PDF2MD-LocalApp/1.0' },
  });

  if (!res.ok) {
    throw new Error(
      `ไม่สามารถดาวน์โหลดไฟล์จาก Google Drive ได้ (HTTP ${res.status}) กรุณาตรวจสอบว่าเปิดแชร์แบบ "ทุกคนที่มีลิงก์" แล้ว`
    );
  }

  let arrayBuf = await res.arrayBuffer();
  let buffer = Buffer.from(arrayBuf);

  // Handle Google Drive's large-file virus scan confirmation HTML page
  if (!isPdfBuffer(buffer)) {
    const html = buffer.toString('utf8');
    const confirmMatch = html.match(/name="confirm"\s+value="([^"]+)"/i);
    const uuidMatch = html.match(/name="uuid"\s+value="([^"]+)"/i);
    const actionMatch = html.match(/action="(https:\/\/drive\.usercontent\.google\.com\/download[^"]*)"/i);

    if (confirmMatch || actionMatch) {
      const confirmUrl = new URL(
        actionMatch ? actionMatch[1] : 'https://drive.usercontent.google.com/download'
      );
      confirmUrl.searchParams.set('id', fileId);
      confirmUrl.searchParams.set('export', 'download');
      confirmUrl.searchParams.set('confirm', confirmMatch ? confirmMatch[1] : 't');
      if (uuidMatch) confirmUrl.searchParams.set('uuid', uuidMatch[1]);

      res = await fetch(confirmUrl.toString(), {
        redirect: 'follow',
        headers: { 'User-Agent': 'PDF2MD-LocalApp/1.0' },
      });

      if (!res.ok) {
        throw new Error(`ไม่สามารถดาวน์โหลดไฟล์ขนาดใหญ่จาก Google Drive ได้ (HTTP ${res.status})`);
      }

      buffer = Buffer.from(await res.arrayBuffer());
    }
  }

  if (!isPdfBuffer(buffer)) {
    throw new Error(
      'ไฟล์ที่ดึงมาไม่ใช่ PDF หรือไม่มีสิทธิ์เข้าถึง (กรุณาตั้งค่าแชร์ไฟล์เป็น "ทุกคนที่มีลิงก์" หรือใช้ Google Drive Picker แทน)'
    );
  }

  const filename = parseFilenameFromDisposition(
    res.headers.get('content-disposition'),
    `gdrive-${fileId}.pdf`
  );

  return { buffer, filename, fileId };
}

export async function downloadFromDriveOAuth(fileId, accessToken, fallbackName) {
  if (!fileId || !accessToken) {
    throw new Error('ข้อมูล fileId หรือ Google Access Token ไม่ครบถ้วน');
  }

  let filename = fallbackName || `gdrive-${fileId}.pdf`;
  if (!fallbackName) {
    const metaRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=name,mimeType`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (metaRes.ok) {
      const meta = await metaRes.json();
      if (meta.name) filename = meta.name;
    }
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  if (!res.ok) {
    throw new Error(`ไม่สามารถดาวน์โหลดไฟล์จาก Google Drive ได้ (HTTP ${res.status})`);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  if (!isPdfBuffer(buffer)) {
    throw new Error('ไฟล์ที่เลือกจาก Google Drive ไม่ใช่ไฟล์ PDF ที่ถูกต้อง');
  }

  return { buffer, filename, fileId };
}

