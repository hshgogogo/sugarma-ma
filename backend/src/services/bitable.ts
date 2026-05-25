import fs from 'fs'
import path from 'path'
import { getTenantAccessToken } from './feishu.js'
import type {
  AgentEventLog,
  DailyReport,
  Delivery,
  Member,
  OKR,
  Project,
  ProjectChatChannel,
  ResourceIndexEntry,
  ServerFileMetadata,
  SyncCursor,
  Task,
} from '../types/index.js'

const BASE_URL = 'https://open.feishu.cn'

export type TableName =
  | 'tasks'
  | 'projects'
  | 'projectChatChannels'
  | 'okrs'
  | 'deliveries'
  | 'dailyReports'
  | 'members'
  | 'resourceIndex'
  | 'serverFiles'
  | 'syncCursors'
  | 'agentEventLogs'

interface FeishuResponse<T> {
  code: number
  msg: string
  data?: T
}

export interface BitableRecord {
  record_id: string
  fields: Record<string, unknown>
}

interface ListRecordsData {
  items?: BitableRecord[]
  total?: number
  has_more?: boolean
  page_token?: string
}

interface CreateAppData {
  app?: { app_token?: string }
  app_token?: string
}

interface CreateTableData {
  table?: { table_id?: string }
  table_id?: string
}

interface BitableTableInfo {
  table_id?: string
  name?: string
}

interface ListTablesData {
  items?: BitableTableInfo[]
  has_more?: boolean
  page_token?: string
}

export interface ListRecordsResult {
  items: BitableRecord[]
  total: number
  hasMore: boolean
  pageToken?: string
}

const tableEnvKeys: Record<TableName, string> = {
  tasks: 'FEISHU_TABLE_TASKS',
  projects: 'FEISHU_TABLE_PROJECTS',
  projectChatChannels: 'FEISHU_TABLE_PROJECT_CHAT_CHANNELS',
  okrs: 'FEISHU_TABLE_OKRS',
  deliveries: 'FEISHU_TABLE_DELIVERIES',
  dailyReports: 'FEISHU_TABLE_DAILY_REPORTS',
  members: 'FEISHU_TABLE_MEMBERS',
  resourceIndex: 'FEISHU_TABLE_RESOURCE_INDEX',
  serverFiles: 'FEISHU_TABLE_SERVER_FILES',
  syncCursors: 'FEISHU_TABLE_SYNC_CURSORS',
  agentEventLogs: 'FEISHU_TABLE_AGENT_EVENT_LOGS',
}

const tableDisplayNames: Record<TableName, string> = {
  tasks: 'Tasks',
  projects: 'Projects',
  projectChatChannels: 'ProjectChatChannels',
  okrs: 'OKRs',
  deliveries: 'Deliveries',
  dailyReports: 'DailyReports',
  members: 'Members',
  resourceIndex: 'ResourceIndex',
  serverFiles: 'ServerFiles',
  syncCursors: 'SyncCursors',
  agentEventLogs: 'AgentEventLogs',
}

let writeChain = Promise.resolve()
let lastWriteAt = 0

function chunks<T>(items: T[], size: number): T[][] {
  const result: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size))
  }
  return result
}

