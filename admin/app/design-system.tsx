import type { ReactNode } from 'react'
import { ADMIN_TIME_ZONE_LABEL } from './presentation'
import { AdminIcon, type AdminIconName } from './icons'

export type SemanticTone='green'|'blue'|'purple'|'pink'|'amber'|'red'|'gray'

export function PageHeader({title,description,eyebrow='Secure admin',actions,showContext=true}:{title:string;description:string;eyebrow?:string;actions?:ReactNode;showContext?:boolean}){
  return <header className="page-heading"><div className="page-heading-copy"><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>{actions??(showContext&&<div className="heading-pills"><span className="secure-pill"><AdminIcon name="shield"/>Access protected</span><span className="secure-pill">Times: {ADMIN_TIME_ZONE_LABEL}</span></div>)}</header>
}

export function MetricGrid({children,className=''}:{children:ReactNode;className?:string}){return <div className={`metric-grid ${className}`.trim()}>{children}</div>}

export function MetricCard({label,value,detail,tone='blue',icon}:{label:string;value:ReactNode;detail?:ReactNode;tone?:SemanticTone;icon?:AdminIconName}){
  return <article className={`metric-card tone-${tone}`}><div className="metric-label">{icon&&<AdminIcon name={icon}/>}<span>{label}</span></div><strong>{value}</strong>{detail&&<small>{detail}</small>}</article>
}

export function SectionCard({children,className='',title,subtitle,actions}:{children:ReactNode;className?:string;title?:string;subtitle?:string;actions?:ReactNode}){
  return <section className={`status-panel block ${className}`.trim()}>{(title||subtitle||actions)&&<header className="section-heading"><div>{subtitle&&<span className="eyebrow">{subtitle}</span>}{title&&<h2>{title}</h2>}</div>{actions}</header>}{children}</section>
}

export function DataTable({heads,children,label}:{heads:string[];children:ReactNode;label?:string}){
  return <div className="table-shell"><table aria-label={label}><thead><tr>{heads.map(head=><th key={head}>{head}</th>)}</tr></thead><tbody>{children}</tbody></table></div>
}

export function StatusBadge({label,tone='gray',className=''}:{label:string;tone?:SemanticTone;className?:string}){
  return <span className={`badge tone-${tone} ${className}`.trim()}><i aria-hidden="true"/>{label}</span>
}

export function EmptyState({title='No results',description='No production records matched this view.',compact=false}:{title?:string;description?:string;compact?:boolean}){
  return <section className={compact?'inline-state empty':'empty-panel'}><span className="state-symbol" aria-hidden="true">—</span><h2>{title}</h2><p>{description}</p></section>
}

export function LoadingState({label='Reading current production data.'}:{label?:string}){
  return <section className="empty-panel" aria-live="polite" aria-busy="true"><div className="skeleton-stack" aria-hidden="true"><i/><i/><i/></div><h2>Loading</h2><p>{label}</p></section>
}

export function ErrorState({title='Data unavailable',message}:{title?:string;message:string}){
  return <section className="empty-panel error" role="alert"><span className="state-symbol" aria-hidden="true">!</span><h2>{title}</h2><p>{message}</p></section>
}

export function Banner({tone='blue',title,children}:{tone?:SemanticTone;title:string;children:ReactNode}){
  return <section className={`notice tone-${tone}`} role={tone==='red'?'alert':'status'}><strong>{title}</strong><span>{children}</span></section>
}

export function FilterBar({children,label='Filters'}:{children:ReactNode;label?:string}){return <div className="toolbar" role="search" aria-label={label}>{children}</div>}
