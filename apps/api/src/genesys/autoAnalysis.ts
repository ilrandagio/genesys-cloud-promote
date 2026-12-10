import { CATALOG, listObjects } from './catalog.js';
import type { GenesysClient } from './client.js';
import { TargetComparer } from './compare.js';
import { buildDependencyTree, lazyIdIndex } from './dependencies.js';
import { annotateSettings, targetOptions } from './targetSettings.js';
import {
  isStaticDataAction,
  type DependencyNode,
  type EmailAddress,
  type GcObjectRef,
  type MessagingKind,
  type NamedRef,
  type ObjectType,
  type PortAction,
  type PortItem,
  type SourceSettings,
  type TargetSettings,
} from './types.js';

/**
 * Analisi delle dipendenze, la stessa dell'interfaccia (POST /api/analyze): albero per oggetto, stato sul target,
 * impostazioni legate all'org e avvisi sui tipi non leggibili.
 */
export async function analyzeObjects(
  source: GenesysClient,
  target: GenesysClient,
  objects: GcObjectRef[],
  includeDivisions = false,
): Promise<{ trees: DependencyNode[]; warnings: string[] }> {
  const comparer = new TargetComparer(source, target);
  const trees: DependencyNode[] = [];
  const idIndex = lazyIdIndex(source);
  for (const obj of objects) {
    const tree = await buildDependencyTree(source, obj, { includeDivisions, idIndex });
    await comparer.annotate(tree);
    trees.push(tree);
  }
  // Campaigns, Queues e Data Actions: impostazioni legate all'org da scegliere sul target
  await annotateSettings(source, target, trees);
  const built = idIndex.peek();
  const unreadable = built ? (await built).unreadable : [];
  const warnings = unreadable.length
    ? [
        `Tipi di oggetto non leggibili dal client OAuth del sorgente: ${unreadable.join('; ')}. ` +
          `I riferimenti a questi oggetti non possono essere riconosciuti nell'analisi. ` +
          `I permessi si aggiungono al Role del client OAuth (Admin > OAuth > client > Roles).`,
      ]
    : [];
  return { trees, warnings };
}

/** Selezione per tipo (come nel tab Disaster Recovery): tutti gli oggetti del tipo o solo alcuni */
export interface TypeSelectionEntry {
  type: string;
  all: boolean;
  objects?: { id: string; name: string; subtype?: string }[];
}

/**
 * Oggetti di una selezione per tipo. "Tutti" esclude ciò che non si può esportare: Data Actions predefinite di
 * Genesys e Flows mai pubblicati (come nell'interfaccia).
 */
export async function resolveTypeSelection(source: GenesysClient, selection: TypeSelectionEntry[]): Promise<GcObjectRef[]> {
  const out: GcObjectRef[] = [];
  for (const s of selection) {
    const type = s.type as ObjectType;
    if (!CATALOG[type]) continue;
    if (!s.all) {
      for (const o of s.objects ?? []) out.push({ type, id: o.id, name: o.name, subtype: o.subtype });
      continue;
    }
    for (const o of await listObjects(source, type)) {
      if (type === 'dataaction' && isStaticDataAction({ type, id: String(o.id) })) continue;
      if (type === 'flow' && !o.publishedVersion) continue;
      out.push({ type, id: String(o.id), name: String(o.name ?? o.id), subtype: type === 'flow' ? o.type : undefined });
    }
  }
  return out;
}

const keyOf = (o: { type: string; id: string }) => `${o.type}:${o.id}`;

/** Azione proposta in base allo stato sul target (stesse regole dell'interfaccia) */
function defaultAction(n: DependencyNode, isRoot: boolean): PortAction {
  if (isStaticDataAction(n)) return n.target && n.target.status !== 'missing' ? 'reuse' : 'skip';
  if (isRoot) return 'port';
  switch (n.target?.status) {
    case 'missing':
      return 'port';
    case 'same':
    case 'present':
    case 'different':
      return 'reuse';
    default:
      return 'skip';
  }
}

// ---- Impostazioni del target proposte (come nell'interfaccia, senza scelte manuali) ----

type Options = Awaited<ReturnType<typeof targetOptions>>;
const KINDS: MessagingKind[] = ['sms', 'whatsapp', 'open'];
const localPart = (address: string) => address.split('@')[0].toLowerCase();
const byName = (list: NamedRef[], ref?: NamedRef) =>
  ref ? list.find((x) => x.name.toLowerCase() === ref.name.toLowerCase())?.id : undefined;
const byLocalPart = (list: EmailAddress[], a?: EmailAddress) => {
  if (!a) return undefined;
  const hits = list.filter((x) => localPart(x.address) === localPart(a.address));
  return hits.length === 1 ? { domainId: hits[0].domainId, routeId: hits[0].routeId } : undefined;
};
const pairOf = (a?: EmailAddress) => (a ? { domainId: a.domainId, routeId: a.routeId } : undefined);

