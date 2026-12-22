/* Data layer: everything lives on this device. No network, no accounts.
   In a browser that is localStorage; in the iPhone app the lasting copy is
   native storage, with localStorage as its mirror (see native.js). */

import { locale, getLang, SHORT_MONTH, COMPACT_MONTH, SHORT_DATE, DAY_MONTH } from './i18n.js';
import { isNative, nativeRead, nativeWrite } from './native.js';

export const APP_VERSION = 'v54';

const STORAGE_KEY = 'rmu.v1';

const DEFAULT_SETTINGS = {
  lang: '',
  currency: '$',
  currencyAfter: false,
  elecRate: 0,
  waterRate: 0,
  elecUnit: 'kWh',
  waterUnit: 'm³',
  dueDays: 14,
  decimals: 2,
  invoiceNote: ''
};

/* rev counts saves. In the iPhone app two copies are kept, and it tells which
   one was saved last (see hydrate). */
const blank = () => ({ version: 1, rev: 0, settings: { ...DEFAULT_SETTINGS }, units: [], bills: [], lastBackupAt: null });

/* A copy that cannot be read counts as older than any that can. */
const revOf = text => {
  try { return Number(JSON.parse(text).rev) || 0; } catch { return -1; }
};

export const State = {
  data: blank(),

  /* In the iPhone app, settle on one copy before load(). Each save reaches
     localStorage at once and the native copy a moment later, and iOS may clear
     localStorage, so either can be the behind one. The copy saved last wins,
     and is written over the other. */
  async hydrate() {
    if (!isNative) return;
    try {
      const kept = await nativeRead(STORAGE_KEY);
      const mirror = localStorage.getItem(STORAGE_KEY);
      if (mirror !== null && (kept === null || revOf(mirror) > revOf(kept))) {
        await nativeWrite(STORAGE_KEY, mirror);
      } else if (kept !== null) {
        localStorage.setItem(STORAGE_KEY, kept);
      }
    } catch (err) {
      console.error('Could not read the native copy', err);
    }
  },

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) this.data = this.migrate(JSON.parse(raw));
    } catch (err) {
      console.error('Could not read saved data', err);
    }
    return this.data;
  },

  /* Tolerate data written by an older build rather than throwing it away. */
  migrate(d) {
    const base = blank();
    return {
      version: 1,
      rev: Number(d.rev) || 0,
      settings: pickSettings(d.settings),
      units: (Array.isArray(d.units) ? d.units : []).map(migrateUnit),
      bills: (Array.isArray(d.bills) ? d.bills : []).map(migrateBill),
      lastBackupAt: d.lastBackupAt || null
    };
  },

  save() {
    try {
      this.data.rev = (Number(this.data.rev) || 0) + 1;
      const text = JSON.stringify(this.data);
      localStorage.setItem(STORAGE_KEY, text);
      nativeWrite(STORAGE_KEY, text);
      return true;
    } catch (err) {
      console.error('Could not save', err);
      alert('Could not save — your device storage may be full or private browsing is on.');
      return false;
    }
  },

  replaceAll(d) {
    // A backup may carry an old count; never go back below the current one.
    const rev = this.data.rev;
    this.data = this.migrate(d);
    this.data.rev = Math.max(rev, this.data.rev);
    this.save();
  },

  /* Both copies, or the native one would bring everything back next launch.
     Memory too: load() keeps what it has when nothing is stored, so the old
     records stayed on screen and the next save wrote them all back. The
     language stays for this session; the next launch detects it afresh. */
  wipe() {
    const { rev, settings: { lang } } = this.data;
    localStorage.removeItem(STORAGE_KEY);
    nativeWrite(STORAGE_KEY, null);
    this.data = { ...blank(), rev };
    this.data.settings.lang = lang;
    return this.data;
  }
};

/* Keep only settings this build knows about, so fields dropped in a later
   version do not linger in storage or in backup files. */
function pickSettings(saved) {
  const out = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (saved && saved[key] !== undefined) out[key] = saved[key];
  }
  return out;
}

/* Units used to carry a dated list of rent changes. Collapse any such list to
   the latest amount; saved bills keep their own snapshot either way. */
