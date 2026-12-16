// Savify account deletion page: the wiring (FR-12; plan
// docs/superpowers/plans/2026-12-07-p1-fr12-site-and-store-docs.md (c), (e), (g)).
// Text goes in only through textContent, and no style attribute is ever written (the
// page's CSP blocks inline style). Nothing is logged and no server text is shown.
import * as flow from './flow.js';

const el = (id) => document.getElementById(id);

function meta(name) {
  const node = document.querySelector(`meta[name="${name}"]`);
  return node ? node.getAttribute('content') ?? '' : '';
}

function show(node, visible) {
  node.hidden = !visible;
}

function say(node, text) {
  node.textContent = text;
  show(node, text.length > 0);
}

function start() {
  // A <meta> CSP cannot forbid framing, so every step stays hidden in a frame (plan (g)).
  if (window.top !== window.self) {
    show(el('framed'), true);
    return;
  }
  const url = meta('savify-supabase-url');
  const key = meta('savify-supabase-anon-key');
  const lib = globalThis.supabase;
  if (!flow.isConfigured(url, key) || !lib || typeof lib.createClient !== 'function') {
    show(el('unavailable'), true);
    return;
  }
  // No stored session: every project page of the GitHub user shares this origin (plan (c)).
  const client = lib.createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  wire(client, url, key);
}

