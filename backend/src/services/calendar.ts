import crypto from 'crypto'
import type {
  MeetingRoomAvailabilityBoard,
  MeetingRoomAvailabilityRoom,
  MeetingRoomAvailabilitySlot,
  Member,
  Project,
  Task,
} from '../types/index.js'
import { getTenantAccessToken } from './feishu.js'

const OPEN_API_BASE = 'https://open.feishu.cn/open-apis'
const DEFAULT_TIMEZONE = 'Asia/Shanghai'
const DEFAULT_TIMEOUT_MS = 180_000

interface FeishuResponse<T> {
  code: number
  msg?: string
  data?: T
}

interface PrimaryCalendarData {
  calendar?: { calendar_id?: string }
  calendars?: Array<{ calendar?: { calendar_id?: string }; calendar_id?: string }>
}

interface CalendarEventData {
  event?: {
    event_id?: string
    app_link?: string
    organizer_calendar_id?: string
  }
}

interface CalendarShareInfoData {
  share_link?: string
}

interface CalendarAttendeesData {
  items?: Array<{
    attendee_id?: string
    type?: 'user' | 'chat' | 'resource' | 'third_party'
    user_id?: string
    room_id?: string
    display_name?: string
    is_organizer?: boolean
    rsvp_status?: string
  }>
  has_more?: boolean
  page_token?: string
}

interface RoomFindData {
  available_rooms?: Array<{
    room_id?: string
    room_name?: string
    name?: string
    capacity?: number | string
    reserve_until_time?: string
    is_activated?: boolean
  }>
  time_slots?: Array<{
    start?: string
    end?: string
    meeting_rooms?: Array<{
      room_id?: string
      room_name?: string
      name?: string
      capacity?: number | string
      reserve_until_time?: string
      is_activated?: boolean
    }>
  }>
}

interface VcRoomItem {
  room_id?: string
  name?: string
  room_name?: string
  full_name?: string
  capacity?: number | string
  is_disabled?: boolean
  building_name?: string
  floor_name?: string
}

interface VcRoomsListData {
  rooms?: VcRoomItem[]
  items?: VcRoomItem[]
  has_more?: boolean
  page_token?: string
  next_page_token?: string
}

interface FreeBusyListData {
  freebusy_list?: Array<{
    start_time?: string
    end_time?: string
  }>
}

export interface ScheduledCalendarEvent {
  calendarId: string
  eventId: string
  url?: string
  authType?: 'tenant' | 'user'
  meetingRoomStatus?: MeetingRoomReservationStatus
  meetingRoomError?: string
}

export type ScheduledMeeting = ScheduledCalendarEvent
export interface CalendarSyncOptions {
  userAccessToken?: string
  actorId?: string
  previousTask?: Task
}

type MeetingRoomReservationStatus = 'none' | 'reserved' | 'pending' | 'error'
type MeetingRoomReservationResult = {
  status: MeetingRoomReservationStatus
  error?: string
}
type CalendarAuth = { userAccessToken?: string }
const MEETING_ROOM_UNAVAILABLE_MESSAGE = '该会议室此时间段已被占用，请重新选择'

export class MeetingRoomUnavailableError extends Error {
  constructor(message = MEETING_ROOM_UNAVAILABLE_MESSAGE) {
    super(message)
    this.name = 'MeetingRoomUnavailableError'
  }
}

export function isMeetingRoomUnavailableError(error: unknown): error is MeetingRoomUnavailableError {
  return (
    error instanceof MeetingRoomUnavailableError ||
    (error instanceof Error && error.name === 'MeetingRoomUnavailableError')
  )
}

export interface MeetingRoomCandidate {
  roomId: string
  roomName: string
  capacity?: number
  reserveUntilTime?: string
  available: boolean
  availabilityStatus?: 'available' | 'booked' | 'unknown'
}

export interface MeetingRoomSearchInput {
  start: string
  end: string
  query?: string
  city?: string
  building?: string
  floor?: string
  minCapacity?: number
  maxCapacity?: number
}

export interface MeetingRoomAvailabilityInput {
  date: string
  query?: string
  forceRefresh?: boolean
}

interface AvailabilitySlotWindow {
  start: string
  end: string
  startMs: number
  endMs: number
}

interface BusyRange {
  startMs: number
  endMs: number
}

interface MeetingRoomAvailabilityCacheEntry {
  expiresAtMs: number
  board: MeetingRoomAvailabilityBoard
}

const MEETING_ROOM_AVAILABILITY_CACHE_TTL_MS = 60_000
const meetingRoomAvailabilityCache = new Map<string, MeetingRoomAvailabilityCacheEntry>()

function requestTimeout(): AbortSignal {
  const timeout = Number(process.env.FEISHU_REQUEST_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS)
  return AbortSignal.timeout(Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_TIMEOUT_MS)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function calendarRequest<T>(pathName: string, init?: RequestInit, auth?: CalendarAuth): Promise<T> {
  const token = auth?.userAccessToken ?? (await getTenantAccessToken())
  const resp = await fetch(`${OPEN_API_BASE}${pathName}`, {
    ...init,
    signal: requestTimeout(),
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  })
  const data = (await resp.json()) as FeishuResponse<T>
  if (data.code !== 0) {
    throw new Error(`Feishu Calendar API failed (${data.code}): ${data.msg ?? 'unknown error'}`)
  }
  return (data.data ?? {}) as T
}

function timezone(): string {
  return process.env.FEISHU_CALENDAR_TIMEZONE || process.env.TZ || DEFAULT_TIMEZONE
}

function normalizeCalendarDateTime(value: string | undefined, fallback?: string): string {
  const raw = value || fallback
  if (!raw) throw new Error('Meeting start/end time is required')
  if (/([zZ]|[+-]\d{2}:\d{2})$/.test(raw)) return raw
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return `${raw}T00:00:00+08:00`
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return `${raw}:00+08:00`
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(raw)) return `${raw}+08:00`
  return raw
}