function migrateUnit(u) {
  let out = u;
  if (Array.isArray(u.rents)) {
    const { rents, ...rest } = u;
    const latest = rents.slice().sort((a, b) => a.from.localeCompare(b.from)).pop();
    out = { ...rest, rent: Number(rest.rent ?? latest?.amount) || 0 };
  }
  return {
    address: '',
    startElec: 0,
    startWater: 0,
    ...out
  };
}

/* Bills once carried a free-text adjustment line. The feature is gone, so the
   fields are dropped rather than left unread in storage and in backup files. */
function migrateBill(b) {
  if (!('adjustment' in b) && !('adjustmentNote' in b)) return b;
  const { adjustment, adjustmentNote, ...rest } = b;
  return rest;
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* ---------- months ---------- */

export const monthKey = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

export function monthLabel(key) {
  if (!key) return '';
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(locale(), { month: 'long', year: 'numeric' });
}

export function monthShort(key) {
  if (!key) return '';
  const [y, m] = key.split('-').map(Number);
  const custom = SHORT_MONTH[getLang()];
  if (custom) return custom(y, m);
  return new Date(y, m - 1, 1).toLocaleDateString(locale(), { month: 'short', year: 'numeric' });
}

/* Month names in the app's language, for the in-app month picker.
   A native <input type="month"> follows the phone's language, not ours. */
export const monthNames = () =>
  Array.from({ length: 12 }, (_, i) =>
    new Date(2000, i, 1).toLocaleDateString(locale(), { month: 'long' }));

export const shiftMonth = (key, delta) => {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return monthKey(d);
};

/* ---------- units ---------- */

export const units = () => State.data.units;
export const activeUnits = () => State.data.units.filter(u => !u.archived);
export const findUnit = id => State.data.units.find(u => u.id === id);

export function addUnit({ label, tenantName, phone, rent, address, startElec, startWater }) {
  const unit = {
    id: uid(),
    label: label.trim(),
    tenantName: (tenantName || '').trim(),
    phone: (phone || '').trim(),
    address: (address || '').trim(),
    rent: Number(rent) || 0,
    // Opening readings for the very first bill, before any history exists.
    startElec: Number(startElec) || 0,
    startWater: Number(startWater) || 0,
    archived: false,
    createdAt: new Date().toISOString()
  };
  State.data.units.push(unit);
  State.save();
  return unit;
}

export const rentOf = unit => Number(unit?.rent) || 0;

/* ---------- bills ---------- */

export const billsFor = unitId =>
  State.data.bills.filter(b => b.unitId === unitId).sort((a, b) => b.month.localeCompare(a.month));

export const findBill = id => State.data.bills.find(b => b.id === id);
export const billForMonth = (unitId, month) =>
  State.data.bills.find(b => b.unitId === unitId && b.month === month);

/* The newest bill before `month` supplies this month's opening readings. */
export function previousBill(unitId, month) {
  const earlier = State.data.bills
    .filter(b => b.unitId === unitId && b.month < month)
    .sort((a, b) => a.month.localeCompare(b.month));
  return earlier.length ? earlier[earlier.length - 1] : null;
}

/* The earliest bill after this month: the one whose opening readings have
   to carry on from it. */
export function nextBill(unitId, month) {
  const later = State.data.bills
    .filter(b => b.unitId === unitId && b.month > month)
    .sort((a, b) => a.month.localeCompare(b.month));
  return later.length ? later[0] : null;
}

export function openingReadings(unitId, month) {
  const prev = previousBill(unitId, month);
  if (prev) return { elecPrev: prev.elecCurr, waterPrev: prev.waterCurr, fromMonth: prev.month };
  const unit = findUnit(unitId);
  return {
    elecPrev: Number(unit?.startElec) || 0,
    waterPrev: Number(unit?.startWater) || 0,
    fromMonth: null
  };
}

/* ---------- payment ---------- */

export const isPaid = bill => !!bill?.paid;

export function togglePaid(bill) {
  bill.paid = !bill.paid;
  bill.paidAt = bill.paid ? new Date().toISOString() : null;
  State.save();
  return bill.paid;
}

export const unpaidBills = () => State.data.bills.filter(b => !b.paid);

/* Past its due date and still unpaid. */
export function isOverdue(bill) {
  if (bill.paid) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return dueDate(bill) < today;
}

/* Unpaid invoices, oldest first, with what the home screen needs to show. */
export const outstanding = () =>
  unpaidBills()
    .map(b => ({ bill: b, unit: findUnit(b.unitId), total: compute(b).total, overdue: isOverdue(b) }))
    .filter(x => x.unit)
    .sort((a, b) => a.bill.month.localeCompare(b.bill.month));

/* Active units with no bill for the month being billed, in list order. */
export const awaitingBill = month => activeUnits().filter(u => needsBill(u.id, month));


export function saveBill(bill) {
  const existing = bill.id ? findBill(bill.id) : null;
  if (existing) {
    Object.assign(existing, bill, { updatedAt: new Date().toISOString() });
  } else {
    bill.id = uid();
    bill.createdAt = new Date().toISOString();
    State.data.bills.push(bill);
  }
  State.save();
  return bill.id || existing.id;
}

export function deleteBill(id) {
  State.data.bills = State.data.bills.filter(b => b.id !== id);
  State.save();
}

/* Rates and rent are snapshotted onto each bill, so changing them later
   never rewrites history. */
export function compute(bill) {
  const elecUsed = Math.max(0, (Number(bill.elecCurr) || 0) - (Number(bill.elecPrev) || 0));
  const waterUsed = Math.max(0, (Number(bill.waterCurr) || 0) - (Number(bill.waterPrev) || 0));
  const elecAmount = round2(elecUsed * (Number(bill.elecRate) || 0));
  const waterAmount = round2(waterUsed * (Number(bill.waterRate) || 0));
  const rent = round2(Number(bill.rent) || 0);
  return {
    elecUsed, waterUsed, elecAmount, waterAmount, rent,
    utilities: round2(elecAmount + waterAmount),
    total: round2(rent + elecAmount + waterAmount)
  };
}

export const round2 = n => Math.round((Number(n) || 0) * 100) / 100;

/* ---------- formatting ---------- */

export function money(n) {
  const s = State.data.settings;
  const d = Number.isInteger(s.decimals) ? s.decimals : 2;
  const v = Math.abs(round2(n)).toLocaleString(locale(), { minimumFractionDigits: d, maximumFractionDigits: d });
  const sign = n < 0 ? '-' : '';
  // A trailing symbol reads better with a space: "1.200.000 ₫".
  return s.currencyAfter ? `${sign}${v} ${s.currency}` : `${sign}${s.currency}${v}`;
}

export const num = n =>
  (Number(n) || 0).toLocaleString(locale(), { maximumFractionDigits: 2 });

/* Bills are raised after the usage month, so a due date anchored to that month
   would already have passed. It runs from the day the bill was issued. */
export function dueDate(bill) {
  const days = Math.min(Math.max(Number(State.data.settings.dueDays) || 14, 0), 90);
  const from = bill && bill.issuedOn ? bill.issuedOn : new Date().toISOString().slice(0, 10);
  const [y, m, d] = from.split('-').map(Number);
  const out = new Date(y, m - 1, d);
  out.setDate(out.getDate() + days);
  return out;
}

/* Just the month, abbreviated; the year appears only when it is not this
   one, where leaving it off would be ambiguous rather than merely terse. */
export function monthCompact(key) {
  if (!key) return '';
  const [y, m] = key.split('-').map(Number);
  if (y !== new Date().getFullYear()) return monthShort(key);
  const custom = COMPACT_MONTH[getLang()];
  if (custom) return custom(y, m);
  return new Date(y, m - 1, 1).toLocaleDateString(locale(), { month: 'short' });
}

/* Day and month only, for pills where the year is noise. */
export function fmtDayMonth(d) {
  const custom = DAY_MONTH[getLang()];
  if (custom) return custom(d);
  return d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
}

/* The month whose usage is billed now: the one just gone. */
export const billingMonth = () => shiftMonth(monthKey(), -1);

/* Rent on a bill covers the month after the usage it is raised for. */
export const rentMonth = bill => shiftMonth(bill.month, 1);

export const needsBill = (unitId, month) => !billForMonth(unitId, month);

export const lastBill = unitId => billsFor(unitId)[0] || null;

export function fmtDate(d) {
  const custom = SHORT_DATE[getLang()];
  if (custom) return custom(d);
  return d.toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
}

export const invoiceNumber = (unit, month) =>
  `${(unit.label || 'UNIT').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'UNIT'}-${month.replace('-', '')}`;
