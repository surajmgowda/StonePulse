// StonePulse Multi-Crusher SaaS Edge Function (Zero-Trust Tenant Isolation)
// Deploy as: stonepulse-api (Verify JWT: OFF — authenticates via server-issued erp_sessions tokens)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function normId(raw: unknown): string {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

function isStrongOwnerPwd(pwd: string): boolean {
  return typeof pwd === 'string' && pwd.length >= 4 && /[A-Za-z]/.test(pwd) && /\d/.test(pwd) && /[^A-Za-z0-9]/.test(pwd);
}

function makeToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const REG_ID = '__super_admin_registry__';
const DEFAULT_REG = { superAdminId: 'SUPER-01', superAdminPin: '777777', crushers: [] as any[] };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  const action = String(body.action || '');
  const token = String(body.token || '').trim();

  async function getRegistry() {
    const { data } = await db.from('erp_store').select('payload').eq('id', REG_ID).maybeSingle();
    if (data && data.payload && Array.isArray(data.payload.crushers)) {
      return { ...DEFAULT_REG, ...data.payload };
    }
    await db.from('erp_store').upsert({ id: REG_ID, payload: DEFAULT_REG, updated_by: 'SYSTEM', updated_at: new Date().toISOString() });
    return { ...DEFAULT_REG };
  }

  async function saveRegistry(reg: any, actor = 'SUPER-ADMIN') {
    await db.from('erp_store').upsert({
      id: REG_ID,
      payload: reg,
      updated_by: actor,
      updated_at: new Date().toISOString(),
    });
  }

  async function getSession(expectedType?: 'crusher' | 'super') {
    if (!token) return null;
    const { data } = await db.from('erp_sessions').select('*').eq('token', token).maybeSingle();
    if (!data) return null;
    if (new Date(data.expires_at).getTime() < Date.now()) {
      await db.from('erp_sessions').delete().eq('token', token);
      return null;
    }
    if (expectedType && data.session_type !== expectedType) return null;
    return data;
  }

  function isIdTakenGlobally(reg: any, candidate: string, excludeCrusherCode?: string): boolean {
    if (candidate === normId(reg.superAdminId || 'SUPER-01')) return true;
    for (const c of (reg.crushers || [])) {
      const cCode = normId(c.code);
      if (cCode === candidate) return true;
      if (excludeCrusherCode && cCode === normId(excludeCrusherCode)) continue;
      if (normId(c.ownerEmpId) === candidate) return true;
      if (Array.isArray(c.empIds) && c.empIds.some((id: string) => normId(id) === candidate)) return true;
    }
    return false;
  }

  try {
    if (action === 'health') {
      return json({ ok: true, mode: 'rls-edge-hardened' });
    }

    if (action === 'logout') {
      if (token) await db.from('erp_sessions').delete().eq('token', token);
      return json({ ok: true });
    }

    if (action === 'login_crusher') {
      const crusherCode = normId(body.crusherCode);
      const empId = normId(body.empId);
      const pin = String(body.pin || '').trim();
      if (!crusherCode || !empId || !pin) return json({ error: 'Enter Crusher ID, Employee ID, and PIN.' }, 400);

      const reg = await getRegistry();
      const tenant = (reg.crushers || []).find((c: any) => normId(c.code) === crusherCode);
      if (!tenant) return json({ error: `Crusher ID "${crusherCode}" is not registered.` }, 401);
      if (!tenant.active) return json({ error: `Crusher "${crusherCode}" is currently suspended by Super Admin.` }, 403);

      const plantId = 'crusher-' + crusherCode.toLowerCase();
      const { data: row } = await db.from('erp_store').select('payload, updated_at').eq('id', plantId).maybeSingle();
      if (!row || !row.payload) return json({ error: 'Crusher workspace not initialized.' }, 404);

      const staffList = Array.isArray(row.payload.staffAccounts) ? row.payload.staffAccounts : [];
      const staff = staffList.find((s: any) => normId(s.empId) === empId && s.active);
      if (!staff) return json({ error: `Employee ID "${empId}" not found or suspended in ${crusherCode}.` }, 401);
      if (String(staff.pin) !== pin) return json({ error: 'Invalid PIN. Cross-account access is blocked.' }, 401);

      const newToken = makeToken();
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      await db.from('erp_sessions').insert({
        token: newToken,
        session_type: 'crusher',
        crusher_code: crusherCode,
        staff_id: staff.id,
        role_id: staff.roleId,
        expires_at: expiresAt,
      });

      return json({
        ok: true,
        token: newToken,
        crusherCode,
        staff: { id: staff.id, name: staff.name, empId: staff.empId, roleId: staff.roleId },
        state: row.payload,
        updatedAt: row.updated_at,
      });
    }

    if (action === 'login_super') {
      const adminId = normId(body.adminId);
      const pin = String(body.pin || '').trim();
      const reg = await getRegistry();
      if (adminId !== normId(reg.superAdminId) || pin !== String(reg.superAdminPin)) {
        return json({ error: 'Invalid Super Admin ID or PIN.' }, 401);
      }
      const newToken = makeToken();
      const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
      await db.from('erp_sessions').insert({
        token: newToken,
        session_type: 'super',
        crusher_code: null,
        staff_id: adminId,
        role_id: 'super_admin',
        expires_at: expiresAt,
      });
      return json({
        ok: true,
        token: newToken,
        registry: { superAdminId: reg.superAdminId, crushers: reg.crushers || [] },
      });
    }

    if (action === 'get_state') {
      const sess = await getSession('crusher');
      if (!sess) return json({ error: 'Session expired. Please sign in again.' }, 401);
      const reg = await getRegistry();
      const tenant = (reg.crushers || []).find((c: any) => normId(c.code) === normId(sess.crusher_code));
      if (!tenant || !tenant.active) return json({ error: 'Crusher unit is suspended.' }, 403);

      const plantId = 'crusher-' + String(sess.crusher_code).toLowerCase();
      const { data: row } = await db.from('erp_store').select('payload, updated_at').eq('id', plantId).maybeSingle();
      if (!row || !row.payload) return json({ error: 'Workspace not found.' }, 404);

      const staff = (row.payload.staffAccounts || []).find((s: any) => s.id === sess.staff_id && s.active);
      if (!staff) {
        await db.from('erp_sessions').delete().eq('token', token);
        return json({ error: 'Account suspended or removed.' }, 401);
      }
      return json({
        ok: true,
        crusherCode: sess.crusher_code,
        staff: { id: staff.id, name: staff.name, empId: staff.empId, roleId: staff.roleId },
        state: row.payload,
        updatedAt: row.updated_at,
      });
    }

    if (action === 'save_state') {
      const sess = await getSession('crusher');
      if (!sess) return json({ error: 'Session expired.' }, 401);
      if (!body.payload || typeof body.payload !== 'object') return json({ error: 'Missing payload.' }, 400);

      const code = normId(sess.crusher_code);
      const plantId = 'crusher-' + code.toLowerCase();
      const updatedAt = new Date().toISOString();

      // If Owner updated staffAccounts, enforce global Employee ID uniqueness & sync registry
      if (sess.role_id === 'owner' && Array.isArray(body.payload.staffAccounts)) {
        const reg = await getRegistry();
        const localSeen = new Set<string>();
        for (const s of body.payload.staffAccounts) {
          const eid = normId(s.empId);
          if (!eid || eid.length < 3) return json({ error: `Invalid Employee ID "${s.empId}".` }, 400);
          if (localSeen.has(eid)) return json({ error: `Duplicate Employee ID "${eid}" in this unit.` }, 400);
          localSeen.add(eid);
          if (isIdTakenGlobally(reg, eid, code)) {
            return json({ error: `Employee ID "${eid}" is already in use by another crusher or admin.` }, 409);
          }
        }
        const tenant = (reg.crushers || []).find((c: any) => normId(c.code) === code);
        if (tenant) {
          tenant.empIds = Array.from(localSeen);
          const own = body.payload.staffAccounts.find((s: any) => s.roleId === 'owner');
          if (own && own.empId) tenant.ownerEmpId = normId(own.empId);
          await saveRegistry(reg, `OWNER:${code}`);
        }
      }

      const { error } = await db.from('erp_store').upsert({
        id: plantId,
        payload: body.payload,
        updated_by: String(body.updatedBy || sess.staff_id || 'STAFF'),
        updated_at: updatedAt,
      });
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true, updatedAt });
    }

    if (action === 'check_emp_id') {
      const sess = await getSession();
      if (!sess) return json({ error: 'Unauthorized.' }, 401);
      const candidate = normId(body.empId);
      if (!candidate || candidate.length < 3) return json({ ok: false, reason: 'Employee ID must be at least 3 characters (A-Z, 0-9, -, _).' });
      const reg = await getRegistry();
      if (isIdTakenGlobally(reg, candidate, sess.crusher_code || undefined)) {
        return json({ ok: false, reason: `Employee ID "${candidate}" is already in use. Choose a unique ID.` });
      }
      return json({ ok: true, id: candidate });
    }

    if (action === 'audit_log') {
      const sess = await getSession('crusher');
      if (!sess) return json({ error: 'Unauthorized.' }, 401);
      const plantId = 'crusher-' + String(sess.crusher_code).toLowerCase();
      await db.from('audit_events').insert({
        plant_id: plantId,
        actor: String(body.actor || ''),
        event_type: String(body.eventType || 'EVENT'),
        detail: String(body.detail || ''),
        severity: String(body.severity || 'info'),
      });
      return json({ ok: true });
    }

    // --- Isolated Super Admin Actions (Zero Crusher Operational Data Returned) ---
    if (action === 'super_list') {
      const sess = await getSession('super');
      if (!sess) return json({ error: 'Super Admin session expired.' }, 401);
      const reg = await getRegistry();
      return json({ ok: true, registry: { superAdminId: reg.superAdminId, crushers: reg.crushers || [] } });
    }

    if (action === 'super_create_crusher') {
      const sess = await getSession('super');
      if (!sess) return json({ error: 'Super Admin session expired.' }, 401);
      const code = normId(body.code);
      const name = String(body.name || '').trim();
      const ownerName = String(body.ownerName || '').trim();
      const ownerEmpId = normId(body.ownerEmpId) || (code.slice(0, 4) + '-OWN-01');
      const ownerPin = String(body.ownerPin || '').trim();
      if (!code || !name || !ownerName) return json({ error: 'Enter Crusher Code, Name, and Owner Name.' }, 400);
      if (!isStrongOwnerPwd(ownerPin)) return json({ error: 'Owner password must include letters, numbers, and a symbol (min 4 chars).' }, 400);

      const reg = await getRegistry();
      if (isIdTakenGlobally(reg, code)) return json({ error: `Crusher Code "${code}" is already in use.` }, 409);
      if (ownerEmpId === code || isIdTakenGlobally(reg, ownerEmpId)) {
        return json({ error: `Owner Employee ID "${ownerEmpId}" is already in use.` }, 409);
      }

      const createdAt = String(body.createdAt || new Date().toISOString().slice(0, 10));
      reg.crushers.push({ code, name, ownerEmpId, empIds: [ownerEmpId], active: true, createdAt });
      await saveRegistry(reg, 'SUPER-ADMIN');

      const freshPayload = body.initialPayload || {};
      await db.from('erp_store').upsert({
        id: 'crusher-' + code.toLowerCase(),
        payload: freshPayload,
        updated_by: 'SYSTEM_PROVISION',
        updated_at: new Date().toISOString(),
      });
      return json({ ok: true, ownerEmpId, registry: { superAdminId: reg.superAdminId, crushers: reg.crushers } });
    }

    if (action === 'super_update_crusher') {
      const sess = await getSession('super');
      if (!sess) return json({ error: 'Super Admin session expired.' }, 401);
      const oldCode = normId(body.oldCode);
      const newCode = normId(body.newCode || oldCode);
      const newName = String(body.newName || '').trim();
      const reg = await getRegistry();
      const tenant = (reg.crushers || []).find((c: any) => normId(c.code) === oldCode);
      if (!tenant) return json({ error: 'Crusher unit not found.' }, 404);

      if (newCode !== oldCode) {
        if (isIdTakenGlobally(reg, newCode)) return json({ error: `Crusher Code "${newCode}" is already in use.` }, 409);
        const oldPlant = 'crusher-' + oldCode.toLowerCase();
        const newPlant = 'crusher-' + newCode.toLowerCase();
        const { data: oldRow } = await db.from('erp_store').select('payload').eq('id', oldPlant).maybeSingle();
        if (oldRow && oldRow.payload) {
          const migrated = { ...oldRow.payload };
          if (migrated.company) {
            migrated.company.shortName = newCode;
            if (newName) migrated.company.name = newName;
          }
          await db.from('erp_store').upsert({ id: newPlant, payload: migrated, updated_by: 'SUPER-ADMIN', updated_at: new Date().toISOString() });
          await db.from('erp_store').delete().eq('id', oldPlant);
        }
        await db.from('erp_sessions').delete().eq('crusher_code', oldCode);
        tenant.code = newCode;
      }
      if (newName) tenant.name = newName;
      if (typeof body.active === 'boolean') {
        tenant.active = body.active;
        if (!body.active) await db.from('erp_sessions').delete().eq('crusher_code', tenant.code);
      }
      await saveRegistry(reg, 'SUPER-ADMIN');
      return json({ ok: true, registry: { superAdminId: reg.superAdminId, crushers: reg.crushers } });
    }

    if (action === 'super_delete_crusher') {
      const sess = await getSession('super');
      if (!sess) return json({ error: 'Super Admin session expired.' }, 401);
      const code = normId(body.code);
      const reg = await getRegistry();
      reg.crushers = (reg.crushers || []).filter((c: any) => normId(c.code) !== code);
      await saveRegistry(reg, 'SUPER-ADMIN');
      await db.from('erp_store').delete().eq('id', 'crusher-' + code.toLowerCase());
      await db.from('erp_sessions').delete().eq('crusher_code', code);
      return json({ ok: true, registry: { superAdminId: reg.superAdminId, crushers: reg.crushers } });
    }

    if (action === 'super_update_credentials') {
      const sess = await getSession('super');
      if (!sess) return json({ error: 'Super Admin session expired.' }, 401);
      const newId = normId(body.newId);
      const newPin = String(body.newPin || '').trim();
      if (!newId || newId.length < 3) return json({ error: 'Super Admin ID must be at least 3 characters.' }, 400);
      if (newPin && newPin.length < 4) return json({ error: 'Password must be at least 4 characters.' }, 400);

      const reg = await getRegistry();
      const conflict = (reg.crushers || []).some((c: any) =>
        normId(c.code) === newId ||
        normId(c.ownerEmpId) === newId ||
        (Array.isArray(c.empIds) && c.empIds.some((id: string) => normId(id) === newId))
      );
      if (conflict) return json({ error: `ID "${newId}" is already used by a crusher or employee.` }, 409);

      const newRecKey = String(body.recoveryKey || '').trim();
      if (newRecKey && newRecKey.length < 6) return json({ error: 'Recovery key must be at least 6 characters.' }, 400);
      reg.superAdminId = newId;
      if (newPin) reg.superAdminPin = newPin;
      if (newRecKey) reg.recoveryKey = newRecKey;
      await saveRegistry(reg, 'SUPER-ADMIN');
      return json({ ok: true, superAdminId: reg.superAdminId });
    }

    if (action === 'super_reset_password') {
      const providedKey = String(body.recoveryKey || '').trim();
      const newId = body.newId ? normId(body.newId) : '';
      const newPin = String(body.newPin || '').trim();
      if (!providedKey) return json({ error: 'Recovery key is required.' }, 400);
      if (newPin.length < 4) return json({ error: 'New password must be at least 4 characters.' }, 400);
      if (newId && newId.length < 3) return json({ error: 'New Admin ID must be at least 3 characters.' }, 400);

      const reg = await getRegistry();
      const projectRef = (() => { try { return new URL(supabaseUrl).hostname.split('.')[0]; } catch { return ''; } })();
      const envKey = Deno.env.get('SUPER_ADMIN_RECOVERY_KEY') || '';
      const expectedKey = reg.recoveryKey || envKey || projectRef;
      if (!expectedKey || providedKey !== expectedKey) {
        return json({ error: 'Invalid Master Recovery Key.' }, 401);
      }
      if (newId) {
        const conflict = (reg.crushers || []).some((c: any) =>
          normId(c.code) === newId ||
          normId(c.ownerEmpId) === newId ||
          (Array.isArray(c.empIds) && c.empIds.some((id: string) => normId(id) === newId))
        );
        if (conflict) return json({ error: `ID "${newId}" is already used by a crusher or employee.` }, 409);
        reg.superAdminId = newId;
      }
      reg.superAdminPin = newPin;
      await saveRegistry(reg, 'SUPER-ADMIN-RESET');
      await db.from('erp_sessions').delete().eq('session_type', 'super');
      return json({ ok: true, superAdminId: reg.superAdminId });
    }

    return json({ error: `Unknown action: ${action}` }, 400);
  } catch (err: any) {
    return json({ error: err?.message || 'Internal server error' }, 500);
  }
});
