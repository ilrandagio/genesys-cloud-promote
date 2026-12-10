export type ObjectType =
  | 'flow'
  | 'queue'
  | 'skill'
  | 'wrapupcode'
  | 'language'
  | 'dataaction'
  | 'integration'
  | 'schedule'
  | 'schedulegroup'
  | 'prompt'
  | 'group'
  | 'team'
  | 'skillgroup'
  | 'trigger'
  | 'flowoutcome'
  | 'flowmilestone'
  | 'role'
  | 'division'
  | 'script'
  | 'datatable'
  | 'emergencygroup'
  | 'campaign'
  | 'messagingcampaign'
  | 'sequence'
  | 'contactlist'
  | 'contactlistfilter'
  | 'dnclist'
  | 'callanalysisresponseset'
  | 'ruleset'
  | 'digitalruleset'
  | 'campaignrule'
  | 'attemptlimit'
  | 'callabletimeset'
  | 'filespectemplate'
  | 'webconfig'
  | 'webdeployment'
  | 'supportedcontent'
  | 'responselibrary'
  | 'response'
  | 'responseasset'
  | 'wrapupmapping';

export interface DivisionRef {
  id?: string;
  name: string;
}

export type TargetStatus = 'missing' | 'same' | 'different' | 'present';
export type PortAction = 'port' | 'reuse' | 'skip';

export interface Environment {
  id: string;
  name: string;
  region: string;
  clientId: string;
  allowAsTarget: boolean;
  /** Ambiente protetto: i plan richiedono l'approvazione di una seconda persona */
  requireApproval: boolean;
  /** Esecuzioni e ripristini con il login personale di chi esegue */
  personalApply: boolean;
  /** Ambiente DR: ammette il DR avviato da chiamata, con esecuzione automatica */
  drAutoApply: boolean;
  /** Come target: sostituzioni di integration, bot e versione nelle azioni Bot Connector dei Flows */
  botMappings?: BotMapping[] | null;
  /** Client di login delle persone in questa org (Code Authorization) */
  loginClientId?: string | null;
}

/** Org in cui si può fare login */
export interface LoginOrg {
  envId: string;
  name: string;
  region: string;
}

export interface LoginOptions {
  orgs: LoginOrg[];
  regions: string[];
  defaultRegion: string;
}

/** URL di login: org di un ambiente, altra org in una regione o org predefinita; switch = chiedere le credenziali */
export const loginUrl = (o: { envId?: string; region?: string; switch?: boolean }) => {
  const q = new URLSearchParams();
  if (o.envId) q.set('env', o.envId);
  else if (o.region) q.set('region', o.region);
  if (o.switch) q.set('switch', '1');
  const s = q.toString();
  return appUrl(`/api/auth/login${s ? `?${s}` : ''}`);
};

export interface BotMapping {
  integration?: string;
  sourceBot: string;
  sourceVersion?: string;
  targetIntegration?: string;
  targetBot?: string;
  targetVersion?: string;
}

export interface BotConnectorInfo {
  integration: string;
  bots: { name: string; versions: string[] }[];
  error?: string;
}

export interface Me {
  username: string;
  name: string;
  /** Org Genesys in cui si è fatto login */
  org: string;
  orgRegion: string;
  /** Ambiente dell'org di login ('' = org predefinita) */
  envId: string;
  canApply: boolean;
  canApprove: boolean;
}

export interface GcObject {
  type: ObjectType;
  id: string;
  name: string;
  subtype?: string;
  description?: string;
  division?: string;
  published?: boolean;
}

export interface DependencyNode {
  type: ObjectType;
  id: string;
  name: string;
  subtype?: string;
  rawType?: string;
  supported: boolean;
  /** Oggetto contenuto nel padre (es. Canned Response di una Library): nell'ordine di creazione viene dopo il padre */
  contained?: boolean;
  repeated?: boolean;
  error?: string;
  division?: DivisionRef;
  target?: { status: TargetStatus; id?: string; diff?: string[]; division?: DivisionRef; divisionMissing?: boolean };
  /** Solo Campaign e Queue: impostazioni legate all'org, da scegliere sul target */
  settings?: SourceSettings;
  children: DependencyNode[];
}

