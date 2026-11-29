import { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  FileUp,
  Folder,
  FileCode2,
  X,
  ArrowLeft,
  CheckCircle2,
  LogOut,
  Loader2,
  Sparkles,
  AlertCircle,
} from 'lucide-react';
import {
  disconnectDropbox,
  downloadDropboxFile,
  getDropboxAppKey,
  isDropboxConnected,
  listDropboxFolder,
  startDropboxAuth,
  type DropboxEntry,
} from '../storage/dropbox';

interface ImportModalProps {
  open: boolean;
  onClose?: () => void;
  onLoadBuffer: (buffer: ArrayBuffer, fileName: string, source: 'local' | 'dropbox' | 'dev', dropboxPath?: string) => Promise<void>;
  hasLoadedData: boolean;
}

export function ImportModal({ open, onClose, onLoadBuffer, hasLoadedData }: ImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<'local' | 'dropbox'>('local');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Dropbox state
  const [appKey, setAppKey] = useState(() => getDropboxAppKey());
  const [connected, setConnected] = useState(() => isDropboxConnected());
  const [currentPath, setCurrentPath] = useState('');
  const [entries, setEntries] = useState<DropboxEntry[]>([]);
  const [loadingFolder, setLoadingFolder] = useState(false);

  useEffect(() => {
    if (open && tab === 'dropbox' && connected) {
      void loadFolder(currentPath);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab, connected]);

  if (!open) return null;

  const loadFolder = async (path: string) => {
    setLoadingFolder(true);
    setError(null);
    try {
      const list = await listDropboxFolder(path);
      setEntries(list);
      setCurrentPath(path);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingFolder(false);
    }
  };

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      const buf = await file.arrayBuffer();
      await onLoadBuffer(buf, file.name, 'local');
      onClose?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleDropboxSelect = async (entry: DropboxEntry) => {
    if (entry.tag === 'folder') {
      await loadFolder(entry.pathLower);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { buffer, fileName } = await downloadDropboxFile(entry.pathLower);
      await onLoadBuffer(buffer, fileName, 'dropbox', entry.pathLower);
      onClose?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleConnectDropbox = async () => {
    setError(null);
    try {
      await startDropboxAuth(appKey);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleDisconnect = () => {
    disconnectDropbox();
    setConnected(false);
    setEntries([]);
  };

  const handleLoadDevFile = async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch('/__dev/local-portfolio');
      if (!resp.ok) throw new Error('Keine lokale .portfolio Datei im Workspace gefunden.');
      const rawHeader = resp.headers.get('X-Portfolio-Filename');
      const fileName = rawHeader ? decodeURIComponent(rawHeader) : 'local.portfolio';
      const buf = await resp.arrayBuffer();
      await onLoadBuffer(buf, fileName, 'dev');
      onClose?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const goParentFolder = () => {
    const parts = currentPath.split('/').filter(Boolean);
    parts.pop();
    const parent = parts.length > 0 ? '/' + parts.join('/') : '';
    void loadFolder(parent);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-slate-900 border border-slate-800 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div>
            <h2 className="text-base font-bold text-slate-100">Portfolio-Datei laden</h2>
            <p className="text-xs text-slate-400">
              100 % lokal im Browser — deine Daten verlassen dein Gerät nicht.
            </p>
          </div>
          {hasLoadedData && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              aria-label="Schließen"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Source tabs */}
        <div className="grid grid-cols-2 gap-2 p-4 pb-2">
          <button
            type="button"
            onClick={() => setTab('local')}
            className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-sm font-semibold transition-colors ${
              tab === 'local'
                ? 'bg-indigo-500 text-white'
                : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <FileUp className="w-4 h-4" />
            Datei / Gerät
          </button>
          <button
            type="button"
            onClick={() => setTab('dropbox')}
            className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-sm font-semibold transition-colors ${
              tab === 'dropbox'
                ? 'bg-sky-500 text-white'
                : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Cloud className="w-4 h-4" />
            Dropbox Sync
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto space-y-4 flex-1">
          {error && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {tab === 'local' ? (
            <div className="space-y-3">
              <input
                ref={fileInputRef}
                type="file"
                accept=".portfolio,.xml,text/xml,application/xml,application/octet-stream,application/zip"
                className="hidden"
                onChange={(e) => void handleFileChange(e.target.files?.[0])}
              />
              <button
                type="button"
                disabled={loading}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleFileChange(e.dataTransfer.files?.[0]);
                }}
                className="w-full rounded-2xl border-2 border-dashed border-slate-700 hover:border-indigo-400 bg-slate-950/60 p-8 flex flex-col items-center justify-center gap-2.5 text-center transition-colors"
              >
                {loading ? (
                  <Loader2 className="w-8 h-8 text-indigo-400 animate-spin" />
                ) : (
                  <FileUp className="w-8 h-8 text-indigo-400" />
                )}
                <span className="text-sm font-semibold text-slate-100">
                  {loading ? 'Datei wird geparst…' : '.xml oder .portfolio Datei auswählen'}
                </span>
                <span className="text-xs text-slate-400 max-w-xs">
                  Auf Android kannst du im Dateiauswahl-Dialog direkt Dropbox, Google Drive oder lokale Dateien wählen.
                </span>
              </button>

              {import.meta.env.DEV && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleLoadDevFile()}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-sm font-semibold transition-colors"
                >
                  <Sparkles className="w-4 h-4" />
                  Lokale Workspace-Datei laden (Dev-Modus)
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {!connected ? (
                <div className="space-y-3">
                  <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3.5 text-xs text-slate-300 space-y-1.5">
                    <p className="font-semibold text-slate-100">Direkter 1-Klick Dropbox Sync (OAuth2 PKCE)</p>
                    <ol className="list-decimal list-inside space-y-1 text-slate-400">
                      <li>
                        Erstelle kostenlos eine App unter{' '}
                        <span className="text-sky-400">dropbox.com/developers/apps</span> (Scoped Access → Full Dropbox).
                      </li>
                      <li>
                        Aktiviere unter <em>Permissions</em>: <code className="text-slate-200">files.metadata.read</code> &amp;{' '}
                        <code className="text-slate-200">files.content.read</code>.
                      </li>
                      <li>
                        Trage als Redirect URI ein:{' '}
                        <code className="text-sky-300 break-all">
                          {window.location.origin}
                          {window.location.pathname}
                        </code>
                      </li>
                    </ol>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-slate-300" htmlFor="dropbox-app-key">
                      Dropbox App Key
                    </label>
                    <input
                      id="dropbox-app-key"
                      type="text"
                      value={appKey}
                      onChange={(e) => setAppKey(e.target.value)}
                      placeholder="z. B. 8x9k2m1n4p5q6r7"
                      className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleConnectDropbox()}
                    className="w-full py-2.5 px-4 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-sm transition-colors flex items-center justify-center gap-2"
                  >
                    <Cloud className="w-4 h-4" />
                    Mit Dropbox verbinden
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs text-emerald-400 font-medium">
                      <CheckCircle2 className="w-4 h-4" />
                      Dropbox verbunden
                    </div>
                    <button
                      type="button"
                      onClick={handleDisconnect}
                      className="text-xs text-slate-400 hover:text-rose-400 flex items-center gap-1"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Trennen
                    </button>
                  </div>

                  {/* Breadcrumb */}
                  <div className="flex items-center gap-2 bg-slate-950/70 rounded-xl px-3 py-2 border border-slate-800 text-xs">
                    {currentPath && (
                      <button
                        type="button"
                        onClick={goParentFolder}
                        className="p-1 rounded-lg hover:bg-slate-800 text-slate-300"
                        aria-label="Übergeordneter Ordner"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <span className="text-slate-300 truncate font-mono">
                      {currentPath || '/ (Dropbox Root)'}
                    </span>
                  </div>

                  {/* Folder listing */}
                  <div className="rounded-2xl bg-slate-950/60 border border-slate-800 divide-y divide-slate-800/70 max-h-64 overflow-y-auto">
                    {loadingFolder || loading ? (
                      <div className="p-6 flex items-center justify-center gap-2 text-xs text-slate-400">
                        <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                        {loading ? 'Lade Portfolio-Datei…' : 'Lade Ordner…'}
                      </div>
                    ) : entries.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-400">
                        Keine Ordner oder .xml / .portfolio Dateien in diesem Verzeichnis.
                      </div>
                    ) : (
                      entries.map((entry) => (
                        <button
                          key={entry.pathLower}
                          type="button"
                          onClick={() => void handleDropboxSelect(entry)}
                          className="w-full px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-slate-800/60 text-left transition-colors"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {entry.tag === 'folder' ? (
                              <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                            ) : (
                              <FileCode2 className="w-4 h-4 text-sky-400 shrink-0" />
                            )}
                            <span className="text-sm text-slate-100 truncate">{entry.name}</span>
                          </div>
                          {entry.size != null && (
                            <span className="text-[11px] text-slate-500 shrink-0 tabular-nums">
                              {(entry.size / 1024 / 1024).toFixed(2)} MB
                            </span>
                          )}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