function parseDateTime(value: string | undefined, fallback?: string): Date {
  const normalized = normalizeCalendarDateTime(value, fallback)
  const date = new Date(normalized)
  if (!Number.isFinite(date.valueOf())) throw new Error(`Invalid meeting time: ${value || fallback}`)
  return date
}

function meetingEnd(task: Task, start: Date): Date {
  if (task.meetingEndAt) return parseDateTime(task.meetingEndAt)
  const end = new Date(start)
  end.setMinutes(end.getMinutes() + 30)
  return end
}

function meetingTimeRange(task: Task): { start: Date; end: Date; startText: string; endText: string } {
  const fallbackStart = task.dueDate ? `${task.dueDate}T10:00` : undefined
  const startText = normalizeCalendarDateTime(task.meetingStartAt, fallbackStart)
  const start = parseDateTime(startText)
  const end = meetingEnd(task, start)
  if (end <= start) throw new Error('Meeting end time must be later than start time')
  return {
    start,
    end,
    startText,
    endText: normalizeCalendarDateTime(task.meetingEndAt ?? isoLocalDateTime(end)),
  }
}

function isoLocalDateTime(date: Date): string {
  const offsetMinutes = 8 * 60
  const local = new Date(date.valueOf() + offsetMinutes * 60_000)
  return `${local.toISOString().slice(0, 19)}+08:00`
}

function unixSeconds(date: Date): string {
  return String(Math.floor(date.valueOf() / 1000))
}

function idempotencyKey(task: Task, kind: 'meeting' | 'task_due'): string {
  return crypto
    .createHash('sha256')
    .update(
      [
        `sugarman-${kind}`,
        task.id,
        task.assigneeId,
        task.dueDate,
        task.meetingStartAt,
        task.meetingEndAt,
        task.meetingRoomId,
      ].join(':'),
    )
    .digest('hex')
    .slice(0, 32)
}

function memberOpenIds(memberIds: string[], members: Member[]): string[] {
  const memberById = new Map(members.map((member) => [member.id, member]))
  return [
    ...new Set(
      memberIds
        .map((id) => memberById.get(id)?.openId)
        .filter((openId): openId is string => Boolean(openId)),
    ),
  ]
}

function participantIds(task: Task, project: Project): string[] {
  if (task.taskType === 'meeting') {
    return [task.assigneeId, ...(task.collaboratorIds ?? []), task.contactId].filter((id): id is string =>
      Boolean(id),
    )
  }
  return [
    project.ownerId,
    ...(project.teamMemberIds ?? []),
    task.assigneeId,
    ...(task.collaboratorIds ?? []),
    task.contactId,
  ].filter((id): id is string => Boolean(id))
}

function meetingRoomIds(task: Task): string[] {
  return task.taskType === 'meeting' && task.meetingRoomId ? [task.meetingRoomId] : []
}

function taskOwnerIds(task: Task): string[] {
  return [task.assigneeId].filter(Boolean)
}

function eventUrlForTask(task: Task): string | undefined {
  const base = process.env.FRONTEND_BASE_URL ?? ''
  return base ? `${base}/?task=${encodeURIComponent(task.id)}` : undefined
}

