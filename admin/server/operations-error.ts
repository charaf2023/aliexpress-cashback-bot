interface DatabaseErrorLike { code?:unknown }

export interface OperationsErrorDiagnostic {
  event:'database_unavailable'
  component:'database'
  operation:'operations_overview'
  outcome:'failed'
  failure_category:'permission_denied'|'connection_unavailable'|'database_error'|'unexpected_error'
  sqlState?:string
}

export function operationsErrorDiagnostic(error:unknown):OperationsErrorDiagnostic{
  const code=typeof error==='object'&&error!==null?(error as DatabaseErrorLike).code:undefined
  const sqlState=typeof code==='string'&&/^[0-9A-Z]{5}$/.test(code)?code:undefined
  const category=sqlState==='42501'?'permission_denied'
    :sqlState&&['08000','08001','08003','08004','08006','08007','08P01','57P01','57P02','57P03'].includes(sqlState)?'connection_unavailable'
    :sqlState?'database_error':'unexpected_error'
  return {event:'database_unavailable',component:'database',operation:'operations_overview',outcome:'failed',failure_category:category,...(sqlState?{sqlState}:{})}
}
