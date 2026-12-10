import { ArrowRightOutlined, BranchesOutlined, CodeOutlined, DiffOutlined, ExclamationCircleFilled, ExperimentOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Checkbox,
  Card,
  Col,
  Drawer,
  Empty,
  Input,
  Row,
  Select,
  Space,
  Steps,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  api,
  appUrl,
  type DependencyNode,
  type Environment,
  type GcObject,
  type TargetOptions,
  type TargetSettings,
  type ObjectType,
  type PortAction,
  type PortItem,
} from '../api/client';
import JobView from '../components/JobView';
import DiffModal from '../components/DiffModal';
import TargetSettingsEditor, { missingSettings, proposeSettings, settingsValid } from '../components/TargetSettingsEditor';
import { compareText, filterBy, flowTypeLabel, sortBy, TargetStatusTag, typeLabel } from '../components/StatusTag';
import TypeObjectSelection, { type TypeSelection } from '../components/TypeObjectSelection';
import DrProfiles, { fromProfileSelection } from '../components/DrProfiles';
import { mapCodec, useSessionState } from '../hooks/useSessionState';

const keyOf = (o: { type: string; id: string }) => `${o.type}:${o.id}`;

const NO_DIVISION = '__none__';

/** Tipi che in Genesys Cloud possono appartenere a una divisione */
const DIVISIONED = new Set<ObjectType>(['flow', 'flowoutcome', 'flowmilestone', 'queue', 'schedule', 'schedulegroup', 'wrapupcode', 'script', 'datatable', 'emergencygroup',
  'campaign', 'messagingcampaign', 'contactlist', 'contactlistfilter', 'dnclist', 'callanalysisresponseset', 'ruleset', 'campaignrule', 'callabletimeset', 'responseasset', 'skillgroup', 'team']);

interface TreeRow extends Omit<DependencyNode, 'children'> {
  rowKey: string;
  isRoot: boolean;
  /** undefined per le foglie, così la tabella non mostra l'icona di espansione */
  children?: TreeRow[];
}

function toRows(n: DependencyNode, path: string, isRoot: boolean): TreeRow {
  const rowKey = `${path}/${n.rawType ?? n.type}:${n.id}`;
  const children = n.children.map((c) => toRows(c, rowKey, false));
  return { ...n, rowKey, isRoot, children: children.length ? children : undefined };
}

/** Azione proposta di default in base allo stato sul target */
/** Data Action predefinita di Genesys (statica): esiste in ogni org, non si crea né si modifica */
const isStaticAction = (n: { type: string; id: string }) => n.type === 'dataaction' && n.id.toLowerCase().startsWith('static');

