import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { addExactUsd, compareExactUsd, normalizeExactUsd, subtractExactUsd } from '../../src/withdrawals/exact-decimal'
import { parseWithdrawalDraftAllocations } from '../../src/withdrawals/drafts'
import { parseMethodConfigurationBody } from './payment-method-actions'

const source=(relative:string)=>readFileSync(fileURLToPath(new URL(relative,import.meta.url)),'utf8')
const key='phase3c9-idempotency-key-0001'

describe('Phase 3C.9 exact split withdrawal foundation',()=>{
  it('uses exact decimals for a complete split and rejects under/over allocation semantics',()=>{
    expect(addExactUsd(['5.00','3.00','2.27'])).toBe('10.27')
    expect(compareExactUsd(addExactUsd(['5','3','2']),'10.27')).toBe(-1)
    expect(compareExactUsd(addExactUsd(['4','4','3']),'10.27')).toBe(1)
    expect(subtractExactUsd('10.27','8')).toBe('2.27')
    expect(()=>normalizeExactUsd('0.0000000000000000001')).toThrow()
  })

  it('accepts one destination per unique method and rejects duplicates or nonpositive values',()=>{
    const allocation={paymentMethodId:1,methodCode:'usdt_wallet',displayName:'USDT',amountUsd:'10.27',destinationType:'usdt_wallet',destinationData:{walletNetwork:'TRC20',walletAddress:'SYNTHETIC'}}
    expect(parseWithdrawalDraftAllocations([allocation])).toHaveLength(1)
    expect(parseWithdrawalDraftAllocations([allocation,{...allocation}])).toEqual([])
    expect(parseWithdrawalDraftAllocations([{...allocation,amountUsd:'0'}])).toEqual([])
  })

  it('validates finance configuration without floating-point money comparison',()=>{
    const parsed=parseMethodConfigurationBody({idempotencyKey:key,reason:'Create a future method',code:'future_method',displayName:'Future method',payoutCurrency:'USD',displayOrder:30,minimumAllocationUsd:'0.01',maximumAllocationUsd:'10.27',destinationType:'account_identifier',customerInstructions:'Provide an account identifier.',adminInstructions:'Verify the identifier.'})
    expect(parsed?.config.maximumAllocationUsd).toBe('10.27')
    expect(parseMethodConfigurationBody({...parsed?.config,idempotencyKey:key,reason:'Invalid limits',minimumAllocationUsd:'10.28',maximumAllocationUsd:'10.27'})).toBeNull()
  })

  it('keeps full-balance reservation and exact database enforcement',()=>{
    const service=source('../../src/withdrawals/service.ts')
    const migration=source('../../drizzle/0017_flexible_withdrawal_methods.sql')
    const runtimeMigration=source('../../drizzle/0053_cashly_runtime_least_privilege.sql')
    expect(service).toContain('cashly_runtime_api.create_withdrawal_request')
    expect(runtimeMigration).toContain('AND total=v_amount AND valid')
    expect(service).toContain("'reserved_for_withdrawal'")
    expect(migration).toContain('allocation_total IS DISTINCT FROM target_amount')
    expect(migration).toContain('UNIQUE (withdrawal_request_id, payment_method_id)')
    expect(migration).toContain('allocation_count < 1 OR allocation_count > 5')
  })

  it('discovers enabled Telegram methods dynamically and fails closed for unsupported configuration',()=>{
    const handler=source('../../src/telegram/handler.ts')
    const catalog=source('../../src/withdrawals/payment-methods.ts')
    expect(handler).toContain('listEnabledPaymentMethods(env)')
    expect(handler).toContain('withdraw:method:')
    expect(catalog).toContain("eq(withdrawalPaymentMethods.enabled, true)")
    expect(catalog).toContain('SUPPORTED_DESTINATION_TYPES')
  })

  it('hardens method writes and preserves historical rows by soft-disable',()=>{
    const migration=source('../../drizzle/0018_withdrawal_method_admin.sql')
    const worker=source('../worker.ts')
    expect(migration).toContain('SECURITY DEFINER')
    expect(migration).toContain('SET search_path = pg_catalog, admin_actions_api')
    expect(migration).toContain('REVOKE ALL ON FUNCTION')
    expect(migration).toContain('TO admin_actions')
    expect(worker).toContain("hasCapability(actor, 'withdrawal_method_manage')")
    expect(worker).not.toMatch(/app\.post\(['"][^'"]*withdrawals[^'"]*\/delete/)
  })

  it('keeps guarded method-specific paid actions plus one generic allocation-failure action',()=>{
    const worker=source('../worker.ts')
    expect(worker).toContain('/allocations/:allocationId/mark-paid-usdt')
    expect(worker).toContain('/allocations/:allocationId/mark-paid-mobile')
    expect(worker.match(/allocations\/:allocationId\/mark-failed/g)).toHaveLength(1)
    expect(worker).not.toMatch(/actions\/withdrawal-allocations/)
  })
})
