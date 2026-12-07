// The owner's private copy of the reader list. Data flows one way, from the database to the sheet.
// The Google grant uses the drive.file scope, which reaches only files this app created itself,
// so the script cannot open any other sheet or file in the account.

// A cell that starts with = + - or @ can run as a formula. Values are written as RAW text,
// and this adds a second guard by putting an apostrophe in front.
export const safeCell = (v) => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  const s = v instanceof Date ? v.toISOString() : String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
};

export const SHEET_HEADER = ['email', 'first name', 'AI and tech', 'Business and markets', 'World and US headlines', 'NYC local news', 'status', 'signed up', 'unsubscribed', 'asked to rejoin'];

export function toRows(exportRows) {
  return [
    SHEET_HEADER,
    ...exportRows.map((r) => [
      r.email, r.first_name, r.ai_tech, r.business, r.world_us, r.nyc, r.status, r.created_at, r.unsubscribed_at, r.rejoin_requested,
    ].map(safeCell)),
  ];
}

// Overwrites the Subscribers tab. Tokens are never part of the export.
export async function refreshSheet({ accessToken, sheetId, rows }, fetchImpl = fetch) {
  if (!/^[A-Za-z0-9_-]{20,}$/.test(sheetId)) throw new Error('bad_sheet_id');
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/Subscribers`;
  const headers = { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' };
  const clear = await fetchImpl(`${base}:clear`, { method: 'POST', headers, body: '{}', signal: AbortSignal.timeout(20000) });
  if (!clear.ok) throw new Error(`sheet_${clear.status}`);
  const put = await fetchImpl(`${base}!A1?valueInputOption=RAW`, {
    method: 'PUT', headers, body: JSON.stringify({ values: rows }), signal: AbortSignal.timeout(20000),
  });
  if (!put.ok) throw new Error(`sheet_${put.status}`);
}