function requestTimeout(): AbortSignal {
  const defaultTimeout = 180_000
  const timeout = Number(process.env.FEISHU_REQUEST_TIMEOUT_MS ?? defaultTimeout)
  return AbortSignal.timeout(Number.isFinite(timeout) && timeout > 0 ? timeout : defaultTimeout)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function bitableWriteGapMs(): number {
  const configured = Number(process.env.FEISHU_BITABLE_WRITE_GAP_MS ?? 400)
  return Number.isFinite(configured) && configured >= 0 ? configured : 400
}

async function waitForWriteGap(): Promise<void> {
  const gap = bitableWriteGapMs()
  if (!gap || !lastWriteAt) return
  const wait = lastWriteAt + gap - Date.now()
  if (wait > 0) await sleep(wait)
}

function enqueueWrite<T>(work: () => Promise<T>): Promise<T> {
  const run = async () => {
    await waitForWriteGap()
    try {
      return await work()
    } finally {
      lastWriteAt = Date.now()
    }
  }
  const next = writeChain.then(run, run)
  writeChain = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

function isRetryableBitableError(code: number): boolean {
  return new Set([2200, 99991400, 99991401, 1254290, 1254607]).has(code)
}

function bitableRetryDelayMs(attempt: number): number {
  const base = Number(process.env.FEISHU_BITABLE_RETRY_BASE_MS ?? 800)
  const safeBase = Number.isFinite(base) && base > 0 ? base : 800
  return Math.min(8_000, safeBase * 2 ** attempt) + Math.floor(Math.random() * 250)
}

async function bitableRequest<T>(pathName: string, init?: RequestInit): Promise<T> {
  const maxAttempts = Number(process.env.FEISHU_BITABLE_RETRY_ATTEMPTS ?? 6)
  const attempts = Number.isFinite(maxAttempts) && maxAttempts > 0 ? maxAttempts : 6

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const token = await getTenantAccessToken()
    const resp = await fetch(`${BASE_URL}${pathName}`, {
      ...init,
      signal: requestTimeout(),
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...init?.headers,
      },
    })
    const data = (await resp.json()) as FeishuResponse<T>
    if (data.code === 0) return data.data as T

    if (isRetryableBitableError(data.code) && attempt < attempts - 1) {
      await sleep(bitableRetryDelayMs(attempt))
      continue
    }

    throw new Error(`Feishu Bitable API failed (${data.code}): ${data.msg || 'unknown error'}`)
  }

  throw new Error('Feishu Bitable API failed: retry attempts exhausted')
}

function envPath(): string {
  return path.resolve(process.cwd(), '.env')
}

function persistEnv(updates: Record<string, string>): void {
  const filePath = envPath()
  const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : ''
  let next = existing

  for (const [key, value] of Object.entries(updates)) {
    const line = `${key}=${value}`
    const pattern = new RegExp(`^${key}=.*$`, 'm')
    next = pattern.test(next)
      ? next.replace(pattern, line)
      : `${next}${next.endsWith('\n') || !next ? '' : '\n'}${line}\n`
    process.env[key] = value
  }

  fs.writeFileSync(filePath, next)
}

function encodeEntity<T extends { id: string }>(entity: T): Record<string, unknown> {
  return {
    ID: entity.id,
    Payload: JSON.stringify(entity),
  }
}

function decodeEntity<T>(record: BitableRecord): T {
  const payload = record.fields.Payload
  if (typeof payload !== 'string') {
    throw new Error('Bitable record is missing Payload field')
  }
  return JSON.parse(payload) as T
}

export class BitableService {
  private appToken: string
  private tableIds: Map<TableName, string>

  constructor(appToken: string, tableIds?: Partial<Record<TableName, string>>) {
    this.appToken = appToken
    this.tableIds = new Map(
      (Object.entries(tableIds ?? {}) as Array<[TableName, string]>).filter(([, id]) => Boolean(id)),
    )
  }

  static fromEnv(): BitableService {
    const appToken = process.env.FEISHU_BITABLE_APP_TOKEN
    if (!appToken) {
      throw new Error('FEISHU_BITABLE_APP_TOKEN is missing. Run ensureSchema() after enabling Feishu credentials.')
    }

    return new BitableService(appToken, {
      tasks: process.env.FEISHU_TABLE_TASKS,
      projects: process.env.FEISHU_TABLE_PROJECTS,
      projectChatChannels: process.env.FEISHU_TABLE_PROJECT_CHAT_CHANNELS,
      okrs: process.env.FEISHU_TABLE_OKRS,
      deliveries: process.env.FEISHU_TABLE_DELIVERIES,
      dailyReports: process.env.FEISHU_TABLE_DAILY_REPORTS,
      members: process.env.FEISHU_TABLE_MEMBERS,
      resourceIndex: process.env.FEISHU_TABLE_RESOURCE_INDEX,
      serverFiles: process.env.FEISHU_TABLE_SERVER_FILES,
      syncCursors: process.env.FEISHU_TABLE_SYNC_CURSORS,
      agentEventLogs: process.env.FEISHU_TABLE_AGENT_EVENT_LOGS,
    })
  }

  getTableId(tableName: TableName): string {
    const tableId = this.tableIds.get(tableName)
    if (!tableId) throw new Error(`Missing table id for ${tableName}`)
    return tableId
  }

