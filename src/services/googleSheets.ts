import type { UserProfile } from '../types/index.ts';
import { getGoogleAccessToken } from './firebase.ts';

const MASTER_SHEET_ID_KEY = 'esp_master_sheet_id_v1';
const MASTER_SHEET_TITLE = 'ESP Members Master Sheet';

export const SHEET_HEADERS = [
  'User ID',
  'Full Name',
  'Username',
  'Phone',
  'Email',
  'Plan',
  'Fee (₹)',
  'Payment UTR',
  'Sponsor ID',
  'Account Type',
  'Status',
  'Rejection Reason',
  'Wallet (₹)',
  'Coins',
  'Registered Host',
  'Joined At',
  'Updated At',
];

export interface SheetMemberRow {
  rowNumber: number;
  userId: string;
  fullName: string;
  username: string;
  phone: string;
  email: string;
  plan: string;
  fee: string;
  paymentUtr: string;
  sponsorId: string;
  accountType: string;
  status: string;
  rejectionReason: string;
  balance: string;
  coins: string;
  registeredHost: string;
  joinedAt: string;
  updatedAt: string;
}

export function getSavedMasterSheetId(): string | null {
  try {
    return localStorage.getItem(MASTER_SHEET_ID_KEY) || null;
  } catch {
    return null;
  }
}

export function setSavedMasterSheetId(id: string): void {
  try {
    localStorage.setItem(MASTER_SHEET_ID_KEY, id);
  } catch {}
}

export function getMasterSheetUrl(sheetId?: string | null): string | null {
  const id = sheetId || getSavedMasterSheetId();
  return id ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit` : null;
}

function requireToken(): string {
  const token = getGoogleAccessToken();
  if (!token) {
    throw new Error('Google Sheets से जुड़ने के लिए कृपया पहले Google Admin Login करें।');
  }
  return token;
}

async function googleFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const token = requireToken();
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    let msg = `Google API त्रुटि (${res.status})`;
    try {
      const parsed = JSON.parse(errText);
      if (parsed?.error?.message) msg = parsed.error.message;
    } catch {}
    throw new Error(msg);
  }
  return res;
}

async function getFirstSheetTabTitle(spreadsheetId: string): Promise<{ tabTitle: string; spreadsheetTitle: string }> {
  const metaRes = await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=properties.title,sheets.properties`
  );
  const meta = await metaRes.json();
  const tabTitle = meta?.sheets?.[0]?.properties?.title || 'Members';
  const spreadsheetTitle = meta?.properties?.title || MASTER_SHEET_TITLE;
  return { tabTitle, spreadsheetTitle };
}

function escapeA1SheetName(tabTitle: string): string {
  return `'${tabTitle.replace(/'/g, "''")}'`;
}

export function userToSheetRowValues(u: Partial<UserProfile>): (string | number)[] {
  return [
    u.userId || u.id || '',
    u.fullName || '',
    u.username ? `@${String(u.username).replace(/^@+/, '')}` : '',
    u.phone || '',
    u.email || '',
    u.chosenServiceCode || (u.accountType === 'gamer' ? 'GAMING' : 'EMO'),
    Number(u.joiningFee ?? 0),
    u.paymentUtr || '',
    u.sponsorId || '',
    u.accountType || 'business',
    u.status || 'pending',
    u.rejectionReason || '',
    Number(u.balance ?? 0),
    Number(u.coins ?? 0),
    u.registeredFromHost || '',
    u.createdAt || u.joiningDate || '',
    u.updatedAt || new Date().toISOString(),
  ];
}

export async function findOrCreateMasterSheet(): Promise<{
  spreadsheetId: string;
  tabTitle: string;
  spreadsheetUrl: string;
  created: boolean;
}> {
  const savedId = getSavedMasterSheetId();
  if (savedId) {
    try {
      const { tabTitle } = await getFirstSheetTabTitle(savedId);
      return {
        spreadsheetId: savedId,
        tabTitle,
        spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(savedId)}/edit`,
        created: false,
      };
    } catch {
      // saved sheet deleted or inaccessible; search Drive next
    }
  }

  // Search existing file created by this app in Drive
  const q = encodeURIComponent(`name = '${MASTER_SHEET_TITLE}' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false`);
  const driveRes = await googleFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,webViewLink)&pageSize=5`
  );
  const driveData = await driveRes.json();
  const existing = Array.isArray(driveData?.files) && driveData.files[0];
  if (existing?.id) {
    setSavedMasterSheetId(existing.id);
    const { tabTitle } = await getFirstSheetTabTitle(existing.id);
    return {
      spreadsheetId: existing.id,
      tabTitle,
      spreadsheetUrl: existing.webViewLink || `https://docs.google.com/spreadsheets/d/${encodeURIComponent(existing.id)}/edit`,
      created: false,
    };
  }

  // Create fresh spreadsheet with explicit tab name "Members"
  const createRes = await googleFetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    body: JSON.stringify({
      properties: { title: MASTER_SHEET_TITLE },
      sheets: [
        {
          properties: {
            title: 'Members',
            gridProperties: { frozenRowCount: 1 },
          },
        },
      ],
    }),
  });
  const created = await createRes.json();
  const spreadsheetId = String(created.spreadsheetId || '');
  const tabTitle = created?.sheets?.[0]?.properties?.title || 'Members';
  if (!spreadsheetId) {
    throw new Error('Google Sheet बनाने में विफल रहा');
  }
  setSavedMasterSheetId(spreadsheetId);

  const range = `${escapeA1SheetName(tabTitle)}!A1:Q1`;
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: [SHEET_HEADERS],
      }),
    }
  );

  return {
    spreadsheetId,
    tabTitle,
    spreadsheetUrl: created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit`,
    created: true,
  };
}

export async function readMasterSheetRows(): Promise<{
  spreadsheetId: string;
  tabTitle: string;
  spreadsheetUrl: string;
  rows: SheetMemberRow[];
}> {
  const { spreadsheetId, tabTitle, spreadsheetUrl } = await findOrCreateMasterSheet();
  const range = `${escapeA1SheetName(tabTitle)}!A1:Q2000`;
  const res = await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`
  );
  const data = await res.json();
  const values: string[][] = Array.isArray(data?.values) ? data.values : [];

  // Ensure header row exists if sheet was empty
  if (values.length === 0) {
    const headerRange = `${escapeA1SheetName(tabTitle)}!A1:Q1`;
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(headerRange)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        body: JSON.stringify({ range: headerRange, majorDimension: 'ROWS', values: [SHEET_HEADERS] }),
      }
    );
    return { spreadsheetId, tabTitle, spreadsheetUrl, rows: [] };
  }

  const rows: SheetMemberRow[] = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i] || [];
    if (!r[0] && !r[1]) continue;
    rows.push({
      rowNumber: i + 1,
      userId: String(r[0] || ''),
      fullName: String(r[1] || ''),
      username: String(r[2] || ''),
      phone: String(r[3] || ''),
      email: String(r[4] || ''),
      plan: String(r[5] || ''),
      fee: String(r[6] || '0'),
      paymentUtr: String(r[7] || ''),
      sponsorId: String(r[8] || ''),
      accountType: String(r[9] || ''),
      status: String(r[10] || 'pending'),
      rejectionReason: String(r[11] || ''),
      balance: String(r[12] || '0'),
      coins: String(r[13] || '0'),
      registeredHost: String(r[14] || ''),
      joinedAt: String(r[15] || ''),
      updatedAt: String(r[16] || ''),
    });
  }

  return { spreadsheetId, tabTitle, spreadsheetUrl, rows };
}

