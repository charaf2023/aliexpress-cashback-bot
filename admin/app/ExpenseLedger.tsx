import { useEffect, useMemo, useState } from 'react'
import { adminGet, adminSensitivePost, AdminApiError, type PageResult } from './api'
import { formatAdminAmount, formatAdminDate, formatAdminUsd } from './presentation'

export interface ExpenseCategory {
  id:number;code:string;displayName:string;enabled:boolean;createdAt:string;updatedAt:string
}

export interface ExpenseRow {
  id:number;expenseName:string;categoryId:number;categoryCode:string;categoryName:string
  amount:string;currency:string;reportingAmountUsd:string;exchangeRateToUsd:string|null
  conversionDate:string|null;conversionSourceNote:string|null;incurredAt:string
  servicePeriodStart:string|null;servicePeriodEnd:string|null;expenseType:string;recurrenceType:string
  vendor:string|null;campaignName:string|null;marketingChannel:string|null
  relatedWithdrawalId:number|null;relatedAllocationId:number|null;notes:string|null
  status:string;createdAt:string;createdBy:string;creationReason:string;requestId:string
  voidedAt:string|null;voidedBy:string|null;voidReason:string|null;supersedesExpenseId:number|null
}

const today=()=>new Date().toISOString().slice(0,10)
const key=(kind:string)=>`${kind}-${crypto.randomUUID()}`

function emptyForm(){return{
  expenseName:'',categoryId:'',amount:'',currency:'USD',reportingAmountUsd:'',exchangeRateToUsd:'',
  conversionDate:'',conversionSourceNote:'',incurredAt:today(),servicePeriodStart:'',servicePeriodEnd:'',
  expenseType:'variable',recurrenceType:'none',vendor:'',campaignName:'',marketingChannel:'',
  relatedWithdrawalId:'',relatedAllocationId:'',notes:'',reason:'',confirm:false,
}}

type ExpenseFormState=ReturnType<typeof emptyForm>

function formFromExpense(row:ExpenseRow):ExpenseFormState{return{
  expenseName:row.expenseName,categoryId:String(row.categoryId),amount:row.amount,currency:row.currency,
  reportingAmountUsd:row.reportingAmountUsd,exchangeRateToUsd:row.exchangeRateToUsd??'',conversionDate:row.conversionDate??'',
  conversionSourceNote:row.conversionSourceNote??'',incurredAt:row.incurredAt.slice(0,10),servicePeriodStart:row.servicePeriodStart??'',
  servicePeriodEnd:row.servicePeriodEnd??'',expenseType:row.expenseType,recurrenceType:row.recurrenceType,vendor:row.vendor??'',
  campaignName:row.campaignName??'',marketingChannel:row.marketingChannel??'',relatedWithdrawalId:row.relatedWithdrawalId?String(row.relatedWithdrawalId):'',
  relatedAllocationId:row.relatedAllocationId?String(row.relatedAllocationId):'',notes:row.notes??'',reason:'',confirm:false,
}}

function requestBody(form:ExpenseFormState){
  const id=(value:string)=>value?Number(value):null
  return {
    expenseName:form.expenseName,categoryId:Number(form.categoryId),amount:form.amount,currency:form.currency,
    reportingAmountUsd:form.currency==='USD'?form.amount:form.reportingAmountUsd,
    exchangeRateToUsd:form.currency==='USD'?null:form.exchangeRateToUsd,
    conversionDate:form.currency==='USD'?null:form.conversionDate,
    conversionSourceNote:form.currency==='USD'?null:form.conversionSourceNote,
    incurredAt:form.incurredAt,servicePeriodStart:form.servicePeriodStart||null,servicePeriodEnd:form.servicePeriodEnd||null,
    expenseType:form.expenseType,recurrenceType:form.recurrenceType,vendor:form.vendor||null,campaignName:form.campaignName||null,
    marketingChannel:form.marketingChannel||null,relatedWithdrawalId:id(form.relatedWithdrawalId),relatedAllocationId:id(form.relatedAllocationId),
    notes:form.notes||null,reason:form.reason,idempotencyKey:key('expense'),confirm:form.confirm,
  }
}