  async ensureSchema(): Promise<void> {
    const updates: Record<string, string> = {}

    if (!this.appToken) {
      const data = await bitableRequest<CreateAppData>('/open-apis/bitable/v1/apps', {
        method: 'POST',
        body: JSON.stringify({ name: process.env.FEISHU_BITABLE_NAME ?? 'OKR 项目管理工作台' }),
      })
      const appToken = data.app?.app_token ?? data.app_token
      if (!appToken) throw new Error('Failed to create Bitable app token')
      this.appToken = appToken
      updates.FEISHU_BITABLE_APP_TOKEN = appToken
    }

    const existingTablesByName = await this.listTablesByName()

    for (const tableName of Object.keys(tableDisplayNames) as TableName[]) {
      if (this.tableIds.get(tableName)) continue
      const existingTableId = existingTablesByName.get(tableDisplayNames[tableName])
      if (existingTableId) {
        this.tableIds.set(tableName, existingTableId)
        updates[tableEnvKeys[tableName]] = existingTableId
        continue
      }

      const data = await bitableRequest<CreateTableData>(
        `/open-apis/bitable/v1/apps/${this.appToken}/tables`,
        {
          method: 'POST',
          body: JSON.stringify({
            table: {
              name: tableDisplayNames[tableName],
              default_view_name: 'Grid',
              fields: [
                { field_name: 'ID', type: 1 },
                { field_name: 'Payload', type: 1 },
              ],
            },
          }),
        },
      )
      const tableId = data.table?.table_id ?? data.table_id
      if (!tableId) throw new Error(`Failed to create table ${tableName}`)
      this.tableIds.set(tableName, tableId)
      updates[tableEnvKeys[tableName]] = tableId
    }

    if (Object.keys(updates).length) persistEnv(updates)
  }

  private async listTablesByName(): Promise<Map<string, string>> {
    const result = new Map<string, string>()
    let pageToken: string | undefined

    do {
      const params = new URLSearchParams({ page_size: '100' })
      if (pageToken) params.set('page_token', pageToken)
      const data = await bitableRequest<ListTablesData>(
        `/open-apis/bitable/v1/apps/${this.appToken}/tables?${params.toString()}`,
      )

      for (const table of data.items ?? []) {
        if (table.name && table.table_id) result.set(table.name, table.table_id)
      }
      pageToken = data.has_more ? data.page_token : undefined
    } while (pageToken)

    return result
  }

  async listRecords(tableName: TableName, pageToken?: string, pageSize = 100): Promise<ListRecordsResult> {
    const tableId = this.getTableId(tableName)
    const params = new URLSearchParams({ page_size: String(pageSize) })
    if (pageToken) params.set('page_token', pageToken)
    const data = await bitableRequest<ListRecordsData>(
      `/open-apis/bitable/v1/apps/${this.appToken}/tables/${tableId}/records?${params.toString()}`,
    )
    return {
      items: data.items ?? [],
      total: data.total ?? 0,
      hasMore: data.has_more ?? false,
      pageToken: data.page_token,
    }
  }

  async listAllRecords(tableName: TableName, pageSize = 100): Promise<BitableRecord[]> {
    const records: BitableRecord[] = []
    let pageToken: string | undefined
    do {
      const page = await this.listRecords(tableName, pageToken, pageSize)
      records.push(...page.items)
      pageToken = page.hasMore ? page.pageToken : undefined
    } while (pageToken)
    return records
  }

  async createRecord(tableName: TableName, fields: Record<string, unknown>): Promise<BitableRecord> {
    return enqueueWrite(async () => {
      const tableId = this.getTableId(tableName)
      const data = await bitableRequest<{ record: BitableRecord }>(
        `/open-apis/bitable/v1/apps/${this.appToken}/tables/${tableId}/records`,
        { method: 'POST', body: JSON.stringify({ fields }) },
      )
      return data.record
    })
  }

  async batchCreateRecords(tableName: TableName, rows: Record<string, unknown>[]): Promise<BitableRecord[]> {
    if (!rows.length) return []
    const created: BitableRecord[] = []
    for (const batch of chunks(rows, 500)) {
      const records = await enqueueWrite(async () => {
        const tableId = this.getTableId(tableName)
        const data = await bitableRequest<{ records?: BitableRecord[] }>(
          `/open-apis/bitable/v1/apps/${this.appToken}/tables/${tableId}/records/batch_create`,
          {
            method: 'POST',
            body: JSON.stringify({ records: batch.map((fields) => ({ fields })) }),
          },
        )
        return data.records ?? []
      })
      created.push(...records)
    }
    return created
  }

