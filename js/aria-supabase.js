// ═══════════════════════════════════════════
//  SUPABASE SHARED PRIMITIVES
//  Loaded before aria-player.js and aria-gm.js
// ═══════════════════════════════════════════
const SUPABASE_URL      = 'https://npybuksklkvdmbhyzdjs.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_hUkdwmlgNNhLXn6t38GHHg_N7XXVOn4';

// ═══════════════════════════════════════════
//  SESSION
// ═══════════════════════════════════════════
// Every table but two is now behind RLS keyed on saves.owner, so a request without
// a session reads nothing and writes nothing. The two exceptions are what the OBS
// overlay needs with no session at all: overlay_configs, and its Ably token, which
// the ably-token function issues against the save key alone. See specs/auth_rls.sql
// and specs/ably_token.sql.
//
// The session is the anon key's replacement as the Authorization bearer — the anon
// key stays in `apikey`, which is what routes the request to the project. A page
// with no session (the overlay) sends the anon key as both, exactly as before.
//
// ARIA_ANON_ONLY is set by the overlay page. It shares an origin — and therefore
// localStorage — with the panels, but has no business holding a session: reading one
// would make a failed refresh there sign the panel out in the next tab. Anonymous is
// also exactly what the RLS design grants it (see specs/auth_rls.sql).
let _session = null;
if (!window.ARIA_ANON_ONLY) {
    try { _session = JSON.parse(localStorage.getItem('aria-session') || 'null'); } catch(e) {}
    // "Se souvenir de moi" unticked: the session lives only as long as the browser.
    // A session cookie (no expiry) is shared by every tab and dies with the browser,
    // which sessionStorage is not and does not. Off file:// cookies are not kept, so
    // there an unremembered session lasts a single page.
    if (_session && localStorage.getItem('aria-forget') === '1' && !/(^|; )aria-alive=1/.test(document.cookie)) {
        _session = null;
        localStorage.removeItem('aria-session');
        localStorage.removeItem('aria-forget');
    }
}

// Keep the session after the browser closes, or only until then.
function sbRemember(keep) {
    if (keep) localStorage.removeItem('aria-forget');
    else { localStorage.setItem('aria-forget', '1'); document.cookie = 'aria-alive=1; path=/; SameSite=Lax'; }
}

function sbAccessToken() { return _session && _session.access_token || null; }
function sbUserId()      { return _session && _session.user && _session.user.id || null; }
function sbUserEmail()   { return _session && _session.user && _session.user.email || ''; }
// Display name given at signup (user_metadata.name; Google and Discord fill it too,
// Discord's display name sits in custom_claims.global_name), else the mail's local part.
// display_name is the one chosen in the taverne's profile panel and beats them all.
function sbUserName() {
    const m = _session && _session.user && _session.user.user_metadata;
    return (m && (m.display_name || (m.custom_claims && m.custom_claims.global_name) || m.name || m.full_name)) || sbUserEmail().split('@')[0];
}
function sbSignedIn()    { return !!sbAccessToken(); }

// The one description of how a request authenticates. The GM's four Storage calls
// build their own fetch and used to inline the anon key twice each; they call this
// instead, so a page that is signed in cannot end up uploading as anon.
function sbAuthHeaders() {
    return {
        'apikey': SUPABASE_ANON_KEY,
        'Authorization': 'Bearer ' + (sbAccessToken() || SUPABASE_ANON_KEY),
    };
}

function _storeSession(s) {
    // GoTrue returns expires_in (seconds from now); expires_at is what we can
    // actually compare against later, so derive it once here rather than at
    // every check.
    if (s && s.access_token) {
        _session = { ...s, expires_at: s.expires_at || (Date.now() / 1000 + (s.expires_in || 3600)) };
        localStorage.setItem('aria-session', JSON.stringify(_session));
    } else {
        _session = null;
        if (!window.ARIA_ANON_ONLY) localStorage.removeItem('aria-session');
    }
    return _session;
}

