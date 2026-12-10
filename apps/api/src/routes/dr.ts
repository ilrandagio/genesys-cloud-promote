import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { GenesysClient } from '../genesys/client.js';
import { encrypt } from '../lib/crypto.js';
import { db, schema } from '../lib/db.js';
import { enqueuePorting } from '../lib/queue.js';
import { getEnvironment, HttpError } from '../lib/repo.js';
import { accessFor, requireAuth, sessionUser } from './auth.js';

const j = schema.jobs;

const profileInput = z.object({
  name: z.string().trim().min(1, 'Nome obbligatorio').max(100).regex(/^[\w .-]+$/, 'Nome: solo lettere, numeri, spazi, punto, trattino e underscore'),
  sourceEnvId: z.string().uuid(),
  targetEnvId: z.string().uuid(),
  selection: z
    .array(
      z.object({
        type: z.string().min(1),
        all: z.boolean(),
        objects: z.array(z.object({ id: z.string(), name: z.string(), subtype: z.string().optional() })).optional(),
      }),
    )
    .default([]),
  terraformTypes: z.array(z.string().regex(/^genesyscloud_\w+$/)).default([]),
  includeDivisions: z.boolean().default(false),
});

const runInput = z.object({
  profile: z.string().trim().min(1),
  sourceToken: z.string().min(10),
  targetToken: z.string().min(10),
});

type Me = {
  email?: string;
  username?: string;
  organization?: { id?: string; name?: string };
  authorization?: { roles?: { name: string }[] };
};

/** Identità di un token di un'org: utente, org e ruoli. Il token deve appartenere all'org dell'ambiente. */
async function identify(env: Awaited<ReturnType<typeof getEnvironment>>, token: string, side: string) {
  const res = await fetch(`https://api.${env.region}/api/v2/users/me?expand=organization,authorization`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) throw new HttpError(401, `Token ${side} non valido o scaduto (${env.name})`);
  if (!res.ok) throw new HttpError(401, `Token ${side}: profilo non leggibile su ${env.name} (${res.status})`);
  const me = (await res.json()) as Me;
  const orgId = (await new GenesysClient(env).get<{ id: string }>('/api/v2/organizations/me')).id;
  if (me.organization?.id !== orgId) {
    throw new HttpError(403, `Il token ${side} è di un'altra org (${me.organization?.name ?? me.organization?.id ?? '?'}), non di ${env.name}`);
  }
  const email = (me.email ?? me.username ?? '').toLowerCase();
  if (!email) throw new HttpError(403, `Token ${side}: utente senza email`);
  return { email, roles: (me.authorization?.roles ?? []).map((r) => r.name) };
}

/**
 * Righe di errore di un log: quelle dell'app ("ERRORE: ...", "esecuzione non avviata") e quelle di Terraform
 * ("Error: ..." con le righe di dettaglio che seguono). Al massimo le ultime 20.
 */
function errorLines(log: string): string[] {
  const out: string[] = [];
  const raw = log.split('\n').map((l) => l.replace(/^\[porting\]\s*/, ''));
  for (let i = 0; i < raw.length; i++) {
    const l = raw[i].replace(/^[│╷\s]+/, '').trimEnd();
    if (/^ERRORE:|esecuzione non avviata/i.test(l)) out.push(l);
    else if (/^Error:/.test(l)) {
      // Riquadro di Terraform (│ ... ╵): titolo e dettaglio, senza righe vuote e senza "with"/"on" (posizione nel file)
      const block = [l];
      for (let k = i + 1; k < raw.length && !/^\s*╵/.test(raw[k]) && k < i + 30; k++) {
        const d = raw[k].replace(/^[│\s]+/, '').trim();
        if (d && !/^(with|on) /.test(d) && !/^\d+:/.test(d)) block.push(d);
      }
      out.push(block.join(' ').slice(0, 1000));
    }
  }
  return [...new Set(out)].slice(-20);
}

function bearer(req: FastifyRequest) {
  const h = req.headers.authorization ?? '';
  return h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : '';
}

/**
 * Disaster Recovery avviato da chiamata HTTPS: chi chiama ha fatto login su entrambe le org e passa i due token.
 * Letture con i client degli ambienti (sola lettura), scrittura sul target con il token di chi chiama.
 */