/** Proposta: valori attuali dell'oggetto sul target, altrimenti stesso nome / stessa parte prima della @ */
export function proposeSettings(s: SourceSettings, o: Options): TargetSettings {
  const c = s.targetCurrent ?? {};
  return {
    siteId: c.site?.id ?? byName(o.sites, s.site),
    edgeGroupId: c.edgeGroup?.id ?? byName(o.edgeGroups, s.edgeGroup),
    emailDefault: pairOf(c.emailDefault) ?? byLocalPart(o.emailAddresses, s.emailDefault),
    emailAll: c.emailAll?.length
      ? c.emailAll.map((a) => pairOf(a)!)
      : s.emailAll?.map((a) => byLocalPart(o.emailAddresses, a)).filter((a): a is NonNullable<typeof a> => !!a),
    phone: s.phone?.target ?? '',
    ...(s.messaging
      ? { messaging: Object.fromEntries(KINDS.filter((k) => s.messaging?.[k]).map((k) => [k, c.messaging?.[k]?.id ?? ''])) }
      : {}),
    ...(s.request
      ? {
          request: {
            url: s.request.url.target ?? s.request.url.source,
            headers: Object.fromEntries(s.request.headers.map((h) => [h.name, h.target ?? h.source])),
          },
        }
      : {}),
  };
}

/** Impostazioni ancora mancanti dopo la proposta (vuoto = pronte) */
export function missingSettings(s: SourceSettings, c: TargetSettings = {}): string[] {
  const out: string[] = [];
  if (s.site && !c.siteId) out.push('Site');
  if (s.edgeGroup && !c.edgeGroupId) out.push('Edge Group');
  if (s.emailDefault && !c.emailDefault) out.push('indirizzo email');
  if (s.emailAll?.length && !c.emailAll?.length && !c.emailDefault) out.push('indirizzi email');
  if (s.phone?.required && !c.phone?.trim()) out.push('numero in uscita');
  if (s.request && !c.request?.url?.trim()) out.push('URL');
  for (const h of s.request?.headers ?? []) if (!c.request?.headers?.[h.name]?.trim()) out.push(`header ${h.name}`);
  return out;
}

/**
 * Scelte automatiche per un porting senza persona davanti (Disaster Recovery avviato da chiamata):
 * azioni proposte (oggetti scelti "Porta", dipendenze presenti "Usa quella del target", mancanti "Porta"),
 * archi per l'ordine di creazione e impostazioni del target proposte. Impostazioni non determinabili
 * (es. numero da inserire a mano) sono restituite in `missing`: il DR si ferma invece di indovinare.
 */
export async function automaticItems(target: GenesysClient, trees: DependencyNode[]) {
  const actions = new Map<string, PortAction>();
  for (const t of trees) if (t.supported) actions.set(keyOf(t), defaultAction(t, true));
  const walk = (n: DependencyNode) => {
    if (n.supported && !actions.has(keyOf(n))) actions.set(keyOf(n), defaultAction(n, false));
    n.children.forEach(walk);
  };
  trees.forEach(walk);

  const needsOptions = (n: DependencyNode): boolean => !!n.settings || n.children.some(needsOptions);
  const options = trees.some(needsOptions) ? await targetOptions(target) : undefined;

  const items = new Map<string, PortItem>();
  const missing: string[] = [];
  const collect = (n: DependencyNode) => {
    if (n.supported && n.target && !items.has(keyOf(n))) {
      let action = actions.get(keyOf(n)) ?? 'skip';
      const exists = n.target.status !== 'missing';
      if (action === 'skip' && exists) action = 'reuse';
      if (action === 'reuse' && !exists) action = 'skip';
      const item: PortItem = {
        type: n.type,
        id: n.id,
        name: n.name,
        subtype: n.subtype,
        action,
        targetStatus: n.target.status,
        targetId: n.target.id,
      };
      if (n.settings && options) {
        item.targetSettings = proposeSettings(n.settings, options);
        if (action === 'port') {
          const m = missingSettings(n.settings, item.targetSettings);
          if (m.length) missing.push(`${CATALOG[n.type].label} "${n.name}": ${m.join(', ')}`);
        }
      }
      items.set(keyOf(n), item);
    }
    n.children.forEach(collect);
  };
  trees.forEach(collect);

  const edges = new Map<string, { from: string; to: string }>();
  const walkEdges = (n: DependencyNode) => {
    for (const c of n.children) {
      if (n.supported && c.supported && !c.repeated) {
        const e = c.contained ? { from: keyOf(c), to: keyOf(n) } : { from: keyOf(n), to: keyOf(c) };
        edges.set(`${e.from}>${e.to}`, e);
      }
      if (!c.repeated) walkEdges(c);
    }
  };
  trees.forEach(walkEdges);

  return { items: [...items.values()], edges: [...edges.values()], missing };
}
