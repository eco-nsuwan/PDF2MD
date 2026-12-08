import React, { useState } from 'react';
import { X, Key, Cloud, FolderCog, ChevronDown, ChevronUp, Save, RefreshCw } from 'lucide-react';

const FALLBACK_MODELS = [
  { id: 'gemini-flash-lite-latest', displayName: 'gemini-flash-lite-latest (แนะนำ — เสถียรและเร็ว)' },
  { id: 'gemini-3.1-flash-lite', displayName: 'gemini-3.1-flash-lite' },
  { id: 'gemini-3.8-flash', displayName: 'gemini-3.8-flash' },
  { id: 'gemini-flash-latest', displayName: 'gemini-flash-latest' },
];

export default function SettingsModal({ config, onSave, onClose }) {
  const [form, setForm] = useState({
    geminiApiKey: config.geminiApiKey || '',
    geminiModel: config.geminiModel || 'gemini-flash-lite-latest',
    googleClientId: config.googleClientId || '',
    googleApiKey: config.googleApiKey || '',
    conflictMode: config.conflictMode || 'rename',
  });
  const [models, setModels] = useState(FALLBACK_MODELS);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsError, setModelsError] = useState('');
  const [showGuide, setShowGuide] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleLoadModels = async () => {
    setLoadingModels(true);
    setModelsError('');
    try {
      const res = await fetch('/api/gemini/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: form.geminiApiKey }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ไม่สามารถดึงรายชื่อโมเดลได้');
      if (Array.isArray(data.models) && data.models.length > 0) {
        setModels(data.models);
        if (!data.models.some((m) => m.id === form.geminiModel)) {
          const preferred =
            data.models.find((m) => m.id.includes('flash')) || data.models[0];
          setForm((prev) => ({ ...prev, geminiModel: preferred.id }));
        }
      }
    } catch (err) {
      setModelsError(err.message);
    } finally {
      setLoadingModels(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(form);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>ตั้งค่าโปรแกรม (Settings)</h2>
          <button className="icon-btn" onClick={onClose} title="ปิด">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-body">
          <section className="settings-section">
            <div className="section-title">
              <Key size={16} />
              <span>AI Mode (Gemini API) — สำหรับไฟล์สแกน / ตารางซับซ้อน / ภาษาไทย</span>
            </div>
            <label className="field">
              <span>Gemini API Key</span>
              <input
                type="password"
                placeholder="AIzaSy..."
                value={form.geminiApiKey}
                onChange={(e) => setForm({ ...form, geminiApiKey: e.target.value })}
              />
              <small>
                ขอคีย์ฟรีได้ที่{' '}
                <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
                  Google AI Studio
                </a>{' '}
                (เก็บไว้ในไฟล์ <code>config.local.json</code> บนเครื่องคุณเท่านั้น)
              </small>
            </label>

            <label className="field">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>รุ่นโมเดล Gemini</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={handleLoadModels}
                  disabled={loadingModels || !form.geminiApiKey.trim()}
                >
                  <RefreshCw size={12} className={loadingModels ? 'spin' : ''} />
                  <span>{loadingModels ? 'กำลังโหลด...' : 'โหลดโมเดลที่ใช้ได้จาก API Key'}</span>
                </button>
              </div>
              <select
                value={form.geminiModel}
                onChange={(e) => setForm({ ...form, geminiModel: e.target.value })}
              >
                {!models.some((m) => m.id === form.geminiModel) && (
                  <option value={form.geminiModel}>{form.geminiModel}</option>
                )}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName} ({m.id})
                  </option>
                ))}
              </select>
              {modelsError && <small style={{ color: 'var(--err)' }}>{modelsError}</small>}
            </label>
          </section>

          <section className="settings-section">
            <div className="section-title">
              <Cloud size={16} />
              <span>Google Drive Picker &amp; เซฟกลับขึ้น Google Drive (OAuth2)</span>
            </div>
            <label className="field">
              <span>Google OAuth Client ID</span>
              <input
                type="text"
                placeholder="123456789-xxxx.apps.googleusercontent.com"
                value={form.googleClientId}
                onChange={(e) => setForm({ ...form, googleClientId: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Google API Key (สำหรับ Picker)</span>
              <input
                type="password"
                placeholder="AIzaSy..."
                value={form.googleApiKey}
                onChange={(e) => setForm({ ...form, googleApiKey: e.target.value })}
              />
            </label>

            <button
              type="button"
              className="guide-toggle"
              onClick={() => setShowGuide((v) => !v)}
            >
              <span>วิธีสร้าง Google OAuth Client ID &amp; API Key (ทีละขั้นตอน)</span>
              {showGuide ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>

            {showGuide && (
              <ol className="setup-guide">
                <li>
                  ไปที่{' '}
                  <a href="https://console.cloud.google.com/" target="_blank" rel="noreferrer">
                    Google Cloud Console
                  </a>{' '}
                  สร้างโปรเจกต์ใหม่ (ฟรี)
                </li>
                <li>
                  เปิดใช้งาน APIs 2 ตัวในเมนู <strong>APIs &amp; Services → Library</strong>:{' '}
                  <code>Google Drive API</code> และ <code>Google Picker API</code>
                </li>
                <li>
                  ไปที่ <strong>OAuth consent screen</strong> เลือก External, ใส่ชื่อแอป แล้วเพิ่มอีเมลของคุณใน{' '}
                  <strong>Test users</strong>
                </li>
                <li>
                  ไปที่ <strong>Credentials → Create Credentials → OAuth client ID</strong> เลือก{' '}
                  <code>Web application</code> และเพิ่ม Authorized JavaScript origins:{' '}
                  <code>http://localhost:3000</code> (และ <code>http://localhost:5173</code> หากใช้ dev mode)
                </li>
                <li>
                  สร้าง <strong>API Key</strong> เพิ่มอีก 1 อัน แล้วนำทั้ง Client ID และ API Key มาวางด้านบน
                </li>
              </ol>
            )}
          </section>

          <section className="settings-section">
            <div className="section-title">
              <FolderCog size={16} />
              <span>การบันทึกไฟล์ลงเครื่อง</span>
            </div>
            <label className="field">
              <span>เมื่อมีไฟล์ชื่อซ้ำในโฟลเดอร์ปลายทาง</span>
              <select
                value={form.conflictMode}
                onChange={(e) => setForm({ ...form, conflictMode: e.target.value })}
              >
                <option value="rename">เติมเลขต่อท้ายอัตโนมัติ เช่น file (1).md (ปลอดภัยกว่า)</option>
                <option value="overwrite">เขียนทับไฟล์เดิมทันที (Overwrite)</option>
              </select>
            </label>
          </section>

          <div className="modal-footer">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              ยกเลิก
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <Save size={16} />
              <span>{saving ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่า'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

