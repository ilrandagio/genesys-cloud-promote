import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Form, Input, Modal, Popconfirm, Select, Space, Switch, Table, Tag } from 'antd';
import { useState } from 'react';
import { api, appUrl, type Environment } from '../api/client';
import BotMappingsModal from '../components/BotMappingsModal';
import { sortBy } from '../components/StatusTag';

/** Il nome non si inserisce: lo restituisce il backend leggendolo dall'org Genesys */
type FormValues = Omit<Environment, 'id' | 'name'> & { clientSecret?: string; loginClientSecret?: string };

export default function EnvironmentsPage() {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Environment | 'new' | null>(null);
  const [form] = Form.useForm<FormValues>();
  const [botsOf, setBotsOf] = useState<Environment | null>(null);

  const envs = useQuery({ queryKey: ['environments'], queryFn: () => api<Environment[]>('/api/environments') });
  const regions = useQuery({ queryKey: ['regions'], queryFn: () => api<string[]>('/api/regions') });

  const save = useMutation({
    mutationFn: (v: FormValues) =>
      editing === 'new'
        ? api('/api/environments', { method: 'POST', body: v })
        : api(`/api/environments/${(editing as Environment).id}`, { method: 'PUT', body: v }),
    onSuccess: (env) => {
      setEditing(null);
      qc.invalidateQueries({ queryKey: ['environments'] });
      message.success(`Ambiente "${(env as Environment).name}" salvato`);
    },
    onError: (e) => message.error(e.message),
  });

  const test = async (env: Environment) => {
    try {
      const r = await api<{ organization: string }>(`/api/environments/${env.id}/test`, { method: 'POST' });
      message.success(`Connessione OK: org "${r.organization}"`);
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  const remove = async (env: Environment) => {
    try {
      await api(`/api/environments/${env.id}`, { method: 'DELETE' });
      qc.invalidateQueries({ queryKey: ['environments'] });
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  const open = (env: Environment | 'new') => {
    setEditing(env);
    form.resetFields();
    if (env !== 'new') form.setFieldsValue(env);
    else form.setFieldsValue({ allowAsTarget: true, requireApproval: false, personalApply: true, drAutoApply: false });
  };

  return (
    <Card
      title="Ambienti Genesys Cloud"
      extra={
        <Button type="primary" icon={<PlusOutlined />} onClick={() => open('new')}>
          Nuovo ambiente
        </Button>
      }
    >
      <Table
        rowKey="id"
        loading={envs.isLoading}
        dataSource={envs.data}
        pagination={false}
        columns={[
          { title: 'Nome', dataIndex: 'name', ...sortBy<Environment>((e) => e.name) },
          { title: 'Regione', dataIndex: 'region' },
          { title: 'OAuth client ID', dataIndex: 'clientId', render: (v: string) => <code>{v}</code> },
          {
            title: 'Uso',
            dataIndex: 'allowAsTarget',
            render: (v: boolean, env) => (
              <Space size={4}>
                {v ? <Tag color="green">sorgente e target</Tag> : <Tag>solo sorgente</Tag>}
                {env.requireApproval && <Tag color="purple">protetto: approvazione richiesta</Tag>}
                {env.loginClientId && <Tag color="blue">login</Tag>}
                {env.allowAsTarget && env.personalApply && <Tag color="gold">esegue con login personale</Tag>}
                {env.allowAsTarget && env.drAutoApply && <Tag color="volcano">DR automatico</Tag>}
              </Space>
            ),
          },
          {
            title: '',
            render: (_, env) => (
              <Space>
                <Button size="small" onClick={() => test(env)}>
                  Prova connessione
                </Button>
                <Button size="small" onClick={() => open(env)}>
                  Modifica
                </Button>
                {env.allowAsTarget && (
                  <Button size="small" onClick={() => setBotsOf(env)}>
                    Bot Connector{env.botMappings?.length ? ` (${env.botMappings.length})` : ''}
                  </Button>
                )}
                <Popconfirm title="Eliminare l'ambiente?" onConfirm={() => remove(env)}>
                  <Button size="small" danger>
                    Elimina
                  </Button>
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />

      <BotMappingsModal env={botsOf} onClose={() => setBotsOf(null)} />

      <Modal
        open={editing !== null}
        title={editing === 'new' || editing === null ? 'Nuovo ambiente' : `Modifica ambiente "${editing.name}"`}
        okText="Verifica e salva"
        onCancel={() => setEditing(null)}
        onOk={() => form.submit()}
        confirmLoading={save.isPending}
        destroyOnHidden
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="Il nome dell'ambiente è lo short name dell'org Genesys Cloud"
          description="Al salvataggio le credenziali vengono verificate e lo short name (unico) viene letto dall'organizzazione."
        />
        <Form form={form} layout="vertical" onFinish={(v) => save.mutate(v)}>
          <Form.Item name="region" label="Regione" rules={[{ required: true }]}>
            <Select options={(regions.data ?? []).map((r) => ({ value: r, label: r }))} showSearch />
          </Form.Item>
          <Form.Item name="clientId" label="OAuth client ID (Client Credentials)" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item
            name="clientSecret"
            label="Client secret"
            rules={[{ required: editing === 'new' }]}
            extra={editing !== 'new' ? 'Lascia vuoto per non modificarlo' : 'Viene salvato cifrato e non è più visualizzabile'}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item
            name="loginClientId"
            label="Login delle persone in questa org: OAuth client ID (Code Authorization)"
            extra={`Facoltativo: di norma per entrare in questa org basta il client di login principale (vale in tutte le regioni e con le Authorized Organizations). Serve solo se l'org richiede un proprio client. Redirect URI: ${window.location.origin}${appUrl('/api/auth/callback')}`}
          >
            <Input allowClear />
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.loginClientId !== b.loginClientId}>
            {() =>
              form.getFieldValue('loginClientId') ? (
                <Form.Item
                  name="loginClientSecret"
                  label="Secret del client di login"
                  extra={editing !== 'new' && (editing as Environment | null)?.loginClientId ? 'Lascia vuoto per non modificarlo' : 'Viene salvato cifrato'}
                >
                  <Input.Password autoComplete="new-password" />
                </Form.Item>
              ) : null
            }
          </Form.Item>
          <Form.Item name="allowAsTarget" label="Utilizzabile come target" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item
            name="personalApply"
            label="Esecuzione con login personale"
            valuePropName="checked"
            extra="Esecuzioni e ripristini verso questo ambiente scrivono con l'utenza di chi esegue (login sul target al momento di eseguire). Il client qui sopra può avere solo permessi di lettura (ruolo cx-as-code-readonly)."
          >
            <Switch />
          </Form.Item>
          <Form.Item
            name="drAutoApply"
            label="Ambiente DR: esecuzione automatica"
            valuePropName="checked"
            extra="Ammette il Disaster Recovery avviato da chiamata HTTPS (POST /api/dr/run con un profilo DR): simulazione ed esecuzione partono senza approvazione, scrivendo con il token di chi chiama. Da abilitare solo sugli ambienti di Disaster Recovery."
          >
            <Switch />
          </Form.Item>
          <Form.Item
            name="requireApproval"
            label="Richiede approvazione (4 occhi)"
            valuePropName="checked"
            extra="I plan verso questo ambiente devono essere approvati da una persona diversa da chi li ha creati prima di poter essere eseguiti. Consigliato per gli ambienti di produzione."
          >
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