function wire(client, url, key) {
  const signinForm = el('step-signin');
  const confirmForm = el('step-confirm');
  const email = el('email');
  const password = el('password');
  const signinButton = el('signin-button');
  const signinError = el('signin-error');
  const warning = el('warning');
  const successor = el('successor');
  const explainer = el('successor-explainer');
  const chips = el('successor-chips');
  const phrase = el('phrase');
  const confirmButton = el('confirm-button');
  const cancelButton = el('cancel-button');
  const confirmError = el('confirm-error');
  const done = el('done');

  let facts = null;
  let successorId = null;
  let busy = false;

  const refresh = () => {
    phrase.setAttribute('aria-invalid', flow.phraseInvalid(phrase.value) ? 'true' : 'false');
    confirmButton.disabled =
      busy ||
      facts === null ||
      !flow.canSubmit({
        phrase: phrase.value,
        requiresSuccessor: facts.requiresSuccessor,
        successorId,
        candidates: facts.candidates,
      });
  };

  const setBusy = (value) => {
    busy = value;
    for (const input of [email, password, phrase]) input.readOnly = value;
    signinButton.disabled = value;
    cancelButton.disabled = value;
    for (const chip of chips.querySelectorAll('button')) chip.disabled = value;
    refresh();
  };

  const endSession = async () => {
    try {
      // Only this page's session; `global` would end the app's sessions too (plan (c)).
      await client.auth.signOut({ scope: 'local' });
    } catch {
      // The session ends on its own when it expires.
    }
  };

  const backToStart = async (message) => {
    await endSession();
    password.value = '';
    phrase.value = '';
    facts = null;
    successorId = null;
    show(confirmForm, false);
    show(signinForm, true);
    say(signinError, message);
    say(confirmError, '');
    password.focus();
  };

  const renderChips = () => {
    chips.replaceChildren();
    for (const candidate of facts.candidates) {
      const item = document.createElement('li');
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.textContent = candidate.name;
      chip.setAttribute('aria-pressed', candidate.id === successorId ? 'true' : 'false');
      chip.addEventListener('click', () => {
        if (busy) return;
        successorId = candidate.id;
        for (const other of chips.querySelectorAll('button')) {
          other.setAttribute('aria-pressed', other === chip ? 'true' : 'false');
        }
        refresh();
      });
      item.append(chip);
      chips.append(item);
    }
  };

  // Step 2: the family facts, read under RLS with the signed-in session.
  const loadFacts = async (userId) => {
    const own = await client
      .from('household_members')
      .select('id,household_id,role')
      .eq('user_id', userId)
      .is('removed_at', null);
    if (own.error) return { error: flow.readMessage(own.status) };
    let householdName = null;
    let members = [];
    if (own.data.length === 1) {
      const householdId = own.data[0].household_id;
      const household = await client.from('households').select('name').eq('id', householdId);
      if (household.error) return { error: flow.readMessage(household.status) };
      householdName = household.data.length === 1 ? household.data[0].name : '';
      const others = await client
        .from('household_members')
        .select('id,display_name,role,user_id')
        .eq('household_id', householdId)
        .is('removed_at', null)
        .not('user_id', 'is', null);
      if (others.error) return { error: flow.readMessage(others.status) };
      members = others.data;
    }
    const result = flow.familyFacts({ ownRows: own.data, householdName, members });
    return result.ok ? { facts: result } : { error: flow.TEXT.delete_err_failed };
  };

  const showFacts = (next) => {
    facts = next;
    if (!facts.candidates.some((c) => c.id === successorId)) successorId = null;
    say(warning, facts.warning);
    say(explainer, facts.explainer);
    show(successor, facts.requiresSuccessor);
    renderChips();
    show(signinForm, false);
    show(confirmForm, true);
    refresh();
  };

  signinForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    say(signinError, '');
    if (email.value.trim().length === 0 || password.value.length === 0) {
      say(signinError, flow.TEXT.auth_err_login_failed);
      return;
    }
    setBusy(true);
    try {
      const { data, error } = await client.auth.signInWithPassword({
        email: email.value.trim(),
        password: password.value,
      });
      if (error || !data?.user) {
        password.value = '';
        say(signinError, flow.signInMessage(error, 'start'));
        return;
      }
      const loaded = await loadFacts(data.user.id);
      if (loaded.error) {
        await backToStart(loaded.error);
        return;
      }
      showFacts(loaded.facts);
      phrase.focus();
    } catch {
      await backToStart(flow.TEXT.auth_err_network);
    } finally {
      setBusy(false);
    }
  });

  phrase.addEventListener('input', refresh);

  cancelButton.addEventListener('click', async () => {
    if (busy) return;
    await backToStart('');
  });

  // The deletion, with a fresh password proof (K-20261206-3).
  const callDelete = async (token, body) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), flow.DEADLINE_MS);
    try {
      const response = await fetch(`${url}/functions/v1/delete-account`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: key,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      });
      let json = null;
      try {
        json = await response.json();
      } catch {
        json = null;
      }
      return flow.fromResponse(response.status, json);
    } catch {
      return flow.fromTransportFailure();
    } finally {
      clearTimeout(timer);
    }
  };

  const probe = async (token, otherwise) => {
    try {
      const { error } = await client.auth.getUser(token);
      return flow.fromProbe(error, otherwise);
    } catch {
      return otherwise;
    }
  };

  confirmForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy || facts === null) return;
    const valid = flow.canSubmit({
      phrase: phrase.value,
      requiresSuccessor: facts.requiresSuccessor,
      successorId,
      candidates: facts.candidates,
    });
    if (!valid) return;
    const body = flow.requestBody({ requiresSuccessor: facts.requiresSuccessor, successorId });
    say(confirmError, '');
    setBusy(true);
    let outcome = flow.Outcome.failed;
    try {
      await endSession();
      const { data, error } = await client.auth.signInWithPassword({
        email: email.value.trim(),
        password: password.value,
      });
      const token = data?.session?.access_token;
      if (error || !token) {
        await backToStart(flow.signInMessage(error, 'confirm'));
        return;
      }
      const answer = await callDelete(token, body);
      outcome = answer.probe ? await probe(token, answer.outcome) : answer.outcome;
      if (outcome === flow.Outcome.deleted) {
        email.value = '';
        password.value = '';
        phrase.value = '';
        facts = null;
        show(confirmForm, false);
        say(done, flow.outcomeMessage(outcome));
        return;
      }
      if (outcome === flow.Outcome.stale) {
        const loaded = await loadFacts(data.user.id);
        if (loaded.error) {
          await backToStart(loaded.error);
          return;
        }
        showFacts(loaded.facts);
        say(confirmError, flow.outcomeMessage(outcome));
        return;
      }
      await backToStart(flow.outcomeMessage(outcome));
    } catch {
      await backToStart(flow.outcomeMessage(outcome));
    } finally {
      setBusy(false);
    }
  });

  show(signinForm, true);
  email.focus();
}

start();
