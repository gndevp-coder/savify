// Savify account deletion page: pure logic, no DOM and no network (FR-12; plan
// docs/superpowers/plans/2026-12-07-p1-fr12-site-and-store-docs.md (e), (f)).
// It mirrors the app: the successor rule of 0046's account_deletion_plan and the answer
// mapping of lib/data/remote/supabase_account_deletion_repository.dart (K-20261206-3).

/** The phrase 0046 checks (supabase/migrations/0046_account_deletion.sql). */
export const PHRASE = 'HAPUS AKUN SAYA';

/** The app's deadline for the delete-account call (defaultDeadline, 45 s). */
export const DEADLINE_MS = 45000;

/**
 * Every line the page shows from script. A key that names an app_id.arb key holds that
 * key's text verbatim (test/site/site_pages_test.dart compares them); a `site_` key is new
 * copy of the page.
 */
export const TEXT = Object.freeze({
  auth_err_login_failed: 'Email atau kata sandi salah.',
  auth_err_email_not_confirmed: 'Email belum dikonfirmasi. Buka tautan di emailmu dulu.',
  auth_err_rate_limited: 'Terlalu sering. Tunggu sebentar lalu coba lagi.',
  auth_err_network: 'Tidak dapat terhubung. Periksa koneksi lalu coba lagi.',
  password_err_current: 'Kata sandi saat ini salah.',
  delete_warning:
    'Akun dan akses ke Keluarga {name} akan dihapus permanen. Catatan ledger keluarga tetap utuh untuk anggota lain.',
  delete_warning_last:
    'Akun Anda dan Keluarga {name} beserta seluruh catatannya akan dihapus permanen.',
  delete_successor_explainer:
    'Kamu satu-satunya owner Keluarga {name}. Pilih anggota yang akan menggantikan peran owner.',
  delete_err_failed: 'Akun belum dapat dihapus. Coba lagi.',
  delete_err_stale: 'Data keluarga berubah. Periksa lagi lalu coba lagi.',
  welcome_deleted_toast: 'Akun Anda sudah dihapus.',
  site_warning_no_household: 'Akun Anda akan dihapus permanen.',
});

/** Outcomes of one deletion attempt. */
export const Outcome = Object.freeze({
  deleted: 'deleted',
  stale: 'stale',
  rateLimited: 'rateLimited',
  network: 'network',
  failed: 'failed',
});

/** `{name}` substitution; only the household name is ever substituted. */
export function format(text, name) {
  return text.split('{name}').join(String(name ?? ''));
}

const PLACEHOLDER = /^__SAVIFY_[A-Z_]+__$/;

/**
 * True when publishing filled both values (plan (d)): an `https` origin and a key. The
 * repository copy holds placeholders, and the page then makes no request.
 */
export function isConfigured(url, key) {
  if (typeof url !== 'string' || typeof key !== 'string') return false;
  if (PLACEHOLDER.test(url) || PLACEHOLDER.test(key)) return false;
  if (key.length === 0) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.origin === url;
  } catch {
    return false;
  }
}

/**
 * The family facts the page shows, from the caller's active member rows, its household's
 * name and the household's active members. Mirrors 0046's account_deletion_plan: a
 * successor is required when the caller is an Owner, no other active member with an
 * account is an Owner, and another active member with an account exists.
 *
 * @param {{ownRows: Array<{id: string, household_id: string, role: string}>,
 *          householdName: string | null,
 *          members: Array<{id: string, display_name: string, role: string, user_id: string | null}>}} input
 * @returns {{ok: boolean, hasHousehold: boolean, warning: string, requiresSuccessor: boolean,
 *            explainer: string, candidates: Array<{id: string, name: string}>}}
 */