export interface NamedRef {
  id: string;
  name: string;
}

export interface EmailAddress {
  domainId: string;
  routeId: string;
  address: string;
}

export interface SourceSettings {
  site?: NamedRef;
  edgeGroup?: NamedRef;
  emailDefault?: EmailAddress;
  emailAll?: EmailAddress[];
  phone?: { source?: string; target?: string; required: boolean };
  /** Queue: numero SMS, WhatsApp e Open Messaging in uscita del sorgente */
  messaging?: Partial<Record<MessagingKind, NamedRef>>;
  /** Data Action: URL e header con valore costante (non presi dall'Integration né dagli input) */
  request?: {
    url: { source: string; target?: string };
    headers: { name: string; source: string; target?: string }[];
  };
  /** Valori attuali dell'oggetto sul target, se esiste già */
  targetCurrent?: {
    site?: NamedRef;
    edgeGroup?: NamedRef;
    emailDefault?: EmailAddress;
    emailAll?: EmailAddress[];
    messaging?: Partial<Record<MessagingKind, NamedRef>>;
  };
}

export type MessagingKind = 'sms' | 'whatsapp' | 'open';

/** Valori del target scelti per una Campaign o una Queue */
export interface TargetSettings {
  siteId?: string;
  edgeGroupId?: string;
  emailDefault?: { domainId: string; routeId: string };
  emailAll?: { domainId: string; routeId: string }[];
  phone?: string;
  /** Queue: indirizzi di messaggistica del target ("" = nessuno) */
  messaging?: Partial<Record<MessagingKind, string>>;
  /** Data Action: URL e header costanti da usare sul target */
  request?: { url?: string; headers?: Record<string, string> };
}

export interface TargetOptions {
  sites: NamedRef[];
  edgeGroups: NamedRef[];
  emailAddresses: EmailAddress[];
  messaging: Record<MessagingKind, NamedRef[]>;
  /** Elenchi del target non leggibili (es. permessi mancanti) */
  errors: string[];
}

export interface PortItem {
  type: ObjectType;
  id: string;
  name: string;
  subtype?: string;
  action: PortAction;
  targetStatus: TargetStatus;
  targetId?: string;
  targetSettings?: TargetSettings;
  includeRows?: boolean;
  dropUnavailablePermissions?: boolean;
  allowReplace?: boolean;
}

export type JobStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED';

export interface PlanSummary {
  add: number;
  change: number;
  destroy: number;
  replace: number;
  changes: { address: string; actions: string[] }[];
  /** Risorse del plan già uguali sul target: nessuna modifica (assente nei plan meno recenti) */
  unchanged?: string[];
  /** Avvisi da leggere prima di approvare (es. permessi tolti dai Roles) */
  warnings?: string[];
}

export type PlanStateName = 'running' | 'failed' | 'blocked' | 'applied' | 'expired' | 'awaiting_approval' | 'ready';

/** Stato del plan e azioni consentite all'utente corrente (calcolati dal server) */
export interface PlanState {
  state: PlanStateName;
  canApprove: boolean;
  canApply: boolean;
  reasons: string[];
}

