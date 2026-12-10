import { DeleteOutlined, SaveOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Collapse, Input, Modal, Popconfirm, Space, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { api, appUrl, type DrProfile, type Environment, type ObjectType } from '../api/client';
import type { TypeSelection } from './TypeObjectSelection';

/** Scelta del tab Disaster Recovery nel formato del profilo (tipi interi o oggetti scelti) */
export function toProfileSelection(sel: TypeSelection): DrProfile['selection'] {
  return Object.entries(sel)
    .filter(([, c]) => c && (c.mode === 'all' || c.picked.length))
    .map(([type, c]) => ({
      type: type as ObjectType,
      all: c!.mode === 'all',
      objects: c!.mode === 'pick' ? c!.picked.map((o) => ({ id: o.id, name: o.name, subtype: o.subtype })) : undefined,
    }));
}

/** Profilo → scelta del tab (per rivederlo o modificarlo) */
export function fromProfileSelection(p: DrProfile): TypeSelection {
  const out: TypeSelection = {};
  for (const s of p.selection) {
    out[s.type] = { mode: s.all ? 'all' : 'pick', picked: (s.objects ?? []).map((o) => ({ ...o, type: s.type })) };
  }
  return out;
}

const runUrl = () => new URL(appUrl('/api/dr/run'), window.location.origin).toString();

function example(p: DrProfile) {
  return [
    `curl -X POST ${runUrl()} \\`,
    `  -H 'Content-Type: application/json' \\`,
    `  -d '{"profile":"${p.name}","sourceToken":"<token org sorgente>","targetToken":"<token org DR>"}'`,
    ``,
    `# Stato (runId dalla risposta), con uno dei due token:`,
    `curl ${runUrl().replace(/run$/, 'runs')}/<runId> -H 'Authorization: Bearer <token>'`,
  ].join('\n');
}

/**
 * Profili DR: la scelta del tab salvata con un nome, avviabile da chiamata HTTPS con i token delle due org
 * (esecuzione automatica solo verso ambienti con "Ambiente DR: esecuzione automatica").
 */
export default function DrProfiles(props: {
  sourceId?: string;
  targetId?: string;
  selection: TypeSelection;
  generic: string[];
  includeDivisions: boolean;
  environments: Environment[];
  onLoad: (p: DrProfile) => void;
}) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [saveOpen, setSaveOpen] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const profiles = useQuery({ queryKey: ['drProfiles'], queryFn: () => api<DrProfile[]>('/api/dr/profiles') });
  const envName = (id: string) => props.environments.find((e) => e.id === id)?.name ?? id;
  const target = props.environments.find((e) => e.id === props.targetId);
  const selection = toProfileSelection(props.selection);
  const canSave = !!props.sourceId && !!props.targetId && (selection.length > 0 || props.generic.length > 0);

  const save = async () => {
    setSaving(true);
    try {
      await api('/api/dr/profiles', {
        method: 'POST',
        body: {
          name: name.trim(),
          sourceEnvId: props.sourceId,
          targetEnvId: props.targetId,
          selection,
          terraformTypes: props.generic,
          includeDivisions: props.includeDivisions,
        },
      });
      message.success(`Profilo DR "${name.trim()}" salvato`);
      setSaveOpen(false);
      void qc.invalidateQueries({ queryKey: ['drProfiles'] });
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Collapse
        style={{ marginTop: 16 }}
        items={[
          {
            key: 'profiles',
            label: `Profili DR (avvio da chiamata HTTPS) · ${profiles.data?.length ?? 0}`,
            extra: (
              <Button
                size="small"
                icon={<SaveOutlined />}
                disabled={!canSave}
                onClick={(e) => {
                  e.stopPropagation();
                  setSaveOpen(true);
                }}
              >
                Salva come profilo DR
              </Button>
            ),
            children: (
              <>
                <Typography.Paragraph type="secondary">
                  Un profilo salva la scelta di questo tab. Chi ha fatto login su entrambe le org avvia il DR con una
                  chiamata HTTPS passando il nome del profilo e i due token: analisi, scelte automatiche (dipendenze
                  presenti sul target usate, mancanti portate), simulazione ed esecuzione senza approvazione. Funziona
                  solo verso ambienti con "Ambiente DR: esecuzione automatica" (in Ambienti). Le impostazioni del
                  target di Queue e Campaign vengono riproposte da quelle già presenti: se mancano il DR si ferma.
                </Typography.Paragraph>
                <Table
                  size="small"
                  rowKey="id"
                  loading={profiles.isLoading}
                  dataSource={profiles.data ?? []}
                  pagination={false}
                  expandable={{
                    expandedRowRender: (p) => (
                      <Typography.Paragraph copyable={{ text: example(p) }} style={{ marginBottom: 0 }}>
                        <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{example(p)}</pre>
                      </Typography.Paragraph>
                    ),
                  }}
                  columns={[
                    { title: 'Nome', dataIndex: 'name' },
                    {
                      title: 'Ambienti',
                      render: (_, p) => {
                        const t = props.environments.find((e) => e.id === p.targetEnvId);
                        return (
                          <Space size={4}>
                            {envName(p.sourceEnvId)} → {envName(p.targetEnvId)}
                            {t && !t.drAutoApply && <Tag color="warning">target non abilitato al DR automatico</Tag>}
                          </Space>
                        );
                      },
                    },
                    {
                      title: 'Contenuto',
                      render: (_, p) =>
                        `${p.selection.length} tipi${p.terraformTypes.length ? `, ${p.terraformTypes.length} tipi Terraform generici` : ''}`,
                    },
                    { title: 'Salvato da', dataIndex: 'createdBy' },
                    {
                      title: '',
                      width: 170,
                      render: (_, p) => (
                        <Space>
                          <Button size="small" onClick={() => props.onLoad(p)}>
                            Apri
                          </Button>
                          <Popconfirm
                            title={`Eliminare il profilo "${p.name}"?`}
                            onConfirm={async () => {
                              await api(`/api/dr/profiles/${p.id}`, { method: 'DELETE' });
                              void qc.invalidateQueries({ queryKey: ['drProfiles'] });
                            }}
                          >
                            <Button size="small" danger icon={<DeleteOutlined />} />
                          </Popconfirm>
                        </Space>
                      ),
                    },
                  ]}
                />
              </>
            ),
          },
        ]}
      />
      <Modal
        title="Salva come profilo DR"
        open={saveOpen}
        okText="Salva"
        confirmLoading={saving}
        okButtonProps={{ disabled: !name.trim() }}
        onOk={save}
        onCancel={() => setSaveOpen(false)}
      >
        <Typography.Paragraph>
          {envName(props.sourceId ?? '')} → {envName(props.targetId ?? '')}: {selection.length} tipi
          {props.generic.length ? `, ${props.generic.length} tipi Terraform generici` : ''}. Con un nome già usato il
          profilo viene aggiornato.
        </Typography.Paragraph>
        {target && !target.drAutoApply && (
          <Typography.Paragraph type="warning">
            {target.name} non ha "Ambiente DR: esecuzione automatica": il profilo si salva, ma la chiamata viene rifiutata
            finché non lo si abilita in Ambienti.
          </Typography.Paragraph>
        )}
        <Input placeholder="Nome del profilo (es. dr-prod)" value={name} onChange={(e) => setName(e.target.value)} onPressEnter={save} />
      </Modal>
    </>
  );
}