export async function drPublicRoutes(app: FastifyInstance) {
  app.post('/api/dr/run', async (req, reply) => {
    const body = runInput.parse(req.body);
    const [profile] = await db.select().from(schema.drProfiles).where(eq(schema.drProfiles.name, body.profile));
    if (!profile) throw new HttpError(404, `Profilo DR "${body.profile}" non trovato`);
    const source = await getEnvironment(profile.sourceEnvId);
    const target = await getEnvironment(profile.targetEnvId);
    if (!target.allowAsTarget) throw new HttpError(409, `${target.name} non è abilitato come target`);
    if (!target.drAutoApply) {
      throw new HttpError(409, `${target.name} non è un ambiente DR (esecuzione automatica non abilitata in Ambienti)`);
    }

    const src = await identify(source, body.sourceToken, 'sorgente');
    const tgt = await identify(target, body.targetToken, 'destinazione');
    if (src.email !== tgt.email) {
      throw new HttpError(403, `I due token sono di utenti diversi (${src.email}, ${tgt.email}): servono i login della stessa persona`);
    }
    // Stesse regole di accesso del login all'app, valutate sui ruoli del target (dove si scrive)
    const access = accessFor(tgt.email, tgt.roles);
    if (!access.allowed) throw new HttpError(403, access.reason);
    if (!access.canApply) throw new HttpError(403, `${tgt.email} non ha il permesso di eseguire i plan`);

    const [job] = await db
      .insert(j)
      .values({
        mode: 'PLAN',
        sourceEnvId: source.id,
        targetEnvId: target.id,
        // Oggetti e scelte li calcola il worker dal profilo (analisi lunga: la chiamata risponde subito)
        items: [],
        edges: [],
        terraformTypes: profile.terraformTypes.length ? profile.terraformTypes : null,
        createdBy: tgt.email,
        approvedBy: `DR automatico (${tgt.email})`,
        approvedAt: new Date(),
        autoApply: true,
        drProfileId: profile.id,
        execTokenEncrypted: encrypt(body.targetToken),
      })
      .returning({ id: j.id });
    await enqueuePorting(job.id);
    req.log.info({ profile: profile.name, plan: job.id, by: tgt.email }, 'Disaster Recovery avviato da chiamata');
    return reply.code(202).send({ runId: job.id, profile: profile.name, source: source.name, target: target.name, status: 'QUEUED' });
  });

  /** Stato del DR: serve un token (sorgente o destinazione) dello stesso utente che l'ha avviato */
  app.get('/api/dr/runs/:id', async (req) => {
    const { id } = req.params as { id: string };
    const token = bearer(req);
    if (!token) throw new HttpError(401, 'Serve Authorization: Bearer <token Genesys>');
    const [plan] = await db.select().from(j).where(eq(j.id, id));
    if (!plan?.autoApply) throw new HttpError(404, 'DR non trovato');
    let email: string | undefined;
    for (const envId of [plan.targetEnvId, plan.sourceEnvId]) {
      try {
        email = (await identify(await getEnvironment(envId), token, 'di stato')).email;
        break;
      } catch {
        /* prova l'altra org */
      }
    }
    if (!email || email !== plan.createdBy) throw new HttpError(403, 'Token non valido per questo DR');

    const [apply] = plan.appliedJobId ? await db.select().from(j).where(eq(j.id, plan.appliedJobId)) : [];
    const port = plan.items.filter((i) => i.action === 'port').length;
    const status =
      plan.status === 'FAILED' || apply?.status === 'FAILED'
        ? 'FAILED'
        : plan.blockedReason
          ? 'BLOCKED'
          : apply
            ? apply.status === 'SUCCEEDED'
              ? 'SUCCEEDED'
              : 'APPLYING'
            : plan.status === 'SUCCEEDED'
              ? 'NOT_APPLIED'
              : 'PLANNING';
    // Motivo leggibile per BLOCKED, FAILED e NOT_APPLIED (dal motivo di blocco e dai log di plan ed esecuzione)
    const errors =
      status === 'BLOCKED'
        ? [plan.blockedReason!]
        : ['FAILED', 'NOT_APPLIED'].includes(status)
          ? [...errorLines(plan.log), ...(apply ? errorLines(apply.log) : [])]
          : [];
    return {
      runId: plan.id,
      status,
      // Errore principale: il primo di Terraform (più specifico del codice di uscita), altrimenti l'ultimo dell'app
      error: errors.find((e) => e.startsWith('Error:')) ?? errors[errors.length - 1] ?? null,
      errors,
      plan: { id: plan.id, status: plan.status, blockedReason: plan.blockedReason, summary: plan.planSummary
          ? {
              add: plan.planSummary.add,
              change: plan.planSummary.change,
              unchanged: plan.planSummary.unchanged?.length ?? 0,
              warnings: plan.planSummary.warnings ?? [],
            }
          : null, objectsToPort: port },
      apply: apply ? { id: apply.id, status: apply.status, finishedAt: apply.finishedAt } : null,
    };
  });
}

/** Gestione dei profili DR (dall'interfaccia, con sessione) */
export async function drProfileRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/api/dr/profiles', async () => db.select().from(schema.drProfiles).orderBy(asc(schema.drProfiles.name)));

  app.post('/api/dr/profiles', async (req) => {
    const body = profileInput.parse(req.body);
    if (body.sourceEnvId === body.targetEnvId) throw new HttpError(400, 'Sorgente e destinazione devono essere diversi');
    if (!body.selection.length && !body.terraformTypes.length) throw new HttpError(400, 'Il profilo non contiene oggetti');
    const values = { ...body, createdBy: sessionUser(req).sub, updatedAt: new Date() };
    // Stesso nome: il profilo viene aggiornato
    const [row] = await db
      .insert(schema.drProfiles)
      .values(values)
      .onConflictDoUpdate({ target: schema.drProfiles.name, set: values })
      .returning();
    return row;
  });

  app.delete('/api/dr/profiles/:id', async (req) => {
    const { id } = req.params as { id: string };
    await db.delete(schema.drProfiles).where(eq(schema.drProfiles.id, id));
    return { ok: true };
  });
}
