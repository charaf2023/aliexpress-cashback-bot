import { beforeEach,describe,expect,it,vi } from 'vitest'

const execute=vi.fn()
vi.mock('../db/client',()=>({createDatabase:()=>({execute})}))
import { readSupportExceptionEvidence } from './exception-read'

describe('safe support exception service binding read',()=>{
  beforeEach(()=>execute.mockReset())
  it('returns bounded transport metadata without support content or identity',async()=>{
    execute.mockResolvedValue({rows:[{finding_code:'support_delivery_manual_review',web_reference:'00000000-0000-4000-8000-000000000001',ticket_state:'waiting_staff',delivery_state:'manual_review',ticket_updated_at:'2026-10-13T00:00:00Z',activity_at:'2026-10-13T01:00:00Z',available_at:'2026-10-13T01:00:00Z',locked_at:null,attempt_count:8}]})
    const rows=await readSupportExceptionEvidence({DATABASE_URL:'postgresql://local'},100)
    expect(rows[0]).toMatchObject({findingCode:'support_delivery_manual_review',ticketState:'waiting_staff',deliveryState:'manual_review',attemptCount:8})
    expect(JSON.stringify(rows)).not.toMatch(/body|preview|userId|telegram|email|phone|destination/i)
    const query=String(execute.mock.calls[0][0])
    expect(query).not.toMatch(/message.*body|telegram_user|email|phone_number|destination_message_id/i)
  })
  it('rejects an unbounded request before database access',async()=>{
    await expect(readSupportExceptionEvidence({DATABASE_URL:'postgresql://local'},251)).rejects.toThrow('limit')
    expect(execute).not.toHaveBeenCalled()
  })
})
