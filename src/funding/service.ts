import type { DatabaseEnv } from '../db/client'

/** Funding writes are restricted to the finance action procedures. */
export type FundingBatchStatus = 'draft' | 'confirmed' | 'cancelled'

export interface CreateFundingBatchInput {
  currency: string
  eligibilityCutoffAt: Date | string
  grossWithdrawalAmount?: string | null
  withdrawalFee?: string | null
  netReceivedAmount: string
  receivedAt: Date | string
  note?: string | null
}

export interface CreatedFundingBatch {
  id: number
  status: 'draft'
  currency: string
}

export interface FundingBatchPreview {
  batchId: number
  batchStatus: FundingBatchStatus
  currency: string
  eligibleItemCount: number
  totalCashbackRequired: string
  coverageSufficient: boolean
}

export interface FundingBatchConfirmation {
  batchId: number
  status: 'confirmed'
  currency: string
  fundedCashbackTotal: string
  itemCount: number
  alreadyConfirmed: boolean
}

export async function createFundingBatch(
  _input: CreateFundingBatchInput,
  _env: DatabaseEnv,
): Promise<CreatedFundingBatch> {
  throw new Error('Funding drafts must be created through the finance action boundary.')
}

export async function previewFundingBatch(
  _batchId: number,
  _env: DatabaseEnv,
): Promise<FundingBatchPreview> {
  throw new Error('Funding previews must use the admin funding read model.')
}

export async function confirmFundingBatch(
  _batchId: number,
  _env: DatabaseEnv,
): Promise<FundingBatchConfirmation> {
  throw new Error('Funding confirmation must use the finance action boundary.')
}
