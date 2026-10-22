import { useState } from 'react'
import type { CustomerLocale } from '../../src/i18n/customer'
import type { ManualMethodField, ManualMethodPresentation, ManualValidation } from '../../src/withdrawals/method-presentation'

const locales = ['ar', 'en', 'fr'] as const
const blank = () => ({ ar: '', en: '', fr: '' })
const nextField = (order: number): ManualMethodField => ({
  key: '', order, required: true, type: 'text', validation: 'plain_text',
  label: blank(), help: blank(),
})

export function changeManualFieldType(field: ManualMethodField, type: ManualMethodField['type']): ManualMethodField {
  const { options: _previousOptions, ...base } = field
  const validation = type === 'number' ? 'numeric' : type === 'phone' ? 'phone' : 'plain_text'
  return type === 'select'
    ? { ...base, type, validation, options: [{ value: 'one', label: blank() }, { value: 'two', label: blank() }] }
    : { ...base, type, validation }
}

export function ManualMethodBuilder({ value, onChange }: {
  value: ManualMethodPresentation
  onChange: (value: ManualMethodPresentation) => void
}) {
  const [previewLocale, setPreviewLocale] = useState<CustomerLocale>('en')
  const orderedFields = value.fields.map((field, index) => ({ field, index }))
    .sort((a, b) => a.field.order - b.field.order)
  const setMethodCopy = (part: 'name' | 'instructions', locale: CustomerLocale, text: string) =>
    onChange({ ...value, [part]: { ...value[part], [locale]: text } })
  const updateField = (index: number, edit: (field: ManualMethodField) => ManualMethodField) =>
    onChange({ ...value, fields: value.fields.map((field, current) => current === index ? edit(field) : field) })
  const move = (position: number, direction: -1 | 1) => {
    const next = position + direction
    if (next < 0 || next >= orderedFields.length) return
    const fields = orderedFields.map(item => item.field)
    ;[fields[position], fields[next]] = [fields[next], fields[position]]
    onChange({ ...value, fields: fields.map((field, position) => ({ ...field, order: (position + 1) * 10 })) })
  }
  return <>
    <section><h3>Customer copy</h3>{locales.map(locale => <fieldset key={locale}>
      <legend>{locale.toUpperCase()}</legend>
      <label>Method name<input maxLength={80} value={value.name[locale]} onChange={event => setMethodCopy('name', locale, event.target.value)} /></label>
      <label>Customer instructions<textarea maxLength={500} value={value.instructions[locale]} onChange={event => setMethodCopy('instructions', locale, event.target.value)} /></label>
    </fieldset>)}</section>
    <section><h3>Customer destination fields</h3><p>Up to eight fields. These collect destination information only; they do not change payout accounting.</p>
      {orderedFields.map(({ field, index }, position) => <fieldset key={index}>
        <legend>Field {position + 1}</legend>
        <div className="detail-actions"><button type="button" disabled={position === 0} onClick={() => move(position, -1)}>Move up</button>
          <button type="button" disabled={position === value.fields.length - 1} onClick={() => move(position, 1)}>Move down</button>
          <button type="button" onClick={() => onChange({ ...value, fields: value.fields.filter((_, position) => position !== index).map((item, position) => ({ ...item, order: (position + 1) * 10 })) })}>Remove</button></div>
        <label>Stable field key<input maxLength={32} value={field.key} onChange={event => updateField(index, item => ({ ...item, key: event.target.value }))} /></label>
        <label>Field type<select value={field.type} onChange={event => updateField(index, item =>
          changeManualFieldType(item, event.target.value as ManualMethodField['type'])
        )}><option value="text">Text</option><option value="number">Number</option><option value="phone">Phone</option><option value="select">Select</option></select></label>
        <label>Validation<select value={field.validation} disabled={field.type !== 'text'} onChange={event => updateField(index, item => ({ ...item, validation: event.target.value as ManualValidation }))}>
          <option value="plain_text">Plain text</option><option value="numeric">Numeric</option><option value="phone">Phone</option><option value="account_identifier">Account identifier</option>
        </select></label>
        <label><input type="checkbox" checked={field.required} onChange={event => updateField(index, item => ({ ...item, required: event.target.checked }))} />Required</label>
        {locales.map(locale => <div key={locale}>
          <label>{locale.toUpperCase()} label<input maxLength={80} value={field.label[locale]} onChange={event => updateField(index, item => ({ ...item, label: { ...item.label, [locale]: event.target.value } }))} /></label>
          <label>{locale.toUpperCase()} placeholder/help<input maxLength={256} value={field.help[locale]} onChange={event => updateField(index, item => ({ ...item, help: { ...item.help, [locale]: event.target.value } }))} /></label>
        </div>)}
        {field.type === 'select' && <section><h4>Selectable options</h4>{(field.options ?? []).map((option, optionIndex) => <fieldset key={optionIndex}>
          <legend>Option {optionIndex + 1}</legend><label>Value<input maxLength={32} value={option.value} onChange={event => updateField(index, item => ({ ...item, options: item.options?.map((entry, position) => position === optionIndex ? { ...entry, value: event.target.value } : entry) }))} /></label>
          {locales.map(locale => <label key={locale}>{locale.toUpperCase()} label<input maxLength={80} value={option.label[locale]} onChange={event => updateField(index, item => ({ ...item, options: item.options?.map((entry, position) => position === optionIndex ? { ...entry, label: { ...entry.label, [locale]: event.target.value } } : entry) }))} /></label>)}
          <button type="button" disabled={(field.options?.length ?? 0) <= 2} onClick={() => updateField(index, item => ({ ...item, options: item.options?.filter((_, position) => position !== optionIndex) }))}>Remove option</button>
        </fieldset>)}<button type="button" disabled={(field.options?.length ?? 0) >= 20} onClick={() => updateField(index, item => ({ ...item, options: [...(item.options ?? []), { value: '', label: blank() }] }))}>Add option</button></section>}
      </fieldset>)}
      <button type="button" disabled={value.fields.length >= 8} onClick={() => onChange({ ...value, fields: [
        ...orderedFields.map((item, position) => ({ ...item.field, order: (position + 1) * 10 })),
        nextField((value.fields.length + 1) * 10),
      ] })}>Add field</button>
    </section>
    <section className="status-panel"><h3>Customer preview</h3><label>Preview language<select value={previewLocale} onChange={event => setPreviewLocale(event.target.value as CustomerLocale)}>
      <option value="ar">Arabic</option><option value="en">English</option><option value="fr">French</option></select></label>
      <div lang={previewLocale} dir={previewLocale === 'ar' ? 'rtl' : 'ltr'}>
        <h4>{value.name[previewLocale]}</h4><p>{value.instructions[previewLocale]}</p>
        {[...value.fields].sort((a, b) => a.order - b.order).map((field, index) => <label key={index}>{field.label[previewLocale]}{field.required ? ' *' : ''}
          {field.type === 'select' ? <select disabled><option>{field.help[previewLocale]}</option>{field.options?.map(option => <option key={option.value}>{option.label[previewLocale]}</option>)}</select>
            : <input type={field.type === 'phone' ? 'tel' : field.type} placeholder={field.help[previewLocale]} disabled />}</label>)}
      </div>
    </section>
  </>
}