  async updateRecord(tableName: TableName, recordId: string, fields: Record<string, unknown>): Promise<BitableRecord> {
    return enqueueWrite(async () => {
      const tableId = this.getTableId(tableName)
      const data = await bitableRequest<{ record: BitableRecord }>(
        `/open-apis/bitable/v1/apps/${this.appToken}/tables/${tableId}/records/${recordId}`,
        { method: 'PUT', body: JSON.stringify({ fields }) },
      )
      return data.record
    })
  }

  async batchUpdateRecords(
    tableName: TableName,
    rows: Array<{ recordId: string; fields: Record<string, unknown> }>,
  ): Promise<BitableRecord[]> {
    if (!rows.length) return []
    const updated: BitableRecord[] = []
    for (const batch of chunks(rows, 500)) {
      const records = await enqueueWrite(async () => {
        const tableId = this.getTableId(tableName)
        const data = await bitableRequest<{ records?: BitableRecord[] }>(
          `/open-apis/bitable/v1/apps/${this.appToken}/tables/${tableId}/records/batch_update`,
          {
            method: 'POST',
            body: JSON.stringify({
              records: batch.map(({ recordId, fields }) => ({ record_id: recordId, fields })),
            }),
          },
        )
        return data.records ?? []
      })
      updated.push(...records)
    }
    return updated
  }

  async deleteRecord(tableName: TableName, recordId: string): Promise<void> {
    return enqueueWrite(async () => {
      const tableId = this.getTableId(tableName)
      await bitableRequest(`/open-apis/bitable/v1/apps/${this.appToken}/tables/${tableId}/records/${recordId}`, {
        method: 'DELETE',
      })
    })
  }

  async batchDeleteRecords(tableName: TableName, recordIds: string[]): Promise<void> {
    if (!recordIds.length) return
    for (const batch of chunks(recordIds, 500)) {
      await enqueueWrite(async () => {
        const tableId = this.getTableId(tableName)
        await bitableRequest(`/open-apis/bitable/v1/apps/${this.appToken}/tables/${tableId}/records/batch_delete`, {
          method: 'POST',
          body: JSON.stringify({ records: batch }),
        })
      })
    }
  }

  async listEntities<T>(tableName: TableName): Promise<T[]> {
    const records = await this.listAllRecords(tableName)
    return records.map((record) => decodeEntity<T>(record))
  }

  async upsertEntity<T extends { id: string }>(tableName: TableName, entity: T): Promise<T> {
    const records = await this.listAllRecords(tableName)
    const existing = records.find((record) => record.fields.ID === entity.id)
    if (existing) {
      await this.updateRecord(tableName, existing.record_id, encodeEntity(entity))
    } else {
      await this.createRecord(tableName, encodeEntity(entity))
    }
    return entity
  }

  async upsertEntities<T extends { id: string }>(tableName: TableName, entities: T[]): Promise<T[]> {
    if (!entities.length) return []
    const records = await this.listAllRecords(tableName)
    const recordByEntityId = new Map(records.map((record) => [String(record.fields.ID), record]))
    const creates: Record<string, unknown>[] = []
    const updates: Array<{ recordId: string; fields: Record<string, unknown> }> = []

    for (const entity of entities) {
      const fields = encodeEntity(entity)
      const existing = recordByEntityId.get(entity.id)
      if (existing) updates.push({ recordId: existing.record_id, fields })
      else creates.push(fields)
    }

    await this.batchUpdateRecords(tableName, updates)
    await this.batchCreateRecords(tableName, creates)
    return entities
  }

  async deleteEntity(tableName: TableName, id: string): Promise<boolean> {
    return (await this.deleteEntities(tableName, [id])) > 0
  }

  async deleteEntities(tableName: TableName, ids: string[]): Promise<number> {
    const idSet = new Set(ids.map((id) => String(id)).filter(Boolean))
    if (!idSet.size) return 0

    const records = await this.listAllRecords(tableName)
    const matches = records.filter((record) => idSet.has(String(record.fields.ID)))
    if (!matches.length) return 0

    try {
      await this.batchDeleteRecords(tableName, matches.map((record) => record.record_id))
      return matches.length
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (!message.includes('RecordIdNotFound') && !message.includes('1254043')) throw err
    }

    let deleted = 0
    for (const existing of matches) {
      try {
        await this.deleteRecord(tableName, existing.record_id)
        deleted += 1
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        if (!message.includes('RecordIdNotFound') && !message.includes('1254043')) throw err
      }
    }
    return deleted
  }