export function ExpenseForm({categories,existing,onClose,onSaved}:{categories:ExpenseCategory[];existing?:ExpenseRow;onClose:()=>void;onSaved:(message:string)=>void}){
  const [form,setForm]=useState<ExpenseFormState>(()=>existing?formFromExpense(existing):emptyForm())
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const update=(field:keyof ExpenseFormState,value:string|boolean)=>setForm(current=>({...current,[field]:value}))
  const submit=async()=>{
    if(!form.confirm||form.reason.trim().length<3){setError('Confirm the accounting entry and provide a reason.');return}
    setBusy(true);setError('')
    try{
      const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf')
      const path=existing?`/api/admin/actions/expenses/${existing.id}/correct`:'/api/admin/actions/expenses'
      await adminSensitivePost(path,requestBody(form),csrf.csrfToken)
      onSaved(existing?'Correction recorded; the original entry remains in history.':'Expense recorded.');onClose()
    }catch(caught){setError(caught instanceof AdminApiError?caught.message:'Expense action failed.')}finally{setBusy(false)}
  }
  const activeCategories=categories.filter(category=>category.enabled||category.id===existing?.categoryId)
  return <div className="analytics-dialog-backdrop"><section className="analytics-dialog" role="dialog" aria-modal="true" aria-label={existing?'Correct expense':'Add expense'}>
    <div className="analytics-dialog-heading"><div><span className="analytics-kicker">Finance ledger</span><h2>{existing?'Correct expense':'Add expense'}</h2></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close">×</button></div>
    {existing&&<p className="ledger-history-note">Expense #{existing.id} will be preserved and marked superseded. A new replacement entry will be created.</p>}
    <div className="expense-form-grid">
      <label className="field-wide">Expense name<input value={form.expenseName} maxLength={120} onChange={event=>update('expenseName',event.target.value)} placeholder="e.g. Neon"/></label>
      <label>Category<select value={form.categoryId} onChange={event=>update('categoryId',event.target.value)}><option value="">Select category</option>{activeCategories.map(category=><option key={category.id} value={category.id}>{category.displayName}{category.enabled?'':' (disabled)'}</option>)}</select></label>
      <label>Expense type<select value={form.expenseType} onChange={event=>update('expenseType',event.target.value)}><option value="fixed">Fixed</option><option value="variable">Variable</option><option value="one_time">One-time</option></select></label>
      <label>Original amount<input inputMode="decimal" value={form.amount} onChange={event=>update('amount',event.target.value)} placeholder="0.00"/></label>
      <label>Currency<input value={form.currency} maxLength={12} onChange={event=>update('currency',event.target.value.toUpperCase())}/></label>
      {form.currency!=='USD'&&<><label>Reporting amount (USD)<input inputMode="decimal" value={form.reportingAmountUsd} onChange={event=>update('reportingAmountUsd',event.target.value)} placeholder="Exact USD equivalent"/></label><label>Rate to USD<input inputMode="decimal" value={form.exchangeRateToUsd} onChange={event=>update('exchangeRateToUsd',event.target.value)} placeholder="Exact manual rate"/></label><label>Conversion date<input type="date" value={form.conversionDate} onChange={event=>update('conversionDate',event.target.value)}/></label><label className="field-wide">Conversion source note<input value={form.conversionSourceNote} maxLength={500} onChange={event=>update('conversionSourceNote',event.target.value)} placeholder="Invoice/statement/manual conversion source"/></label></>}
      <label>Date incurred (UTC)<input type="date" value={form.incurredAt} onChange={event=>update('incurredAt',event.target.value)}/></label>
      <label>Recurrence metadata<select value={form.recurrenceType} onChange={event=>update('recurrenceType',event.target.value)}><option value="none">None</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option><option value="variable">Variable</option></select></label>
      <label>Service period start<input type="date" value={form.servicePeriodStart} onChange={event=>update('servicePeriodStart',event.target.value)}/></label>
      <label>Service period end<input type="date" value={form.servicePeriodEnd} onChange={event=>update('servicePeriodEnd',event.target.value)}/></label>
      <label>Vendor (optional)<input value={form.vendor} maxLength={120} onChange={event=>update('vendor',event.target.value)}/></label>
      <label>Campaign (optional)<input value={form.campaignName} maxLength={120} onChange={event=>update('campaignName',event.target.value)}/></label>
      <label>Marketing channel<input value={form.marketingChannel} maxLength={80} onChange={event=>update('marketingChannel',event.target.value)}/></label>
      <label>Withdrawal ID<input inputMode="numeric" value={form.relatedWithdrawalId} onChange={event=>update('relatedWithdrawalId',event.target.value)} placeholder="Optional"/></label>
      <label>Allocation ID<input inputMode="numeric" value={form.relatedAllocationId} onChange={event=>update('relatedAllocationId',event.target.value)} placeholder="Optional"/></label>
      <label className="field-wide">Notes<textarea value={form.notes} maxLength={2000} onChange={event=>update('notes',event.target.value)}/></label>
      <label className="field-wide">Accounting reason<textarea value={form.reason} maxLength={500} onChange={event=>update('reason',event.target.value)} required/></label>
      <label className="confirmation-check field-wide"><input type="checkbox" checked={form.confirm} onChange={event=>update('confirm',event.target.checked)}/> I confirm this is a real expense entry and the USD reporting amount is exact.</label>
    </div>
    {error&&<p className="form-error" role="alert">{error}</p>}
    <div className="dialog-actions"><button className="neon-button" disabled={busy||!form.confirm||!form.categoryId} onClick={submit}>{busy?'Recording…':existing?'Create correction':'Add expense'}</button><button className="ghost-button" disabled={busy} onClick={onClose}>Cancel</button></div>
  </section></div>
}

export function VoidExpenseDialog({expense,onClose,onSaved}:{expense:ExpenseRow;onClose:()=>void;onSaved:(message:string)=>void}){
  const [reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const submit=async()=>{if(reason.trim().length<3||!confirmed)return;setBusy(true);setError('');try{const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf');await adminSensitivePost(`/api/admin/actions/expenses/${expense.id}/void`,{reason:reason.trim(),idempotencyKey:key('expense-void'),confirm:true},csrf.csrfToken);onSaved(`Expense #${expense.id} voided; history was preserved.`);onClose()}catch(caught){setError(caught instanceof Error?caught.message:'Void failed.')}finally{setBusy(false)}}
  return <div className="analytics-dialog-backdrop"><section className="analytics-dialog compact" role="dialog" aria-modal="true" aria-label="Void expense"><span className="analytics-kicker danger">Immutable correction</span><h2>Void expense #{expense.id}</h2><p>{expense.expenseName} · {formatAdminUsd(expense.reportingAmountUsd)}</p><label>Mandatory reason<textarea value={reason} maxLength={500} onChange={event=>setReason(event.target.value)}/></label><label className="confirmation-check"><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/> I confirm this entry is erroneous and should be excluded from active expense totals.</label>{error&&<p className="form-error" role="alert">{error}</p>}<div className="dialog-actions"><button className="danger-button" disabled={busy||!confirmed||reason.trim().length<3} onClick={submit}>{busy?'Voiding…':'Void expense'}</button><button className="ghost-button" onClick={onClose}>Cancel</button></div></section></div>
}

export function CategoryManager({categories,onSaved}:{categories:ExpenseCategory[];onSaved:()=>void}){
  const [open,setOpen]=useState(false),[code,setCode]=useState(''),[name,setName]=useState(''),[reason,setReason]=useState(''),[error,setError]=useState('')
  const create=async()=>{try{const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf');await adminSensitivePost('/api/admin/actions/expense-categories',{code,displayName:name,reason,idempotencyKey:key('expense-category'),confirm:true},csrf.csrfToken);setOpen(false);setCode('');setName('');setReason('');onSaved()}catch(caught){setError(caught instanceof Error?caught.message:'Category action failed.')}}
  const update=async(category:ExpenseCategory,displayName:string,enabled:boolean,why:string)=>{try{const csrf=await adminGet<{csrfToken:string}>('/api/admin/csrf');await adminSensitivePost(`/api/admin/actions/expense-categories/${category.id}`,{displayName,enabled,expectedUpdatedAt:category.updatedAt,reason:why,idempotencyKey:key('expense-category-update'),confirm:true},csrf.csrfToken);onSaved()}catch(caught){setError(caught instanceof Error?caught.message:'Category action failed.')}}
  const toggle=async(category:ExpenseCategory)=>{const why=window.prompt(`Reason to ${category.enabled?'disable':'enable'} ${category.displayName}`);if(why)await update(category,category.displayName,!category.enabled,why)}
  const rename=async(category:ExpenseCategory)=>{const displayName=window.prompt('New category display name',category.displayName)?.trim();if(!displayName||displayName===category.displayName)return;const why=window.prompt(`Reason to rename ${category.displayName}`);if(why)await update(category,displayName,category.enabled,why)}
  return <section className="analytics-card category-manager"><div className="section-heading"><div><span className="analytics-kicker">Controlled catalog</span><h3>Expense categories</h3></div><button className="ghost-button" onClick={()=>setOpen(value=>!value)}>{open?'Close':'Add category'}</button></div>{error&&<p className="form-error" role="alert">{error}</p>}{open&&<div className="inline-category-form"><label>Stable code<input value={code} onChange={event=>setCode(event.target.value.toLowerCase().replace(/[^a-z0-9_]/g,''))} placeholder="new_category"/></label><label>Display name<input value={name} onChange={event=>setName(event.target.value)}/></label><label>Reason<input value={reason} onChange={event=>setReason(event.target.value)}/></label><button className="neon-button" disabled={!/^[a-z][a-z0-9_]{1,49}$/.test(code)||name.trim().length<2||reason.trim().length<3} onClick={create}>Create</button></div>}<div className="category-chips">{categories.map(category=><span key={category.id} className={category.enabled?'':'disabled'}>{category.displayName}<button onClick={()=>rename(category)}>Rename</button><button onClick={()=>toggle(category)}>{category.enabled?'Disable':'Enable'}</button></span>)}</div></section>
}

export function ExpenseLedger({canManage}:{canManage:boolean}){
  const [categories,setCategories]=useState<ExpenseCategory[]>([]),[rows,setRows]=useState<PageResult<ExpenseRow>|null>(null)
  const [refresh,setRefresh]=useState(0),[dialog,setDialog]=useState<'add'|ExpenseRow|null>(null),[voiding,setVoiding]=useState<ExpenseRow|null>(null)
  const [notice,setNotice]=useState(''),[error,setError]=useState(''),[search,setSearch]=useState(''),[category,setCategory]=useState(''),[type,setType]=useState(''),[status,setStatus]=useState('active')
  const query=useMemo(()=>{const p=new URLSearchParams({page:'1',limit:'100'});if(search)p.set('search',search);if(category)p.set('category',category);if(type)p.set('type',type);if(status)p.set('status',status);return p.toString()},[search,category,type,status])
  useEffect(()=>{let active=true;Promise.all([adminGet<{items:ExpenseCategory[]}>('/api/admin/expense-categories'),adminGet<PageResult<ExpenseRow>>(`/api/admin/expenses?${query}`)]).then(([catalog,ledger])=>{if(active){setCategories(catalog.items);setRows(ledger);setError('')}}).catch((caught:Error)=>active&&setError(caught.message));return()=>{active=false}},[query,refresh])
  const saved=(message:string)=>{setNotice(message);setRefresh(value=>value+1)}
  return <section className="ledger-section" aria-labelledby="expense-ledger-title">
    <div className="section-heading ledger-heading"><div><span className="analytics-kicker">Manual accounting</span><h2 id="expense-ledger-title">Expense ledger</h2><p>Actual incurred costs only. Recurrence is informational and never creates future entries.</p></div>{canManage&&<button className="neon-button" onClick={()=>setDialog('add')}>+ Add expense</button>}</div>
    {notice&&<div className="analytics-notice positive" role="status">{notice}</div>}{error&&<div className="analytics-notice negative" role="alert">{error}</div>}
    <div className="analytics-toolbar"><input aria-label="Search expense name or vendor" placeholder="Search name or vendor" value={search} onChange={event=>setSearch(event.target.value)}/><select aria-label="Filter category" value={category} onChange={event=>setCategory(event.target.value)}><option value="">All categories</option>{categories.map(item=><option key={item.id} value={item.code}>{item.displayName}</option>)}</select><select aria-label="Filter expense type" value={type} onChange={event=>setType(event.target.value)}><option value="">All types</option><option value="fixed">Fixed</option><option value="variable">Variable</option><option value="one_time">One-time</option></select><select aria-label="Filter status" value={status} onChange={event=>setStatus(event.target.value)}><option value="active">Active</option><option value="voided">Voided</option><option value="superseded">Superseded</option><option value="">All states</option></select></div>
    {!rows?(error?null:<div className="analytics-empty">Loading expense ledger…</div>):rows.items.length===0?<div className="analytics-empty"><strong>No expense data recorded</strong><span>Add the first real cost when it occurs. No sample expenses are created.</span></div>:<div className="analytics-table-shell"><table><thead><tr><th>Date</th><th>Name / vendor</th><th>Category</th><th>Original</th><th>Reporting USD</th><th>Type</th><th>Linked entity</th><th>Status</th><th>Created by</th>{canManage&&<th>Actions</th>}</tr></thead><tbody>{rows.items.map(row=><tr key={row.id}><td>{formatAdminDate(row.incurredAt)}</td><td><strong>{row.expenseName}</strong><small>{row.vendor??row.campaignName??'—'}</small></td><td>{row.categoryName}</td><td>{formatAdminAmount(row.amount,row.currency)}</td><td>{formatAdminUsd(row.reportingAmountUsd)}</td><td>{row.expenseType.replace('_',' ')}</td><td>{row.relatedAllocationId?`Allocation #${row.relatedAllocationId}`:row.relatedWithdrawalId?`Withdrawal #${row.relatedWithdrawalId}`:'—'}</td><td><span className={`ledger-status ${row.status}`}>{row.status}</span></td><td>{row.createdBy}</td>{canManage&&<td>{row.status==='active'?<div className="row-actions"><button onClick={()=>setDialog(row)}>Correct</button><button className="text-danger" onClick={()=>setVoiding(row)}>Void</button></div>:'History preserved'}</td>}</tr>)}</tbody></table></div>}
    {canManage&&<CategoryManager categories={categories} onSaved={()=>setRefresh(value=>value+1)}/>}
    {dialog&&<ExpenseForm categories={categories} existing={dialog==='add'?undefined:dialog} onClose={()=>setDialog(null)} onSaved={saved}/>} {voiding&&<VoidExpenseDialog expense={voiding} onClose={()=>setVoiding(null)} onSaved={saved}/>}
  </section>
}
