import { CheckOutlined, DeleteOutlined, DownloadOutlined, FileTextOutlined, PlayCircleOutlined, RollbackOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Descriptions, Space, Table, Tabs, Tag, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, appUrl, type JobDetail, type PortItem } from '../api/client';
import { JobStatusTag, PlanStateTag, filterBy, sortBy, TargetStatusTag, typeLabel } from './StatusTag';
import ReleaseTagPicker from './ReleaseTagPicker';
import { useSessionState } from '../hooks/useSessionState';

const ACTION_LABEL = { port: 'Porta', reuse: 'Usa target', skip: 'Salta' } as const;

const CHANGE_LABEL: Record<string, { color: string; label: string }> = {
  create: { color: 'green', label: 'crea' },
  update: { color: 'blue', label: 'aggiorna' },
  delete: { color: 'red', label: 'cancella' },
  'no-op': { color: 'default', label: 'già uguale' },
};
const describeActions = (actions: string[]) =>
  actions.includes('delete') && actions.includes('create')
    ? [{ color: 'red', label: 'ricrea' }]
    : actions.filter((a) => CHANGE_LABEL[a]).map((a) => CHANGE_LABEL[a]);

const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString('it-IT') : '—');

/**
 * Dettaglio di un job con aggiornamento dal vivo.
 * Per una simulazione mostra cosa cambierà sul target e le azioni consentite all'utente
 * (approva, esegui, scarta), come calcolate dal server.
 */
