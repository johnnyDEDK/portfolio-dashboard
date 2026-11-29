/**
 * 100% Client-Side Dropbox OAuth2 PKCE integration.
 * Supports browsing Dropbox folders for `.portfolio` files and 1-tap refresh without any backend server.
 */

const LS_APP_KEY = 'pp_dropbox_app_key';
const LS_ACCESS_TOKEN = 'pp_dropbox_access_token';
const LS_REFRESH_TOKEN = 'pp_dropbox_refresh_token';
const LS_EXPIRES_AT = 'pp_dropbox_expires_at';
const LS_CODE_VERIFIER = 'pp_dropbox_code_verifier';
const LS_FILE_PATH = 'pp_dropbox_file_path';

export interface DropboxEntry {
  tag: 'file' | 'folder';
  name: string;
  pathLower: string;
  pathDisplay: string;
  size?: number;
  serverModified?: string;
}

export function getDropboxAppKey(): string {
  return localStorage.getItem(LS_APP_KEY) || import.meta.env.VITE_DROPBOX_APP_KEY || '';
}

export function setDropboxAppKey(appKey: string): void {
  localStorage.setItem(LS_APP_KEY, appKey.trim());
}

export function getSavedDropboxPath(): string {
  return localStorage.getItem(LS_FILE_PATH) || '';
}

export function setSavedDropboxPath(path: string): void {
  localStorage.setItem(LS_FILE_PATH, path);
}

export function isDropboxConnected(): boolean {
  return Boolean(localStorage.getItem(LS_ACCESS_TOKEN) || localStorage.getItem(LS_REFRESH_TOKEN));
}

export function disconnectDropbox(): void {
  localStorage.removeItem(LS_ACCESS_TOKEN);
  localStorage.removeItem(LS_REFRESH_TOKEN);
  localStorage.removeItem(LS_EXPIRES_AT);
  localStorage.removeItem(LS_CODE_VERIFIER);
}

function getRedirectUri(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let str = '';
  for (let i = 0; i < bytes.length; i++) {
    str += String.fromCharCode(bytes[i]);
  }
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function createPkcePair(): Promise<{ verifier: string; challenge: string }> {
  const randomBytes = new Uint8Array(64);
  crypto.getRandomValues(randomBytes);
  const verifier = base64UrlEncode(randomBytes);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = base64UrlEncode(new Uint8Array(digest));
  return { verifier, challenge };
}

/**
 * Initiates Dropbox OAuth2 PKCE redirect flow (with offline refresh token).
 */
export async function startDropboxAuth(appKey: string): Promise<void> {
  const trimmed = appKey.trim();
  if (!trimmed) {
    throw new Error('Bitte gib zuerst deinen Dropbox App Key ein.');
  }
  setDropboxAppKey(trimmed);

  const { verifier, challenge } = await createPkcePair();
  localStorage.setItem(LS_CODE_VERIFIER, verifier);

  const params = new URLSearchParams({
    client_id: trimmed,
    response_type: 'code',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    token_access_type: 'offline',
    redirect_uri: getRedirectUri(),
  });

  window.location.href = `https://www.dropbox.com/oauth2/authorize?${params.toString()}`;
}

/**
 * Completes OAuth2 PKCE callback if `?code=...` is present in the URL.
 * Returns true if a callback was handled.
 */
export async function handleDropboxAuthCallback(): Promise<boolean> {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('code');
  if (!code) return false;

  const verifier = localStorage.getItem(LS_CODE_VERIFIER);
  const appKey = getDropboxAppKey();
  if (!verifier || !appKey) return false;

  const body = new URLSearchParams({
    code,
    grant_type: 'authorization_code',
    client_id: appKey,
    code_verifier: verifier,
    redirect_uri: getRedirectUri(),
  });

  const resp = await fetch('https://api.dropboxapi.com/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Dropbox Anmeldung fehlgeschlagen: ${errText}`);
  }

  const data = (await resp.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
  };

  localStorage.setItem(LS_ACCESS_TOKEN, data.access_token);
  if (data.refresh_token) {
    localStorage.setItem(LS_REFRESH_TOKEN, data.refresh_token);
  }
  const expiresAt = Date.now() + (data.expires_in ?? 14400) * 1000 - 60_000;
  localStorage.setItem(LS_EXPIRES_AT, String(expiresAt));
  localStorage.removeItem(LS_CODE_VERIFIER);

  // Clean ?code=... from address bar
  url.searchParams.delete('code');
  window.history.replaceState({}, document.title, url.toString());
  return true;
}

async function getValidAccessToken(): Promise<string> {
  const accessToken = localStorage.getItem(LS_ACCESS_TOKEN);
  const expiresAt = Number(localStorage.getItem(LS_EXPIRES_AT) || '0');
  if (accessToken && Date.now() < expiresAt) {
    return accessToken;
  }

  const refreshToken = localStorage.getItem(LS_REFRESH_TOKEN);
  const appKey = getDropboxAppKey();
  if (!refreshToken || !appKey) {
    throw new Error('Dropbox-Sitzung abgelaufen. Bitte erneut verbinden.');
  }

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: appKey,
  });

  const resp = await fetch('https://api.dropboxapi.com/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!resp.ok) {
    disconnectDropbox();
    throw new Error('Dropbox Token-Erneuerung fehlgeschlagen. Bitte erneut verbinden.');
  }

  const data = (await resp.json()) as { access_token: string; expires_in?: number };
  localStorage.setItem(LS_ACCESS_TOKEN, data.access_token);
  localStorage.setItem(LS_EXPIRES_AT, String(Date.now() + (data.expires_in ?? 14400) * 1000 - 60_000));
  return data.access_token;
}

/**
 * Lists folders and `.portfolio` files at a given Dropbox path (`""` for root).
 */
export async function listDropboxFolder(path = ''): Promise<DropboxEntry[]> {
  const token = await getValidAccessToken();
  const resp = await fetch('https://api.dropboxapi.com/2/files/list_folder', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      path,
      include_deleted: false,
      include_mounted_folders: true,
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Dropbox Ordner konnte nicht geladen werden: ${errText}`);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = (await resp.json()) as { entries: any[] };
  return data.entries
    .filter((e) => {
      if (e['.tag'] === 'folder') return true;
      if (e['.tag'] !== 'file') return false;
      const lower = String(e.name).toLowerCase();
      return lower.endsWith('.portfolio') || lower.endsWith('.xml');
    })
    .map((e) => ({
      tag: e['.tag'] as 'file' | 'folder',
      name: String(e.name),
      pathLower: String(e.path_lower),
      pathDisplay: String(e.path_display),
      size: typeof e.size === 'number' ? e.size : undefined,
      serverModified: e.server_modified ? String(e.server_modified) : undefined,
    }))
    .sort((a, b) => {
      if (a.tag !== b.tag) return a.tag === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
}

/**
 * Downloads a `.portfolio` file directly from Dropbox into an ArrayBuffer.
 */
export async function downloadDropboxFile(path: string): Promise<{ buffer: ArrayBuffer; fileName: string }> {
  const token = await getValidAccessToken();
  const resp = await fetch('https://content.dropboxapi.com/2/files/download', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Dropbox-API-Arg': JSON.stringify({ path }),
    },
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Dropbox Download fehlgeschlagen: ${errText}`);
  }

  const buffer = await resp.arrayBuffer();
  const fileName = path.split('/').pop() || 'portfolio.portfolio';
  setSavedDropboxPath(path);
  return { buffer, fileName };
}
