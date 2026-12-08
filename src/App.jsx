import React, { useEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import {
  FileText,
  Upload,
  Cloud,
  Link2,
  Sparkles,
  Cpu,
  FolderOpen,
  Save,
  Download,
  Copy,
  Check,
  Trash2,
  Settings,
  Sun,
  Moon,
  Play,
  AlertTriangle,
  Loader2,
  CheckCircle2,
  XCircle,
  CloudUpload,
  FileArchive,
  Eye,
  Code2,
} from 'lucide-react';
import SettingsModal from './components/SettingsModal.jsx';
import {
  requestGoogleAccessToken,
  openGoogleDrivePdfPicker,
  openGoogleDriveFolderPicker,
  uploadMarkdownToGoogleDrive,
} from './utils/googleDriveClient.js';

function createQueueId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem('pdf2md-theme') || 'dark');
  const [config, setConfig] = useState({
    lastOutputDir: '',
    conflictMode: 'rename',
    geminiApiKey: '',
    geminiModel: 'gemini-flash-lite-latest',
    googleClientId: '',
    googleApiKey: '',
    defaultOptions: {
      includeFrontmatter: true,
      includePageMarkers: true,
      normalizeWhitespace: true,
    },
  });

  const [sourceTab, setSourceTab] = useState('local'); // 'local' | 'drive-picker' | 'drive-link'
  const [mode, setMode] = useState('local'); // 'local' | 'ai'
  const [options, setOptions] = useState({
    includeFrontmatter: true,
    includePageMarkers: true,
    normalizeWhitespace: true,
  });

  const [queue, setQueue] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [driveLinksInput, setDriveLinksInput] = useState('');
  const [outputDir, setOutputDir] = useState('');
  const [previewTab, setPreviewTab] = useState('raw'); // 'raw' | 'rendered'
  const [isDragging, setIsDragging] = useState(false);
  const [isConverting, setIsConverting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [googleToken, setGoogleToken] = useState(null);
  const [toast, setToast] = useState(null);

  const fileInputRef = useRef(null);
  const toastTimerRef = useRef(null);

  const showToast = (message, type = 'info') => {
    setToast({ message, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4200);
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('pdf2md-theme', theme);
  }, [theme]);

  useEffect(() => {
    fetch('/api/config')
      .then((r) => r.json())
      .then((data) => {
        setConfig(data);
        if (data.lastOutputDir) setOutputDir(data.lastOutputDir);
        if (data.defaultOptions) setOptions(data.defaultOptions);
      })
      .catch(() => {});
  }, []);

  const selectedItem = useMemo(
    () => queue.find((item) => item.id === selectedId) || queue[0] || null,
    [queue, selectedId]
  );

  const doneItems = useMemo(() => queue.filter((item) => item.status === 'done'), [queue]);

  const renderedHtml = useMemo(() => {
    if (!selectedItem?.markdown) return '';
    // Strip YAML frontmatter for cleaner rendered preview
    const body = selectedItem.markdown.replace(/^---\n[\s\S]*?\n---\n*/, '');
    return marked.parse(body, { gfm: true, breaks: true });
  }, [selectedItem?.markdown]);

  const handleSaveConfig = async (partial) => {
    const res = await fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(partial),
    });
    const updated = await res.json();
    setConfig(updated);
    showToast('บันทึกการตั้งค่าเรียบร้อยแล้ว', 'success');
  };

  const addLocalFiles = (fileList) => {
    const pdfs = Array.from(fileList || []).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (!pdfs.length) {
      showToast('กรุณาเลือกไฟล์นามสกุล .pdf เท่านั้น', 'error');
      return;
    }
    const newItems = pdfs.map((file) => ({
      id: createQueueId(),
      sourceType: 'local',
      name: file.name,
      file,
      status: 'pending',
      outputName: file.name.replace(/\.pdf$/i, '') + '.md',
      markdown: '',
      stats: null,
      warning: null,
      error: null,
    }));
    setQueue((prev) => [...prev, ...newItems]);
    if (!selectedId && newItems[0]) setSelectedId(newItems[0].id);
    showToast(`เพิ่ม ${newItems.length} ไฟล์เข้าคิวแล้ว`, 'info');
  };

  const handleAddDriveLinks = () => {
    const lines = driveLinksInput
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) {
      showToast('กรุณาวางลิงก์ Google Drive อย่างน้อย 1 ลิงก์', 'error');
      return;
    }
    const newItems = lines.map((url, idx) => ({
      id: createQueueId(),
      sourceType: 'drive-link',
      name: `Google Drive Link #${idx + 1}`,
      url,
      status: 'pending',
      outputName: `gdrive-${idx + 1}.md`,
      markdown: '',
      stats: null,
      warning: null,
      error: null,
    }));
    setQueue((prev) => [...prev, ...newItems]);
    if (!selectedId && newItems[0]) setSelectedId(newItems[0].id);
    setDriveLinksInput('');
    showToast(`เพิ่ม ${newItems.length} ลิงก์จาก Google Drive เข้าคิวแล้ว`, 'info');
  };

  const ensureGoogleToken = async () => {
    if (googleToken) return googleToken;
    const token = await requestGoogleAccessToken(config.googleClientId);
    setGoogleToken(token);
    return token;
  };

  const handleOpenDrivePicker = async () => {
    try {
      const token = await ensureGoogleToken();
      const docs = await openGoogleDrivePdfPicker({
        accessToken: token,
        apiKey: config.googleApiKey,
      });
      if (!docs.length) return;
      const newItems = docs.map((doc) => ({
        id: createQueueId(),
        sourceType: 'drive-oauth',
        name: doc.name,
        fileId: doc.fileId,
        status: 'pending',
        outputName: doc.name.replace(/\.pdf$/i, '') + '.md',
        markdown: '',
        stats: null,
        warning: null,
        error: null,
      }));
      setQueue((prev) => [...prev, ...newItems]);
      if (!selectedId && newItems[0]) setSelectedId(newItems[0].id);
      showToast(`เลือก ${newItems.length} ไฟล์จาก Google Drive แล้ว`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
      if (err.message.includes('Settings')) setShowSettings(true);
    }
  };

  const convertSingleItem = async (item, overrideMode = null) => {
    const activeMode = overrideMode || mode;
    setQueue((prev) =>
      prev.map((q) =>
        q.id === item.id ? { ...q, status: 'converting', error: null, warning: null } : q
      )
    );

    try {
      let res;
      if (item.sourceType === 'local') {
        const formData = new FormData();
        formData.append('file', item.file);
        formData.append('mode', activeMode);
        formData.append('options', JSON.stringify(options));
        res = await fetch('/api/convert/local', { method: 'POST', body: formData });
      } else if (item.sourceType === 'drive-link') {
        res = await fetch('/api/convert/drive-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: item.url, mode: activeMode, options }),
        });
      } else if (item.sourceType === 'drive-oauth') {
        const token = await ensureGoogleToken();
        res = await fetch('/api/convert/drive-oauth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileId: item.fileId,
            accessToken: token,
            filename: item.name,
            mode: activeMode,
            options,
          }),
        });
      }

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'การแปลงไฟล์ล้มเหลว');

      setQueue((prev) =>
        prev.map((q) =>
          q.id === item.id
            ? {
                ...q,
                name: data.filename || q.name,
                outputName: data.suggestedOutputName || q.outputName,
                status: 'done',
                markdown: data.markdown,
                stats: data.stats,
                warning: data.warning,
                isLikelyScanned: data.isLikelyScanned,
                engine: data.engine,
                error: null,
              }
            : q
        )
      );
      setSelectedId(item.id);
      return true;
    } catch (err) {
      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, status: 'error', error: err.message } : q))
      );
      return false;
    }
  };

  const handleConvertAll = async () => {
    const targets = queue.filter((q) => q.status === 'pending' || q.status === 'error');
    const itemsToRun = targets.length > 0 ? targets : queue;
    if (!itemsToRun.length) return;

    setIsConverting(true);
    let okCount = 0;
    for (const item of itemsToRun) {
      const ok = await convertSingleItem(item);
      if (ok) okCount++;
    }
    setIsConverting(false);
    showToast(
      `แปลงเสร็จสิ้น ${okCount}/${itemsToRun.length} ไฟล์`,
      okCount === itemsToRun.length ? 'success' : 'error'
    );
  };

  const handlePickWindowsFolder = async () => {
    try {
      const res = await fetch('/api/system/pick-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initialDir: outputDir }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ไม่สามารถเปิดหน้าต่างเลือกโฟลเดอร์ได้');
      if (!data.cancelled && data.folderPath) {
        setOutputDir(data.folderPath);
        showToast(`เลือกโฟลเดอร์ปลายทาง: ${data.folderPath}`, 'success');
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleSaveToLocalFolder = async (itemsToSave) => {
    if (!itemsToSave.length) return;
    if (!outputDir.trim()) {
      showToast('กรุณาเลือกหรือระบุโฟลเดอร์ปลายทางก่อนบันทึกครับ', 'error');
      return;
    }
    setIsSaving(true);
    try {
      const res = await fetch('/api/save/local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outputDir: outputDir.trim(),
          conflictMode: config.conflictMode,
          files: itemsToSave.map((item) => ({
            filename: item.outputName,
            content: item.markdown,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'บันทึกไฟล์ไม่สำเร็จ');
      showToast(
        `บันทึก ${data.saved.length} ไฟล์ไปที่ ${data.outputDir} เรียบร้อยแล้ว`,
        'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveToGoogleDrive = async (itemsToSave) => {
    if (!itemsToSave.length) return;
    try {
      const token = await ensureGoogleToken();
      let folderId = null;
      let folderName = 'My Drive';
      if (config.googleApiKey) {
        const picked = await openGoogleDriveFolderPicker({
          accessToken: token,
          apiKey: config.googleApiKey,
        });
        if (picked) {
          folderId = picked.id;
          folderName = picked.name;
        }
      }

      setIsSaving(true);
      for (const item of itemsToSave) {
        await uploadMarkdownToGoogleDrive({
          accessToken: token,
          filename: item.outputName,
          content: item.markdown,
          folderId,
        });
      }
      showToast(
        `อัปโหลด ${itemsToSave.length} ไฟล์ขึ้น Google Drive (${folderName}) เรียบร้อยแล้ว`,
        'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
      if (err.message.includes('Settings')) setShowSettings(true);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDownloadSingle = (item) => {
    const blob = new Blob([item.markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = item.outputName.endsWith('.md') ? item.outputName : `${item.outputName}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadZip = async () => {
    if (!doneItems.length) return;
    try {
      const res = await fetch('/api/export/zip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          files: doneItems.map((i) => ({ filename: i.outputName, content: i.markdown })),
        }),
      });
      if (!res.ok) throw new Error('สร้างไฟล์ ZIP ไม่สำเร็จ');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'pdf2md-export.zip';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleCopyMarkdown = async () => {
    if (!selectedItem?.markdown) return;
    await navigator.clipboard.writeText(selectedItem.markdown);
    setCopied(true);
    showToast('คัดลอก Markdown ลงคลิปบอร์ดแล้ว', 'success');
    setTimeout(() => setCopied(false), 2000);
  };

  const updateSelectedField = (field, value) => {
    if (!selectedItem) return;
    setQueue((prev) =>
      prev.map((item) => (item.id === selectedItem.id ? { ...item, [field]: value } : item))
    );
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">
            <FileText size={20} />
          </div>
          <div>
            <h1>PDF2MD</h1>
            <span>แปลง PDF เป็น Markdown สำหรับ AI</span>
          </div>
        </div>

        <div className="topbar-actions">
          {googleToken ? (
            <span className="pill pill-success">
              <Cloud size={14} /> เชื่อมต่อ Google Drive แล้ว
            </span>
          ) : (
            <button
              className="btn btn-ghost btn-sm"
              onClick={async () => {
                try {
                  await ensureGoogleToken();
                  showToast('เชื่อมต่อ Google Drive เรียบร้อยแล้ว', 'success');
                } catch (err) {
                  showToast(err.message, 'error');
                  if (err.message.includes('Settings')) setShowSettings(true);
                }
              }}
            >
              <Cloud size={15} /> เชื่อมต่อ Google Drive
            </button>
          )}

          <button
            className="icon-btn"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            title="สลับธีมสี"
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>

          <button className="btn btn-secondary btn-sm" onClick={() => setShowSettings(true)}>
            <Settings size={15} />
            <span>ตั้งค่า (API Keys)</span>
          </button>
        </div>
      </header>

      <main className="workspace">
        {/* LEFT COLUMN: INPUT, OPTIONS, QUEUE */}
        <section className="panel left-panel">
          <div className="tabs">
            <button
              className={`tab ${sourceTab === 'local' ? 'active' : ''}`}
              onClick={() => setSourceTab('local')}
            >
              <Upload size={15} /> จากเครื่องคอมฯ
            </button>
            <button
              className={`tab ${sourceTab === 'drive-picker' ? 'active' : ''}`}
              onClick={() => setSourceTab('drive-picker')}
            >
              <Cloud size={15} /> Google Drive
            </button>
            <button
              className={`tab ${sourceTab === 'drive-link' ? 'active' : ''}`}
              onClick={() => setSourceTab('drive-link')}
            >
              <Link2 size={15} /> วางลิงก์ Drive
            </button>
          </div>

          {sourceTab === 'local' && (
            <div
              className={`dropzone ${isDragging ? 'dragging' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                addLocalFiles(e.dataTransfer.files);
              }}
              onClick={() => fileInputRef.current?.click()}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,.pdf"
                multiple
                hidden
                onChange={(e) => {
                  addLocalFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <Upload size={28} className="dropzone-icon" />
              <p className="dropzone-title">ลากไฟล์ PDF มาวางที่นี่ หรือคลิกเพื่อเลือกไฟล์</p>
              <span className="dropzone-sub">รองรับเลือกหลายไฟล์พร้อมกัน (Batch) สูงสุด 50 MB/ไฟล์</span>
            </div>
          )}

          {sourceTab === 'drive-picker' && (
            <div className="drive-box">
              <Cloud size={28} className="dropzone-icon" />
              <p className="dropzone-title">เลือกไฟล์ PDF โดยตรงจาก Google Drive ส่วนตัว</p>
              <span className="dropzone-sub">
                รองรับเลือกหลายไฟล์พร้อมกันจาก My Drive และ Shared Drives
              </span>
              <button className="btn btn-primary" onClick={handleOpenDrivePicker}>
                <Cloud size={16} /> เปิด Google Drive Picker
              </button>
            </div>
          )}

          {sourceTab === 'drive-link' && (
            <div className="drive-link-box">
              <textarea
                rows={3}
                placeholder="วางลิงก์ Google Drive ที่นี่ (รองรับหลายลิงก์ แยกทีละบรรทัด)&#10;เช่น https://drive.google.com/file/d/xxxx/view"
                value={driveLinksInput}
                onChange={(e) => setDriveLinksInput(e.target.value)}
              />
              <div className="drive-link-footer">
                <small>ใช้ได้ทันทีกับไฟล์ที่เปิดแชร์แบบ "ทุกคนที่มีลิงก์"</small>
                <button className="btn btn-primary btn-sm" onClick={handleAddDriveLinks}>
                  เพิ่มเข้าคิว
                </button>
              </div>
            </div>
          )}

          {/* CONVERSION ENGINE & AI FORMAT OPTIONS */}
          <div className="card-block">
            <div className="block-label">โหมดการแปลงไฟล์</div>
            <div className="mode-grid">
              <button
                className={`mode-card ${mode === 'local' ? 'active' : ''}`}
                onClick={() => setMode('local')}
              >
                <Cpu size={18} />
                <div>
                  <strong>Local Fast (ฟรี)</strong>
                  <span>แปลงในเครื่อง เร็ว ออฟไลน์</span>
                </div>
              </button>
              <button
                className={`mode-card ${mode === 'ai' ? 'active' : ''}`}
                onClick={() => setMode('ai')}
              >
                <Sparkles size={18} />
                <div>
                  <strong>AI Mode (Gemini)</strong>
                  <span>แม่นยำกับไฟล์สแกน/ตาราง/ภาษาไทย</span>
                </div>
              </button>
            </div>

            <div className="block-label" style={{ marginTop: 14 }}>
              โครงสร้าง Markdown สำหรับ AI
            </div>
            <div className="toggles">
              <label className="toggle-item">
                <input
                  type="checkbox"
                  checked={options.includeFrontmatter}
                  onChange={(e) =>
                    setOptions({ ...options, includeFrontmatter: e.target.checked })
                  }
                />
                <span>ใส่ YAML Frontmatter (Metadata &amp; Token)</span>
              </label>
              <label className="toggle-item">
                <input
                  type="checkbox"
                  checked={options.includePageMarkers}
                  onChange={(e) =>
                    setOptions({ ...options, includePageMarkers: e.target.checked })
                  }
                />
                <span>ใส่ตัวคั่นหน้า &lt;!-- Page N --&gt;</span>
              </label>
              <label className="toggle-item">
                <input
                  type="checkbox"
                  checked={options.normalizeWhitespace}
                  onChange={(e) =>
                    setOptions({ ...options, normalizeWhitespace: e.target.checked })
                  }
                />
                <span>ทำความสะอาดช่องว่าง &amp; สระภาษาไทย</span>
              </label>
            </div>
          </div>

          {/* QUEUE LIST */}
          <div className="queue-section">
            <div className="queue-header">
              <span>รายการไฟล์ในคิว ({queue.length})</span>
              <div className="queue-actions">
                {queue.length > 0 && (
                  <button
                    className="btn btn-ghost btn-xs"
                    onClick={() => {
                      setQueue([]);
                      setSelectedId(null);
                    }}
                    disabled={isConverting}
                  >
                    ล้างคิว
                  </button>
                )}
                <button
                  className="btn btn-primary btn-sm"
                  disabled={!queue.length || isConverting}
                  onClick={handleConvertAll}
                >
                  {isConverting ? (
                    <>
                      <Loader2 size={15} className="spin" /> กำลังแปลง...
                    </>
                  ) : (
                    <>
                      <Play size={15} /> แปลงทั้งหมด
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="queue-list">
              {queue.length === 0 ? (
                <div className="empty-queue">ยังไม่มีไฟล์ PDF ในคิว</div>
              ) : (
                queue.map((item) => (
                  <div
                    key={item.id}
                    className={`queue-item ${selectedItem?.id === item.id ? 'selected' : ''}`}
                    onClick={() => setSelectedId(item.id)}
                  >
                    <div className="queue-status-icon">
                      {item.status === 'converting' && <Loader2 size={16} className="spin accent" />}
                      {item.status === 'done' && <CheckCircle2 size={16} className="ok" />}
                      {item.status === 'error' && <XCircle size={16} className="err" />}
                      {item.status === 'pending' && <FileText size={16} className="muted" />}
                    </div>
                    <div className="queue-info">
                      <div className="queue-name" title={item.name}>
                        {item.name}
                      </div>
                      <div className="queue-meta">
                        <span>
                          {item.sourceType === 'local'
                            ? 'เครื่องคอมฯ'
                            : item.sourceType === 'drive-oauth'
                            ? 'Google Drive'
                            : 'Drive Link'}
                        </span>
                        {item.stats && <span>• ~{item.stats.estimatedTokens.toLocaleString()} tokens</span>}
                        {item.error && <span className="err-text">• {item.error}</span>}
                      </div>
                    </div>
                    <button
                      className="icon-btn-sm"
                      title="ลบออกจากคิว"
                      onClick={(e) => {
                        e.stopPropagation();
                        setQueue((prev) => prev.filter((q) => q.id !== item.id));
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN: OUTPUT DESTINATION & PREVIEW */}
        <section className="panel right-panel">
          {/* OUTPUT FOLDER BAR */}
          <div className="output-bar">
            <div className="output-path-group">
              <label>โฟลเดอร์ปลายทางสำหรับบันทึกไฟล์ .md</label>
              <div className="path-input-row">
                <input
                  type="text"
                  placeholder="เช่น C:\Users\...\Documents\AI-Markdown"
                  value={outputDir}
                  onChange={(e) => setOutputDir(e.target.value)}
                />
                <button className="btn btn-secondary" onClick={handlePickWindowsFolder}>
                  <FolderOpen size={16} />
                  <span>เลือกโฟลเดอร์...</span>
                </button>
              </div>
            </div>

            <div className="save-actions-row">
              <button
                className="btn btn-primary"
                disabled={!selectedItem || selectedItem.status !== 'done' || isSaving}
                onClick={() => handleSaveToLocalFolder([selectedItem])}
              >
                <Save size={15} />
                <span>เซฟไฟล์นี้ลงโฟลเดอร์</span>
              </button>

              {doneItems.length > 1 && (
                <button
                  className="btn btn-secondary"
                  disabled={isSaving}
                  onClick={() => handleSaveToLocalFolder(doneItems)}
                >
                  <Save size={15} />
                  <span>เซฟทั้งหมด ({doneItems.length} ไฟล์)</span>
                </button>
              )}

              <button
                className="btn btn-ghost"
                disabled={!doneItems.length || isSaving}
                onClick={() =>
                  handleSaveToGoogleDrive(
                    selectedItem?.status === 'done' ? [selectedItem] : doneItems
                  )
                }
                title="อัปโหลดไฟล์ .md กลับขึ้น Google Drive"
              >
                <CloudUpload size={15} />
                <span>เซฟขึ้น Google Drive</span>
              </button>
            </div>
          </div>

          {/* PREVIEW AREA */}
          {!selectedItem || selectedItem.status !== 'done' ? (
            <div className="preview-empty">
              <FileText size={40} className="muted" />
              <h3>พร้อมแปลงไฟล์ PDF เป็น Markdown สำหรับ AI</h3>
              <p>
                เลือกไฟล์ PDF จากเครื่องหรือ Google Drive ทางซ้าย แล้วกด{' '}
                <strong>แปลงทั้งหมด</strong> เพื่อดูผลลัพธ์ แก้ไข และบันทึกลงโฟลเดอร์ที่ต้องการ
              </p>
            </div>
          ) : (
            <div className="preview-container">
              {selectedItem.warning && (
                <div className="warning-banner">
                  <AlertTriangle size={16} />
                  <span>{selectedItem.warning}</span>
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() => convertSingleItem(selectedItem, 'ai')}
                    disabled={isConverting}
                  >
                    <Sparkles size={14} /> แปลงใหม่ด้วย AI Mode
                  </button>
                </div>
              )}

              <div className="preview-toolbar">
                <div className="filename-edit">
                  <span>ชื่อไฟล์:</span>
                  <input
                    type="text"
                    value={selectedItem.outputName}
                    onChange={(e) => updateSelectedField('outputName', e.target.value)}
                  />
                </div>

                <div className="preview-toolbar-right">
                  <div className="segmented">
                    <button
                      className={previewTab === 'raw' ? 'active' : ''}
                      onClick={() => setPreviewTab('raw')}
                    >
                      <Code2 size={14} /> Raw MD
                    </button>
                    <button
                      className={previewTab === 'rendered' ? 'active' : ''}
                      onClick={() => setPreviewTab('rendered')}
                    >
                      <Eye size={14} /> Preview
                    </button>
                  </div>

                  <button className="btn btn-ghost btn-sm" onClick={handleCopyMarkdown}>
                    {copied ? <Check size={14} /> : <Copy size={14} />}
                    <span>{copied ? 'คัดลอกแล้ว' : 'Copy'}</span>
                  </button>

                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => handleDownloadSingle(selectedItem)}
                  >
                    <Download size={14} />
                    <span>.md</span>
                  </button>

                  {doneItems.length > 1 && (
                    <button className="btn btn-ghost btn-sm" onClick={handleDownloadZip}>
                      <FileArchive size={14} />
                      <span>ZIP ({doneItems.length})</span>
                    </button>
                  )}
                </div>
              </div>

              {selectedItem.stats && (
                <div className="stats-bar">
                  <span>
                    หน้า: <strong>{selectedItem.stats.pages}</strong>
                  </span>
                  <span>
                    ตัวอักษร: <strong>{selectedItem.stats.characters.toLocaleString()}</strong>
                  </span>
                  <span>
                    คำ (โดยประมาณ): <strong>{selectedItem.stats.words.toLocaleString()}</strong>
                  </span>
                  <span className="token-pill">
                    AI Tokens: <strong>~{selectedItem.stats.estimatedTokens.toLocaleString()}</strong>
                  </span>
                  <span className="engine-pill">
                    Engine: {selectedItem.engine === 'ai' ? 'Gemini AI' : 'Local Fast'}
                  </span>
                </div>
              )}

              {previewTab === 'raw' ? (
                <textarea
                  className="md-editor"
                  value={selectedItem.markdown}
                  onChange={(e) => updateSelectedField('markdown', e.target.value)}
                  spellCheck={false}
                />
              ) : (
                <div
                  className="md-rendered"
                  dangerouslySetInnerHTML={{ __html: renderedHtml }}
                />
              )}
            </div>
          )}
        </section>
      </main>

      {showSettings && (
        <SettingsModal
          config={config}
          onSave={handleSaveConfig}
          onClose={() => setShowSettings(false)}
        />
      )}

      {toast && <div className={`toast toast-${toast.type}`}>{toast.message}</div>}
    </div>
  );
}

