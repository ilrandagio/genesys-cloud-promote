import { CATALOG, listObjects } from './catalog.js';
import { NotFoundError, PermissionError, type GenesysClient } from './client.js';
import { toDivision, type DependencyNode, type DivisionRef, type GcObjectRef, type ObjectType, type TargetInfo } from './types.js';

/** GUID ovunque in un testo: anche dentro ID composti (custom_-_<guid>) e URI (/api/v2/flows/<guid>) */
const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Campi che cambiano sempre tra org e non sono significativi per il confronto */
const VOLATILE = new Set([
  'id',
  'selfUri',
  // Data Actions: URI dei template e degli schemi nell'org in cui si trovano
  'requestTemplateUri',
  'successTemplateUri',
  'inputSchemaUri',
  'errorSchemaUri',
  'successSchemaUri',
  'dateCreated',
  'dateModified',
  // Scripts: date e org dell'export, diverse a ogni pubblicazione e tra org
  'createdDate',
  'modifiedDate',
  'organizationId',
  'createdBy',
  'modifiedBy',
  'version',
  'memberCount',
  'userMemberCount',
  'joinedMemberCount',
  'division',
  'state',
  'modifiedByApp',
  'createdByApp',
  'mediaUri',
  'resources',
]);

/**
 * Campi da non confrontare per tipo. Integrations: spesso create o sistemate a mano sul target, le note
 * differiscono senza conseguenze e reportedState è lo stato a runtime (codice, lastUpdated), non la configurazione.
 */
const IGNORED_BY_TYPE: Partial<Record<ObjectType, Set<string>>> = {
  integration: new Set(['notes', 'reportedState', 'lastUpdated']),
};

/**
 * Chiavi in ordine alfabetico a ogni livello. Serve per il confronto riga per riga dei contenuti salvati nel
 * database: PostgreSQL (jsonb) riordina le chiavi degli oggetti, e lo stesso contenuto sembrerebbe tutto diverso.
 */
export function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, sortKeys((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

/** Rimuove campi volatili e GUID: i riferimenti vengono confrontati per nome */
export function normalize(value: unknown, type?: ObjectType): unknown {
  const ignored = type ? IGNORED_BY_TYPE[type] : undefined;
  if (Array.isArray(value)) return value.map((v) => normalize(v, type));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value).sort()) {
      if (VOLATILE.has(k) || ignored?.has(k)) continue;
      out[k] = normalize((value as Record<string, unknown>)[k], type);
    }
    return out;
  }
  if (typeof value === 'string') return value.replace(GUID, '<id>');
  return value;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Percorsi dei campi diversi (es. config.request.requestUrlTemplate, contract.input.inputSchema.required):
 * si scende negli oggetti, un array diverso è un solo campo. Al massimo `limit` percorsi.
 */
export function diffPaths(a: unknown, b: unknown, prefix = '', out: string[] = [], limit = 30): string[] {
  if (out.length >= limit) return out;
  if (isObj(a) && isObj(b)) {
    for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      diffPaths(a[k], b[k], prefix ? `${prefix}.${k}` : k, out, limit);
    }
    return out;
  }
  if (JSON.stringify(a) !== JSON.stringify(b)) out.push(prefix || '(intero oggetto)');
  return out;
}

/**
 * Contenuto confrontato tra sorgente e target (analisi, finestra Differenze). Flows: descrizione, tipo e
 * configurazione dell'ultima versione (latestconfiguration), lo stesso contenuto salvato nei rilasci; i riferimenti
 * ad altri oggetti restano per nome (gli ID diventano "<id>"). Scripts: contenuto esportato (pagine, componenti,
 * azioni, variabili), come nei rilasci; l'export è un job di Genesys, quindi più lento. Altri tipi: dettaglio dell'API.
 */
export async function comparableContent(client: GenesysClient, type: ObjectType, id: string): Promise<unknown> {
  const def = CATALOG[type];
  if (type === 'script') return client.exportScript(encodeURIComponent(id));
  const raw = await client.get<any>(def.getPath.replace('{id}', encodeURIComponent(id)));
  if (type !== 'flow') return raw;
  // Flow mai pubblicato o salvato: NotFoundError, l'oggetto risulta "Presente" senza confronto
  const configuration = await client.get(`/api/v2/flows/${encodeURIComponent(id)}/latestconfiguration`);
  return { description: raw?.description, type: raw?.type, configuration };
}