export async function syncUsersToMasterSheet(users: UserProfile[]): Promise<{
  spreadsheetId: string;
  spreadsheetUrl: string;
  totalSynced: number;
  rows: SheetMemberRow[];
}> {
  const { spreadsheetId, tabTitle, spreadsheetUrl, rows: existingRows } = await readMasterSheetRows();

  // Merge non-destructively: keep any existing rows already on the sheet that aren't in `users`, update existing rows in place, append new ones
  const byId = new Map<string, (string | number)[]>();
  for (const r of existingRows) {
    if (!r.userId) continue;
    byId.set(r.userId.toLowerCase(), [
      r.userId,
      r.fullName,
      r.username,
      r.phone,
      r.email,
      r.plan,
      r.fee,
      r.paymentUtr,
      r.sponsorId,
      r.accountType,
      r.status,
      r.rejectionReason,
      r.balance,
      r.coins,
      r.registeredHost,
      r.joinedAt,
      r.updatedAt,
    ]);
  }
  for (const u of users) {
    const uid = (u.userId || u.id || '').trim();
    if (!uid) continue;
    byId.set(uid.toLowerCase(), userToSheetRowValues(u));
  }

  const allValues: (string | number)[][] = [SHEET_HEADERS, ...Array.from(byId.values())];
  const writeRange = `${escapeA1SheetName(tabTitle)}!A1:Q${allValues.length}`;

  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(writeRange)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: writeRange,
        majorDimension: 'ROWS',
        values: allValues,
      }),
    }
  );

  const refreshed = await readMasterSheetRows();
  return {
    spreadsheetId,
    spreadsheetUrl,
    totalSynced: allValues.length - 1,
    rows: refreshed.rows,
  };
}

export async function appendOrUpdateUserInSheet(user: UserProfile): Promise<boolean> {
  if (!getGoogleAccessToken()) return false;
  const uid = (user.userId || user.id || '').trim();
  if (!uid) return false;
  const { spreadsheetId, tabTitle, rows } = await readMasterSheetRows();
  const existing = rows.find((r) => r.userId.toLowerCase() === uid.toLowerCase());
  const rowValues = userToSheetRowValues(user);
  if (existing) {
    const rowRange = `${escapeA1SheetName(tabTitle)}!A${existing.rowNumber}:Q${existing.rowNumber}`;
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(rowRange)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        body: JSON.stringify({ range: rowRange, majorDimension: 'ROWS', values: [rowValues] }),
      }
    );
  } else {
    const appendRange = `${escapeA1SheetName(tabTitle)}!A:Q`;
    await googleFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(appendRange)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        body: JSON.stringify({ range: appendRange, majorDimension: 'ROWS', values: [rowValues] }),
      }
    );
  }
  return true;
}

export async function updateUserStatusInSheet(
  userId: string,
  status: 'active' | 'pending' | 'rejected',
  rejectionReason = ''
): Promise<boolean> {
  if (!getGoogleAccessToken()) return false;
  const { spreadsheetId, tabTitle, rows } = await readMasterSheetRows();
  const target = rows.find((r) => r.userId.toLowerCase() === userId.trim().toLowerCase());
  if (!target) return false;
  const nowIso = new Date().toISOString();
  const rangeKL = `${escapeA1SheetName(tabTitle)}!K${target.rowNumber}:L${target.rowNumber}`;
  const rangeQ = `${escapeA1SheetName(tabTitle)}!Q${target.rowNumber}:Q${target.rowNumber}`;

  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          {
            range: rangeKL,
            values: [[status, status === 'rejected' ? rejectionReason : '']],
          },
          {
            range: rangeQ,
            values: [[nowIso]],
          },
        ],
      }),
    }
  );
  return true;
}