export function familyFacts({ ownRows, householdName, members }) {
  const empty = {
    ok: true,
    hasHousehold: false,
    warning: TEXT.site_warning_no_household,
    requiresSuccessor: false,
    explainer: '',
    candidates: [],
  };
  if (!Array.isArray(ownRows) || ownRows.length === 0) return empty;
  if (ownRows.length > 1) return { ...empty, ok: false, warning: '' };
  const own = ownRows[0];
  const name = householdName ?? '';
  const others = (Array.isArray(members) ? members : []).filter(
    (m) => m && m.id !== own.id && m.user_id !== null && m.user_id !== undefined,
  );
  const requiresSuccessor =
    own.role === 'owner' && !others.some((m) => m.role === 'owner') && others.length > 0;
  return {
    ok: true,
    hasHousehold: true,
    warning: format(others.length === 0 ? TEXT.delete_warning_last : TEXT.delete_warning, name),
    requiresSuccessor,
    explainer: requiresSuccessor ? format(TEXT.delete_successor_explainer, name) : '',
    candidates: requiresSuccessor
      ? others.map((m) => ({ id: m.id, name: String(m.display_name ?? '') }))
      : [],
  };
}

/** The phrase field turns red while it holds text that is not exactly the phrase. */
export function phraseInvalid(phrase) {
  return typeof phrase === 'string' && phrase.length > 0 && phrase !== PHRASE;
}

/** The danger button is enabled only when everything is valid. */
export function canSubmit({ phrase, requiresSuccessor, successorId, candidates }) {
  if (phrase !== PHRASE) return false;
  if (!requiresSuccessor) return true;
  return (candidates ?? []).some((c) => c.id === successorId);
}

/** The request body delete-account accepts: exactly the phrase and the successor or null. */
export function requestBody({ requiresSuccessor, successorId }) {
  return {
    phrase: PHRASE,
    successor_member_id: requiresSuccessor ? successorId : null,
  };
}

/**
 * A sign-in failure as a line. `stage` is `start` (step 1) or `confirm` (the sign-in just
 * before the deletion, where a refused password is the app's "Kata sandi saat ini salah.").
 */
export function signInMessage(error, stage) {
  const code = error?.code;
  const status = Number(error?.status ?? 0);
  if (error?.name === 'AuthRetryableFetchError' || status === 0) return TEXT.auth_err_network;
  if (code === 'over_request_rate_limit' || status === 429) return TEXT.auth_err_rate_limited;
  if (code === 'email_not_confirmed') return TEXT.auth_err_email_not_confirmed;
  if (code === 'invalid_credentials' || status === 400) {
    return stage === 'confirm' ? TEXT.password_err_current : TEXT.auth_err_login_failed;
  }
  return TEXT.delete_err_failed;
}

/** A failed PostgREST read: no answer at all (status 0) is the network line. */
export function readMessage(status) {
  return Number(status ?? 0) === 0 ? TEXT.auth_err_network : TEXT.delete_err_failed;
}

/**
 * The function's answer, read as the app reads it. `probe` asks for one getUser with the
 * same token; `outcome` stands when the probe does not prove the deletion.
 */
export function fromResponse(status, body) {
  if (status === 200) {
    return body !== null && typeof body === 'object' && body.deleted === true
      ? { outcome: Outcome.deleted, probe: false }
      : { outcome: Outcome.failed, probe: false };
  }
  if (status === 409 || status === 422) return { outcome: Outcome.stale, probe: false };
  if (status === 429) return { outcome: Outcome.rateLimited, probe: false };
  if (status === 404) return { outcome: Outcome.network, probe: false };
  if (status === 500) return { outcome: Outcome.failed, probe: true };
  return { outcome: Outcome.failed, probe: false };
}

/** No answer reached the page (a fetch failure or the deadline): the probe decides. */
export function fromTransportFailure() {
  return { outcome: Outcome.network, probe: true };
}

/** Only `user_not_found` proves the deletion committed; anything else keeps `otherwise`. */
export function fromProbe(error, otherwise) {
  return error?.code === 'user_not_found' ? Outcome.deleted : otherwise;
}

/** The line for an outcome; never server text. */
export function outcomeMessage(outcome) {
  switch (outcome) {
    case Outcome.deleted:
      return TEXT.welcome_deleted_toast;
    case Outcome.stale:
      return TEXT.delete_err_stale;
    case Outcome.rateLimited:
      return TEXT.auth_err_rate_limited;
    case Outcome.network:
      return TEXT.auth_err_network;
    default:
      return TEXT.delete_err_failed;
  }
}