function nextDay(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`)
  if (!Number.isFinite(parsed.valueOf())) throw new Error(`Invalid task due date: ${date}`)
  parsed.setUTCDate(parsed.getUTCDate() + 1)
  return parsed.toISOString().slice(0, 10)
}

function taskStatusLabel(task: Task): string {
  if (task.status === 'done') return '已完成'
  if (task.status === 'doing') return '进行中'
  if (task.status === 'blocked') return '阻塞'
  if (task.status === 'pending_confirmation') return '待确认'
  return '待开始'
}

function baseDescription(task: Task, project: Project, label: string): string {
  const taskUrl = eventUrlForTask(task)
  return [
    label,
    `项目：${project.name}`,
    `任务状态：${taskStatusLabel(task)}`,
    task.taskType === 'meeting' && task.meetingRoomName ? `会议室：${task.meetingRoomName}` : undefined,
    task.dueDate ? `截止日期：${task.dueDate}` : undefined,
    taskUrl ? `任务链接：${taskUrl}` : undefined,
    task.resourceRequirement ? `所需资源：${task.resourceRequirement}` : undefined,
    task.deliveryRequirement ? `交付要求：${task.deliveryRequirement}` : undefined,
    task.prdLink ? `PRD：${task.prdLink}` : undefined,
    task.kbLink ? `资料链接：${task.kbLink}` : undefined,
  ]
    .filter(Boolean)
    .join('\n')
}

function meetingEventBody(task: Task, project: Project): Record<string, unknown> {
  const { start, end } = meetingTimeRange(task)

  return {
    summary: task.status === 'done' ? `已完成：${task.title}` : task.title,
    description: baseDescription(task, project, 'Sugarman项目管理会议任务'),
    start_time: { timestamp: unixSeconds(start), timezone: timezone() },
    end_time: { timestamp: unixSeconds(end), timezone: timezone() },
    location: task.meetingRoomName ? { name: task.meetingRoomName } : undefined,
    attendee_ability: 'can_see_others',
    free_busy_status: 'busy',
    visibility: 'default',
    need_notification: true,
    reminders: task.status === 'done' ? [] : [{ minutes: 5 }],
    vchat: {
      vc_type: 'vc',
      icon_type: 'vc',
      meeting_settings: {
        allow_attendees_start: true,
        join_meeting_permission: 'only_event_attendees',
      },
    },
  }
}

function taskDueEventBody(task: Task, project: Project): Record<string, unknown> {
  if (!task.dueDate) throw new Error('Task due date is required to create calendar event')
  return {
    summary: `${task.status === 'done' ? '已完成' : '任务截止'}：${task.title}`,
    description: baseDescription(task, project, 'Sugarman项目管理任务'),
    start_time: { date: task.dueDate },
    end_time: { date: nextDay(task.dueDate) },
    attendee_ability: 'can_see_others',
    free_busy_status: 'free',
    visibility: 'default',
    need_notification: true,
    reminders: task.status === 'done' ? [] : [{ minutes: 60 * 24 }],
  }
}

function calendarEventBody(task: Task, project: Project): Record<string, unknown> {
  return task.taskType === 'meeting' ? meetingEventBody(task, project) : taskDueEventBody(task, project)
}

export function calendarParticipantSignature(task: Task, project: Project): string {
  const ids = task.taskType === 'meeting' ? participantIds(task, project) : taskOwnerIds(task)
  return [...new Set([...ids, ...meetingRoomIds(task)])].sort().join('|')
}

async function primaryCalendarId(auth?: CalendarAuth): Promise<string> {
  const data = await calendarRequest<PrimaryCalendarData>(
    '/calendar/v4/calendars/primary?user_id_type=open_id',
    {
      method: 'POST',
    },
    auth,
  )
  const calendarId =
    data.calendar?.calendar_id ??
    data.calendars?.[0]?.calendar?.calendar_id ??
    data.calendars?.[0]?.calendar_id
  if (!calendarId) throw new Error('Failed to resolve primary calendar id')
  return calendarId
}

function numericCapacity(value: number | string | undefined): number | undefined {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

function normalizeRoom(room: {
  room_id?: string
  roomId?: string
  room_name?: string
  roomName?: string
  name?: string
  full_name?: string
  capacity?: number | string
  reserve_until_time?: string
  reserveUntilTime?: string
}): MeetingRoomCandidate | undefined {
  const roomId = room.room_id ?? room.roomId ?? ''
  if (!roomId) return undefined
  return {
    roomId,
    roomName: room.full_name ?? room.room_name ?? room.roomName ?? room.name ?? roomId,
    capacity: numericCapacity(room.capacity),
    reserveUntilTime: room.reserve_until_time ?? room.reserveUntilTime,
    available: true,
    availabilityStatus: 'available',
  }
}

function uniqueRooms(rooms: MeetingRoomCandidate[]): MeetingRoomCandidate[] {
  const byId = new Map<string, MeetingRoomCandidate>()
  for (const room of rooms) {
    const existing = byId.get(room.roomId)
    byId.set(room.roomId, { ...existing, ...room, roomName: existing?.roomName ?? room.roomName })
  }
  return [...byId.values()]
}

function configuredMeetingRooms(query?: string): MeetingRoomCandidate[] {
  const raw = process.env.FEISHU_MEETING_ROOM_DIRECTORY?.trim()
  if (!raw) return []
  let parsed: unknown
  for (const candidate of [raw, raw.replace(/\\"/g, '"')]) {
    try {
      parsed = JSON.parse(candidate)
      break
    } catch {
      parsed = undefined
    }
  }
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      parsed = undefined
    }
  }
  if (!Array.isArray(parsed)) {
    parsed = raw
      .split(/[;\n]/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [roomId, roomName, capacity] = line.split('|').map((part) => part.trim())
        return { roomId, roomName, capacity }
      })
  }
  const keyword = query?.trim().toLowerCase()
  return uniqueRooms(
    (Array.isArray(parsed) ? parsed : [])
      .map((room) => normalizeRoom(room as Parameters<typeof normalizeRoom>[0]))
      .filter((room): room is MeetingRoomCandidate => Boolean(room))
      .map((room) => ({ ...room, available: false, availabilityStatus: 'unknown' as const }))
      .filter((room) => !keyword || room.roomName.toLowerCase().includes(keyword)),
  )
}

export async function findAvailableMeetingRooms(input: MeetingRoomSearchInput): Promise<MeetingRoomCandidate[]> {
  if (process.env.MOCK_MODE !== 'false') {
    return [
      {
        roomId: 'omm_mock_main_room',
        roomName: 'Mock会议室',
        capacity: 8,
        available: true,
      },
    ]
  }

  const body: Record<string, unknown> = {
    event_start_time: normalizeCalendarDateTime(input.start),
    event_end_time: normalizeCalendarDateTime(input.end),
  }
  const defaultRoomQuery = process.env.FEISHU_MEETING_ROOM_SEARCH_DEFAULT?.trim() || '会议室'
  const roomQuery = input.query?.trim() || defaultRoomQuery
  if (roomQuery) body.room_name = roomQuery
  if (input.city?.trim()) body.city = input.city.trim()
  if (input.building?.trim()) body.building = input.building.trim()
  if (input.floor?.trim()) body.floor = input.floor.trim()
  if (Number.isFinite(input.minCapacity) && input.minCapacity! > 0) body.min_capacity = input.minCapacity
  if (Number.isFinite(input.maxCapacity) && input.maxCapacity! > 0) body.max_capacity = input.maxCapacity

  const data = await calendarRequest<RoomFindData>('/calendar/v4/freebusy/room_find', {
    method: 'POST',
    body: JSON.stringify(body),
  })

  const rooms = [
    ...(data.available_rooms ?? []),
    ...(data.time_slots ?? []).flatMap((slot) => slot.meeting_rooms ?? []),
  ]

  return uniqueRooms(
    rooms
      .map((room) => normalizeRoom(room))
      .filter((room): room is MeetingRoomCandidate => Boolean(room)),
  )
}

export async function listMeetingRoomsWithAvailability(input: MeetingRoomSearchInput): Promise<MeetingRoomCandidate[]> {
  if (process.env.MOCK_MODE !== 'false') return findAvailableMeetingRooms(input)
  const availableRooms = await findAvailableMeetingRooms(input)
  const rooms = await listMeetingRooms(input.query).catch((err) => {
    const fallbackRooms = configuredMeetingRooms(input.query)
    if (fallbackRooms.length) return fallbackRooms
    console.warn(err instanceof Error ? err.message : err)
    return availableRooms
  })
  const availableById = new Map(availableRooms.map((room) => [room.roomId, room]))
  return uniqueRooms(rooms).map((room) => {
    const available = availableById.get(room.roomId)
    return {
      ...room,
      roomName: room.roomName || available?.roomName || room.roomId,
      capacity: room.capacity ?? available?.capacity,
      reserveUntilTime: available?.reserveUntilTime,
      available: Boolean(available),
      availabilityStatus: available ? ('available' as const) : ('booked' as const),
    }
  })
}

async function listMeetingRooms(query?: string): Promise<MeetingRoomCandidate[]> {
  const rooms: VcRoomItem[] = []
  let pageToken: string | undefined
  do {
    const params = new URLSearchParams({ page_size: '100' })
    if (pageToken) params.set('page_token', pageToken)
    const data = await calendarRequest<VcRoomsListData>(`/vc/v1/rooms?${params.toString()}`, { method: 'GET' })
    rooms.push(...(data.rooms ?? data.items ?? []))
    pageToken = data.has_more ? data.page_token ?? data.next_page_token : undefined
  } while (pageToken)

  const keyword = query?.trim().toLowerCase()
  return rooms
    .map((room) => {
      const roomName = room.full_name ?? room.room_name ?? room.name ?? room.room_id ?? '未命名会议室'
      return {
        roomId: room.room_id ?? '',
        roomName,
        capacity: numericCapacity(room.capacity),
        available: false,
        availabilityStatus: 'unknown' as const,
      }
    })
    .filter((room) => room.roomId)
    .filter((room) => !keyword || room.roomName.toLowerCase().includes(keyword))
}

function validateScheduleDate(date: string): string {
  const value = date.trim()
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) throw new Error('date must use YYYY-MM-DD format')
  const [, yearText, monthText, dayText] = match
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new Error('date must be a valid calendar date')
  }
  return value
}

function minutesToClock(minutes: number): string {
  const hour = Math.floor(minutes / 60)
  const minute = minutes % 60
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

function scheduleDateTime(date: string, clock: string): string {
  return `${date}T${clock}:00+08:00`
}

function buildAvailabilitySlots(date: string): AvailabilitySlotWindow[] {
  const slots: AvailabilitySlotWindow[] = []
  for (let minute = 9 * 60; minute < 22 * 60; minute += 30) {
    const start = scheduleDateTime(date, minutesToClock(minute))
    const end = scheduleDateTime(date, minutesToClock(minute + 30))
    const startMs = Date.parse(start)
    const endMs = Date.parse(end)
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) throw new Error(`Invalid schedule slot for ${date}`)
    slots.push({ start, end, startMs, endMs })
  }
  return slots
}

function parseFeishuTime(value: string | undefined): number {
  if (!value) throw new Error('Feishu freebusy item is missing start or end time')
  const numeric = Number(value)
  if (/^\d+$/.test(value) && Number.isFinite(numeric)) return numeric * 1000
  const parsed = Date.parse(normalizeCalendarDateTime(value))
  if (!Number.isFinite(parsed)) throw new Error(`Invalid Feishu freebusy time: ${value}`)
  return parsed
}

function slotOverlapsBusyRange(slot: AvailabilitySlotWindow, range: BusyRange): boolean {
  return slot.startMs < range.endMs && range.startMs < slot.endMs
}

function meetingRoomScheduleConcurrency(): number {
  const parsed = Number(process.env.FEISHU_MEETING_ROOM_SCHEDULE_CONCURRENCY ?? 4)
  if (!Number.isFinite(parsed) || parsed < 1) return 4
  return Math.min(Math.floor(parsed), 8)
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIndex = 0
  const workerCount = Math.min(Math.max(1, limit), items.length)
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex
        nextIndex += 1
        results[index] = await mapper(items[index], index)
      }
    }),
  )
  return results
}

async function listMeetingRoomDirectory(query?: string): Promise<MeetingRoomCandidate[]> {
  const configured = configuredMeetingRooms(query)
  if (process.env.MOCK_MODE !== 'false') {
    return configured.length
      ? configured
      : [
          {
            roomId: 'omm_mock_main_room',
            roomName: 'Mock会议室',
            capacity: 8,
            available: false,
            availabilityStatus: 'unknown',
          },
        ]
  }

  try {
    const rooms = await listMeetingRooms(query)
    if (rooms.length) return uniqueRooms(rooms)
  } catch (err) {
    if (configured.length) return configured
    throw err
  }

  return configured
}

async function listRoomBusyRanges(roomId: string, start: string, end: string): Promise<BusyRange[]> {
  const data = await calendarRequest<FreeBusyListData>('/calendar/v4/freebusy/list', {
    method: 'POST',
    body: JSON.stringify({
      time_min: start,
      time_max: end,
      room_id: roomId,
      only_busy: true,
    }),
  })

  return (data.freebusy_list ?? []).map((item) => {
    const startMs = parseFeishuTime(item.start_time)
    const endMs = parseFeishuTime(item.end_time)
    if (endMs <= startMs) throw new Error(`Invalid Feishu freebusy range for room ${roomId}`)
    return { startMs, endMs }
  })
}

function normalizeScheduleQuery(query?: string): string {
  return query?.trim() ?? ''
}

function meetingRoomAvailabilityCacheKey(date: string, query: string): string {
  return `${date}:${query.toLowerCase()}`
}

function cloneMeetingRoomAvailabilityBoard(
  board: MeetingRoomAvailabilityBoard,
  cached: boolean,
): MeetingRoomAvailabilityBoard {
  return {
    ...board,
    cached,
    rooms: board.rooms.map((room) => ({
      ...room,
      slots: room.slots.map((slot) => ({ ...slot })),
    })),
  }
}

async function buildMeetingRoomAvailabilityBoard(
  input: MeetingRoomAvailabilityInput,
): Promise<MeetingRoomAvailabilityBoard> {
  const date = validateScheduleDate(input.date)
  const slots = buildAvailabilitySlots(date)
  const query = normalizeScheduleQuery(input.query)
  const rooms = await listMeetingRoomDirectory(query || undefined)
  const rangeStart = scheduleDateTime(date, '09:00')
  const rangeEnd = scheduleDateTime(date, '22:00')
  const cacheExpiresAt = new Date(Date.now() + MEETING_ROOM_AVAILABILITY_CACHE_TTL_MS).toISOString()

  if (process.env.MOCK_MODE !== 'false') {
    return {
      date,
      rangeStart,
      rangeEnd,
      slotMinutes: 30,
      cached: false,
      cacheExpiresAt,
      rooms: rooms.map((room): MeetingRoomAvailabilityRoom => ({
        roomId: room.roomId,
        roomName: room.roomName,
        capacity: room.capacity,
        reserveUntilTime: room.reserveUntilTime,
        slots: slots.map(
          (slot): MeetingRoomAvailabilitySlot => ({
            start: slot.start,
            end: slot.end,
            status: 'available',
            canSeeDetail: false,
          }),
        ),
      })),
    }
  }

  const roomBusyRanges = await mapWithConcurrency(
    rooms,
    meetingRoomScheduleConcurrency(),
    async (room): Promise<{ roomId: string; ranges?: BusyRange[] }> => {
      try {
        return { roomId: room.roomId, ranges: await listRoomBusyRanges(room.roomId, rangeStart, rangeEnd) }
      } catch (err) {
        console.warn(
          '[meeting-room-schedule] failed to query room freebusy',
          room.roomId,
          err instanceof Error ? err.message : err,
        )
        return { roomId: room.roomId }
      }
    },
  )
  const rangesByRoomId = new Map(roomBusyRanges.map((entry) => [entry.roomId, entry.ranges]))

  return {
    date,
    rangeStart,
    rangeEnd,
    slotMinutes: 30,
    cached: false,
    cacheExpiresAt,
    rooms: rooms.map((room): MeetingRoomAvailabilityRoom => {
      const ranges = rangesByRoomId.get(room.roomId)
      return {
        roomId: room.roomId,
        roomName: room.roomName,
        capacity: room.capacity,
        reserveUntilTime: room.reserveUntilTime,
        slots: slots.map(
          (slot): MeetingRoomAvailabilitySlot => ({
            start: slot.start,
            end: slot.end,
            status: ranges
              ? ranges.some((range) => slotOverlapsBusyRange(slot, range))
                ? 'occupied'
                : 'available'
              : 'unknown',
            canSeeDetail: false,
          }),
        ),
      }
    }),
  }
}

export async function getMeetingRoomAvailabilityBoard(
  input: MeetingRoomAvailabilityInput,
): Promise<MeetingRoomAvailabilityBoard> {
  const date = validateScheduleDate(input.date)
  const query = normalizeScheduleQuery(input.query)
  const cacheKey = meetingRoomAvailabilityCacheKey(date, query)
  const now = Date.now()

  if (!input.forceRefresh) {
    const cached = meetingRoomAvailabilityCache.get(cacheKey)
    if (cached && cached.expiresAtMs > now) {
      return cloneMeetingRoomAvailabilityBoard(cached.board, true)
    }
    if (cached) meetingRoomAvailabilityCache.delete(cacheKey)
  }

  const board = await buildMeetingRoomAvailabilityBoard({ date, query: query || undefined })
  const expiresAtMs = Date.now() + MEETING_ROOM_AVAILABILITY_CACHE_TTL_MS
  const cachedBoard = { ...board, cached: false, cacheExpiresAt: new Date(expiresAtMs).toISOString() }
  meetingRoomAvailabilityCache.set(cacheKey, {
    expiresAtMs,
    board: cloneMeetingRoomAvailabilityBoard(cachedBoard, false),
  })
  return cloneMeetingRoomAvailabilityBoard(cachedBoard, false)
}

function meetingRoomReservationChanged(task: Task, previous?: Task): boolean {
  if (!previous) return true
  return (
    task.taskType !== previous.taskType ||
    task.meetingRoomId !== previous.meetingRoomId ||
    task.meetingStartAt !== previous.meetingStartAt ||
    task.meetingEndAt !== previous.meetingEndAt
  )
}

export async function assertMeetingRoomAvailableForTask(task: Task, previous?: Task): Promise<void> {
  if (task.taskType !== 'meeting' || !task.meetingRoomId) return
  if (previous && !meetingRoomReservationChanged(task, previous)) return
  if (process.env.MOCK_MODE !== 'false') return
  const { startText, endText } = meetingTimeRange(task)
  const rooms = await findAvailableMeetingRooms({ start: startText, end: endText })
  const matched = rooms.find((room) => room.roomId === task.meetingRoomId)
  if (!matched) {
    throw new MeetingRoomUnavailableError()
  }
}

export async function createMeetingEventForTask(
  task: Task,
  project: Project,
  members: Member[],
  options?: CalendarSyncOptions,
): Promise<ScheduledCalendarEvent> {
  if (task.calendarEventId && task.calendarStatus === 'scheduled') {
    return {
      calendarId: task.calendarId ?? '',
      eventId: task.calendarEventId,
      url: task.calendarEventUrl,
      authType: task.calendarAuthType,
    }
  }
  if (process.env.MOCK_MODE !== 'false') {
    return {
      calendarId: 'mock-primary-calendar',
      eventId: `mock-calendar-${task.id}`,
      url: `/mock/calendar/events/${encodeURIComponent(task.id)}`,
      authType: 'tenant',
    }
  }

  const attendeeOpenIds = memberOpenIds(participantIds(task, project), members)
  const roomIds = meetingRoomIds(task)
  const auth = roomIds.length && options?.userAccessToken ? { userAccessToken: options.userAccessToken } : undefined
  const authType = auth ? 'user' : 'tenant'
  const calendarId = await primaryCalendarId(auth)
  await assertMeetingRoomAvailableForTask(task)
  const params = new URLSearchParams({
    user_id_type: 'open_id',
    idempotency_key: idempotencyKey(task, 'meeting'),
  })
  const data = await calendarRequest<CalendarEventData>(
    `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
    {
      method: 'POST',
      body: JSON.stringify(meetingEventBody(task, project)),
    },
    auth,
  )

  const eventId = data.event?.event_id
  if (!eventId) throw new Error('Failed to create meeting event')

  try {
    await addEventAttendees(calendarId, eventId, attendeeOpenIds, roomIds, {
      auth,
      approvalReason: meetingRoomApprovalReason(task, project),
    })
    const meetingRoomReservation = await resolveMeetingRoomsStatus(calendarId, eventId, roomIds, auth)
    const share = await calendarRequest<CalendarShareInfoData>(
      `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}/share_info`,
      { method: 'POST' },
      auth,
    ).catch(() => undefined)

    return {
      calendarId,
      eventId,
      url: share?.share_link ?? data.event?.app_link,
      authType,
      meetingRoomStatus: meetingRoomReservation.status,
      meetingRoomError:
        meetingRoomReservation.error ??
        (!auth && roomIds.length ? missingUserApprovalAuthMessage(task.meetingRoomName) : undefined),
    }
  } catch (err) {
    await deleteCalendarEventById(calendarId, eventId, false, auth).catch(() => undefined)
    throw err
  }
}