export default function JobView({
  id,
  onApplied,
  compact = false,
}: {
  id: string;
  onApplied?: (applyJobId: string) => void;
  /** Layout per il pannello laterale */
  compact?: boolean;
}) {
  const { modal, message } = App.useApp();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  /** Rilascio (tag) in cui registrare l'esecuzione, scelto qui prima di eseguire */
  const [releaseTagId, setReleaseTagId] = useState<string>();
  /** Promozione in corso dalla pagina Rilasci: nome proposto per il nuovo tag */
  const [promote] = useSessionState<{ tagName: string; fromTagId: string } | undefined>('promote', undefined);
  const job = useQuery({
    queryKey: ['job', id],
    queryFn: () => api<JobDetail>(`/api/jobs/${id}`),
    // Aggiornamento continuo finché il job è in corso
    refetchInterval: (q) => (q.state.data && ['QUEUED', 'RUNNING'].includes(q.state.data.status) ? 2000 : false),
  });

  if (!job.data) return <Card loading={job.isLoading}>{job.isError && (job.error as Error).message}</Card>;
  const j = job.data;
  const p = j.plan;
  const summary = j.planSummary;

  const call = async (path: string, done: (res: any) => void, body?: unknown) => {
    setBusy(true);
    try {
      done(await api(path, { method: 'POST', ...(body ? { body } : {}) }));
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ['job', id] });
      void qc.invalidateQueries({ queryKey: ['jobs'] });
    }
  };

  const approve = () =>
    modal.confirm({
      title: `Approvare il plan verso ${j.targetName}?`,
      content: `Plan creato da ${j.createdBy}. Con l'approvazione il plan potrà essere eseguito così com'è.`,
      okText: 'Approva',
      onOk: () => call(`/api/jobs/${j.id}/approve`, () => message.success('Plan approvato')),
    });

  const apply = () =>
    modal.confirm({
      title: `Eseguire il plan su ${j.targetName}?`,
      width: 520,
      content: (
        <Space direction="vertical">
          <span>
            Verrà applicato esattamente il piano simulato il {fmt(j.createdAt)}:{' '}
            <b>{summary?.add ?? 0}</b> da creare, <b>{summary?.change ?? 0}</b> da aggiornare
            {summary?.replace ? (
              <>
                , <Typography.Text strong type="danger">{summary.replace} da ricreare</Typography.Text> (nuovo ID: vedi gli avvisi)
              </>
            ) : null}
            {summary?.destroy ? (
              <>
                , <Typography.Text strong type="danger">{summary.destroy} da cancellare</Typography.Text> (oggetti creati dall'esecuzione che si
                annulla)
              </>
            ) : null}
            .
          </span>
          <span>
            Prima di scrivere viene verificato che {j.targetName} non sia cambiato dopo la simulazione: in quel caso non viene
            applicato nulla. Il plan si può eseguire una sola volta.
          </span>
          {!j.rollbackOfJobId && (
            <span>{releaseTagId ? 'La versione degli oggetti scritti verrà registrata nel rilascio scelto.' : 'Nessun rilascio (tag) scelto.'}</span>
          )}
          {j.targetPersonalApply && (
            <Alert
              type="info"
              showIcon
              message={`Si scrive con la tua utenza: ora ti verrà chiesto il login su ${j.targetName}`}
              description="Le modifiche risultano fatte da te e richiedono i tuoi ruoli sul target. Il token resta solo per questa esecuzione."
            />
          )}
        </Space>
      ),
      okText: 'Esegui il plan',
      okButtonProps: { danger: true },
      onOk: () => {
        if (j.targetPersonalApply) {
          // Login sul target con la propria utenza; al ritorno parte l'esecuzione
          window.location.href = appUrl(`/api/auth/execute/${j.id}${releaseTagId ? `?releaseTagId=${releaseTagId}` : ''}`);
          return;
        }
        return call(`/api/jobs/${j.id}/apply`, (res) => onApplied?.(res.id), releaseTagId ? { releaseTagId } : undefined);
      },
    });

  const discard = () =>
    modal.confirm({
      title: 'Scartare il plan?',
      content: 'Il plan non potrà più essere eseguito.',
      okText: 'Scarta',
      onOk: () => call(`/api/jobs/${j.id}/discard`, () => message.success('Plan scartato')),
    });

  const rollback = () =>
    modal.confirm({
      title: `Ripristinare lo stato di ${j.targetName} precedente a questa esecuzione?`,
      width: 560,
      content: (
        <Space direction="vertical">
          <span>
            Viene creata una <b>simulazione di ripristino</b>: gli oggetti aggiornati tornano com'erano prima dell'esecuzione
            e quelli creati vengono cancellati. Non viene scritto nulla finché il plan non viene approvato (se richiesto) ed
            eseguito, come per ogni rilascio.
          </span>
          <span>Eventuali modifiche fatte agli stessi oggetti dopo questa esecuzione andranno perse: controlla il plan.</span>
        </Space>
      ),
      okText: 'Crea la simulazione di ripristino',
      onOk: () => call(`/api/jobs/${j.id}/rollback`, (res) => navigate(`/jobs/${res.id}`)),
    });

  const finished = !['QUEUED', 'RUNNING'].includes(j.status);
  const downloads = (
    <Space wrap>
      {j.mode === 'APPLY' && finished && (
        <Button icon={<FileTextOutlined />} href={appUrl(`/api/jobs/${j.id}/release-notes`)}>
          Note di rilascio
        </Button>
      )}
      {(j.mode === 'APPLY' || j.planFilesAvailable) && finished && (
        <Tooltip title="Configurazione Terraform che viene applicata, con i file dei flow e degli script, l'output del plan e il riepilogo (senza state)">
          <Button icon={<DownloadOutlined />} href={appUrl(`/api/jobs/${j.id}/plan-files`)}>
            File del plan
          </Button>
        </Tooltip>
      )}
      {j.mode === 'BACKUP' && j.status === 'SUCCEEDED' && (
        <Tooltip title={j.backup?.deleted ? 'Archivio cancellato dalla politica di conservazione' : 'Archivio .tar.gz: configurazione Terraform, file dei flow, script e prompt, state con gli ID, BACKUP.json'}>
          <Button
            type="primary"
            icon={<DownloadOutlined />}
            disabled={!j.backup?.file || j.backup.deleted}
            href={appUrl(`/api/jobs/${j.id}/backup`)}
          >
            Scarica il backup
          </Button>
        </Tooltip>
      )}
      {j.mode === 'APPLY' && j.rollbackAvailable && (
        <Button icon={<RollbackOutlined />} loading={busy} onClick={rollback}>
          Ripristina lo stato precedente
        </Button>
      )}
    </Space>
  );

  const pre = (text?: string | null) => (
    <pre
      style={{
        background: '#111',
        color: '#ddd',
        padding: 16,
        maxHeight: compact ? 'calc(100vh - 420px)' : 600,
        overflow: 'auto',
        fontSize: 12,
        margin: 0,
      }}
    >
      {text || '—'}
    </pre>
  );

  const planActions = p && (
    <Space wrap>
      {p.canApprove && (
        <Button icon={<CheckOutlined />} loading={busy} onClick={approve}>
          Approva
        </Button>
      )}
      {onApplied && p.canApply && !j.rollbackOfJobId && (
        <ReleaseTagPicker
          targetEnvId={j.targetEnvId}
          value={releaseTagId}
          onChange={setReleaseTagId}
          suggestedName={promote?.tagName}
          promotedFromTagId={promote?.fromTagId}
        />
      )}
      {onApplied && (
        <Tooltip title={!p.canApply ? p.reasons.join(' · ') : undefined}>
          <Button type="primary" danger icon={<PlayCircleOutlined />} loading={busy} disabled={!p.canApply} onClick={apply}>
            Esegui il plan
          </Button>
        </Tooltip>
      )}
      {['ready', 'awaiting_approval'].includes(p.state) && (
        <Button icon={<DeleteOutlined />} loading={busy} onClick={discard}>
          Scarta
        </Button>
      )}
    </Space>
  );

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Card
        size={compact ? 'small' : 'default'}
        title={
          <Space>
            {j.mode === 'BACKUP'
              ? 'Backup'
              : j.mode === 'PLAN'
                ? j.rollbackOfJobId
                  ? 'Simulazione di ripristino'
                  : 'Simulazione (plan)'
                : 'Esecuzione'}
            {p ? <PlanStateTag state={p.state} /> : <JobStatusTag status={j.status} />}
          </Space>
        }
        extra={
          <Space wrap>
            {downloads}
            {planActions}
          </Space>
        }
      >
        <Descriptions column={compact ? 2 : 3} size="small">
          {j.mode === 'BACKUP' ? (
            <Descriptions.Item label="Ambiente">{j.sourceName}</Descriptions.Item>
          ) : (
            <Descriptions.Item label="Da → A">
              {j.sourceName} → {j.targetName}
              {j.targetRequireApproval && (
                <Tag color="purple" style={{ marginLeft: 8 }}>
                  protetto
                </Tag>
              )}
            </Descriptions.Item>
          )}
          {j.mode === 'BACKUP' && j.backup && (
            <>
              <Descriptions.Item label="Contenuto">
                {j.backup.full ? 'completo' : `${j.backup.selection.length} tipi`}
                {j.backup.counts ? `, ${Object.values(j.backup.counts).reduce((a, b) => a + b, 0)} oggetti` : ''}
              </Descriptions.Item>
              <Descriptions.Item label="Archivio">
                {j.backup.deleted
                  ? 'cancellato (conservazione)'
                  : j.backup.size
                    ? `${(j.backup.size / 1024 / 1024).toFixed(1)} MB, cifrato`
                    : '—'}
              </Descriptions.Item>
            </>
          )}
          {j.releaseTagId && (
            <Descriptions.Item label="Rilascio">
              <Link to={`/releases/${j.releaseTagId}`}>
                <Tag color="geekblue">{j.releaseTagName}</Tag>
              </Link>
            </Descriptions.Item>
          )}
          <Descriptions.Item label={j.mode === 'PLAN' ? 'Creato da' : 'Eseguito da'}>{j.createdBy}</Descriptions.Item>
          <Descriptions.Item label="Avviato">{fmt(j.createdAt)}</Descriptions.Item>
          <Descriptions.Item label="Terminato">{fmt(j.finishedAt)}</Descriptions.Item>
          {j.mode === 'PLAN' && (
            <>
              <Descriptions.Item label="Valido fino al">{fmt(j.expiresAt)}</Descriptions.Item>
              <Descriptions.Item label="Approvato da">
                {j.approvedBy ? `${j.approvedBy} (${fmt(j.approvedAt)})` : '—'}
              </Descriptions.Item>
              {j.rollbackOfJobId && (
                <Descriptions.Item label="Ripristina">
                  <Link to={`/jobs/${j.rollbackOfJobId}`}>stato precedente a questa esecuzione</Link>
                </Descriptions.Item>
              )}
              {j.appliedJobId && (
                <Descriptions.Item label="Esecuzione">
                  <Link to={`/jobs/${j.appliedJobId}`}>vedi esecuzione</Link>
                </Descriptions.Item>
              )}
            </>
          )}
          {j.mode === 'APPLY' && (
            <>
              <Descriptions.Item label="Stato">
                <JobStatusTag status={j.status} />
              </Descriptions.Item>
              {j.planJobId && (
                <Descriptions.Item label="Plan">
                  <Link to={`/jobs/${j.planJobId}`}>vedi simulazione</Link>
                </Descriptions.Item>
              )}
            </>
          )}
        </Descriptions>

        {j.blockedReason && <Alert style={{ marginTop: 12 }} type="error" showIcon message={j.blockedReason} />}
        {p?.state === 'failed' && (
          <Alert style={{ marginTop: 12 }} type="error" showIcon message="La simulazione non è riuscita: vedi il log." />
        )}
        {p && p.reasons.length > 0 && ['ready', 'awaiting_approval'].includes(p.state) && (
          <Alert style={{ marginTop: 12 }} type="info" showIcon message={p.reasons.join(' · ')} />
        )}
        {j.mode === 'APPLY' && j.status === 'FAILED' && (
          <Alert
            style={{ marginTop: 12 }}
            type="error"
            showIcon
            message={
              j.appliedResources?.length
                ? `Esecuzione interrotta: ${j.appliedResources.length} modifiche erano già state applicate (vedi log). Rifare la simulazione per completare.`
                : 'Esecuzione non riuscita: nessuna modifica applicata (vedi log).'
            }
          />
        )}
      </Card>

      {j.mode === 'BACKUP' && j.backup?.counts && (
        <Card size={compact ? 'small' : 'default'} title="Oggetti salvati">
          <Table
            size="small"
            pagination={false}
            rowKey="type"
            dataSource={Object.entries(j.backup.counts)
              .map(([type, count]) => ({ type, count }))
              .sort((a, b) => a.type.localeCompare(b.type))}
            columns={[
              { title: 'Risorsa Terraform', dataIndex: 'type', render: (t: string) => <code>{t}</code> },
              { title: 'Oggetti', dataIndex: 'count', width: 120 },
            ]}
          />
        </Card>
      )}
      {summary && (
        <Card size={compact ? 'small' : 'default'} title="Modifiche sul target">
          <Space wrap style={{ marginBottom: 12 }}>
            <Tag color="green">{summary.add} da creare</Tag>
            <Tag color="blue">{summary.change} da aggiornare</Tag>
            {summary.destroy > 0 && <Tag color="red">{summary.destroy} da cancellare</Tag>}
            {summary.replace > 0 && <Tag color="red">{summary.replace} da ricreare</Tag>}
            {!!summary.unchanged?.length && <Tag>{summary.unchanged.length} già uguali sul target</Tag>}
          </Space>
          {!!summary.warnings?.length && (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message="Da leggere prima di approvare"
              description={
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {summary.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              }
            />
          )}
          <Table
            size="small"
            rowKey="address"
            pagination={false}
            dataSource={[
              ...summary.changes,
              ...(summary.unchanged ?? []).map((address) => ({ address, actions: ['no-op'] })),
            ]}
            columns={[
              { title: 'Risorsa', dataIndex: 'address', render: (a: string) => <Typography.Text code>{a}</Typography.Text> },
              {
                title: 'Modifica',
                dataIndex: 'actions',
                width: 140,
                render: (a: string[]) => describeActions(a).map((x) => <Tag key={x.label} color={x.color}>{x.label}</Tag>),
              },
              ...(j.appliedResources
                ? [
                    {
                      title: 'Applicata',
                      width: 100,
                      render: (_: unknown, r: { address: string }) =>
                        j.appliedResources?.includes(r.address) ? <Tag color="green">sì</Tag> : <Tag>no</Tag>,
                    },
                  ]
                : []),
            ]}
          />
        </Card>
      )}

      <Card size={compact ? 'small' : 'default'}>
        <Tabs
          defaultActiveKey="log"
          items={[
            { key: 'log', label: 'Log', children: pre(j.log) },
            ...(j.planOutput ? [{ key: 'plan', label: 'Output plan', children: pre(j.planOutput) }] : []),
            {
              key: 'items',
              label: `Oggetti (${j.items.length})`,
              children: (
                <Table<PortItem>
                  size="small"
                  rowKey={(i) => `${i.type}:${i.id}`}
                  dataSource={j.items}
                  pagination={false}
                  columns={[
                    { title: 'Oggetto', dataIndex: 'name', ...sortBy<PortItem>((i) => i.name) },
                    { title: 'Tipo', render: (_, i) => typeLabel(i), ...sortBy<PortItem>((i) => typeLabel(i), 2), ...filterBy<PortItem>(j.items, (i) => typeLabel(i)) },
                    { title: "Stato target (all'analisi)", dataIndex: 'targetStatus', render: (s) => <TargetStatusTag status={s} /> },
                    {
                      title: 'Azione',
                      dataIndex: 'action',
                      render: (a: PortItem['action']) => <Tag color={a === 'port' ? 'red' : undefined}>{ACTION_LABEL[a]}</Tag>,
                    },
                  ]}
                />
              ),
            },
          ]}
        />
      </Card>
    </Space>
  );
}
