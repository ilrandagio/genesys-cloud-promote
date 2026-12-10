import { eq } from 'drizzle-orm';
import { GenesysClient } from '../genesys/client.js';
import { analyzeObjects, automaticItems, resolveTypeSelection } from '../genesys/autoAnalysis.js';
import { decrypt } from '../lib/crypto.js';
import { db, schema } from '../lib/db.js';
import type { Job } from '../lib/schema.js';
import { getEnvironment } from '../lib/repo.js';
import { startApply } from '../routes/jobs.js';

type Log = { info: (msg: string) => void };
type SetJob = (data: Partial<typeof schema.jobs.$inferInsert>) => Promise<unknown>;

/**
 * DR avviato da chiamata: il job nasce senza oggetti; qui, nel worker, si fanno analisi e scelte automatiche dal
 * profilo (come nel tab Disaster Recovery, ma senza persona davanti). Restituisce il job aggiornato.
 */
export async function prepareDrPlan(job: Job, log: Log, setJob: SetJob): Promise<Job> {
  if (!job.drProfileId || job.items.length) return job;
  const [profile] = await db.select().from(schema.drProfiles).where(eq(schema.drProfiles.id, job.drProfileId));
  if (!profile) throw new Error('Profilo DR non trovato');
  const source = new GenesysClient(await getEnvironment(job.sourceEnvId));
  const target = new GenesysClient(await getEnvironment(job.targetEnvId));

  log.info(`Disaster Recovery "${profile.name}": scelta degli oggetti dal profilo (sola lettura)`);
  const objects = await resolveTypeSelection(source, profile.selection);
  log.info(`Oggetti scelti: ${objects.length}${profile.terraformTypes.length ? `, tipi Terraform generici: ${profile.terraformTypes.length}` : ''}`);
  if (!objects.length && !profile.terraformTypes.length) throw new Error('Il profilo non contiene oggetti da portare');

  let items: Job['items'] = [];
  let edges: Job['edges'] = [];
  if (objects.length) {
    log.info('Analisi delle dipendenze e confronto con il target (sola lettura)');
    const { trees, warnings } = await analyzeObjects(source, target, objects, profile.includeDivisions);
    warnings.forEach((w) => log.info(`ATTENZIONE: ${w}`));
    const auto = await automaticItems(target, trees);
    if (auto.missing.length) {
      throw new Error(
        `Impostazioni del target non determinabili in automatico: ${auto.missing.join('; ')}. ` +
          `Fare una volta il porting di questi oggetti dal tab Disaster Recovery, scegliendo i valori: dalla volta ` +
          `successiva vengono riproposti quelli presenti sul target.`,
      );
    }
    items = auto.items;
    edges = auto.edges;
    const port = items.filter((i) => i.action === 'port').length;
    log.info(`Scelte automatiche: ${port} da portare, ${items.length - port} usati dal target o saltati`);
  }
  await setJob({ items, edges });
  return { ...job, items, edges };
}

/**
 * Dopo una simulazione DR riuscita: esecuzione immediata con il token di chi ha avviato il DR (già cifrato sul plan),
 * che viene spostato sull'esecuzione e tolto dal plan. Piano bloccato o vuoto: niente esecuzione, token cancellato.
 */
export async function continueDrRun(planId: string, log: Log) {
  const [plan] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, planId));
  if (!plan?.autoApply) return;
  const token = plan.execTokenEncrypted ? decrypt(plan.execTokenEncrypted) : undefined;
  await db.update(schema.jobs).set({ execTokenEncrypted: null }).where(eq(schema.jobs.id, planId));
  if (plan.status !== 'SUCCEEDED' || plan.blockedReason || !token) {
    log.info(`Disaster Recovery: esecuzione non avviata${plan.blockedReason ? ` (${plan.blockedReason})` : ''}`);
    return;
  }
  const target = await getEnvironment(plan.targetEnvId);
  if (!target.drAutoApply) {
    log.info(`Disaster Recovery: esecuzione non avviata, ${target.name} non è più un ambiente DR`);
    return;
  }
  const applyId = await startApply({
    planId,
    user: { sub: plan.createdBy, name: plan.createdBy, genesysUserId: '', canApply: true, canApprove: false },
    execToken: token,
    log: { info: () => undefined },
  });
  log.info(`Disaster Recovery: esecuzione avviata (${applyId})`);
}
