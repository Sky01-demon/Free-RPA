/**
 * 对话框宿主：把 ui-dialogs 里的请求画出来（输入框 / 选择框 / 自定义表单）。
 *
 * 只负责渲染与收集用户输入，弹窗状态与结果归属都在 ui-dialogs（单一所有权）。
 * 同时挂在编辑器与机器人运行器里，所以导出的 exe 里这些组件同样能用。
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Modal, Input, InputNumber, Select, Checkbox, Button } from 'antd';
import {
  useActiveDialog,
  settleDialog,
  setDialogHostMounted,
  initialFieldValues,
  coerceFieldValues,
  useToasts,
  type DialogField,
} from '../../engines/ui-dialogs';

const TOAST_COLORS: Record<string, string> = {
  info: '#1677ff', success: '#52c41a', warning: '#faad14', error: '#ff4d4f',
};

const { TextArea } = Input;

const DialogHost: React.FC = () => {
  const request = useActiveDialog();
  const toasts = useToasts();

  useEffect(() => {
    setDialogHostMounted(true);
    return () => setDialogHostMounted(false);
  }, []);

  // 每次换请求都重置草稿：上一个弹窗的值绝不能漏到下一个
  const requestId = request?.id ?? '';
  const [single, setSingle] = useState<any>('');
  const [multi, setMulti] = useState<string[]>([]);
  const [formValues, setFormValues] = useState<Record<string, any>>({});
  const [error, setError] = useState('');

  useEffect(() => {
    if (!request) return;
    setError('');
    setSingle(request.kind === 'select' ? (request.multiple ? [] : undefined) : (request.defaultValue ?? ''));
    setMulti([]);
    setFormValues(request.kind === 'form' ? initialFieldValues(request.fields || []) : {});
  }, [requestId]);

  const cancel = () => request && settleDialog(request.id, { ok: false, value: '', values: null });

  const confirm = () => {
    if (!request) return;
    if (request.kind === 'input') {
      const value = request.inputType === 'text' || !request.inputType ? single : single;
      if (request.required && (value === undefined || value === null || String(value).trim() === '')) {
        setError('这一项是必填的');
        return;
      }
      settleDialog(request.id, { ok: true, value: value === undefined || value === null ? '' : String(value), values: null });
      return;
    }
    if (request.kind === 'select') {
      const value = request.multiple ? multi : single;
      if (request.multiple && (!value || value.length === 0)) {
        setError('至少选一项');
        return;
      }
      if (!request.multiple && (value === undefined || value === null || value === '')) {
        setError('请选择一项');
        return;
      }
      settleDialog(request.id, { ok: true, value, values: null });
      return;
    }
    // form：必填校验通过后才交回
    const fields = request.fields || [];
    const missing = fields.filter((f) => f.required && (
      f.type === 'checkbox' ? formValues[f.label] !== true : String(formValues[f.label] ?? '').trim() === ''
    ));
    if (missing.length) {
      setError(`必填项未填写：${missing.map((f) => f.label).join('、')}`);
      return;
    }
    settleDialog(request.id, { ok: true, value: undefined, values: coerceFieldValues(fields, formValues) });
  };

  const fieldControl = (field: DialogField) => {
    const value = formValues[field.label];
    const set = (v: any) => setFormValues((prev) => ({ ...prev, [field.label]: v }));
    switch (field.type) {
      case 'password':
        return <Input.Password size="small" value={value ?? ''} onChange={(e) => set(e.target.value)} />;
      case 'textarea':
        return <TextArea rows={3} value={value ?? ''} onChange={(e) => set(e.target.value)} />;
      case 'number':
        return <InputNumber size="small" style={{ width: '100%' }} value={value ?? null} onChange={(v) => set(v)} />;
      case 'select':
        return <Select size="small" style={{ width: '100%' }} value={value ?? undefined} options={field.options.map((o) => ({ label: o, value: o }))} onChange={(v) => set(v)} />;
      case 'checkbox':
        return <Checkbox checked={value === true} onChange={(e) => set(e.target.checked)}>是</Checkbox>;
      default:
        return <Input size="small" value={value ?? ''} onChange={(e) => set(e.target.value)} />;
    }
  };

  const footer = useMemo(() => (
    <>
      <Button size="small" onClick={cancel}>取消</Button>
      <Button size="small" type="primary" onClick={confirm}>确定</Button>
    </>
  ), [requestId, single, multi, formValues, error]);

  // 消息提示：不阻塞流程，几秒后自己消失
  const toastStack = toasts.length > 0 ? (
    <div style={{ position: 'fixed', right: 16, bottom: 16, zIndex: 3000, display: 'flex', flexDirection: 'column', gap: 8, pointerEvents: 'none' }}>
      {toasts.map((t) => (
        <div key={t.id} style={{
          background: 'var(--bg-elevated)', borderLeft: `3px solid ${TOAST_COLORS[t.type] || '#1677ff'}`, borderRadius: 4,
          padding: '8px 12px', color: 'var(--text-1)', maxWidth: 380, fontSize: 13, whiteSpace: 'pre-wrap',
          boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
        }}>{t.message}</div>
      ))}
    </div>
  ) : null;

  if (!request) return toastStack;

  return (
    <>
    {toastStack}
    <Modal
      open
      title={request.title}
      width={request.width || 460}
      onCancel={cancel}
      onOk={confirm}
      footer={footer}
      maskClosable={false}
      keyboard={false}
      destroyOnClose
      zIndex={2000}
    >
      {request.message ? <div className="mb-2 text-xs" style={{ color: 'var(--text-3)', whiteSpace: 'pre-wrap' }}>{request.message}</div> : null}

      {request.kind === 'input' && (
        request.inputType === 'textarea'
          ? <TextArea rows={4} value={single} onChange={(e) => setSingle(e.target.value)} autoFocus />
          : request.inputType === 'password'
            ? <Input.Password value={single} onChange={(e) => setSingle(e.target.value)} onPressEnter={confirm} autoFocus />
            : <Input value={single} onChange={(e) => setSingle(e.target.value)} onPressEnter={confirm} autoFocus />
      )}

      {request.kind === 'select' && (
        request.multiple
          ? <Select mode="multiple" style={{ width: '100%' }} value={multi} onChange={(v) => setMulti(v)}
              options={(request.options || []).map((o) => ({ label: o, value: o }))} placeholder="可多选" autoFocus />
          : <Select style={{ width: '100%' }} value={single} onChange={(v) => setSingle(v)}
              options={(request.options || []).map((o) => ({ label: o, value: o }))} placeholder="请选择" autoFocus />
      )}

      {request.kind === 'form' && (
        <div className="flex flex-col gap-2">
          {(request.fields || []).map((field) => (
            <div key={field.label}>
              <div className="text-xs mb-1" style={{ color: 'var(--text-3)' }}>
                {field.label}{field.required ? <span style={{ color: '#ff4d4f' }}> *</span> : null}
              </div>
              {fieldControl(field)}
            </div>
          ))}
        </div>
      )}

      {error ? <div className="mt-2 text-xs" style={{ color: '#ff4d4f' }}>{error}</div> : null}
    </Modal>
    </>
  );
};

export default DialogHost;