export async function createTaskDueEventForTask(
  task: Task,
  project: Project,
  members: Member[],
): Promise<ScheduledCalendarEvent> {
  if (task.calendarEventId && task.calendarStatus === 'scheduled') {
    return {
      calendarId: task.calendarId ?? '',
      eventId: task.calendarEventId,
      url: task.calendarEventUrl,
      authType: task.calendarAuthType,
    }
  }
  if (process.env.MOCK_MODE !== 'false') {
    return {
      calendarId: 'mock-primary-calendar',
      eventId: `mock-calendar-${task.id}`,
      url: `/mock/calendar/events/${encodeURIComponent(task.id)}`,
      authType: 'tenant',
    }
  }

  const calendarId = await primaryCalendarId()
  const attendeeOpenIds = memberOpenIds(taskOwnerIds(task), members)
  if (!attendeeOpenIds.length) throw new Error('Task assignee has no Feishu open_id for calendar attendee')

  const params = new URLSearchParams({
    user_id_type: 'open_id',
    idempotency_key: idempotencyKey(task, 'task_due'),
  })
  const data = await calendarRequest<CalendarEventData>(
    `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
    {
      method: 'POST',
      body: JSON.stringify(taskDueEventBody(task, project)),
    },
  )

  const eventId = data.event?.event_id
  if (!eventId) throw new Error('Failed to create task due calendar event')

  await calendarRequest(
    `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}/attendees?user_id_type=open_id`,
    {
      method: 'POST',
      body: JSON.stringify({
        need_notification: true,
        attendees: attendeeOpenIds.map((openId) => ({ type: 'user', user_id: openId })),
      }),
    },
  )

  const share = await calendarRequest<CalendarShareInfoData>(
    `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}/share_info`,
    { method: 'POST' },
  ).catch(() => undefined)

  return {
    calendarId,
    eventId,
    url: share?.share_link ?? data.event?.app_link,
    authType: 'tenant',
  }
}

export async function createCalendarEventForTask(
  task: Task,
  project: Project,
  members: Member[],
  options?: CalendarSyncOptions,
): Promise<ScheduledCalendarEvent> {
  return task.taskType === 'meeting'
    ? createMeetingEventForTask(task, project, members, options)
    : createTaskDueEventForTask(task, project, members)
}

export async function refreshMeetingRoomStatusForTask(
  task: Task,
  options?: CalendarSyncOptions,
): Promise<MeetingRoomReservationResult> {
  if (task.taskType !== 'meeting' || !task.calendarEventId || !task.meetingRoomId) return { status: 'none' }
  if (process.env.MOCK_MODE !== 'false') return { status: task.meetingRoomStatus ?? 'reserved' }

  if (task.calendarAuthType === 'user' && !options?.userAccessToken) {
    return {
      status: task.meetingRoomStatus ?? 'pending',
      error: missingUserApprovalAuthMessage(task.meetingRoomName),
    }
  }

  const auth =
    task.calendarAuthType === 'user' && options?.userAccessToken
      ? { userAccessToken: options.userAccessToken }
      : undefined
  const calendarId = task.calendarId || (await primaryCalendarId(auth))
  return resolveMeetingRoomsStatus(calendarId, task.calendarEventId, meetingRoomIds(task), auth)
}

async function shareInfo(calendarId: string, eventId: string, auth?: CalendarAuth): Promise<string | undefined> {
  const share = await calendarRequest<CalendarShareInfoData>(
    `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}/share_info`,
    { method: 'POST' },
    auth,
  ).catch(() => undefined)
  return share?.share_link
}

async function addEventAttendees(
  calendarId: string,
  eventId: string,
  openIds: string[],
  roomIds: string[] = [],
  options?: { auth?: CalendarAuth; approvalReason?: string },
): Promise<void> {
  if (!openIds.length && !roomIds.length) return
  await calendarRequest(
    `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}/attendees?user_id_type=open_id`,
    {
      method: 'POST',
      body: JSON.stringify({
        need_notification: true,
        attendees: [
          ...openIds.map((openId) => ({ type: 'user', user_id: openId })),
          ...roomIds.map((roomId) => ({
            type: 'resource',
            room_id: roomId,
            ...(options?.auth?.userAccessToken ? { approval_reason: options.approvalReason } : {}),
          })),
        ],
      }),
    },
    options?.auth,
  )
}

async function listEventAttendees(
  calendarId: string,
  eventId: string,
  auth?: CalendarAuth,
): Promise<NonNullable<CalendarAttendeesData['items']>> {
  const items: NonNullable<CalendarAttendeesData['items']> = []
  let pageToken: string | undefined
  do {
    const params = new URLSearchParams({ user_id_type: 'open_id', page_size: '100' })
    if (pageToken) params.set('page_token', pageToken)
    const data = await calendarRequest<CalendarAttendeesData>(
      `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}/attendees?${params.toString()}`,
      { method: 'GET' },
      auth,
    )
    items.push(...(data.items ?? []))
    pageToken = data.has_more ? data.page_token : undefined
  } while (pageToken)
  return items
}

async function resolveMeetingRoomsStatus(
  calendarId: string,
  eventId: string,
  roomIds: string[],
  auth?: CalendarAuth,
): Promise<MeetingRoomReservationResult> {
  if (!roomIds.length) return { status: 'none' }
  const attempts = Math.max(1, Number(process.env.FEISHU_MEETING_ROOM_CONFIRM_ATTEMPTS ?? 6))
  const intervalMs = Math.max(300, Number(process.env.FEISHU_MEETING_ROOM_CONFIRM_INTERVAL_MS ?? 1000))
  let lastResourceAttendees: NonNullable<CalendarAttendeesData['items']> = []

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const attendees = await listEventAttendees(calendarId, eventId, auth)
    const resourceAttendees = attendees.filter((attendee) => attendee.type === 'resource' && attendee.room_id)
    lastResourceAttendees = resourceAttendees
    const missingRooms = roomIds.filter(
      (roomId) => !resourceAttendees.some((attendee) => attendee.room_id === roomId),
    )
    if (missingRooms.length) {
      if (attempt < attempts) {
        await sleep(intervalMs)
        continue
      }
      return {
        status: 'error',
        error: `会议室预约未确认：${missingRooms.join('、')} 未出现在飞书日程参与人中。`,
      }
    }

    const targetRooms = resourceAttendees.filter((attendee) => roomIds.includes(attendee.room_id!))
    const declinedRooms = targetRooms.filter((attendee) => attendee.rsvp_status === 'decline')
    if (declinedRooms.length) {
      return { status: 'error', error: meetingRoomReservationError(declinedRooms, '未接受预约') }
    }

    if (targetRooms.every((attendee) => attendee.rsvp_status === 'accept')) return { status: 'reserved' }
    if (attempt < attempts) await sleep(intervalMs)
  }

  const targetRooms = lastResourceAttendees.filter((attendee) => roomIds.includes(attendee.room_id!))
  if (targetRooms.length === roomIds.length) {
    return { status: 'pending', error: pendingMeetingRoomMessage(roomIds) }
  }
  return { status: 'error', error: meetingRoomReservationError(targetRooms, '预约未被飞书确认') }
}

function meetingRoomReservationError(
  rooms: NonNullable<CalendarAttendeesData['items']>,
  statusText: string,
): string {
  const names = rooms
    .map((attendee) => {
      const status = attendee.rsvp_status ? `，状态 ${attendee.rsvp_status}` : ''
      return `${attendee.display_name || attendee.room_id}${status}`
    })
    .filter(Boolean)
    .join('、')
  return `会议室「${names || '未知会议室'}」${statusText}。如果这是审批型会议室，需要创建人重新登录 Sugarman项目管理后由系统用用户身份提交审批申请；也可以换一个无需审批的可用会议室。`
}

function pendingMeetingRoomMessage(roomIds: string[]): string | undefined {
  if (!roomIds.length) return undefined
  return '会议室预约已提交到飞书，当前处于待审批/待确认状态；审批通过后飞书日程会自动显示会议室。'
}

function meetingRoomApprovalReason(task: Task, project: Project): string {
  return `Sugarman项目管理：${project.name} / ${task.title}`
}

function missingUserApprovalAuthMessage(roomName?: string): string {
  return `会议室${roomName ? `「${roomName}」` : ''}可能需要审批。审批型会议室必须由创建人用户身份提交申请，请重新登录 Sugarman项目管理后重新保存会议任务。`
}

async function syncEventAttendees(
  calendarId: string,
  eventId: string,
  targetOpenIds: string[],
  targetRoomIds: string[] = [],
  options?: { auth?: CalendarAuth; approvalReason?: string },
): Promise<MeetingRoomReservationResult> {
  const target = new Set(targetOpenIds)
  const targetRooms = new Set(targetRoomIds)
  const attendees = await listEventAttendees(calendarId, eventId, options?.auth)
  const existing = attendees.filter((attendee) => attendee.type === 'user' && attendee.user_id && !attendee.is_organizer)
  const existingRooms = attendees.filter((attendee) => attendee.type === 'resource' && attendee.room_id)
  const existingOpenIds = new Set(existing.map((attendee) => attendee.user_id!))
  const existingRoomIds = new Set(existingRooms.map((attendee) => attendee.room_id!))
  const toAdd = [...target].filter((openId) => !existingOpenIds.has(openId))
  const roomsToAdd = [...targetRooms].filter((roomId) => !existingRoomIds.has(roomId))
  const toRemove = existing.map((attendee) => attendee.user_id!).filter((openId) => !target.has(openId))
  const roomsToRemove = existingRooms.map((attendee) => attendee.room_id!).filter((roomId) => !targetRooms.has(roomId))

  await addEventAttendees(calendarId, eventId, toAdd, roomsToAdd, options)
  if (toRemove.length || roomsToRemove.length) {
    await calendarRequest(
      `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}/attendees/batch_delete?user_id_type=open_id`,
      {
        method: 'POST',
        body: JSON.stringify({
          need_notification: true,
          delete_ids: [
            ...toRemove.map((openId) => ({ type: 'user', user_id: openId })),
            ...roomsToRemove.map((roomId) => ({ type: 'resource', room_id: roomId })),
          ],
        }),
      },
      options?.auth,
    )
  }
  return resolveMeetingRoomsStatus(calendarId, eventId, targetRoomIds, options?.auth)
}

export async function updateCalendarEventForTask(
  task: Task,
  project: Project,
  members: Member[],
  options?: CalendarSyncOptions,
): Promise<ScheduledCalendarEvent> {
  if (!task.calendarEventId) return createCalendarEventForTask(task, project, members, options)
  if (process.env.MOCK_MODE !== 'false') {
    return {
      calendarId: 'mock-primary-calendar',
      eventId: task.calendarEventId,
      url: task.calendarEventUrl ?? `/mock/calendar/events/${encodeURIComponent(task.id)}`,
      authType: task.calendarAuthType ?? 'tenant',
    }
  }

  const attendeeOpenIds = memberOpenIds(task.taskType === 'meeting' ? participantIds(task, project) : taskOwnerIds(task), members)
  if (!attendeeOpenIds.length) throw new Error('Task has no Feishu open_id calendar attendee')
  const roomIds = meetingRoomIds(task)
  const shouldUseUserCalendar = task.taskType === 'meeting' && roomIds.length && options?.userAccessToken
  if (shouldUseUserCalendar && task.calendarAuthType !== 'user') {
    await deleteCalendarEventForTask(task, { notify: false }).catch(() => undefined)
    return createMeetingEventForTask(
      { ...task, calendarEventId: undefined, calendarStatus: 'none' },
      project,
      members,
      options,
    )
  }
  const auth = task.calendarAuthType === 'user' && options?.userAccessToken ? { userAccessToken: options.userAccessToken } : undefined
  const calendarId = task.calendarId || (await primaryCalendarId(auth))
  await assertMeetingRoomAvailableForTask(task, options?.previousTask)

  const params = new URLSearchParams({ user_id_type: 'open_id' })
  const data = await calendarRequest<CalendarEventData>(
    `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(task.calendarEventId)}?${params.toString()}`,
    {
      method: 'PATCH',
      body: JSON.stringify(calendarEventBody(task, project)),
    },
    auth,
  )
  const meetingRoomReservation = await syncEventAttendees(calendarId, task.calendarEventId, attendeeOpenIds, roomIds, {
    auth,
    approvalReason: meetingRoomApprovalReason(task, project),
  })

  return {
    calendarId,
    eventId: data.event?.event_id ?? task.calendarEventId,
    url:
      (await shareInfo(calendarId, data.event?.event_id ?? task.calendarEventId, auth)) ??
      data.event?.app_link ??
      task.calendarEventUrl,
    authType: auth ? 'user' : 'tenant',
    meetingRoomStatus: meetingRoomReservation.status,
    meetingRoomError:
      meetingRoomReservation.error ??
      (!auth && roomIds.length ? missingUserApprovalAuthMessage(task.meetingRoomName) : undefined),
  }
}

export async function deleteCalendarEventForTask(
  task: Task,
  options?: { notify?: boolean; userAccessToken?: string },
): Promise<boolean> {
  if (!task.calendarEventId) return false
  if (process.env.MOCK_MODE !== 'false') return true

  const auth = task.calendarAuthType === 'user' && options?.userAccessToken ? { userAccessToken: options.userAccessToken } : undefined
  const calendarId = task.calendarId || (await primaryCalendarId(auth))
  await deleteCalendarEventById(calendarId, task.calendarEventId, options?.notify !== false, auth)
  return true
}

async function deleteCalendarEventById(
  calendarId: string,
  eventId: string,
  notify: boolean,
  auth?: CalendarAuth,
): Promise<void> {
  const params = new URLSearchParams({ need_notification: notify ? 'true' : 'false' })
  await calendarRequest(
    `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}?${params.toString()}`,
    { method: 'DELETE' },
    auth,
  )
}