function defaultAction(n: DependencyNode, isRoot: boolean): PortAction {
  if (isStaticAction(n)) return n.target && n.target.status !== 'missing' ? 'reuse' : 'skip';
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

/**
 * Azione effettiva di un nodo: "Usa quella del target" esiste solo se l'oggetto è sul target, "Salta" solo se
 * manca (per un oggetto presente sul target le due scelte coincidono: i riferimenti puntano a quello del target)
 */
function effectiveAction(n: DependencyNode, chosen: PortAction | undefined): PortAction {
  const exists = !!n.target && n.target.status !== 'missing';
  // Data Action predefinita: mai "Porta" (anche se scelto in una sessione precedente)
  const a = isStaticAction(n) && chosen === 'port' ? 'skip' : (chosen ?? 'skip');
  if (a === 'skip' && exists) return 'reuse';
  if (a === 'reuse' && !exists) return 'skip';
  return a;
}

const ACTION_LABELS: Record<PortAction, string> = { port: 'Porta', reuse: 'Usa quella del target', skip: 'Salta' };

/**
 * Vista filtrata per azione: elenco piatto dei soli oggetti con quell'azione, una riga per oggetto
 * (un oggetto può comparire in più rami dell'albero, ma l'azione è una sola)
 */
/** Tipo mostrato nell'albero: tipo del catalogo (per i flow con il tipo di flow) o tipo grezzo se non supportato */
const rowType = (r: TreeRow) => (r.supported ? typeLabel(r) : r.rawType ?? '');

function flatRows(rows: TreeRow[], keep: (r: TreeRow) => boolean): TreeRow[] {
  const out = new Map<string, TreeRow>();
  const walk = (r: TreeRow) => {
    const key = keyOf(r);
    if (keep(r) && !out.has(key)) out.set(key, { ...r, isRoot: false, children: undefined });
    r.children?.forEach(walk);
  };
  rows.forEach(walk);
  return [...out.values()];
}

/**
 * Porting (mode "porting"): si scelgono singoli oggetti e se ne analizzano le dipendenze.
 * Disaster Recovery (mode "dr"): si scelgono tipi interi (o parte dei loro oggetti) per portare la
 * configurazione, anche minima, da un ambiente a un altro; poi stessa analisi, simulazione e approvazione.
 * Le due pagine hanno scelte e analisi separate nella sessione.
 */
export default function PortingPage({ mode = 'porting' }: { mode?: 'porting' | 'dr' }) {
  const dr = mode === 'dr';
  const ns = dr ? 'dr.' : '';
  const { message } = App.useApp();
  const navigate = useNavigate();

  // Selezione, analisi e azioni restano salvate nella sessione: cambiare pagina o aprire il plan non le perde
  const [sourceId, setSourceId] = useSessionState<string | undefined>(ns + 'sourceId', undefined);
  const [targetId, setTargetId] = useSessionState<string | undefined>(ns + 'targetId', undefined);
  const [type, setType] = useSessionState<ObjectType>(ns + 'type', 'flow');
  const [search, setSearch] = useState('');
  /** Filtro per divisione (valori = nomi; NO_DIVISION = oggetti senza divisione) */
  const [divisionFilter, setDivisionFilter] = useState<string[]>([]);
  const [selected, setSelected] = useSessionState<Map<string, GcObject>>(ns + 'selected', new Map(), mapCodec());
  const [trees, setTrees] = useSessionState<DependencyNode[] | undefined>(ns + 'trees', undefined);
  const [warnings, setWarnings] = useSessionState<string[]>(ns + 'warnings', []);
  const [actions, setActions] = useSessionState<Map<string, PortAction>>(ns + 'actions', new Map(), mapCodec());
  const [targetSettings, setTargetSettings] = useSessionState<Map<string, TargetSettings>>(ns + 'targetSettings', new Map(), mapCodec());
  const [includeDivisions, setIncludeDivisions] = useSessionState(ns + 'includeDivisions', false);
  const [onlySelected, setOnlySelected] = useSessionState(ns + 'onlySelected', false);
  /** Data Tables per cui portare anche le righe (opzionale, di default solo la struttura) */
  const [datatableRows, setDatatableRows] = useSessionState<Map<string, boolean>>(ns + 'datatableRows', new Map(), mapCodec());
  const [diffNode, setDiffNode] = useState<DependencyNode>();
  const [allowReplace, setAllowReplace] = useSessionState<Map<string, boolean>>(ns + 'allowReplace', new Map(), mapCodec());
  const [dropPermissions, setDropPermissions] = useSessionState<Map<string, boolean>>(ns + 'dropPermissions', new Map(), mapCodec());
  const [actionFilter, setActionFilter] = useSessionState<PortAction | 'all'>(ns + 'actionFilter', 'all');
  const [typeFilter, setTypeFilter] = useSessionState<string[]>(ns + 'typeFilter', []);
  /** Ultima simulazione, con l'impronta delle scelte da cui è stata generata */
  const [plan, setPlan] = useSessionState<{ jobId: string; fingerprint: string } | undefined>(ns + 'plan', undefined);
  const [planOpen, setPlanOpen] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  /** Disaster Recovery: tipi scelti (tutti gli oggetti o solo alcuni) e oggetti risultanti */
  const [drSelection, setDrSelection] = useSessionState<TypeSelection>(ns + 'drSelection', {});
  /** Disaster Recovery: risorse del provider fuori dal catalogo, portate come tipi interi */
  const [drGeneric, setDrGeneric] = useSessionState<string[]>(ns + 'drGeneric', []);
  const genericTypes = dr ? drGeneric : [];
  const [drResolved, setDrResolved] = useState<{ objects: GcObject[]; loading: ObjectType[] }>({ objects: [], loading: [] });
  const [submitting, setSubmitting] = useState(false);
  /** Promozione di un rilascio da un altro ambiente: nome e origine proposti per il tag all'esecuzione */
  const [promote, setPromote] = useSessionState<{ tagName: string; fromTagId: string } | undefined>(ns + 'promote', undefined);
  const location = useLocation();

  // Arrivo da "Promuovi" di un rilascio: sorgente = ambiente del tag, oggetti = contenuto del tag
  useEffect(() => {
    const st = location.state as
      | { promote?: { sourceEnvId: string; objects: GcObject[]; tagName: string; fromTagId: string } }
      | null;
    if (dr || !st?.promote) return;
    const p = st.promote;
    setSourceId(p.sourceEnvId);
    setTargetId(undefined);
    setSelected(new Map(p.objects.map((o) => [`${o.type}:${o.id}`, o])));
    setOnlySelected(true);
    setPromote({ tagName: p.tagName, fromTagId: p.fromTagId });
    setTrees(undefined);
    setActions(new Map());
    setWarnings([]);
    setPlan(undefined);
    navigate(location.pathname, { replace: true, state: null });
  }, [location.state]); // eslint-disable-line react-hooks/exhaustive-deps

  const envs = useQuery({ queryKey: ['environments'], queryFn: () => api<Environment[]>('/api/environments') });
  const types = useQuery({
    queryKey: ['object-types'],
    queryFn: () => api<{ type: ObjectType; label: string; group: string }[]>('/api/object-types'),
  });
  const objects = useQuery({
    queryKey: ['objects', sourceId, type],
    queryFn: () => api<GcObject[]>(`/api/environments/${sourceId}/objects/${type}`),
    enabled: !!sourceId,
  });

  // "Solo selezionati": gli oggetti selezionati di tutti i tipi, altrimenti quelli del tipo corrente
  const filtered = useMemo(
    () =>
      (onlySelected ? [...selected.values()] : (objects.data ?? [])).filter(
        (o) =>
          o.name.toLowerCase().includes(search.toLowerCase()) &&
          // Il filtro vale solo quando è visibile (tipi con divisione o "Solo selezionati")
          (!divisionFilter.length ||
            !(onlySelected || DIVISIONED.has(type)) ||
            divisionFilter.includes(o.division ?? NO_DIVISION)),
      ),
    [objects.data, search, onlySelected, selected, divisionFilter, type],
  );

  const resetAnalysis = () => {
    setTrees(undefined);
    setActions(new Map());
    setWarnings([]);
    setPlan(undefined);
  };

  const step = !sourceId || !targetId ? 0 : !trees ? 1 : 2;

  const analyze = async (objs: GcObject[] = [...selected.values()]) => {
    // Una nuova analisi riparte da zero: via albero, azioni, avvisi, simulazione, scelte per oggetto e filtri
    resetAnalysis();
    setTargetSettings(new Map());
    setDatatableRows(new Map());
    setAllowReplace(new Map());
    setDropPermissions(new Map());
    setActionFilter('all');
    setTypeFilter([]);
    // Disaster Recovery con soli tipi generici: niente albero da analizzare
    if (!objs.length) {
      setActions(new Map());
      setTrees([]);
      setWarnings([]);
      setPlan(undefined);
      return;
    }
    setAnalyzing(true);
    try {
      const res = await api<{ trees: DependencyNode[]; warnings?: string[] }>('/api/analyze', {
        method: 'POST',
        body: {
          sourceEnvId: sourceId,
          targetEnvId: targetId,
          objects: objs.map(({ type, id, name, subtype }) => ({ type, id, name, subtype })),
          includeDivisions,
        },
      });
      const acts = new Map<string, PortAction>();
      // Prima gli oggetti scelti (primo livello): partono da "Porta" anche se compaiono come dipendenza di un altro
      // oggetto scelto (l'azione resta modificabile); poi le dipendenze
      for (const t of res.trees) if (t.supported) acts.set(keyOf(t), defaultAction(t, true));
      const walk = (n: DependencyNode) => {
        if (n.supported && !acts.has(keyOf(n))) acts.set(keyOf(n), defaultAction(n, false));
        n.children.forEach(walk);
      };
      res.trees.forEach(walk);
      setActions(acts);
      setTrees(res.trees);
      setWarnings(res.warnings ?? []);
      setPlan(undefined);
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setAnalyzing(false);
    }
  };

  /** Campaigns, Queues e Data Actions dell'analisi con impostazioni legate all'org (Site, Edge Group, email, numero, URL) */
  const settingsNodes = useMemo(() => {
    const out = new Map<string, DependencyNode>();
    const walk = (n: DependencyNode) => {
      if (n.settings && !out.has(keyOf(n))) out.set(keyOf(n), n);
      n.children.forEach(walk);
    };
    trees?.forEach(walk);
    return out;
  }, [trees]);

  /** Valori del target tra cui scegliere */
  const targetValues = useQuery({
    queryKey: ['target-options', targetId],
    queryFn: () => api<TargetOptions>(`/api/environments/${targetId}/target-options`),
    enabled: !!targetId && settingsNodes.size > 0,
  });

  // Proposta iniziale (per nome, per indirizzo, numero del target); scelte non valide sul target attuale riproposte
  useEffect(() => {
    const data = targetValues.data;
    if (!data || !settingsNodes.size) return;
    let changed = false;
    const next = new Map(targetSettings);
    for (const [key, n] of settingsNodes) {
      const current = next.get(key);
      const proposed = proposeSettings(n.settings!, data);
      // Scelte valide: si completano solo i campi ancora vuoti (il numero vuoto può essere voluto e resta)
      const merged: TargetSettings =
        current && settingsValid(current, n.settings!, data)
          ? {
              ...current,
              siteId: current.siteId ?? proposed.siteId,
              edgeGroupId: current.edgeGroupId ?? proposed.edgeGroupId,
              emailDefault: current.emailDefault ?? proposed.emailDefault,
              emailAll: current.emailAll?.length ? current.emailAll : proposed.emailAll,
              phone: current.phone ?? proposed.phone,
              messaging: { ...proposed.messaging, ...current.messaging },
              ...(proposed.request
                ? {
                    request: {
                      url: current.request?.url ?? proposed.request.url,
                      headers: { ...proposed.request.headers, ...current.request?.headers },
                    },
                  }
                : {}),
            }
          : proposed;
      if (JSON.stringify(merged) === JSON.stringify(current)) continue;
      next.set(key, merged);
      changed = true;
    }
    if (changed) setTargetSettings(next);
  }, [targetValues.data, settingsNodes, targetSettings, setTargetSettings]);

  /** Azione di un oggetto: quella scelta (gli oggetti di primo livello partono da "Porta", modificabile) */
  const actionFor = (n: DependencyNode) => effectiveAction(n, actions.get(keyOf(n)));

  /** Elenco unico degli oggetti con l'azione scelta (un oggetto può comparire più volte nell'albero) */
  const items = useMemo<PortItem[]>(() => {
    const out = new Map<string, PortItem>();
    const walk = (n: DependencyNode) => {
      if (n.supported && n.target && !out.has(keyOf(n))) {
        out.set(keyOf(n), {
          type: n.type,
          id: n.id,
          name: n.name,
          subtype: n.subtype,
          action: actionFor(n),
          targetStatus: n.target.status,
          targetId: n.target.id,
          ...(n.settings ? { targetSettings: targetSettings.get(keyOf(n)) ?? {} } : {}),
          ...(n.type === 'datatable' && datatableRows.get(keyOf(n)) ? { includeRows: true } : {}),
          ...(n.type === 'role' && dropPermissions.get(keyOf(n)) ? { dropUnavailablePermissions: true } : {}),
          ...(n.type === 'dataaction' && n.target?.id && allowReplace.get(keyOf(n)) ? { allowReplace: true } : {}),
        });
      }
      n.children.forEach(walk);
    };
    trees?.forEach(walk);
    return [...out.values()];
  }, [trees, actions, targetSettings, datatableRows, dropPermissions, allowReplace]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Righe dell'albero, calcolate solo quando cambiano analisi, filtri o azioni (non a ogni render): con molti
   * flow e dipendenze rifarle ogni volta rallentava il browser.
   */
  const treeRows = useMemo(() => (trees ?? []).map((t) => toRows(t, '', true)), [trees]);
  const tableRows = useMemo(() => {
    if (actionFilter === 'all' && !typeFilter.length) return treeRows;
    // Con un filtro l'albero diventa un elenco: ogni oggetto una volta sola
    return flatRows(
      treeRows,
      (r) =>
        (!typeFilter.length || typeFilter.includes(rowType(r))) &&
        (actionFilter === 'all' ||
          (r.supported && !r.repeated && !!r.target && actionFor(r as DependencyNode) === actionFilter)),
    );
  }, [treeRows, actionFilter, typeFilter, actions]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Chiavi delle righe con figli: per espandere/comprimere tutto */
  const parentKeys = useMemo(() => {
    const out: string[] = [];
    const walk = (r: TreeRow) => {
      if (r.children?.length) {
        out.push(r.rowKey);
        r.children.forEach(walk);
      }
    };
    tableRows.forEach(walk);
    return out;
  }, [tableRows]);
  /** Albero grande: si apre solo il primo livello, il resto su richiesta (tutte le righe aperte rallentano il browser) */
  const BIG_TREE = 300;
  const [expandedKeys, setExpandedKeys] = useState<readonly React.Key[]>([]);
  useEffect(() => {
    let total = 0;
    const count = (r: TreeRow) => {
      total++;
      r.children?.forEach(count);
    };
    tableRows.forEach(count);
    setExpandedKeys(total <= BIG_TREE ? parentKeys : tableRows.filter((r) => r.children?.length).map((r) => r.rowKey));
  }, [tableRows]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Tipi presenti nell'albero, con il numero di oggetti distinti, per il filtro per tipo */
  const treeTypes = useMemo(() => {
    const seen = new Map<string, Set<string>>();
    const walk = (n: DependencyNode) => {
      const t = rowType(n as unknown as TreeRow);
      if (t) seen.set(t, (seen.get(t) ?? new Set()).add(keyOf(n)));
      n.children.forEach(walk);
    };
    trees?.forEach(walk);
    return [...seen].map(([t, keys]) => [t, keys.size] as const).sort(([a], [b]) => compareText(a, b));
  }, [trees]);

  /** Archi dell'albero ("from" usa "to"): il server li usa per l'ordine di creazione (depends_on) */
  const edges = useMemo(() => {
    const out = new Map<string, { from: string; to: string }>();
    const walk = (n: DependencyNode) => {
      for (const c of n.children) {
        if (n.supported && c.supported && !c.repeated) {
          // Oggetto contenuto (Response di una Library): è il figlio a usare il padre
          const e = c.contained ? { from: keyOf(c), to: keyOf(n) } : { from: keyOf(n), to: keyOf(c) };
          out.set(`${e.from}>${e.to}`, e);
        }
        if (!c.repeated) walk(c);
      }
    };
    trees?.forEach(walk);
    return [...out.values()];
  }, [trees]);

  /** Impronta delle scelte correnti: se cambia dopo la simulazione, il plan non corrisponde più */
  const fingerprint = useMemo(
    () =>
      JSON.stringify([
        sourceId,
        targetId,
        [...items].sort((a, b) => keyOf(a).localeCompare(keyOf(b))).map((i) => [keyOf(i), i.action, i.targetId ?? '', i.targetSettings ?? null, i.includeRows ?? false, i.dropUnavailablePermissions ?? false, i.allowReplace ?? false]),
        [...genericTypes].sort(),
      ]),
    [sourceId, targetId, items, genericTypes],
  );
  const planIsCurrent = !!plan && plan.fingerprint === fingerprint;

  /** Campaigns e Queues da portare a cui manca una scelta sul target */
  const settingsMissing = items
    .filter((i) => i.action === 'port' && settingsNodes.has(keyOf(i)))
    .map((i) => ({ name: i.name, missing: missingSettings(settingsNodes.get(keyOf(i))!.settings!, i.targetSettings) }))
    .filter((x) => x.missing.length)
    .map((x) => `${x.name} (${x.missing.join(', ')})`);

  const counts = {
    port: items.filter((i) => i.action === 'port').length,
    overwrite: items.filter((i) => i.action === 'port' && i.targetId).length,
    missingSkipped: items.filter((i) => i.action === 'skip' && i.targetStatus === 'missing').length,
  };

  const unsupported = useMemo(() => {
    const out = new Set<string>();
    const walk = (n: DependencyNode) => {
      if (!n.supported) out.add(`${n.rawType} "${n.name}"`);
      n.children.forEach(walk);
    };
    trees?.forEach(walk);
    return [...out];
  }, [trees]);

  /** Problemi di lettura (permessi) emersi durante l'analisi, senza duplicati */
  const readErrors = useMemo(() => {
    const out = new Set<string>();
    const walk = (n: DependencyNode) => {
      n.error?.split('\n').forEach((e) => out.add(e));
      n.children.forEach(walk);
    };
    trees?.forEach(walk);
    return [...out];
  }, [trees]);

  /** Simulazione: unica strada verso un rilascio (plan → eventuale approvazione → esecuzione del plan) */
  const simulate = async () => {
    setSubmitting(true);
    try {
      const job = await api<{ id: string }>('/api/jobs', {
        method: 'POST',
        body: { sourceEnvId: sourceId, targetEnvId: targetId, items, edges, terraformTypes: genericTypes },
      });
      setPlan({ jobId: job.id, fingerprint });
      setPlanOpen(true);
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const envOptions = (envs.data ?? []).map((e) => ({ value: e.id, label: `${e.name} (${e.region})` }));
  const targetOptions = (envs.data ?? [])
    .filter((e) => e.allowAsTarget && e.id !== sourceId)
    .map((e) => ({ value: e.id, label: `${e.name} (${e.region})` }));

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Steps
        current={step}
        items={[{ title: 'Ambienti' }, { title: dr ? 'Tipi e oggetti da portare' : 'Oggetti da portare' }, { title: 'Dipendenze e porting' }]}
      />

      <Card title="1. Ambienti">
        {envs.data?.length === 0 && (
          <Alert
            type="info"
            showIcon
            message="Nessun ambiente configurato"
            description="Aggiungi almeno due ambienti nella sezione Ambienti."
            style={{ marginBottom: 16 }}
          />
        )}
        <Space size="large" wrap>
          <Space direction="vertical" size={2}>
            <Typography.Text type="secondary">Sorgente</Typography.Text>
            <Select
              style={{ width: 280 }}
              placeholder="Ambiente sorgente"
              options={envOptions}
              showSearch optionFilterProp="label" filterSort={(a, b) => String(a.label).localeCompare(String(b.label))}
              value={sourceId}
              onChange={(v) => {
                setSourceId(v);
                if (v === targetId) setTargetId(undefined);
                setSelected(new Map());
                resetAnalysis();
              }}
            />
          </Space>
          <ArrowRightOutlined style={{ fontSize: 20, marginTop: 20 }} />
          <Space direction="vertical" size={2}>
            <Typography.Text type="secondary">Target</Typography.Text>
            <Select
              style={{ width: 280 }}
              placeholder="Ambiente target"
              options={targetOptions}
              showSearch optionFilterProp="label" filterSort={(a, b) => String(a.label).localeCompare(String(b.label))}
              value={targetId}
              disabled={!sourceId}
              onChange={(v) => {
                setTargetId(v);
                resetAnalysis();
              }}
            />
          </Space>
        </Space>
      </Card>

      {dr && sourceId && targetId && (
        <Card
          title="2. Cosa portare"
          extra={
            <Space size="large">
              <Tooltip title="Mostra la divisione di ogni oggetto come dipendenza, con la scelta se portarla o usare quella del target. Da spento, le divisioni vengono comunque abbinate per nome.">
                <Space size={6}>
                  <Switch
                    size="small"
                    checked={includeDivisions}
                    onChange={(v) => {
                      setIncludeDivisions(v);
                      resetAnalysis();
                    }}
                  />
                  <Typography.Text>Includi divisioni</Typography.Text>
                </Space>
              </Tooltip>
              <Button
                type="primary"
                icon={<BranchesOutlined />}
                disabled={(!drResolved.objects.length && !drGeneric.length) || drResolved.loading.length > 0}
                loading={analyzing}
                onClick={() => analyze(drResolved.objects)}
              >
                {drResolved.objects.length ? 'Analizza dipendenze' : 'Continua'}
              </Button>
            </Space>
          }
        >
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="Porting della configurazione verso l'ambiente di Disaster Recovery"
            description="Scegli i tipi da portare: per ciascuno tutti gli oggetti oppure solo alcuni (Scegli). Per una configurazione minima parti dal preset e togli o aggiungi tipi. L'analisi trova le dipendenze anche dei tipi non scelti: quelle già presenti sul target vengono usate, quelle mancanti portate (si può cambiare nel passo 3). Poi simulazione, approvazione ed esecuzione come per ogni rilascio. Con molti oggetti l'analisi può richiedere alcuni minuti."
          />
          <TypeObjectSelection
            envId={sourceId}
            value={drSelection}
            onChange={(v) => {
              setDrSelection(v);
              resetAnalysis();
            }}
            onResolved={setDrResolved}
            generic={drGeneric}
            onGenericChange={(v) => {
              setDrGeneric(v);
              resetAnalysis();
            }}
          />
          <DrProfiles
            sourceId={sourceId}
            targetId={targetId}
            selection={drSelection}
            generic={drGeneric}
            includeDivisions={includeDivisions}
            environments={envs.data ?? []}
            onLoad={(p) => {
              setSourceId(p.sourceEnvId);
              setTargetId(p.targetEnvId);
              setDrSelection(fromProfileSelection(p));
              setDrGeneric(p.terraformTypes);
              setIncludeDivisions(p.includeDivisions);
              resetAnalysis();
            }}
          />
        </Card>
      )}

      {!dr && sourceId && targetId && (
        <Card
          title="2. Oggetti sul sorgente"
          extra={
            <Space size="large">
              <Tooltip title="Mostra la divisione di ogni oggetto come dipendenza, con la scelta se portarla o usare quella del target. Da spento, le divisioni vengono comunque abbinate per nome.">
                <Space size={6}>
                  <Switch
                    size="small"
                    checked={includeDivisions}
                    onChange={(v) => {
                      setIncludeDivisions(v);
                      resetAnalysis();
                    }}
                  />
                  <Typography.Text>Includi divisioni</Typography.Text>
                </Space>
              </Tooltip>
              <Tooltip title="Mostra nell'elenco solo gli oggetti selezionati, di tutti i tipi">
                <Space size={6}>
                  <Switch size="small" checked={onlySelected} onChange={setOnlySelected} />
                  <Typography.Text>Solo selezionati</Typography.Text>
                </Space>
              </Tooltip>
              <Typography.Text>{selected.size} selezionati</Typography.Text>
              <Button
                type="primary"
                icon={<BranchesOutlined />}
                disabled={!selected.size}
                loading={analyzing}
                onClick={() => analyze()}
              >
                Analizza dipendenze
              </Button>
            </Space>
          }
        >
          <Row gutter={16}>
            <Col flex="220px">
              <Select
                style={{ width: '100%' }}
                value={type}
                onChange={(v) => {
                  setType(v);
                  setSearch('');
                  setDivisionFilter([]);
                }}
                showSearch
                optionFilterProp="label"
                options={Object.entries(
                  (types.data ?? []).reduce<Record<string, { value: ObjectType; label: string }[]>>((acc, t) => {
                    (acc[t.group] ??= []).push({ value: t.type, label: t.label });
                    return acc;
                  }, {}),
                ).map(([group, opts]) => ({ label: group, options: opts }))}
              />
            </Col>
            <Col flex="auto">
              <Input.Search placeholder="Cerca per nome" allowClear value={search} onChange={(e) => setSearch(e.target.value)} />
            </Col>
            {(onlySelected || DIVISIONED.has(type)) && (
              <Col>
                <Select<string[]>
                  mode="multiple"
                  allowClear
                  style={{ width: 280 }}
                  maxTagCount="responsive"
                  placeholder="Filtra per divisione"
                  value={divisionFilter}
                  onChange={setDivisionFilter}
                  options={[
                    ...[
                      ...new Set(
                        (onlySelected ? [...selected.values()] : (objects.data ?? []))
                          .map((o) => o.division)
                          .filter((d): d is string => !!d),
                      ),
                    ]
                      .sort((a, b) => a.localeCompare(b))
                      .map((d) => ({ value: d, label: d })),
                    { value: NO_DIVISION, label: 'Nessuna divisione' },
                  ]}
                />
              </Col>
            )}
          </Row>
          {selected.size > 0 && (
            <div style={{ margin: '12px 0' }}>
              {[...selected.values()].map((o) => (
                <Tag
                  key={keyOf(o)}
                  closable
                  onClose={() => {
                    const next = new Map(selected);
                    next.delete(keyOf(o));
                    setSelected(next);
                    resetAnalysis();
                  }}
                >
                  {typeLabel(o)}: {o.name}
                </Tag>
              ))}
            </div>
          )}
          <Table
            style={{ marginTop: 12 }}
            size="small"
            rowKey={(o) => keyOf(o)}
            loading={!onlySelected && objects.isLoading}
            dataSource={filtered}
            pagination={{ pageSize: 15, showSizeChanger: false }}
            locale={{ emptyText: !onlySelected && objects.isError ? (objects.error as Error).message : <Empty /> }}
            rowSelection={{
              preserveSelectedRowKeys: true,
              selectedRowKeys: [...selected.keys()],
              onChange: (keys, rows) => {
                // Solo selezionati: si può solo togliere dalla selezione
                if (onlySelected) {
                  const keep = new Set(keys.map(String));
                  setSelected(new Map([...selected].filter(([k]) => keep.has(k))));
                  resetAnalysis();
                  return;
                }
                // Mantiene la selezione degli altri tipi e aggiorna solo quella del tipo corrente
                const next = new Map([...selected].filter(([, o]) => o.type !== type));
                rows.filter(Boolean).forEach((r) => next.set(keyOf(r), r));
                setSelected(next);
                resetAnalysis();
              },
            }}
            columns={[
              { title: 'Nome', dataIndex: 'name', ...sortBy<GcObject>((o) => o.name) },
              ...(onlySelected ? [{ title: 'Tipo', key: 'type', render: (_: unknown, o: GcObject) => typeLabel(o), ...sortBy<GcObject>((o) => typeLabel(o), 2), ...filterBy<GcObject>(filtered, (o) => typeLabel(o)) }] : []),
              ...(!onlySelected && type === 'flow'
                ? [
                    { title: 'Tipo flow', dataIndex: 'subtype', render: (t: string) => flowTypeLabel(t), ...sortBy<GcObject>((o) => flowTypeLabel(o.subtype), 2), ...filterBy<GcObject>(filtered, (o) => flowTypeLabel(o.subtype)) },
                    {
                      title: 'Pubblicato',
                      dataIndex: 'published',
                      render: (v: boolean) => (v ? <Tag color="green">sì</Tag> : <Tag>no</Tag>),
                    },
                  ]
                : []),
              { title: 'Divisione', dataIndex: 'division' },
              { title: 'Descrizione', dataIndex: 'description', ellipsis: true },
            ]}
          />
        </Card>
      )}

      {trees && (
        <Card
          title="3. Dipendenze e stato sul target"
          extra={
            <Space>
              {plan &&
                (planIsCurrent ? (
                  <Button onClick={() => setPlanOpen(true)}>Vedi simulazione</Button>
                ) : (
                  <Tooltip title="Dopo la simulazione sono cambiate le scelte: rifai la simulazione per vedere il piano aggiornato">
                    <Tag color="orange">simulazione non più valida</Tag>
                  </Tooltip>
                ))}
              <Select<PortAction | 'all'>
                style={{ width: 260 }}
                value={actionFilter}
                onChange={setActionFilter}
                options={[
                  { value: 'all', label: `Mostra: tutti (${items.length})` },
                  ...(['port', 'reuse', 'skip'] as const).map((a) => ({
                    value: a,
                    label: `Mostra: ${ACTION_LABELS[a]} (${items.filter((i) => i.action === a).length})`,
                  })),
                ]}
              />
              <Select<string[]>
                mode="multiple"
                allowClear
                maxTagCount="responsive"
                style={{ minWidth: 220, maxWidth: 420 }}
                placeholder="Filtra per tipo"
                value={typeFilter}
                onChange={setTypeFilter}
                options={treeTypes.map(([t, n]) => ({ value: t, label: `${t} (${n})` }))}
              />
              <Tooltip
                title={settingsMissing.length ? `Scegliere sul target: ${settingsMissing.join('; ')}` : undefined}
              >
                <Button
                  type="primary"
                  icon={<ExperimentOutlined />}
                  loading={submitting}
                  disabled={(!counts.port && !genericTypes.length) || settingsMissing.length > 0}
                  onClick={simulate}
                >
                  Simula (plan)
                </Button>
              </Tooltip>
            </Space>
          }
        >
          <Space direction="vertical" style={{ width: '100%' }}>
            <Space wrap>
              <Tag color="red">Da portare: {counts.port}</Tag>
              <Tag color="orange">Sovrascritture: {counts.overwrite}</Tag>
              <Tag>Oggetti distinti: {items.length}</Tag>
              {genericTypes.length > 0 && <Tag color="blue">Tipi Terraform interi: {genericTypes.length}</Tag>}
            </Space>
            {genericTypes.length > 0 && (
              <Alert
                type="info"
                showIcon
                message={`${genericTypes.length} tipi Terraform portati interi`}
                description={
                  <>
                    Tutti gli oggetti di questi tipi vengono esportati dal sorgente e abbinati al target per nome: quelli presenti
                    vengono aggiornati, gli altri creati. Il conteggio e gli avvisi (valori legati all'ambiente, ID senza
                    corrispondenza, segreti) sono nella simulazione. <Typography.Text type="secondary">{genericTypes.join(', ')}</Typography.Text>
                  </>
                }
              />
            )}
            {!!targetValues.data?.errors.length && (
              <Alert
                type="warning"
                showIcon
                message="Alcuni valori del target non sono leggibili con il client OAuth del target"
                description={targetValues.data.errors.join(' · ')}
              />
            )}
            {targetValues.isError && (
              <Alert type="error" showIcon message={`Valori del target non disponibili: ${(targetValues.error as Error).message}`} />
            )}
            {counts.missingSkipped > 0 && (
              <Alert
                type="warning"
                showIcon
                message={`${counts.missingSkipped} dipendenze mancanti sul target sono impostate su "Salta": gli oggetti che le usano potrebbero fallire.`}
              />
            )}
            {warnings.map((w) => (
              <Alert key={w} type="warning" showIcon message={w} />
            ))}
            {readErrors.length > 0 && (
              <Alert
                type="error"
                showIcon
                message="Alcuni oggetti non sono leggibili: l'analisi è incompleta"
                description={
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {readErrors.map((e) => (
                      <li key={e}>{e}</li>
                    ))}
                  </ul>
                }
              />
            )}
            {unsupported.length > 0 && (
              <Alert
                type="info"
                showIcon
                message="Dipendenze non gestite dal porting (verificare manualmente sul target)"
                description={unsupported.join(', ')}
              />
            )}
            <Table<TreeRow>
              size="small"
              rowKey="rowKey"
              pagination={false}
              dataSource={tableRows}
              locale={{
                emptyText: (
                  <Empty
                    description={
                      actionFilter === 'all' && !typeFilter.length
                        ? undefined
                        : `Nessun oggetto${actionFilter === 'all' ? '' : ` con azione "${ACTION_LABELS[actionFilter]}"`}${typeFilter.length ? ` di tipo ${typeFilter.join(', ')}` : ''}`
                    }
                  />
                ),
              }}
              expandable={{ expandedRowKeys: expandedKeys, onExpandedRowsChange: setExpandedKeys }}
              title={
                parentKeys.length
                  ? () => (
                      <Space>
                        <Button size="small" onClick={() => setExpandedKeys(parentKeys)}>
                          Espandi tutto
                        </Button>
                        <Button size="small" onClick={() => setExpandedKeys([])}>
                          Comprimi tutto
                        </Button>
                      </Space>
                    )
                  : undefined
              }
              columns={[
                {
                  title: 'Oggetto',
                  dataIndex: 'name',
                  ...sortBy<TreeRow>((n) => n.name),
                  render: (name: string, n) => (
                    <Space>
                      <Typography.Text strong={n.isRoot} type={n.supported ? undefined : 'secondary'}>
                        {name}
                      </Typography.Text>
                      {n.rawType?.includes('(per nome)') && (
                        <Tooltip title="Riconosciuto dal nome usato nella configurazione (nei flow i riferimenti sono per nome)">
                          <Tag color="blue">per nome</Tag>
                        </Tooltip>
                      )}
                      {isStaticAction(n) && (
                        <Tooltip title="Data Action predefinita di Genesys Cloud: esiste in ogni org con la sua Integration e non si può portare; si usa quella del target">
                          <Tag>predefinita</Tag>
                        </Tooltip>
                      )}
                      {n.contained && (
                        <Tooltip title="Contenuto nell'oggetto padre (es. Canned Response di una Library): viene creato dopo il padre">
                          <Tag color="purple">contenuto</Tag>
                        </Tooltip>
                      )}
                      {n.repeated && (
                        <Tooltip title="Questo oggetto dipende (anche indirettamente) da un oggetto che lo contiene: il ramo si ferma qui">
                          <Tag>dipendenza circolare</Tag>
                        </Tooltip>
                      )}
                      {n.error && (
                        <Tooltip title={n.error}>
                          <ExclamationCircleFilled style={{ color: '#ff4d4f' }} />
                        </Tooltip>
                      )}
                      {n.supported && (
                        <Tooltip title="Dettaglio sul sorgente, come lo legge l'applicazione (dove l'analisi cerca i riferimenti)">
                          <a
                            href={appUrl(`/api/environments/${sourceId}/objects/${n.type}/${encodeURIComponent(n.id)}/raw`)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <CodeOutlined />
                          </a>
                        </Tooltip>
                      )}
                      {n.supported && n.target?.id && targetId && (
                        <Tooltip title="Dettaglio dell'oggetto sul target">
                          <a
                            href={appUrl(`/api/environments/${targetId}/objects/${n.type}/${encodeURIComponent(n.target.id)}/raw`)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <CodeOutlined style={{ color: '#d46b08' }} />
                          </a>
                        </Tooltip>
                      )}
                      {n.supported && n.target?.id && targetId && (n.target.status === 'same' || n.target.status === 'different') && (
                        <Tooltip title="Differenze tra sorgente e target">
                          <a onClick={() => setDiffNode(n as DependencyNode)}>
                            <DiffOutlined />
                          </a>
                        </Tooltip>
                      )}
                    </Space>
                  ),
                },
                {
                  title: 'Tipo',
                  ...sortBy<TreeRow>(rowType, 2),
                  render: (_, n) => (n.supported ? typeLabel(n) : <Tag>{n.rawType}</Tag>),
                  width: 220,
                },
                {
                  title: 'Divisione',
                  width: 200,
                  render: (_, n) => {
                    if (!n.division) {
                      // Tipi che prevedono una divisione ma l'oggetto non è assegnato a nessuna (es. script)
                      return n.supported && DIVISIONED.has(n.type) ? <Typography.Text type="secondary">nessuna</Typography.Text> : null;
                    }
                    const tgt = n.target?.division;
                    const differs = tgt && tgt.name.toLowerCase() !== n.division.name.toLowerCase();
                    return (
                      <Space size={4} wrap>
                        <Typography.Text>{n.division.name}</Typography.Text>
                        {differs && (
                          <Tooltip title={`Sul target l'oggetto è nella divisione "${tgt.name}"`}>
                            <Tag color="orange">target: {tgt.name}</Tag>
                          </Tooltip>
                        )}
                        {n.target?.divisionMissing && (
                          <Tooltip title="Questa divisione non esiste sul target: va creata o portata (Includi divisioni)">
                            <Tag color="red">assente sul target</Tag>
                          </Tooltip>
                        )}
                      </Space>
                    );
                  },
                },
                {
                  title: 'Sul target',
                  render: (_, n) =>
                    !n.supported ? (
                      <Tag>non gestito</Tag>
                    ) : n.target ? (
                      <TargetStatusTag status={n.target.status} diff={n.target.diff} />
                    ) : (
                      <Tooltip title={n.error}>
                        <Tag color="red">non accessibile</Tag>
                      </Tooltip>
                    ),
                  width: 170,
                },
                {
                  title: 'Azione',
                  width: 260,
                  render: (_, n) => {
                    if (!n.supported || n.repeated || !n.target) return null;
                    const exists = n.target?.status !== 'missing';
                    const action = (
                      <Select<PortAction>
                        size="small"
                        style={{ width: 240 }}
                        value={actionFor(n as DependencyNode)}
                        onChange={(v) => setActions(new Map(actions).set(keyOf(n), v))}
                        options={[
                          ...(isStaticAction(n)
                            ? []
                            : [{ value: 'port' as const, label: exists ? 'Porta (sovrascrivi sul target)' : 'Porta' }]),
                          // Presente sul target: si usa quello; mancante: si salta (i riferimenti restano scoperti)
                          exists
                            ? { value: 'reuse' as const, label: ACTION_LABELS.reuse }
                            : { value: 'skip' as const, label: `${ACTION_LABELS.skip} (non portare)` },
                        ]}
                      />
                    );
                    const porting = actionFor(n as DependencyNode) === 'port';
                    // Data Table: di default solo la struttura; le righe sono opzionali
                    if (n.type === 'datatable' && porting) {
                      return (
                        <Space direction="vertical" size={4}>
                          {action}
                          <Tooltip title="Copia anche le righe: quelle con la stessa chiave sul target vengono aggiornate, quelle presenti solo sul target restano. I valori sono copiati così come sono.">
                            <Checkbox
                              checked={!!datatableRows.get(keyOf(n))}
                              onChange={(e) => setDatatableRows(new Map(datatableRows).set(keyOf(n), e.target.checked))}
                            >
                              Porta anche i dati (righe)
                            </Checkbox>
                          </Tooltip>
                        </Space>
                      );
                    }
                    // Role: il target può avere licenze diverse (es. CX1 invece di CX3)
                    if (n.type === 'role' && porting) {
                      return (
                        <Space direction="vertical" size={4}>
                          {action}
                          <Tooltip title="Se il target non ha alcuni permessi del Role (licenze diverse), il Role viene portato senza quei permessi invece di fermare la simulazione. I permessi tolti sono elencati nel log e negli avvisi del plan.">
                            <Checkbox
                              checked={!!dropPermissions.get(keyOf(n))}
                              onChange={(e) => setDropPermissions(new Map(dropPermissions).set(keyOf(n), e.target.checked))}
                            >
                              Porta senza i permessi non disponibili
                            </Checkbox>
                          </Tooltip>
                        </Space>
                      );
                    }
                    // Data Action già presente sul target: se il contract cambia il provider deve ricrearla
                    // (nuovo ID). Mai in automatico: lo decide l'utente, oggetto per oggetto
                    const replaceBox =
                      n.type === 'dataaction' && porting && n.target?.id ? (
                        <Tooltip title="Se la Data Action non si può aggiornare (per esempio perché cambia il contract), viene cancellata e ricreata sul target con un nuovo ID. Il plan elenca chi la usa sul target: ciò che non porti in questo rilascio resta con l'ID vecchio e va ripubblicato. Senza questa opzione il plan è bloccato.">
                          <Checkbox
                            checked={!!allowReplace.get(keyOf(n))}
                            onChange={(e) => setAllowReplace(new Map(allowReplace).set(keyOf(n), e.target.checked))}
                          >
                            Consenti la ricreazione (contract cambiato)
                          </Checkbox>
                        </Tooltip>
                      ) : null;
                    if (!n.settings || !porting) {
                      return replaceBox ? (
                        <Space direction="vertical" size={4}>
                          {action}
                          {replaceBox}
                        </Space>
                      ) : (
                        action
                      );
                    }
                    // Campaign, Queue e Data Action: valori legati all'ambiente scelti sul target
                    return (
                      <Space direction="vertical" size={4}>
                        {action}
                        {replaceBox}
                        <TargetSettingsEditor
                          settings={n.settings}
                          options={targetValues.data}
                          loading={targetValues.isLoading}
                          value={targetSettings.get(keyOf(n)) ?? {}}
                          onChange={(v) => setTargetSettings(new Map(targetSettings).set(keyOf(n), v))}
                        />
                      </Space>
                    );
                  },
                },
              ]}
            />
          </Space>
        </Card>
      )}

      <Drawer
        title="Simulazione"
        width={960}
        open={planOpen && !!plan}
        onClose={() => setPlanOpen(false)}
        destroyOnHidden
      >
        {plan && (
          <Space direction="vertical" style={{ width: '100%' }}>
            {!planIsCurrent && (
              <Alert
                type="warning"
                showIcon
                message="Le scelte sono cambiate dopo questa simulazione. Eseguendola si applicano le scelte della simulazione, non quelle attuali: per applicare quelle attuali rifai la simulazione."
              />
            )}
            <JobView compact id={plan.jobId} onApplied={(applyId) => navigate(`/jobs/${applyId}`)} />
          </Space>
        )}
      </Drawer>
      {diffNode && sourceId && targetId && diffNode.target?.id && (
        <DiffModal
          open
          onClose={() => setDiffNode(undefined)}
          name={diffNode.name}
          type={diffNode.type}
          sourceEnvId={sourceId}
          targetEnvId={targetId}
          sourceId={diffNode.id}
          targetId={diffNode.target.id}
        />
      )}
    </Space>
  );
}
