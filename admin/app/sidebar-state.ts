export const SIDEBAR_PREFERENCE_KEY='admin_sidebar_collapsed'

interface StorageLike{getItem(key:string):string|null;setItem(key:string,value:string):void}

export function browserSidebarStorage():StorageLike|null{
  try{return typeof window==='undefined'?null:window.localStorage}catch{return null}
}

export function readSidebarPreference(storage?:StorageLike|null):boolean{
  try{return storage?.getItem(SIDEBAR_PREFERENCE_KEY)==='true'}catch{return false}
}

export function writeSidebarPreference(collapsed:boolean,storage?:StorageLike|null):void{
  try{storage?.setItem(SIDEBAR_PREFERENCE_KEY,String(collapsed))}catch{/* Expanded/collapsed state remains usable in memory. */}
}
