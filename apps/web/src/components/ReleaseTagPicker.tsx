import { PlusOutlined, TagOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Input, Popover, Select, Space, Tooltip, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { api, type ReleaseTag } from '../api/client';

interface Props {
  targetEnvId?: string;
  value?: string;
  onChange: (tagId: string | undefined) => void;
  /** Promozione da un altro ambiente: nome proposto e tag di origine */
  suggestedName?: string;
  promotedFromTagId?: string;
}

/**
 * Rilascio (tag) dell'esecuzione: un tag aperto dell'ambiente target, oppure uno nuovo (nome proposto
 * incrementando l'ultimo). Facoltativo: senza tag l'esecuzione non appartiene a nessun rilascio.
 */
export default function ReleaseTagPicker({ targetEnvId, value, onChange, suggestedName, promotedFromTagId }: Props) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  /** Testo scritto nel campo: se non è un tag esistente si propone di crearlo */
  const [typed, setTyped] = useState('');

  const tags = useQuery({
    queryKey: ['releases', targetEnvId],
    queryFn: () => api<ReleaseTag[]>(`/api/releases?targetEnvId=${targetEnvId}`),
    enabled: !!targetEnvId,
  });
  const open = (tags.data ?? []).filter((t) => !t.closedAt);
  /** Nome proposto per un nuovo tag (incremento dell'ultimo, o quello della promozione) */
  const next = useQuery({
    queryKey: ['release-next-name', targetEnvId],
    queryFn: () => api<{ name: string }>(`/api/releases/next-name?targetEnvId=${targetEnvId}`),
    enabled: !!targetEnvId,
  });
  const proposed = typed.trim() || suggestedName || next.data?.name || '';
  const exists = (tags.data ?? []).some((t) => t.name.toLowerCase() === proposed.toLowerCase());
  const CREATE = '__create__';

  /** Crea il tag con il nome dato e lo seleziona */
  const createNamed = async (tagName: string, desc?: string) => {
    setSaving(true);
    try {
      const tag = await api<ReleaseTag>('/api/releases', {
        method: 'POST',
        body: { name: tagName, targetEnvId, description: desc || undefined, promotedFromTagId },
      });
      await qc.invalidateQueries({ queryKey: ['releases'] });
      await qc.invalidateQueries({ queryKey: ['release-next-name'] });
      onChange(tag.id);
      setTyped('');
      setCreating(false);
      message.success(`Rilascio "${tag.name}" creato`);
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  // Il tag scelto deve essere ancora aperto e dell'ambiente target
  useEffect(() => {
    if (value && tags.data && !open.some((t) => t.id === value)) onChange(undefined);
  }, [value, tags.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const startCreate = async () => {
    setDescription('');
    if (suggestedName) setName(suggestedName);
    else {
      const next = await api<{ name: string }>(`/api/releases/next-name?targetEnvId=${targetEnvId}`).catch(() => ({ name: '' }));
      setName(next.name);
    }
    setCreating(true);
  };

  const create = () => createNamed(name, description);

  return (
    <Space size={4}>
      <Tooltip title="Rilascio (tag) dell'esecuzione: dopo la scrittura la versione di ogni oggetto portato viene salvata nel tag">
        <Select
          allowClear
          showSearch
          style={{ width: 240 }}
          placeholder={
            <span>
              <TagOutlined /> Rilascio (scrivi o scegli)
            </span>
          }
          disabled={!targetEnvId}
          loading={tags.isLoading || saving}
          value={value}
          searchValue={typed}
          onSearch={setTyped}
          filterOption={(input, opt) => opt?.value === CREATE || String(opt?.label ?? '').toLowerCase().includes(input.toLowerCase())}
          onChange={(v) => {
            if (v === CREATE) void createNamed(proposed);
            else onChange(v);
          }}
          notFoundContent={null}
          options={[
            ...open.map((t) => ({ value: t.id, label: t.name })),
            ...(proposed && !exists ? [{ value: CREATE, label: `+ Crea il rilascio "${proposed}"` }] : []),
          ]}
        />
      </Tooltip>
      <Popover
        open={creating}
        onOpenChange={(v) => !v && setCreating(false)}
        trigger="click"
        title="Nuovo rilascio"
        content={
          <Space direction="vertical" style={{ width: 300 }}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome, es. R2026.12.1" onPressEnter={create} />
            <Input.TextArea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Descrizione (facoltativa)"
              autoSize={{ minRows: 2, maxRows: 4 }}
            />
            {promotedFromTagId && <Typography.Text type="secondary">Promosso da un rilascio di un altro ambiente</Typography.Text>}
            <Button type="primary" block loading={saving} disabled={!name.trim()} onClick={create}>
              Crea
            </Button>
          </Space>
        }
      >
        <Tooltip title="Nuovo rilascio su questo ambiente">
          <Button icon={<PlusOutlined />} disabled={!targetEnvId} onClick={startCreate} />
        </Tooltip>
      </Popover>
    </Space>
  );
}