/**
 * Confronta gli oggetti sorgente con il target (match per nome e, per i flow, per tipo).
 * Gli elenchi del target vengono letti una sola volta per tipo.
 */
export class TargetComparer {
  private targetLists = new Map<ObjectType, Promise<any[]>>();
  private sourceLists = new Map<ObjectType, Promise<any[]>>();
  private targetDivisions?: Promise<Set<string> | undefined>;
  /** Un oggetto può comparire in più rami: il confronto si fa una volta sola */
  private results = new Map<string, Promise<TargetInfo>>();

  constructor(
    private readonly source: GenesysClient,
    private readonly target: GenesysClient,
  ) {}

  private cached(cache: Map<ObjectType, Promise<any[]>>, client: GenesysClient, type: ObjectType) {
    if (!cache.has(type)) cache.set(type, listObjects(client, type));
    return cache.get(type)!;
  }

  /** Nomi delle divisioni del target (undefined se il client non può leggerle) */
  private divisionsOnTarget() {
    this.targetDivisions ??= this.target
      .listAll('/api/v2/authorization/divisions')
      .then((ds) => new Set(ds.map((d: any) => String(d.name).toLowerCase())))
      .catch((e) => {
        if (e instanceof PermissionError) return undefined;
        throw e;
      });
    return this.targetDivisions;
  }

  /** Divisione dell'oggetto sul sorgente, letta dall'elenco del tipo (già paginato e in cache) */
  async sourceDivision(obj: GcObjectRef): Promise<DivisionRef | undefined> {
    try {
      const item = (await this.cached(this.sourceLists, this.source, obj.type)).find((o) => o.id === obj.id);
      return await this.source.namedDivision(item?.division);
    } catch (e) {
      if (e instanceof PermissionError) return undefined;
      throw e;
    }
  }

  async compare(obj: GcObjectRef, sourceDivision?: DivisionRef): Promise<TargetInfo> {
    const divisionMissing = sourceDivision
      ? await this.divisionsOnTarget().then((set) => (set ? !set.has(sourceDivision.name.toLowerCase()) : undefined))
      : undefined;

    const candidates = await this.cached(this.targetLists, this.target, obj.type);
    const match = candidates.find(
      (c) =>
        c.name?.toLowerCase() === obj.name.toLowerCase() &&
        (obj.type !== 'flow' || !obj.subtype || c.type?.toUpperCase() === obj.subtype.toUpperCase()),
    );
    if (!match) return { status: 'missing', divisionMissing };

    const division: DivisionRef | undefined = await this.target.namedDivision(match.division);
    const def = CATALOG[obj.type];
    if (!def.comparable) return { status: 'present', id: match.id, division, divisionMissing };

    let src: unknown;
    let tgt: unknown;
    try {
      [src, tgt] = await Promise.all([
        comparableContent(this.source, obj.type, obj.id),
        comparableContent(this.target, obj.type, match.id),
      ]);
    } catch (e) {
      // Dettaglio non disponibile: l'oggetto esiste sul target, ma il contenuto non si può confrontare
      if (e instanceof NotFoundError) return { status: 'present', id: match.id, division, divisionMissing };
      throw e;
    }
    const diff = diffPaths(normalize(src, obj.type), normalize(tgt, obj.type));
    if (sourceDivision && division && sourceDivision.name.toLowerCase() !== division.name.toLowerCase()) {
      diff.push('division');
    }
    return diff.length
      ? { status: 'different', id: match.id, diff, division, divisionMissing }
      : { status: 'same', id: match.id, division, divisionMissing };
  }

  /** Arricchisce ogni nodo dell'albero con divisione e stato sul target */
  async annotate(node: DependencyNode): Promise<void> {
    if (node.supported) {
      try {
        node.division ??= await this.sourceDivision(node);
        const key = `${node.type}:${node.id.toLowerCase()}`;
        if (!this.results.has(key)) this.results.set(key, this.compare(node, node.division));
        node.target = structuredClone(await this.results.get(key)!);
      } catch (e) {
        if (!(e instanceof PermissionError)) throw e;
        node.error = node.error ? `${node.error}\n${e.message}` : e.message;
      }
    }
    for (const c of node.children) await this.annotate(c);
  }
}