export interface JobSummary {
  id: string;
  mode: 'PLAN' | 'APPLY' | 'BACKUP';
  /** Rilascio (tag) del job */
  releaseTagId?: string | null;
  releaseTagName?: string | null;
  sourceEnvId: string;
  targetEnvId: string;
  /** Il target richiede l'esecuzione con il login personale */
  targetPersonalApply?: boolean;
  status: JobStatus;
  createdBy: string;
  createdAt: string;
  finishedAt?: string;
  sourceName: string;
  targetName: string;
  targetRequireApproval: boolean;
  planSummary?: PlanSummary | null;
  blockedReason?: string | null;
  expiresAt?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
  appliedJobId?: string | null;
  planJobId?: string | null;
  appliedResources?: string[] | null;
  /** Configurazione del plan scaricabile */
  planFilesAvailable?: boolean;
  /** Plan di ripristino: esecuzione che annulla */
  rollbackOfJobId?: string | null;
  /** Esecuzione con stato precedente salvato: si può ripristinare */
  rollbackAvailable?: boolean;
  /** Backup: scelta, archivio e conteggi */
  backup?: BackupInfo | null;
  plan?: PlanState;
}

export interface BackupInfo {
  /** Backup completo: tutto ciò che il provider esporta, senza filtri né esclusioni */
  full?: boolean;
  selection: { type: ObjectType; all: boolean; objects?: { id: string; name: string; subtype?: string }[] }[];
  file?: string;
  size?: number;
  counts?: Record<string, number>;
  deleted?: boolean;
}

export interface JobDetail extends JobSummary {
  items: PortItem[];
  log: string;
  planOutput?: string | null;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Indirizzo nell'app: tiene conto del prefisso con cui è pubblicata (es. /promote/api/...) */
export const appUrl = (path: string) => import.meta.env.BASE_URL.replace(/\/$/, '') + path;

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(appUrl(path), {
    method: init?.method ?? 'GET',
    credentials: 'include',
    headers: init?.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? res.statusText);
  return data as T;
}

/** Rilascio (tag) di un ambiente target */
export interface ReleaseTag {
  id: string;
  name: string;
  description?: string | null;
  targetEnvId: string;
  targetName: string;
  promotedFromTagId?: string | null;
  createdBy: string;
  createdAt: string;
  closedAt?: string | null;
  closedBy?: string | null;
  /** Esecuzioni del tag */
  jobs: number;
  lastActivity?: string | null;
}

/** Versione di un oggetto nel tag (senza contenuto) */
export interface ReleaseObjectBrief {
  id: string;
  jobId: string;
  type?: ObjectType | null;
  tfType: string;
  targetId?: string | null;
  name: string;
  subtype?: string | null;
  version?: string;
  error?: string;
  comparable: boolean;
  capturedAt: string;
  /** Quante volte è stato portato nel tag */
  versions?: number;
}

export interface ReleaseDetail extends Omit<ReleaseTag, 'jobs' | 'lastActivity'> {
  targetRegion: string;
  promotedFrom?: { id: string; name: string; targetName: string };
  jobs: {
    id: string;
    mode: 'PLAN' | 'APPLY' | 'BACKUP';
    status: string;
    createdBy: string;
    createdAt: string;
    finishedAt?: string | null;
    planJobId?: string | null;
    rollbackOfJobId?: string | null;
    appliedResources?: string[] | null;
    sourceName: string;
  }[];
  objects: ReleaseObjectBrief[];
  undone: ReleaseObjectBrief[];
}

export type ReleaseCompareStatus = 'same' | 'different' | 'only_tag' | 'only_other' | 'missing_live' | 'not_comparable';

export interface ReleaseCompare {
  other: { kind: 'live' } | { kind: 'tag'; id: string; name: string; targetName: string };
  rows: {
    key: string;
    status: ReleaseCompareStatus;
    tag?: ReleaseObjectBrief;
    other?: ReleaseObjectBrief;
    diff?: string[];
    liveVersion?: string;
    error?: string;
  }[];
}

/** Profilo di Disaster Recovery: avviabile con POST /api/dr/run */
export interface DrProfile {
  id: string;
  name: string;
  sourceEnvId: string;
  targetEnvId: string;
  selection: { type: ObjectType; all: boolean; objects?: { id: string; name: string; subtype?: string }[] }[];
  terraformTypes: string[];
  includeDivisions: boolean;
  createdBy: string;
  updatedAt: string;
}