function _authFetch(path, body) {
    return fetch(SUPABASE_URL + '/auth/v1/' + path, {
        method: 'POST',
        headers: { 'apikey': SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
}

// Create an account. Email confirmation is on (an unconfirmed address would let a
// stranger pre-register someone's mail, then inherit their Google/Discord sign-in by
// automatic identity linking), so GoTrue answers with a user and no token: the
// caller says "check your mail". The link lands on redirectTo with #access_token,
// which sbAdoptOAuth() adopts like an OAuth return.
// GoTrue errors come back as { error_code } (newer) and an English message; the
// code is returned so pages can word their own French message.
async function sbSignUp(email, password, name, redirectTo) {
    const res  = await _authFetch('signup' + (redirectTo ? '?redirect_to=' + encodeURIComponent(redirectTo) : ''),
                                  { email, password, data: name ? { name } : undefined });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { error: body.msg || body.error_description || 'Inscription refusée.', code: body.error_code || '' };
    if (!body.access_token) return { ok: true, pending: true };
    _storeSession(body);
    return { ok: true };
}

async function sbSignIn(email, password) {
    const res  = await _authFetch('token?grant_type=password', { email, password });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.access_token) {
        return { error: body.error_description || body.msg || 'Identifiants refusés.', code: body.error_code || '' };
    }
    _storeSession(body);
    return { ok: true };
}

// Send the reset link. GoTrue answers 200 whether or not the address has an account.
async function sbRecover(email, redirectTo) {
    const res = await _authFetch('recover' + (redirectTo ? '?redirect_to=' + encodeURIComponent(redirectTo) : ''), { email });
    const body = await res.json().catch(() => ({}));
    return res.ok ? { ok: true } : { error: body.msg || 'Envoi refusé.', code: body.error_code || '' };
}

// The reset link lands with #access_token=…&type=recovery: adopt that session so the
// new password can be written. Returns true when the URL carried one.
function sbAdoptRecovery() {
    const h = new URLSearchParams(location.hash.slice(1));
    if (h.get('type') !== 'recovery' || !h.get('access_token')) return false;
    _storeSession({ access_token: h.get('access_token'), refresh_token: h.get('refresh_token'),
                    expires_in: +h.get('expires_in') || 3600, user: null });
    history.replaceState(null, '', location.pathname + location.search);
    return true;
}

// Google / Discord: GoTrue's own consent round trip (implicit flow), back to redirectTo.
function sbOAuthUrl(provider, redirectTo) {
    return SUPABASE_URL + '/auth/v1/authorize?provider=' + provider + '&redirect_to=' + encodeURIComponent(redirectTo);
}

// The return from sbOAuthUrl: #access_token=… (no type), or ?error= / #error= when the
// visitor refused. Fetches the user so sbUserId() works before leaving the page.
// Returns null when the URL carried neither. The provider's own tokens are dropped.
async function sbAdoptOAuth() {
    const h = new URLSearchParams(location.hash.slice(1)), q = new URLSearchParams(location.search);
    const error = h.get('error') || q.get('error');
    const token = h.get('access_token');
    if (!error && !token) return null;
    history.replaceState(null, '', location.pathname);
    if (error) return { error: h.get('error_description') || q.get('error_description') || error };
    const res = await fetch(SUPABASE_URL + '/auth/v1/user', { headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': 'Bearer ' + token } });
    const user = await res.json().catch(() => null);
    if (!res.ok || !user || !user.id) return { error: 'Session refusée.' };
    _storeSession({ access_token: token, refresh_token: h.get('refresh_token'),
                    expires_at: +h.get('expires_at') || 0, expires_in: +h.get('expires_in') || 3600, user });
    return { ok: true };
}

const sbSetPassword = password => sbUpdateUser({ password });

// PUT /auth/v1/user: { password } or { data: { display_name } } (user_metadata).
async function sbUpdateUser(patch) {
    const res = await fetch(SUPABASE_URL + '/auth/v1/user', {
        method: 'PUT', headers: { ...sbAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { error: body.msg || 'Refusé.', code: body.error_code || '' };
    _storeSession({ ..._session, user: body });
    return { ok: true };
}

function sbSignOut() {
    const tok = sbAccessToken();
    if (tok) {
        fetch(SUPABASE_URL + '/auth/v1/logout', {
            method: 'POST',
            headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': 'Bearer ' + tok },
        }).catch(() => {});
    }
    _storeSession(null);
}

// Exchange the refresh token for a new access token. Returns false when it could not.
// The session is dropped only when GoTrue refuses the refresh token itself (400/401/403:
// password changed, session revoked), so the caller falls back to the sign-in panel.
// An outage or a rate limit keeps it: the next request tries again.
let _refreshing = null;
function sbRefreshSession() {
    if (_refreshing) return _refreshing;          // concurrent syncs must not each refresh
    const rt = _session && _session.refresh_token;
    if (!rt) return Promise.resolve(false);
    _refreshing = (async () => {
        const res  = await _authFetch('token?grant_type=refresh_token', { refresh_token: rt });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body.access_token) {
            if ([400, 401, 403].includes(res.status)) _storeSession(null);
            return false;
        }
        _storeSession(body);
        return true;
    })().catch(() => false).finally(() => { _refreshing = null; });
    return _refreshing;
}

// Refresh a minute before expiry rather than waiting for the 401: a sync fires a
// dozen requests at once, and letting them all fail first would retry the lot.
function _sbFreshSession() {
    if (!_session || !_session.expires_at) return Promise.resolve();
    if (_session.expires_at - 60 > Date.now() / 1000) return Promise.resolve();
    return sbRefreshSession();
}

// Attach an existing save key to the signed-in account. Keys created before accounts
// existed have owner null, so RLS hides them from everyone until their holder claims
// one here. Returns false for an unknown key, or one already held by someone else.
async function sbClaimSaveKey(key) {
    const res = await _sbFetch('/rest/v1/rpc/claim_save_key', {
        method: 'POST',
        body: JSON.stringify({ p_key: key }),
    });
    if (!res.ok) { console.warn('[ARIA] claim_save_key failed:', await res.text()); return false; }
    return await res.json().catch(() => false) === true;
}

// ═══════════════════════════════════════════
//  ABLY — per-client tokens
// ═══════════════════════════════════════════
// No page holds the Ably key any more. It is a secret of the `ably-token` Edge
// Function (supabase/functions/ably-token), which checks the session against the
// database and signs a TokenRequest whose clientId is bound (a player IS their
// charId, the GM IS 'gm-<campaignId>') and whose capabilities are per channel.
// So every consumer can trust msg.clientId and member.clientId — that is what the
// "GM only" checks in the panels and the overlay rest on.
//
// `body` is the token request ({ kind:'player', charId, code }, …) or a function
// returning it, evaluated at each renewal so a later token follows the current
// character / join code. The overlay has no session: sbAuthHeaders() then sends the
// publishable key and the function treats it as anonymous (kind 'overlay' only).
const ABLY_TOKEN_URL = SUPABASE_URL + '/functions/v1/ably-token';

// Browsers from before this still hold the root key in aria-config. Nothing reads it
// any more; leaving it there would keep a secret on every machine that ever played.
try {
    const _cfg = JSON.parse(localStorage.getItem('aria-config') || '{}');
    if ('ablyKey' in _cfg) { delete _cfg.ablyKey; localStorage.setItem('aria-config', JSON.stringify(_cfg)); }
} catch (_) {}

async function ablyToken(body) {
    await _sbFreshSession();
    const res = await fetch(ABLY_TOKEN_URL, {
        method: 'POST',
        headers: { ...sbAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out.tokenRequest) throw new Error('ably-token ' + res.status + ' ' + (out.error || ''));
    return out;   // { tokenRequest, clientId, self }
}

// `first` is an already-fetched ablyToken() reply, for callers that needed its
// `self` before connecting — the first handshake reuses it instead of asking twice.
function ablyConnect(body, first) {
    let pending = first || null;
    return new Ably.Realtime({
        authCallback: (_params, cb) => {
            const p = pending ? Promise.resolve(pending) : ablyToken(typeof body === 'function' ? body() : body);
            pending = null;
            p.then(o => cb(null, o.tokenRequest), e => { console.error('[ARIA] Ably token:', e.message); cb(e.message, null); });
        },
        transports: ['web_socket'],
    });
}

// Who published this: 'gm' for any GM connection, else the bound clientId (a charId). Chat authorship is checked against it.
function ablySender(clientId) {
    const c = String(clientId || '');
    return c.startsWith('gm-') ? 'gm' : c;
}
const ablyFromGM = msg => String(msg && msg.clientId || '').startsWith('gm-');

// Is this join code already in use — by anyone, not just by us?
//
// It has to be asked of the database rather than of our own campaign list: a code
// names the Ably channels, so a duplicate held by another account is exactly the
// collision worth avoiding, and RLS hides that account's campaigns from us. The
// function behind it is `security definer` for that reason (specs/join_code_unique.sql).
//
// A network failure answers "taken", which costs a retry and never a collision —
// the opposite default would hand out a duplicate the moment Supabase blinked.
async function sbJoinCodeTaken(code) {
    const res = await _sbFetch('/rest/v1/rpc/join_code_taken', {
        method: 'POST',
        body: JSON.stringify({ p_code: code }),
    });
    if (!res.ok) { console.warn('[ARIA] join_code_taken failed:', await res.text()); return true; }
    return await res.json().catch(() => true) !== false;
}

// The save keys this account owns. RLS does the filtering, so there is no `owner`
// filter to write here — and no way for it to return someone else's.
async function sbOwnedSaves() {
    return await sbSelect('saves', 'select=save_key,type,updated_at&order=updated_at.desc');
}

// Internal Supabase REST fetch, authenticated as the signed-in user when there is one.
async function _sbFetch(path, options = {}, _retry = true) {
    await _sbFreshSession();
    const res = await fetch(SUPABASE_URL + path, {
        ...options,
        headers: {
            ...sbAuthHeaders(),
            'Content-Type': 'application/json',
            ...options.headers,
        },
    });
    // A 401 that survives a refresh means the session is gone, not stale — falling
    // through returns it to the caller, which reports the failure as any other.
    if (res.status === 401 && _retry && _session && await sbRefreshSession()) {
        return _sbFetch(path, options, false);
    }
    return res;
}

// Upsert a row into a Supabase table, merging on conflict.
async function sbUpsert(table, row, onConflict) {
    const qs = onConflict ? '?on_conflict=' + onConflict : '';
    try {
        const res = await _sbFetch('/rest/v1/' + table + qs, {
            method: 'POST',
            headers: { 'Prefer': 'resolution=merge-duplicates' },
            body: JSON.stringify(row),
        });
        if (!res.ok) console.warn('[ARIA] sbUpsert failed:', table, await res.text());
        return res.ok;
    } catch(e) { console.warn('[ARIA] sbUpsert error:', table, e); return false; }
}

// Delete rows from a Supabase table matching a filter string.
async function sbDelete(table, filterStr) {
    try {
        const res = await _sbFetch('/rest/v1/' + table + '?' + filterStr, { method: 'DELETE' });
        if (!res.ok) console.warn('[ARIA] sbDelete failed:', table, await res.text());
    } catch(e) { console.warn('[ARIA] sbDelete error:', table, e); }
}

// Fetch rows from a Supabase table matching a filter string; null when the request
// failed. For callers that act on an EMPTY result (the panels' load treats it as
// "deleted on another device"), where a failure must not look like one.
async function sbSelectOrNull(table, filterStr) {
    try {
        const res = await _sbFetch('/rest/v1/' + table + '?' + filterStr);
        if (!res.ok) { console.warn('[ARIA] sbSelect failed:', table, await res.text()); return null; }
        return await res.json();
    } catch(e) { console.warn('[ARIA] sbSelect error:', table, e); return null; }
}
// Same, with a failure read as no rows.
async function sbSelect(table, filterStr) {
    return await sbSelectOrNull(table, filterStr) ?? [];
}
// For a load that must be all-or-nothing: throws instead of returning null.
async function sbSelectStrict(table, filterStr) {
    const rows = await sbSelectOrNull(table, filterStr);
    if (!rows) throw new Error('select ' + table);
    return rows;
}

// Insert a new row into a Supabase table. Returns whether it landed — a unique
// constraint or an RLS refusal comes back false, and a caller that cannot simply
// log and move on (a join request) says so to the user instead.
async function sbInsert(table, row) {
    try {
        const res = await _sbFetch('/rest/v1/' + table, {
            method: 'POST',
            body: JSON.stringify(row),
        });
        if (!res.ok) console.warn('[ARIA] sbInsert failed:', table, await res.text());
        return res.ok;
    } catch(e) { console.warn('[ARIA] sbInsert error:', table, e); return false; }
}

// Partially update rows in a Supabase table matching a filter.
async function sbPatch(table, row, filterStr) {
    try {
        const res = await _sbFetch('/rest/v1/' + table + '?' + filterStr, {
            method: 'PATCH',
            body: JSON.stringify(row),
        });
        if (!res.ok) console.warn('[ARIA] sbPatch failed:', table, await res.text());
        return res.ok;
    } catch(e) { console.warn('[ARIA] sbPatch error:', table, e); return false; }
}

// Call a Postgres function. { ok, data } — data is the parsed JSON body (rows for a
// set-returning function), null on failure.
async function sbRpc(name, args = {}) {
    try {
        const res = await _sbFetch('/rest/v1/rpc/' + name, { method: 'POST', body: JSON.stringify(args) });
        if (!res.ok) { console.warn('[ARIA] sbRpc failed:', name, await res.text()); return { ok: false, data: null }; }
        return { ok: true, data: await res.json().catch(() => null) };
    } catch(e) { console.warn('[ARIA] sbRpc error:', name, e); return { ok: false, data: null }; }
}

// Upload a file to a public bucket under `path`; returns its public URL, or '' on
// failure. Overwrites are refused (x-upsert false): pick a fresh path per upload.
async function sbUploadPublic(bucket, path, blob) {
    try {
        await _sbFreshSession();
        const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}/${path}`, {
            method: 'POST',
            headers: { ...sbAuthHeaders(), 'Content-Type': blob.type || 'application/octet-stream', 'x-upsert': 'false' },
            body: blob,
        });
        if (!res.ok) { console.warn('[ARIA] upload failed:', bucket, await res.text()); return ''; }
        return `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${path}`;
    } catch(e) { console.warn('[ARIA] upload error:', bucket, e); return ''; }
}

// ═══════════════════════════════════════════
//  ENTITY MAPPING
// ═══════════════════════════════════════════
// The camelCase-object ↔ snake_case-row mapping for each table, written once.
//
// It used to be written four times per entity — in runMigration, in the panel's
// sync{X}, again in the panel's _syncAll{X}Data, and once more reversed inside
// loadFromSupabase — about thirty hand-maintained copies in all. They drifted, and
// every compensating mechanism downstream (the "restore child tables
// unconditionally" rule, the resurrection bug behind it) was paying for that drift.
// Adding a column now means adding one line here.
//
// A field is `jsKey: 'column'`, or `jsKey: { col, to, from, def }` when it needs a
// coercion on write (`to`), on read (`from`), or a fallback for a null column
// (`def`, called if it is a function so each object gets its own array/object).
// `ro: true` reads a column but never writes it: a column another path owns (the
// Coffres contents, changed only by stash_op) stays out of the panel's upsert.
const _ENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

function _fieldSpec(spec) { return typeof spec === 'string' ? { col: spec } : spec; }

// Current UTC time as an ISO 8601 string.
function _nowISO() { return new Date().toISOString(); }

// Build a Supabase row from a JS object. `parentId` fills the entity's FK column;
// `extra` adds computed columns the object does not carry (notes/music `position`)
// and wins over the timestamp, so a replayed row can keep its original one.
// `entity.stamp` names the timestamp column, or is null for tables without one.
function toRow(entity, obj, parentId, extra = {}) {
    const row = {};
    for (const [key, raw] of Object.entries(entity.fields)) {
        const f = _fieldSpec(raw);
        if (f.ro) continue;
        const v = f.to ? f.to(obj[key], obj) : obj[key];
        row[f.col] = v === undefined ? null : v;
    }
    if (entity.parent) row[entity.parent] = parentId;
    const stamp = entity.stamp === undefined ? 'updated_at' : entity.stamp;
    return { ...row, ...(stamp ? { [stamp]: _nowISO() } : {}), ...extra };
}

// Build the JS object back from a Supabase row.
function fromRow(entity, row) {
    const obj = {};
    for (const [key, raw] of Object.entries(entity.fields)) {
        const f = _fieldSpec(raw);
        const v = row[f.col];
        if (f.from) { obj[key] = f.from(v, row); continue; }
        obj[key] = (v === null || v === undefined)
            ? (typeof f.def === 'function' ? f.def() : f.def)
            : v;
    }
    return obj;
}

// Upsert one object, and one array of objects (position = array index).
function sbPut(entity, obj, parentId, extra) {
    return sbUpsert(entity.table, toRow(entity, obj, parentId, extra), entity.onConflict);
}
// One request for the whole list: PostgREST upserts an array body in one statement.
// Safe because toRow() always emits every column (undefined → null), so all rows
// share one key set. One bad row now fails the batch rather than only itself.
function sbPutAll(entity, list, parentId, positioned = false) {
    const rows = (list || []).map((o, i) => toRow(entity, o, parentId, positioned ? { position: i } : undefined));
    return rows.length ? sbUpsert(entity.table, rows, entity.onConflict) : Promise.resolve(true);
}

const _str = v => v ?? '';
const _orNull = v => v || null;
const _arr = () => [];
const _obj = () => ({});

const ENT = {
    character: {
        table: 'characters', parent: 'save_key',
        fields: {
            id: 'id', name: 'name', class: 'class',
            campaignKey:   { col: 'campaign_key',   to: _orNull, def: '' },
            ariaType:      { col: 'aria_type',      to: v => v || 'ancient', def: 'ancient' },
            stats:         { col: 'stats',          to: _orNull, def: _obj },
            physical:      { col: 'physical',       to: _orNull, def: _obj },
            skills:        { col: 'skills',         to: _orNull, def: _arr },
            specials:      { col: 'specials',       to: _orNull, def: _arr },
            weapons:       { col: 'weapons',        to: _orNull, def: _arr },
            protection:    { col: 'protection',     to: _orNull, def: _obj },
            inventory:     { col: 'inventory',      to: _orNull, def: _arr },
            potionRecipes: { col: 'potion_recipes', to: _orNull, def: _arr },
            potions:       { col: 'potions',        to: _orNull, def: _arr },
            substances:    { col: 'substances',     to: _orNull, def: _arr },
            money:         { col: 'money',          to: _orNull, def: null },
            vials:         { col: 'vials',          to: v => v || 0, def: 0 },
            karma:         { col: 'karma',          to: v => v ?? 0, def: 0 },
        },
    },
    characterNote: {
        table: 'character_notes', parent: 'character_id',
        fields: { id: 'id', name: { col: 'name', to: _str, def: '' }, content: { col: 'content', to: _str, def: '' },
                  shared: { col: 'shared', to: v => !!v, def: false } },
    },
    // Written through _charStateRow() in aria-player.js rather than toRow(), because
    // its source is three separate localStorage keys rather than one object. Listed
    // here so the character delete cascade covers it.
    characterState: {
        table: 'character_state', parent: 'character_id', fields: {},
    },
    characterRoll: {
        table: 'character_rolls', parent: 'character_id', stamp: null,
        fields: {
            skillName:  { col: 'skill_name',  to: _str },
            threshold:  { col: 'threshold',   to: v => v ?? null },
            roll: 'roll',
            success:    { col: 'success',     to: v => v ?? null },
            bonusMalus: { col: 'bonus_malus', to: v => v || 0, def: 0 },
            ts: 'ts',
        },
    },
    characterFile: {
        table: 'character_files', parent: 'character_id',
        // One GM file goes to several characters: the key is the pair, not the file id.
        onConflict: 'character_id,id',
        // `id` and `file_id` both carry the file's id; reads take file_id.
        fields: {
            id:   { col: 'file_id', to: v => v },
            name: { col: 'name', to: _str, def: '' }, type: { col: 'type', to: _str, def: '' }, url: { col: 'url', to: _str, def: '' },
        },
    },
    campaign: {
        table: 'campaigns', parent: 'save_key',
        fields: {
            id: 'id', name: 'name',
            joinCode:         { col: 'join_code',         to: _orNull, def: '' },
            vdoRoom:          { col: 'vdo_room',          to: _orNull, def: '' },
            vdoRoomPassword:  { col: 'vdo_room_password', to: _orNull, def: '' },
            ariaType:         { col: 'aria_type',         to: v => v || 'ancient', def: 'ancient' },
        },
    },
    monster: {
        table: 'monsters', parent: 'campaign_id',
        fields: {
            id:      { col: 'id', to: v => String(v) },
            name: 'name', pv: 'pv',
            maxPV:   { col: 'max_pv' },
            armor:   { col: 'armor',   to: v => v || 0, def: 0 },
            stats:   { col: 'stats',   to: _orNull, def: _obj },
            attacks: { col: 'attacks', to: _orNull, def: _arr },
        },
    },
    potion: {
        table: 'campaign_potions', parent: 'campaign_id',
        fields: {
            id: 'id', name: 'name',
            desc:          { col: 'description',    to: _str, def: '' },
            ingredients:   { col: 'ingredients',    to: _orNull, def: '' },
            successChance: { col: 'success_chance', to: v => v || 0, def: 0 },
        },
    },
    campaignFile: {
        table: 'campaign_files', parent: 'campaign_id',
        fields: {
            id: 'id', name: 'name',
            type:      { col: 'type', to: _str, def: '' }, url: { col: 'url', to: _str, def: '' }, path: { col: 'path', to: _str, def: '' },
            grantedTo: { col: 'granted_to', to: v => v || [], def: _arr },
        },
    },
    // pois/positions are jsonb: a map carries its own tokens and its own fog, so
    // switching the active map moves nothing. The parent being campaign_id, the
    // delete cascade picks the table up from childTables() with nothing to wire.
    map: {
        table: 'campaign_maps', parent: 'campaign_id',
        fields: {
            id: 'id', name: 'name',
            imageUrl:  { col: 'image_url',  to: _str, def: '' },
            imagePath: { col: 'image_path', to: _str, def: '' },
            sourceUrl: { col: 'source_url', to: _str, def: '' },
            pois:      { col: 'pois',       to: _orNull, def: _arr },
            positions: { col: 'positions',  to: _orNull, def: _obj },
            // Tactical map (specs/campaign_maps_tactique.sql): coordinates in image pixels
            // instead of percentages, so a square cell stays square.
            kind:      { col: 'kind',       to: v => v === 'tactique' ? 'tactique' : 'monde', def: 'monde' },
            size:      { col: 'size',       to: _orNull, def: null },
            grid:      { col: 'grid',       to: _orNull, def: null },
            tokens:    { col: 'tokens',     to: _orNull, def: _arr },   // [{ id, ref, x, y, size, hidden, markers }]
            moves:     { col: 'moves',      to: v => v === 'validation' ? 'validation' : 'libre', def: 'libre' },
            // Manual fog (phase 4): { base: 'dark' | 'clear', ops: [{ t: 'r' | 'h', pts }] }.
            // null = a map from before the fog: fully revealed.
            fog:       { col: 'fog',        to: _orNull, def: null },
        },
    },
    // Shared inventories (Coffres, specs/campaign_stashes.sql): the GM owns the rows
    // (name, shared or not); the contents change only through stash_op(), for the GM
    // and the players alike, so the panel's upsert never writes them.
    stash: {
        table: 'campaign_stashes', parent: 'campaign_id',
        fields: {
            id: 'id',
            name:    { col: 'name',    to: v => v || 'Coffre', def: 'Coffre' },
            visible: { col: 'visible', to: v => !!v, def: true },
            items:   { col: 'items',   ro: true, def: _arr },
            money:   { col: 'money',   ro: true, def: _obj },
        },
    },
    music: {
        table: 'campaign_music', parent: 'campaign_id',
        fields: {
            id: 'id', name: 'name', type: 'type',
            url:       { col: 'url',        to: _orNull, def: null },
            youtubeId: { col: 'youtube_id', to: _orNull, def: null },
            path:      { col: 'path',       to: _orNull, def: null },
        },
    },
    campaignNote: {
        table: 'campaign_notes', parent: 'campaign_id',
        fields: {
            id: 'id',
            name:    { col: 'name',    to: v => v || 'Note', def: 'Note' },
            content: { col: 'content', to: _str, def: '' },
            shared:  { col: 'shared',  to: v => !!v, def: false },
        },
    },
    knownPlayer: {
        table: 'campaign_known_players', parent: 'campaign_id',
        onConflict: 'campaign_id,char_id',
        fields: {
            charId: { col: 'char_id' },
            data:   { col: 'data' },
        },
    },
    // Append-only log tables: no primary key of ours, stamped created_at.
    roll: {
        table: 'campaign_rolls', parent: 'campaign_id', stamp: 'created_at',
        fields: {
            skillName:  { col: 'skill_name', to: _str },
            threshold:  { col: 'threshold',  to: v => v ?? null },
            roll: 'roll',
            success:    { col: 'success',    to: v => !!v },
            char:       { col: 'char_name',  to: (v, o) => v || o.playerId || '' },
            bonusMalus: { col: 'bonus_malus', to: v => v || 0 },
        },
    },
    cardDraw: {
        table: 'campaign_card_history', parent: 'campaign_id', stamp: 'drawn_at',
        fields: { cardId: { col: 'card_id', to: _str } },
    },
};

// Every table whose rows hang off `parentCol`. Delete cascades are built from this
// rather than by listing the tables again — a new child entity is covered the
// moment it is added to ENT, instead of silently leaking rows until someone
// notices the delete path never learned about it.
function childTables(parentCol) {
    return Object.values(ENT).filter(e => e.parent === parentCol).map(e => e.table);
}

// Delete a parent row and every child row that references it.
function sbDeleteCascade(entity, parentCol, id) {
    const f = 'eq.' + encodeURIComponent(id);
    return Promise.all([
        sbDelete(entity.table, 'id=' + f),
        ...childTables(parentCol).map(t => sbDelete(t, parentCol + '=' + f)),
    ]);
}

// character_files needs its own primary key alongside file_id, and known_players a
// composite one. Both are computed from the object rather than stored on it.
function sbPutFile(file, charId) {
    return sbUpsert(ENT.characterFile.table,
        { ...toRow(ENT.characterFile, file, charId), id: file.id },
        ENT.characterFile.onConflict);
}
// Two presence updates in a row upsert the same row at once; with two unique keys
// (the pkey and (campaign_id, char_id)) the loser of that race gets a 409. One at a time.
const _knownPlayerPuts = {};
function sbPutKnownPlayer(charId, data, campaignId) {
    if (!_ENT_ID.test(String(charId))) return Promise.resolve(false);
    const id = charId + ':' + campaignId;
    return _knownPlayerPuts[id] = (_knownPlayerPuts[id] || Promise.resolve()).then(() => sbUpsert(ENT.knownPlayer.table,
        { ...toRow(ENT.knownPlayer, { charId, data }, campaignId), id }, ENT.knownPlayer.onConflict));
}

// ═══════════════════════════════════════════
//  MIGRATION — one-time blob → relational
// ═══════════════════════════════════════════
// One-time migration: moves old JSON blob data into the relational schema. Every
// mapping here now comes from ENT, so this cannot drift from the live sync path —
// which is what made the previous hand-written copy dangerous rather than merely
// verbose (it wrote `character_notes.name` defaulted to 'Note' where the live path
// defaulted to '', and it never learned about aria_type, potions, money or karma).
async function runMigration(saveKey, type) {
    const keyFilter = 'save_key=eq.' + encodeURIComponent(saveKey);

    // Read the blob once, and only if this save key has not been migrated yet.
    async function pendingBlob(flagCol) {
        const flagRows = await sbSelect('saves', keyFilter + '&select=' + flagCol);
        if (flagRows.length && flagRows[0][flagCol]) return null;
        const blobRows = await sbSelect('saves', keyFilter + '&select=data');
        return blobRows.length ? (blobRows[0].data || null) : null;
    }

    try {
        if (type === 'player') {
            const blob = await pendingBlob('player_migrated_at');
            if (!blob) return;
            const pd = blob.player || (Array.isArray(blob.characters) ? blob : null);
            if (!pd) return;
            const chars = pd.characters || [];
            const perChar = pd.perChar || {};

            await sbPutAll(ENT.character, chars, saveKey);
            await Promise.all(chars.map(c => {
                const s = perChar[c.id] || {};
                return sbUpsert('character_state', {
                    character_id: c.id,
                    hp: s.hp !== undefined ? s.hp : null,
                    cards: s.cards || null,
                    tabs: s.tabs || null,
                    updated_at: _nowISO(),
                });
            }));
            for (const c of chars) {
                const s = perChar[c.id] || {};
                await sbPutAll(ENT.characterNote, Array.isArray(s.notes) ? s.notes : [], c.id, true);
                await Promise.all((Array.isArray(s.files) ? s.files : []).map(f => sbPutFile(f, c.id)));
            }
            await sbPatch('saves', { player_migrated_at: _nowISO() }, keyFilter);

        } else if (type === 'gm') {
            const blob = await pendingBlob('gm_migrated_at');
            if (!blob?.gm) return;
            const campaigns = blob.gm.campaigns || [];
            const perCampaign = blob.gm.perCampaign || {};

            await sbPutAll(ENT.campaign, campaigns, saveKey);
            for (const c of campaigns) {
                const s = perCampaign[c.id] || {};
                await sbPutAll(ENT.monster, s.monsters, c.id);
                await sbPutAll(ENT.potion, s.potions, c.id);
                await sbPutAll(ENT.campaignFile, s.files, c.id);
                await sbPutAll(ENT.campaignNote, s.notes, c.id, true);
                await Promise.all(Object.values(s.knownPlayers || {})
                    .filter(p => p?.charId)
                    .map(p => sbPutKnownPlayer(p.charId, p, c.id)));
                // Append-only: replayed with their original timestamps.
                for (const r of (s.rolls || [])) {
                    await sbInsert(ENT.roll.table, toRow(ENT.roll, r, c.id,
                        r.receivedAt ? { created_at: new Date(r.receivedAt).toISOString() } : {}));
                }
                for (const entry of (s.cardHistory || [])) {
                    await sbInsert(ENT.cardDraw.table, toRow(ENT.cardDraw, entry, c.id,
                        entry.ts ? { drawn_at: new Date(entry.ts).toISOString() } : {}));
                }
            }
            await sbPatch('saves', { gm_migrated_at: _nowISO() }, keyFilter);
        }
    } catch(e) {
        console.warn('[ARIA] Migration failed:', e);
    }
}

// ═══════════════════════════════════════════
//  MAP VISIBILITY
//  One broadcast reaches every client, so these two decide what each one draws. They
//  live here because aria-supabase.js is the only file the four pages all load —
//  aria-shared.js is panels-only. Given how many divergent twins this project has
//  already paid for, there must be exactly one copy of each rule.
// ═══════════════════════════════════════════

// The coordinate space of a map (or of a map `state`): a world map works in percentages
// (100×100); a tactical map in the pixels of its image, so that a grid cell, a distance or
// a vision radius is not stretched by the picture's aspect ratio. Both come off Ably on the
// player's side and the overlay: anything malformed falls back to percentages.
function mapVB(m) {
    const w = Number(m?.size?.w), h = Number(m?.size?.h);
    return m?.kind === 'tactique' && w > 0 && h > 0 ? { w, h } : { w: 100, h: 100 };
}

// The grid of a tactical map, with every field defaulted and coerced. null for a world map
// or a missing grid. cell is clamped so a bad value cannot draw ten thousand lines.
function mapGrid(m) {
    if (m?.kind !== 'tactique' || !m.grid) return null;
    const g = m.grid, num = (v, d) => Number.isFinite(+v) ? +v : d;
    return { cell: Math.min(2000, Math.max(8, num(g.cell, 70))), ox: num(g.ox, 0), oy: num(g.oy, 0),
             unit: String(g.unit ?? 'm').slice(0, 8), per: num(g.per, 1.5),
             snap: g.snap !== false, show: g.show !== false };
}

// Where a pin or a token lands when the grid is magnetic. A token is `size` cells wide:
// odd sizes centre on a cell, even sizes on a grid intersection, so a 2×2 creature
// covers exactly four cells.
function gridSnap(x, y, g, size = 1) {
    const f = size % 2 ? n => Math.floor(n) + .5 : n => Math.round(n);
    return { x: g.ox + f((x - g.ox) / g.cell) * g.cell, y: g.oy + f((y - g.oy) / g.cell) * g.cell };
}

// Distance between two points of a tactical map, in cells and in the grid's unit, with
// the label shown while dragging ("3,2 cases · 4,8 m"). Straight line, like Roll20's
// default ruler.
function gridDistance(a, b, g) {
    const cells = Math.hypot(b.x - a.x, b.y - a.y) / g.cell;
    const fr = n => String(Math.round(n * 10) / 10).replace('.', ',');
    return { cells, text: `${fr(cells)} case${cells >= 1.95 ? 's' : ''} · ${fr(cells * g.per)} ${g.unit}` };
}

// Status markers of a token. Stored by id; drawn as a text glyph (the charter has no icon
// font). Anything not in this list — a forged id — is not drawn.
const MAP_MARKERS = [
    { id: 'terre',  g: '⤓', label: 'À terre' },
    { id: 'poison', g: '☠', label: 'Empoisonné' },
    { id: 'etourdi', g: '✷', label: 'Étourdi' },
    { id: 'entrave', g: '⛓', label: 'Entravé' },
    { id: 'peur',   g: '!', label: 'Effrayé' },
    { id: 'concentre', g: '◎', label: 'Concentré' },
];
function markerGlyphs(ids) {
    return (Array.isArray(ids) ? ids : []).map(id => MAP_MARKERS.find(m => m.id === id)?.g).filter(Boolean);
}

// The tokens a spectator sees. The GM never publishes a hidden token, but `state` comes
// off Ably and anyone with the key can publish one: the rule is applied again here, at
// the one place all four pages draw from. Malformed input renders as nothing.
function visibleTokens(state, charId, light = null) {
    const list = Array.isArray(state?.tokens) ? state.tokens : [];
    // Under the fog of a tactical map, a token is gone for the table — another player's
    // character included — except our own, which we always see (phase 4). With dynamic
    // lighting (`light` = lightView()), so is a token no one of ours can see (phase 5).
    const fog = mapFog({ kind: state?.kind, fog: state?.fogMask });
    return list.filter(t => t && !t.hidden && Number.isFinite(+t.x) && Number.isFinite(+t.y)
        && ((charId && t.own === charId)
            || ((!fog || fogVisible(fog, +t.x, +t.y)) && (!light || lightSees(light, +t.x, +t.y)))));
}

// ── Dynamic lighting (phase 5) ────────────────────────────────────────────────
// The walls stay in Storage (spec decision 6): `state.light` carries only the settings and
// the geometry file's address. Each receiver loads the file once per version, then works
// out on its own what its characters see — one line of sight per token, cut by the walls
// and the closed doors. By day, sight goes as far as the walls let it; by night, only as far
// as a token's own light (`vision`, pixels) or into the pool of a lamp it can see.
// Like the fog, a comfort and not a boundary (decision 8): the file is public.
const LIGHT_MAX_SEGS = 8000, LIGHT_MAX_DOORS = 2000, LIGHT_MAX_LAMPS = 64, LIGHT_MAX_VIEWERS = 24;

// `state.light`, checked: { mode: 'jour' | 'nuit', vision, url, v, ex, flip: [door index] } or
// null (no lighting). `flip` lists the doors the GM has turned from their default; `ex` is
// the exploration epoch, raised by the GM's « Oublier » to start every memory afresh.
function mapLight(st) {
    const l = st?.light;
    if (st?.kind !== 'tactique' || !l || typeof l !== 'object' || (l.mode !== 'jour' && l.mode !== 'nuit')) return null;
    const url = String(l.url ?? '');
    if (!url.startsWith(SUPABASE_URL + '/storage/v1/object/public/') || /[\s"'<>?#]/.test(url)) return null;
    return { mode: l.mode, url, v: String(l.v ?? '').replace(/[^0-9a-z]/gi, '').slice(0, 20),
             vision: Math.min(1e5, Math.max(0, +l.vision || 0)), ex: Math.min(1e6, Math.max(0, Math.floor(+l.ex) || 0)),
             flip: (Array.isArray(l.flip) ? l.flip : []).filter(Number.isInteger).slice(0, LIGHT_MAX_DOORS) };
}

// The small preview uploaded beside a large map picture (uploadMapImage() in aria-gm.js),
// from the picture's address or storage path; null when it has none.
function mapPreviewUrl(url) {
    return /_p\.[a-z0-9]+$/.test(url || '') ? url.replace(/\.[a-z0-9]+$/, '.mini.webp') : null;
}

// A geometry file (aria-mapgen.js shape) reduced to what blocks sight, bounded: walls as
// segments [ax, ay, bx, by] (see-through ones left out), doors kept at their index (null
// for a bad one, so the GM's door numbers still match), lamps { x, y, r }.
function lightGeoCheck(raw) {
    const pt = p => Array.isArray(p) && Number.isFinite(+p[0]) && Number.isFinite(+p[1]);
    const segs = [];
    for (const l of Array.isArray(raw?.walls) ? raw.walls : []) {
        if (!Array.isArray(l)) continue;
        for (let i = 1; i < l.length && segs.length < LIGHT_MAX_SEGS; i++)
            if (pt(l[i - 1]) && pt(l[i])) segs.push([+l[i - 1][0], +l[i - 1][1], +l[i][0], +l[i][1]]);
    }
    const doors = (Array.isArray(raw?.doors) ? raw.doors : []).slice(0, LIGHT_MAX_DOORS).map(d =>
        d && pt(d.a) && pt(d.b) ? { seg: [+d.a[0], +d.a[1], +d.b[0], +d.b[1]], closed: d.closed !== false } : null);
    const lamps = (Array.isArray(raw?.lights) ? raw.lights : []).filter(l => l && Number.isFinite(+l.x)
        && Number.isFinite(+l.y) && +l.r > 0).slice(0, LIGHT_MAX_LAMPS).map(l => ({ x: +l.x, y: +l.y, r: Math.min(1e5, +l.r),
            color: /^#[0-9a-f]{6}$/i.test(l.color) ? l.color : '#ffd9a0' }));
    return { segs, doors, lamps };
}

// The geometry of a lit map, loaded once per address and version. Returns it when it is
// here, null when the file could not be read (the map is then lit with no walls), and
// undefined while it loads — the caller draws all dark meanwhile and onReady() redraws.
const _lightGeo = new Map();
function lightGeometry(l, onReady) {
    if (!l) return null;
    const key = l.url + '?v=' + l.v;
    if (_lightGeo.has(key)) { const g = _lightGeo.get(key); return g === 'loading' ? undefined : g; }
    _lightGeo.set(key, 'loading');
    fetch(key).then(r => r.ok ? r.json() : null).catch(() => null)
        .then(raw => { _lightGeo.set(key, raw ? lightGeoCheck(raw) : null); onReady?.(); });
    return undefined;
}

// What blocks sight now: the walls and every door whose state is closed (its default,
// unless the GM flipped it). The same array comes back while nothing changed (never mutate
// it): the line-of-sight caches below hang on it.
const _lightBlock = new WeakMap();   // geo → { key, out }
function lightBlockers(geo, flip) {
    const key = flip.join(), hit = _lightBlock.get(geo);
    if (hit?.key === key) return hit.out;
    const out = geo.segs.slice(), f = new Set(flip);
    geo.doors.forEach((d, i) => { if (d && d.closed !== f.has(i)) out.push(d.seg); });
    _lightBlock.set(geo, { key, out });
    return out;
}

// The walls cut where two of them cross, as a flat [ax, ay, bx, by, …]: the sweep below
// needs walls that only ever touch. Sorted on x, each wall is tried against those whose x
// range meets its own.
function _visionPrep(segs) {
    const n = segs.length, cuts = new Array(n), order = new Uint32Array(n), x0 = new Float64Array(n), x1 = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        order[i] = i;
        x0[i] = Math.min(segs[i][0], segs[i][2]);
        x1[i] = Math.max(segs[i][0], segs[i][2]);
    }
    order.sort((p, q) => x0[p] - x0[q]);
    for (let p = 0; p < n; p++) {
        const i = order[p], [ax, ay, bx, by] = segs[i], y0 = Math.min(ay, by), y1 = Math.max(ay, by), ex = bx - ax, ey = by - ay;
        for (let q = p + 1; q < n && x0[order[q]] <= x1[i]; q++) {
            const j = order[q], [cx, cy, dx, dy] = segs[j];
            if (Math.max(cy, dy) < y0 || Math.min(cy, dy) > y1) continue;
            const fx = dx - cx, fy = dy - cy, den = ex * fy - ey * fx;
            if (Math.abs(den) < 1e-9) continue;
            const t = ((cx - ax) * fy - (cy - ay) * fx) / den, u = ((cx - ax) * ey - (cy - ay) * ex) / den;
            if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) continue;
            if (t > 1e-6 && t < 1 - 1e-6) (cuts[i] ||= []).push(t);
            if (u > 1e-6 && u < 1 - 1e-6) (cuts[j] ||= []).push(u);
        }
    }
    const out = [];
    // The sweep numbers walls on 16 bits. shortcut: past that (a file made to be absurd)
    // the rest stays uncut, which only blurs sight right at those crossings.
    let room = 60000 - n;
    for (let i = 0; i < n; i++) {
        const [ax, ay, bx, by] = segs[i];
        let px = ax, py = ay;
        if (cuts[i] && cuts[i].length <= room) {
            room -= cuts[i].length;
            for (const t of cuts[i].sort((a, b) => a - b)) {
                const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
                out.push(px, py, x, y);
                px = x; py = y;
            }
        }
        out.push(px, py, bx, by);
    }
    return Float64Array.from(out);
}

// Cut walls and last polygons of each walls array: an update where one token moved only
// computes that token's.
const _visionCache = new WeakMap();   // segs → { prep, polys }
const VISION_CACHE = 256;

// The polygon seen from (ox, oy) inside a box, walls `segs` blocking. Cached: never mutate
// the result.
function visionPolygon(ox, oy, segs, box) {
    let c = _visionCache.get(segs);
    if (!c) _visionCache.set(segs, c = { prep: _visionPrep(segs), polys: new Map() });
    const key = ox + ',' + oy + ',' + box.x0 + ',' + box.y0 + ',' + box.x1 + ',' + box.y1;
    let poly = c.polys.get(key);
    if (poly) c.polys.delete(key);
    else poly = _visionSweep(ox, oy, c.prep, box);
    c.polys.set(key, poly);
    if (c.polys.size > VISION_CACHE) c.polys.delete(c.polys.keys().next().value);
    return poly;
}

// An angular sweep: every wall end is an event, sorted by direction; between two events the
// nearest wall does not change (walls only touch), so a point is emitted only where it does.
// Directions are quantised (2^32 a turn) and packed with the wall's number in one float:
// the native sort does the rest.
const _VIS_TURN = 4294967296, _VIS_IDS = 131072, _VIS_TIE = 64;
let _visSeg = new Float64Array(0), _visKey, _visAct, _visPos;
function _visionSweep(ox, oy, prep, { x0, y0, x1, y1 }) {
    const max = prep.length / 4 + 4;
    if (_visSeg.length < max * 4) {
        _visSeg = new Float64Array(max * 4);
        _visKey = new Float64Array(max * 2);
        _visAct = new Uint32Array(max);
        _visPos = new Int32Array(max);
    }
    const S = _visSeg, K = _visKey, act = _visAct, pos = _visPos;
    let n = 0, k = 0, na = 0;
    const turn = (x, y) => Math.floor((Math.atan2(y, x) + Math.PI) / (2 * Math.PI) * _VIS_TURN) % _VIS_TURN;
    const add = (ax, ay, bx, by) => {
        const cross = (ax - ox) * (by - oy) - (ay - oy) * (bx - ox);
        if (Math.abs(cross) < 1e-9) return;                              // seen edge-on
        if (cross < 0) { let t = ax; ax = bx; bx = t; t = ay; ay = by; by = t; }
        const qa = turn(ax - ox, ay - oy), qb = turn(bx - ox, by - oy);
        if (qa === qb) return;
        S[n * 4] = ax; S[n * 4 + 1] = ay; S[n * 4 + 2] = bx; S[n * 4 + 3] = by;
        K[k++] = qa * _VIS_IDS + n * 2;
        K[k++] = qb * _VIS_IDS + n * 2 + 1;
        pos[n] = -1;
        if (qa > qb) { pos[n] = na; act[na++] = n; }                     // across the start direction
        n++;
    };
    for (let i = 0; i < prep.length; i += 4) {
        const ax = prep[i], ay = prep[i + 1], bx = prep[i + 2], by = prep[i + 3];
        if ((ax < x0 && bx < x0) || (ax > x1 && bx > x1) || (ay < y0 && by < y0) || (ay > y1 && by > y1)) continue;
        if (ax >= x0 && ax <= x1 && bx >= x0 && bx <= x1 && ay >= y0 && ay <= y1 && by >= y0 && by <= y1) { add(ax, ay, bx, by); continue; }
        const dx = bx - ax, dy = by - ay;                                // clipped to the box
        let t0 = 0, t1 = 1;
        for (let e = 0; e < 4 && t0 <= t1; e++) {
            const p = e === 0 ? -dx : e === 1 ? dx : e === 2 ? -dy : dy;
            const q = e === 0 ? ax - x0 : e === 1 ? x1 - ax : e === 2 ? ay - y0 : y1 - ay;
            if (p === 0) { if (q < 0) t0 = 2; } else if (p < 0) t0 = Math.max(t0, q / p); else t1 = Math.min(t1, q / p);
        }
        if (t0 < t1) add(ax + dx * t0, ay + dy * t0, ax + dx * t1, ay + dy * t1);
    }
    add(x0, y0, x1, y0); add(x1, y0, x1, y1); add(x1, y1, x0, y1); add(x0, y1, x0, y0);
    const ev = K.subarray(0, k).sort();

    let cx = 0, cy = 0;                                                  // current direction
    const aim = q => { const a = q / _VIS_TURN * 2 * Math.PI - Math.PI; cx = Math.cos(a); cy = Math.sin(a); };
    const dist = i => {
        const ax = S[i * 4], ay = S[i * 4 + 1], ex = S[i * 4 + 2] - ax, ey = S[i * 4 + 3] - ay, den = cx * ey - cy * ex;
        return Math.abs(den) < 1e-12 ? Infinity : ((ax - ox) * ey - (ay - oy) * ex) / den;
    };
    const nearest = () => {
        let best = -1, bd = Infinity;
        for (let p = 0; p < na; p++) { const d = dist(act[p]); if (d < bd) { bd = d; best = act[p]; } }
        return best;
    };
    const poly = [];
    const emit = i => {                                                  // wall i in the current direction
        const ax = S[i * 4], ay = S[i * 4 + 1], ex = S[i * 4 + 2] - ax, ey = S[i * 4 + 3] - ay, den = cx * ey - cy * ex;
        let u = Math.abs(den) < 1e-12 ? 0 : ((ax - ox) * cy - (ay - oy) * cx) / den;
        u = u < 0 ? 0 : u > 1 ? 1 : u;
        const x = Math.round((ax + ex * u) * 10) / 10, y = Math.round((ay + ey * u) * 10) / 10, l = poly[poly.length - 1];
        if (!l || l[0] !== x || l[1] !== y) poly.push([x, y]);
    };
    let cur = -1;
    const q0 = k ? Math.floor(ev[0] / _VIS_IDS) : 0;
    if (q0 > _VIS_TIE) { aim(q0 / 2); cur = nearest(); }
    const first = cur;
    for (let e = 0; e < k;) {
        // Ends in (nearly) one direction are one event: walls that touch must not be told
        // apart inside the quantisation.
        const q = Math.floor(ev[e] / _VIS_IDS), was = cur, from = e;
        let lost = cur < 0;
        for (; e < k && ev[e] < (q + _VIS_TIE) * _VIS_IDS; e++) {
            const id = ev[e] % _VIS_IDS, i = id >> 1;
            if (id & 1) {
                const p = pos[i];
                if (p >= 0) { const l = act[--na]; act[p] = l; pos[l] = p; pos[i] = -1; }
                if (i === cur) lost = true;
            } else if (pos[i] < 0) { pos[i] = na; act[na++] = i; }
        }
        const next = e < k ? Math.floor(ev[e] / _VIS_IDS) : _VIS_TURN;
        aim((Math.floor(ev[e - 1] / _VIS_IDS) + next) / 2);
        if (lost) cur = nearest();
        else {
            let bd = dist(cur);
            for (let p = from; p < e; p++) {
                const id = ev[p] % _VIS_IDS, i = id >> 1;
                if (id & 1 || pos[i] < 0) continue;
                const d = dist(i);
                if (d < bd) { bd = d; cur = i; }
            }
        }
        if (cur !== was) {
            aim(q);
            if (was >= 0) emit(was);
            if (cur >= 0) emit(cur);
        }
    }
    if (cur >= 0 && cur !== first) { aim(_VIS_TURN); emit(cur); }
    return poly;
}

// What the given characters see on a lit map (charId null = the whole table: every
// player's token, for the overlay and the GM's preview). null when the map is not lit.
// geo as lightGeometry() returned it: undefined (loading) sees nothing yet, null no walls.
// The same view comes back while nothing it depends on changed: the darkness, the memory
// and the overlay redraw on a new one only.
const _lightViews = new WeakMap(), _NO_GEO = { segs: [], doors: [], lamps: [] };   // geo → Map(key → view)
function lightView(st, geo, charId) {
    const l = mapLight(st);
    if (!l) return null;
    const vb = mapVB(st), night = l.mode === 'nuit';
    const toks = (Array.isArray(st.tokens) ? st.tokens : []).filter(t => t && t.own && (!charId || t.own === charId)
        && Number.isFinite(+t.x) && Number.isFinite(+t.y)).slice(0, LIGHT_MAX_VIEWERS);
    const walls = geo || _NO_GEO;
    let views = _lightViews.get(walls);
    if (!views) _lightViews.set(walls, views = new Map());
    const key = [geo === undefined, l.mode, l.vision, vb.w, vb.h, l.flip, toks.map(t => [+t.x, +t.y])].join('|');
    const hit = views.get(key);
    if (hit) return hit;
    const segs = lightBlockers(walls, l.flip);
    // A token's line of sight runs to the map's edge even by night (a far lamp is seen);
    // a lamp's only as far as its pool.
    const all = { x0: 0, y0: 0, x1: vb.w, y1: vb.h };
    const box = (x, y, r) => ({ x0: Math.max(0, x - r), y0: Math.max(0, y - r), x1: Math.min(vb.w, x + r), y1: Math.min(vb.h, y + r) });
    const viewers = toks.map(t => ({ x: +t.x, y: +t.y, r: night ? l.vision : Infinity,
        poly: geo === undefined ? [] : visionPolygon(+t.x, +t.y, segs, all) }));
    const lamps = night ? walls.lamps.map(p => ({ ...p, poly: visionPolygon(p.x, p.y, segs, box(p.x, p.y, p.r)) })) : [];
    const view = { night, viewers, lamps };
    views.set(key, view);
    if (views.size > 8) views.delete(views.keys().next().value);
    return view;
}

// Exploration memory (« mode Explorateur »): what a view has once seen stays drawn, dimmed,
// once it is out of sight again — tokens there are not shown, only the ground. A bit raster
// of the map at half a cell (at most EXPLORE_MAX a side), one per viewer ('table' for the
// whole table), per map, geometry version and epoch.
// shortcut: kept per browser (localStorage), so another device — or an overlay started late
// — remembers only what it saw itself; old maps' rasters are never pruned (≤ 8 KB each).
const EXPLORE_MAX = 256;
const _explore = new Map();   // key → { bits, rev, seen (last view marked), cv, cvRev }
function exploreDims(st) {
    const vb = mapVB(st), g = mapGrid(st);
    const step = Math.max((g?.cell || vb.w / 30) / 2, vb.w / EXPLORE_MAX, vb.h / EXPLORE_MAX);
    return { step, cols: Math.ceil(vb.w / step), rows: Math.ceil(vb.h / step) };
}
// The samples of the raster inside a polygon, row by row: span(j, i0, i1), both ends
// included. Even-odd, like _inPoly().
function _exploreSpans(poly, d, span) {
    if (poly.length < 3) return;
    const rows = new Map();
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i], [xj, yj] = poly[j];
        if (yi === yj) continue;
        const lo = Math.min(yi, yj) / d.step - .5, hi = Math.max(yi, yj) / d.step - .5;
        for (let r = Math.max(0, Math.ceil(lo)), e = Math.min(d.rows - 1, Math.ceil(hi) - 1); r <= e; r++) {
            const x = (xj - xi) * ((r + .5) * d.step - yi) / (yj - yi) + xi, l = rows.get(r);
            if (l) l.push(x); else rows.set(r, [x]);
        }
    }
    for (const [r, xs] of rows) {
        xs.sort((a, b) => a - b);
        for (let p = 1; p < xs.length; p += 2) {
            const i0 = Math.max(0, Math.ceil(xs[p - 1] / d.step - .5)), i1 = Math.min(d.cols - 1, Math.ceil(xs[p] / d.step - .5) - 1);
            if (i0 <= i1) span(r, i0, i1);
        }
    }
}
// Mark every sample the view sees now; true when something new was seen.
function exploreMark(bits, d, view) {
    let changed = false;
    const mark = k => { if (!(bits[k >> 3] & (1 << (k & 7)))) { bits[k >> 3] |= 1 << (k & 7); changed = true; } };
    const disc = (p, x, y) => (x - p.x) * (x - p.x) + (y - p.y) * (y - p.y) <= p.r * p.r;
    let lit = null;   // by night, what the lamps light
    if (view.night && view.viewers.some(v => v.poly.length > 2)) {
        lit = new Uint8Array(d.cols * d.rows);
        for (const p of view.lamps) _exploreSpans(p.poly, d, (j, i0, i1) => {
            for (let i = i0; i <= i1; i++) if (disc(p, (i + .5) * d.step, (j + .5) * d.step)) lit[j * d.cols + i] = 1;
        });
    }
    for (const v of view.viewers) _exploreSpans(v.poly, d, (j, i0, i1) => {
        for (let i = i0; i <= i1; i++) {
            const k = j * d.cols + i;
            if (!lit || lit[k] || disc(v, (i + .5) * d.step, (j + .5) * d.step)) mark(k);
        }
    });
    return changed;
}
// The memory of `who` on this map, with what the view sees now added: { step, cols, rows,
// bits, key, rev }, or null when the map is not lit.
function exploreMemory(st, view, who) {
    const l = mapLight(st);
    if (!l || !view) return null;
    const d = exploreDims(st), n = Math.ceil(d.cols * d.rows / 8);
    const key = `aria-explore:${String(st.mapId ?? '').replace(/[^\w-]/g, '').slice(0, 64)}:${l.v}:${l.ex}:${who || 'table'}`;
    let mem = _explore.get(key);
    if (!mem || mem.bits.length !== n) {
        mem = { bits: new Uint8Array(n), rev: 0, seen: null, cv: null, cvRev: -1 };
        try {
            const s = localStorage.getItem(key), b = s ? atob(s) : '';
            if (b.length === n) for (let i = 0; i < n; i++) mem.bits[i] = b.charCodeAt(i);
        } catch { /* unreadable: start empty */ }
        _explore.set(key, mem);
    }
    if (mem.seen !== view && exploreMark(mem.bits, d, view)) {
        mem.rev++;
        try {
            let s = '';
            for (let i = 0; i < n; i += 4096) s += String.fromCharCode(...mem.bits.subarray(i, i + 4096));
            localStorage.setItem(key, btoa(s));
        } catch { /* full or blocked: kept for this page only */ }
    }
    mem.seen = view;
    return { ...d, bits: mem.bits, key, rev: mem.rev };
}
// The memory as a small picture: opaque where explored, clear elsewhere. The browser's
// smoothing when it is stretched over the map softens the half-cell steps.
function _exploreCanvas(mem) {
    const entry = _explore.get(mem.key);
    if (entry?.cv && entry.cvRev === mem.rev) return entry.cv;
    const cv = entry?.cv || document.createElement('canvas');
    cv.width = mem.cols; cv.height = mem.rows;
    const g = cv.getContext('2d'), img = g.createImageData(mem.cols, mem.rows), px = new Uint32Array(img.data.buffer);
    for (let k = 0; k < px.length; k++) if (mem.bits[k >> 3] & (1 << (k & 7))) px[k] = 0xFFFFFFFF;
    g.putImageData(img, 0, 0);
    if (entry) { entry.cv = cv; entry.cvRev = mem.rev; }
    return cv;
}

// The darkness of a lit map, painted on a canvas stretched over the picture (both panels and
// the overlay): ink everywhere, cut out by what someone of the view sees — by day each line
// of sight whole, by night each viewer's own light (full out to 70 % of its radius, dusk to
// the rim) and the pools of the lamps in sight, each lamp cut by its own line of sight. Ground
// once seen (`explored`) keeps 60 % of the darkness. The ink is the canvas's CSS color.
// Does nothing when the last drawing is still right.
const LIGHT_PX = 1024;   // the darkness is soft: it needs no more pixels than this a side
let _lightSeen = null, _lightLamps = null, _lightLampsOf = null;
function paintLight(cv, view, vb, explored) {
    const last = cv._light;
    if (last && last.view === view && last.bits === explored?.bits && last.rev === explored?.rev && last.w === vb.w && last.h === vb.h) return;
    const k = LIGHT_PX / Math.max(vb.w, vb.h), w = Math.max(1, Math.round(vb.w * k)), h = Math.max(1, Math.round(vb.h * k));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const g = cv.getContext('2d');
    if (!g) return;
    cv._light = { view, bits: explored?.bits, rev: explored?.rev, w: vb.w, h: vb.h };
    const layer = old => {
        const c = old || document.createElement('canvas');
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
        const x = c.getContext('2d');
        x.setTransform(1, 0, 0, 1, 0, 0);
        x.clearRect(0, 0, w, h);
        x.setTransform(w / vb.w, 0, 0, h / vb.h, 0, 0);
        return x;
    };
    const path = polys => {
        const p = new Path2D();
        for (const poly of polys) {
            if (poly.length < 3) continue;
            p.moveTo(poly[0][0], poly[0][1]);
            for (let i = 1; i < poly.length; i++) p.lineTo(poly[i][0], poly[i][1]);
            p.closePath();
        }
        return p;
    };
    const pool = (x, p) => {
        if (!(p.r > 0) || p.poly.length < 3) return;
        const f = x.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
        f.addColorStop(0, '#fff'); f.addColorStop(.7, '#fff'); f.addColorStop(1, 'rgba(255,255,255,0)');
        x.save();
        x.clip(path([p.poly]));
        x.fillStyle = f;
        x.fillRect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
        x.restore();
    };
    const seen = layer(_lightSeen);
    _lightSeen = seen.canvas;
    seen.fillStyle = '#fff';
    const sight = path(view.viewers.map(v => v.poly));
    if (!view.night) seen.fill(sight);
    else {
        // The lamps change with the doors only: their light is kept between two steps of a token.
        const id = view.lamps.map(p => p.poly);
        if (!_lightLampsOf || _lightLampsOf.w !== w || _lightLampsOf.h !== h || _lightLampsOf.vw !== vb.w
            || _lightLampsOf.id.length !== id.length || id.some((p, i) => p !== _lightLampsOf.id[i])) {
            const x = layer(_lightLamps);
            _lightLamps = x.canvas;
            view.lamps.forEach(p => pool(x, p));
            _lightLampsOf = { w, h, vw: vb.w, id };
        }
        seen.save();
        seen.clip(sight);
        seen.drawImage(_lightLamps, 0, 0, vb.w, vb.h);
        seen.restore();
        view.viewers.forEach(v => pool(seen, v));
    }
    cv._ink ||= getComputedStyle(cv).color;
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.filter = 'none';
    g.clearRect(0, 0, w, h);
    g.fillStyle = cv._ink;
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'destination-out';
    if (explored) {
        g.globalAlpha = .4;
        g.drawImage(_exploreCanvas(explored), 0, 0, explored.cols * explored.step * k, explored.rows * explored.step * k);
        g.globalAlpha = 1;
    }
    g.filter = `blur(${LIGHT_PX * .003}px)`;
    g.drawImage(_lightSeen, 0, 0);
    g.filter = 'none';
}

// The manual fog of a tactical map, painted the same way: the ops replayed in order, soft
// edges for the table. The margin keeps the blur from thinning the fog along the map's edge.
let _fogLayer = null;
function paintFog(cv, fog, vb, sharp) {
    const key = JSON.stringify([fog, vb.w, vb.h, !!sharp]);
    if (cv._fog === key) return;
    const k = LIGHT_PX / Math.max(vb.w, vb.h), w = Math.max(1, Math.round(vb.w * k)), h = Math.max(1, Math.round(vb.h * k)), pad = 32;
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const g = cv.getContext('2d');
    if (!g) return;
    cv._fog = key;
    const c = _fogLayer ||= document.createElement('canvas');
    c.width = w + pad * 2; c.height = h + pad * 2;
    const x = c.getContext('2d');
    x.fillStyle = cv._ink ||= getComputedStyle(cv).color;
    if (fog.base === 'dark') x.fillRect(0, 0, c.width, c.height);
    x.setTransform(w / vb.w, 0, 0, h / vb.h, pad, pad);
    for (const o of fog.ops) {
        x.beginPath();
        o.pts.forEach((q, i) => i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]));
        x.globalCompositeOperation = o.t === 'h' ? 'source-over' : 'destination-out';
        x.fill();
    }
    g.clearRect(0, 0, w, h);
    if (!sharp) g.filter = `blur(${LIGHT_PX * .006}px)`;
    g.drawImage(c, -pad, -pad);
    g.filter = 'none';
}

// Was this point of the map ever seen?
function exploreSeen(mem, x, y) {
    if (!mem) return false;
    const i = Math.floor(x / mem.step), j = Math.floor(y / mem.step);
    if (i < 0 || j < 0 || i >= mem.cols || j >= mem.rows) return false;
    const k = j * mem.cols + i;
    return !!(mem.bits[k >> 3] & (1 << (k & 7)));
}

// Does someone of this view see the point? In their line of sight, and lit: by day always,
// by night within their own light or inside a lamp's pool that reaches the point.
function lightSees(view, x, y) {
    if (!view) return true;
    return view.viewers.some(v => _inPoly(v.poly, x, y) && (!view.night || Math.hypot(x - v.x, y - v.y) <= v.r
        || view.lamps.some(p => Math.hypot(x - p.x, y - p.y) <= p.r && _inPoly(p.poly, x, y))));
}

// The manual fog of a tactical map, checked and normalised (it comes off Ably on the
// player's side and the overlay): { base: 'dark' | 'clear', ops: [{ t: 'r' | 'h', pts }] }.
// The map starts all dark or all clear; each op then reveals ('r') or covers ('h') a
// polygon, in order. null when there is nothing to draw: a world map, a map from before the
// fog (fully revealed), or a clear base with no op. Bounded, so garbage cannot draw a
// million points.
const FOG_MAX_OPS = 400, FOG_MAX_PTS = 64;
function mapFog(m) {
    if (m?.kind !== 'tactique' || !m.fog || typeof m.fog !== 'object') return null;
    const base = m.fog.base === 'dark' ? 'dark' : 'clear';
    const ops = (Array.isArray(m.fog.ops) ? m.fog.ops : []).slice(-FOG_MAX_OPS).flatMap(o => {
        if (!o || (o.t !== 'r' && o.t !== 'h') || !Array.isArray(o.pts)) return [];
        const pts = o.pts.slice(0, FOG_MAX_PTS).filter(q => Array.isArray(q) && q.length === 2
            && Number.isFinite(+q[0]) && Number.isFinite(+q[1])).map(q => [+q[0], +q[1]]);
        return pts.length >= 3 ? [{ t: o.t, pts }] : [];
    });
    return base === 'clear' && !ops.length ? null : { base, ops };
}

// Is a point of the map visible under this fog? The ops are replayed in order: the last
// polygon containing the point decides.
function fogVisible(fog, x, y) {
    if (!fog) return true;
    let seen = fog.base === 'clear';
    for (const o of fog.ops) if (_inPoly(o.pts, x, y)) seen = o.t === 'r';
    return seen;
}
function _inPoly(pts, x, y) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i], [xj, yj] = pts[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}

// Calibrate a grid from two opposite corners of one cell drawn in the image: the cell is
// the mean of the two sides (a hand-placed box is never exactly square), the offset is
// where that cell's lines fall, brought back within one cell.
function gridCalib(a, b) {
    const cell = (Math.abs(b.x - a.x) + Math.abs(b.y - a.y)) / 2;
    if (!(cell >= 8)) return null;
    const mod = v => ((v % cell) + cell) % cell;
    return { cell: Math.round(cell * 10) / 10, ox: Math.round(mod(Math.min(a.x, b.x)) * 10) / 10,
             oy: Math.round(mod(Math.min(a.y, b.y)) * 10) / 10 };
}

// What gets drawn in the clear: pin, name, description. A charId is a player's view;
// null is the table view (GM tab, GM overlay).
function visiblePois(state, charId) {
    // `state` arrives straight off Ably ('aria-map' / 'state') with no validation, and
    // anyone holding the key can publish one — the key is pasted into OBS overlay URLs.
    // A `pois` that is a string or a number would throw out of .filter, and this is the
    // chokepoint all four pages route through: on the overlay that throw escapes
    // renderWidgetLayer() and kills the live output mid-stream. Same rule as the one
    // _mapZoneLayer/_owZones already apply to a malformed zone — a bad payload renders
    // as nothing, never as an exception.
    const pois = Array.isArray(state?.pois) ? state.pois : [];
    return pois.filter(p => charId ? (p.discoveredBy || []).includes(charId)
                                   : (p.discoveredBy || []).length > 0);
}

// What gets drawn in black: geometry, no text. state.fog holds the POIs nobody has
// discovered (id + zone, nothing else); the rest are POIs someone else found and this
// spectator has not. Both end up as { id, zone } — mapping is what strips the name.
function fogZones(state, charId) {
    const mine = new Set(visiblePois(state, charId).map(p => p.id));
    // Same guard as visiblePois() above, and for the same reason — a non-array `fog` or
    // `pois` must render as nothing, not throw.
    const fog  = Array.isArray(state?.fog)  ? state.fog  : [];
    const pois = Array.isArray(state?.pois) ? state.pois : [];
    return [...fog, ...pois.filter(p => p.zone?.length && !mine.has(p.id))]
           .map(p => ({ id: p.id, zone: p.zone }));
}

// Load the 100 most recent rolls for a character from Supabase.
async function loadCharacterRolls(charId) {
    return await sbSelect('character_rolls',
        'character_id=eq.' + encodeURIComponent(charId) + '&order=ts.desc&limit=100'
    );
}