  async deleteAllEntities(tableName: TableName): Promise<number> {
    const records = await this.listAllRecords(tableName)
    await this.batchDeleteRecords(tableName, records.map((record) => record.record_id))
    return records.length
  }

  async replaceEntities<T extends { id: string }>(tableName: TableName, entities: T[]): Promise<number> {
    const deleted = await this.deleteAllEntities(tableName)
    await this.batchCreateRecords(
      tableName,
      entities.map((entity) => encodeEntity(entity)),
    )
    return deleted
  }

  listTasks(): Promise<Task[]> {
    return this.listEntities<Task>('tasks')
  }

  listProjects(): Promise<Project[]> {
    return this.listEntities<Project>('projects')
  }

  listProjectChatChannels(): Promise<ProjectChatChannel[]> {
    return this.listEntities<ProjectChatChannel>('projectChatChannels')
  }

  upsertProjectChatChannel(channel: ProjectChatChannel): Promise<ProjectChatChannel> {
    return this.upsertEntity<ProjectChatChannel>('projectChatChannels', channel)
  }

  listOkrs(): Promise<OKR[]> {
    return this.listEntities<OKR>('okrs')
  }

  listDeliveries(): Promise<Delivery[]> {
    return this.listEntities<Delivery>('deliveries')
  }

  listDailyReports(): Promise<DailyReport[]> {
    return this.listEntities<DailyReport>('dailyReports')
  }

  upsertDailyReport(report: DailyReport): Promise<DailyReport> {
    return this.upsertEntity<DailyReport>('dailyReports', report)
  }

  listMembers(): Promise<Member[]> {
    return this.listEntities<Member>('members')
  }

  upsertMember(member: Member): Promise<Member> {
    return this.upsertEntity<Member>('members', member)
  }

  listResourceIndex(): Promise<ResourceIndexEntry[]> {
    return this.listEntities<ResourceIndexEntry>('resourceIndex')
  }

  upsertResourceIndexEntry(entry: ResourceIndexEntry): Promise<ResourceIndexEntry> {
    return this.upsertEntity<ResourceIndexEntry>('resourceIndex', entry)
  }

  async listServerFiles(): Promise<ServerFileMetadata[]> {
    const records = await this.listEntities<ServerFileMetadata & { id?: string }>('serverFiles')
    return records.map(({ id: _id, ...file }) => file)
  }

  async upsertServerFile(file: ServerFileMetadata): Promise<ServerFileMetadata> {
    await this.upsertEntity<ServerFileMetadata & { id: string }>('serverFiles', { ...file, id: file.fileId })
    return file
  }

  listSyncCursors(): Promise<SyncCursor[]> {
    return this.listEntities<SyncCursor>('syncCursors')
  }

  upsertSyncCursor(cursor: SyncCursor): Promise<SyncCursor> {
    return this.upsertEntity<SyncCursor>('syncCursors', cursor)
  }

  listAgentEventLogs(): Promise<AgentEventLog[]> {
    return this.listEntities<AgentEventLog>('agentEventLogs')
  }

  upsertAgentEventLog(log: AgentEventLog): Promise<AgentEventLog> {
    return this.upsertEntity<AgentEventLog>('agentEventLogs', log)
  }
}

export function createBitableServiceFromEnv(): BitableService {
  return BitableService.fromEnv()
}

export async function ensureBitableSchemaFromEnv(): Promise<void> {
  const service = new BitableService(process.env.FEISHU_BITABLE_APP_TOKEN ?? '', {
    tasks: process.env.FEISHU_TABLE_TASKS,
    projects: process.env.FEISHU_TABLE_PROJECTS,
    projectChatChannels: process.env.FEISHU_TABLE_PROJECT_CHAT_CHANNELS,
    okrs: process.env.FEISHU_TABLE_OKRS,
    deliveries: process.env.FEISHU_TABLE_DELIVERIES,
    dailyReports: process.env.FEISHU_TABLE_DAILY_REPORTS,
    members: process.env.FEISHU_TABLE_MEMBERS,
    resourceIndex: process.env.FEISHU_TABLE_RESOURCE_INDEX,
    serverFiles: process.env.FEISHU_TABLE_SERVER_FILES,
    syncCursors: process.env.FEISHU_TABLE_SYNC_CURSORS,
    agentEventLogs: process.env.FEISHU_TABLE_AGENT_EVENT_LOGS,
  })
  await service.ensureSchema()
}
