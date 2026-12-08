/**
 * Browser-side Google Identity Services (OAuth2) + Google Picker + Drive Upload
 */

const DRIVE_SCOPES =
  'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file';

let pickerApiLoaded = false;

function ensureGoogleScripts() {
  if (!window.google?.accounts?.oauth2) {
    throw new Error(
      'Google Identity Services ยังโหลดไม่เสร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง'
    );
  }
}

export function requestGoogleAccessToken(clientId) {
  return new Promise((resolve, reject) => {
    try {
      ensureGoogleScripts();
    } catch (err) {
      return reject(err);
    }

    if (!clientId?.trim()) {
      return reject(
        new Error('ยังไม่ได้ตั้งค่า Google OAuth Client ID กรุณาตั้งค่าในหน้า Settings ก่อนครับ')
      );
    }

    const tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId.trim(),
      scope: DRIVE_SCOPES,
      callback: (response) => {
        if (response.error) {
          reject(new Error(`Google Sign-In ล้มเหลว: ${response.error}`));
        } else {
          resolve(response.access_token);
        }
      },
      error_callback: (err) => {
        reject(new Error(`ไม่สามารถเปิดหน้าต่างล็อกอิน Google ได้: ${err?.type || 'unknown'}`));
      },
    });

    tokenClient.requestAccessToken({ prompt: '' });
  });
}

function loadPickerApi() {
  return new Promise((resolve, reject) => {
    if (pickerApiLoaded && window.google?.picker) {
      return resolve();
    }
    if (!window.gapi) {
      return reject(new Error('Google API script ยังโหลดไม่เสร็จ กรุณาลองใหม่อีกครั้ง'));
    }
    window.gapi.load('picker', {
      callback: () => {
        pickerApiLoaded = true;
        resolve();
      },
      onerror: () => reject(new Error('ไม่สามารถโหลด Google Picker API ได้')),
    });
  });
}

export async function openGoogleDrivePdfPicker({ accessToken, apiKey }) {
  if (!apiKey?.trim()) {
    throw new Error('ยังไม่ได้ตั้งค่า Google API Key กรุณาตั้งค่าในหน้า Settings ก่อนครับ');
  }
  await loadPickerApi();

  return new Promise((resolve) => {
    const view = new window.google.picker.DocsView(window.google.picker.ViewId.DOCS)
      .setMimeTypes('application/pdf')
      .setIncludeFolders(true)
      .setSelectFolderEnabled(false);

    const picker = new window.google.picker.PickerBuilder()
      .enableFeature(window.google.picker.Feature.MULTISELECT_ENABLED)
      .enableFeature(window.google.picker.Feature.SUPPORT_DRIVES)
      .setOAuthToken(accessToken)
      .setDeveloperKey(apiKey.trim())
      .addView(view)
      .setTitle('เลือกไฟล์ PDF จาก Google Drive')
      .setCallback((data) => {
        if (data.action === window.google.picker.Action.PICKED) {
          const docs = (data.docs || []).map((doc) => ({
            fileId: doc.id,
            name: doc.name,
            sizeBytes: doc.sizeBytes || 0,
          }));
          resolve(docs);
        } else if (data.action === window.google.picker.Action.CANCEL) {
          resolve([]);
        }
      })
      .build();

    picker.setVisible(true);
  });
}

export async function openGoogleDriveFolderPicker({ accessToken, apiKey }) {
  if (!apiKey?.trim()) {
    throw new Error('ยังไม่ได้ตั้งค่า Google API Key กรุณาตั้งค่าในหน้า Settings ก่อนครับ');
  }
  await loadPickerApi();

  return new Promise((resolve) => {
    const view = new window.google.picker.DocsView(window.google.picker.ViewId.FOLDERS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true)
      .setMimeTypes('application/vnd.google-apps.folder');

    const picker = new window.google.picker.PickerBuilder()
      .enableFeature(window.google.picker.Feature.SUPPORT_DRIVES)
      .setOAuthToken(accessToken)
      .setDeveloperKey(apiKey.trim())
      .addView(view)
      .setTitle('เลือกโฟลเดอร์ปลายทางบน Google Drive')
      .setCallback((data) => {
        if (data.action === window.google.picker.Action.PICKED && data.docs?.[0]) {
          resolve({ id: data.docs[0].id, name: data.docs[0].name });
        } else if (data.action === window.google.picker.Action.CANCEL) {
          resolve(null);
        }
      })
      .build();

    picker.setVisible(true);
  });
}

export async function uploadMarkdownToGoogleDrive({
  accessToken,
  filename,
  content,
  folderId = null,
}) {
  const metadata = {
    name: filename.endsWith('.md') ? filename : `${filename}.md`,
    mimeType: 'text/markdown',
    ...(folderId ? { parents: [folderId] } : {}),
  };

  const boundary = '-------pdf2mdBoundary314159';
  const body =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    'Content-Type: text/markdown; charset=UTF-8\r\n\r\n' +
    `${content}\r\n` +
    `--${boundary}--`;

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`อัปโหลดขึ้น Google Drive ไม่สำเร็จ (${res.status}): ${errText}`);
  }

  return res.json();
}

